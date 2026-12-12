// 桌面安装包打包前的准备，由 tauri build 的 beforeBundleCommand 调用：
//
//  1. 核对 nsis/installer.nsi 与当前 Tauri CLI 内置的默认模板是否仍然对得上。
//     自定义模板是从默认模板改出来的，升级 Tauri 后默认模板会变，
//     这时要把改动重新套到新模板上，否则装出来的安装包不可控。
//  2. 生成资源哈希清单 target/inkdown-resource-hashes.nsh。安装包据此判断
//     已安装的资源是否与本次打包的源文件一致，一致就跳过解压。
//  3. 打 MSI 时（--msi）再生成 wix/resources.wxs：每个资源带 util:Hash，
//     Windows Installer 按哈希比对，没变的不重写。
//
// 用法：
//   node scripts/prepare-bundle.mjs                 核对 + 生成（小包：没有资源）
//   node scripts/prepare-bundle.mjs --full          按完整包的配置生成（有资源）
//   node scripts/prepare-bundle.mjs --msi           额外生成 WiX 资源片段
//   node scripts/prepare-bundle.mjs --full --msi    完整包的 MSI
//   node scripts/prepare-bundle.mjs --dump-default  打印 CLI 内置的默认模板
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tauriDir = resolve(here, '..', 'src-tauri');
const templatePath = join(tauriDir, 'nsis', 'installer.nsi');
const manifestPath = join(tauriDir, 'target', 'inkdown-resource-hashes.nsh');
const wixFragmentPath = join(tauriDir, 'wix', 'resources.wxs');

// 清单里"有清单"的标记：资源个数。模板靠它决定用不用哈希校验
const MANIFEST_COUNT = 'INKDOWN_RESOURCE_HASHES';

// 默认模板以明文嵌在 CLI 的平台包里，从这两个标记之间取出来
const TEMPLATE_START = 'Target {{installer_target}}';
const TEMPLATE_LAST_FUNCTION = 'Function un.SkipIfPassive';
const TEMPLATE_END = 'FunctionEnd';

/** CLI 内置的默认 NSIS 模板原文。 */
function defaultTemplate() {
  const require = createRequire(import.meta.url);
  const cliPkg = require.resolve('@tauri-apps/cli/package.json');
  const optional = JSON.parse(readFileSync(cliPkg, 'utf8')).optionalDependencies ?? {};
  let binary;
  for (const name of Object.keys(optional)) {
    try {
      const pkg = require.resolve(`${name}/package.json`, { paths: [dirname(cliPkg)] });
      binary = join(dirname(pkg), JSON.parse(readFileSync(pkg, 'utf8')).main);
      break;
    } catch {
      // 不是当前平台的包，看下一个
    }
  }
  if (!binary) throw new Error('找不到当前平台的 Tauri CLI（@tauri-apps/cli-*），先在仓库根目录 npm install');

  const bytes = readFileSync(binary);
  const start = bytes.indexOf(Buffer.from(TEMPLATE_START));
  const lastFn = start < 0 ? -1 : bytes.indexOf(Buffer.from(TEMPLATE_LAST_FUNCTION), start);
  const end = lastFn < 0 ? -1 : bytes.indexOf(Buffer.from(TEMPLATE_END), lastFn);
  if (end < 0) throw new Error(`在 ${binary} 里找不到默认 NSIS 模板，CLI 的打包方式可能变了`);
  return bytes.subarray(start, end + TEMPLATE_END.length).toString('utf8');
}

const REGION_BEGIN = /^\s*;\s*>>>\s*inkdown\b/;
const REGION_END = /^\s*;\s*<<<\s*inkdown\b/;
// 默认模板里被 inkdown 区块替换掉的片段
const REPLACED_BLOCKS = [
  // 压缩方式：固实改成逐文件压缩
  ['  SetCompressor /SOLID "{{compression}}"'],
  // 资源循环
  [
    '  {{#each resources}}',
    '    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"',
    '  {{/each}}',
  ],
];

function toLines(text) {
  const lines = text.replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** 自定义模板去掉 inkdown 区块后，必须与默认模板去掉被替换的片段后逐行相同。 */
function checkTemplate() {
  const stock = toLines(defaultTemplate());
  const customText = readFileSync(templatePath, 'utf8');
  if (/[^\x00-\x7F]/.test(customText)) {
    throw new Error(`${templatePath} 里出现了非 ASCII 字符：模板要保持纯 ASCII`);
  }
  const custom = toLines(customText);

  let expected = stock;
  for (const block of REPLACED_BLOCKS) {
    const isBlock = (line, i) => block.every((text, k) => expected[i + k] === text);
    const hits = expected.map((line, i) => (isBlock(line, i) ? i : -1)).filter((i) => i >= 0);
    if (hits.length !== 1) {
      throw new Error(`默认模板里被替换的片段（${block[0].trim()}）匹配到 ${hits.length} 处（应为 1 处），默认模板变了`);
    }
    expected = expected.toSpliced(hits[0], block.length);
  }

  const actual = [];
  let open = -1;
  custom.forEach((line, i) => {
    if (REGION_BEGIN.test(line)) {
      if (open >= 0) throw new Error(`${templatePath} 第 ${i + 1} 行：inkdown 区块没有闭合就开始了下一个`);
      open = i;
    } else if (REGION_END.test(line)) {
      if (open < 0) throw new Error(`${templatePath} 第 ${i + 1} 行：多余的 inkdown 区块结束标记`);
      open = -1;
    } else if (open < 0) {
      actual.push(line);
    }
  });
  if (open >= 0) throw new Error(`${templatePath} 第 ${open + 1} 行：inkdown 区块没有结束标记`);

  // 行数不同而公共部分逐行相同：差异就是多出来的那一行
  let diff = expected.findIndex((line, i) => line !== actual[i]);
  if (diff < 0 && expected.length !== actual.length) diff = Math.min(expected.length, actual.length);
  if (diff >= 0) {
    const show = (lines, i) => (i < lines.length ? lines[i] : '（没有这一行）');
    throw new Error(
      [
        `${templatePath} 与 Tauri CLI 内置的默认模板对不上，第一个差异在第 ${diff + 1} 行：`,
        `  默认模板：${show(expected, diff)}`,
        `  自定义模板：${show(actual, diff)}`,
        '升级过 Tauri 的话，用 `node scripts/prepare-bundle.mjs --dump-default` 导出新模板，',
        '把 inkdown 标记的区块重新套上去。',
      ].join('\n'),
    );
  }
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * 每个资源文件在安装目录里的目标路径（Windows 下用反斜杠）。
 * 顺序必须与 Tauri 打包时的一致：按源文件的绝对路径排序。清单按序号与模板里的
 * 资源循环对应，万一顺序对不上，安装时核对目标路径会发现，按"没有清单"处理。
 */
function resourceTargets(configFile = configPath()) {
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  const resources = config.bundle?.resources ?? {};
  const pairs = Array.isArray(resources) ? resources.map((src) => [src, '']) : Object.entries(resources);
  const out = [];
  for (const [src, target] of pairs) {
    const winTarget = target.replace(/\//g, '\\');
    if (src.endsWith('/*')) {
      const dir = resolve(tauriDir, src.slice(0, -2));
      if (!existsSync(dir)) {
        console.warn(`[desktop] 警告：资源目录不存在 ${src}，安装包里不会有推理资源`);
        continue;
      }
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).isFile()) out.push([file, winTarget + name]);
      }
    } else if (existsSync(resolve(tauriDir, src)) && statSync(resolve(tauriDir, src)).isFile()) {
      out.push([resolve(tauriDir, src), winTarget || basename(src)]);
    } else {
      console.warn(`[desktop] 警告：看不懂的资源写法 ${src}，这些文件安装时会无条件解压`);
    }
  }
  return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 完整包配置：小包与完整包的资源清单都拿它当参照。 */
function fullConfigPath() {
  return join(tauriDir, 'tauri.full.conf.json');
}

/**
 * 用哪份配置算资源清单。
 *
 * 小包与完整包的资源不一样：小包不带推理资源，完整包带。
 * 完整包构建时带 --full，否则会按小包算出一份空清单，
 * 安装时资源每次都重新解压。
 */
function configPath() {
  if (process.argv.includes('--full')) {
    return join(tauriDir, 'tauri.full.conf.json');
  }
  return join(tauriDir, 'tauri.conf.json');
}

/**
 * 由目标路径算一个稳定的 GUID。
 *
 * Windows Installer 靠组件 GUID 判断"还是不是同一个组件"：GUID 变了就当成新组件，
 * 旧的会被删掉、新的会被装一遍。资源文件每次构建的内容都一样，GUID 必须跟着
 * 目标路径走，不能跟着构建次数走。
 */
function stableGuid(target) {
  const hash = createHash('sha1').update(`inkdown:${target}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
}

/** WiX 的 Id 只能有字母、数字、下划线与点，且首字符不能是数字。 */
function wiId(prefix, name) {
  return `${prefix}_${name.replace(/[^A-Za-z0-9_]/g, '_')}`;
}

/**
 * 生成 WiX 的资源片段。
 *
 * Tauri 自己生成的资源组件不带 Checksum，MSI 每次升级都会把六百多兆重写一遍。
 * 这里自己写一份：File 上带 Checksum="yes"，light 打包时会把文件的哈希写进
 * MsiFileHash 表，Windows Installer 升级时拿它跟磁盘上的文件比：
 * 一模一样就不动这个文件 —— 六百多兆的模型权重因此不用每次升级都重写一遍。
 *
 * REINSTALLMODE 在模板里设成 "muscv"：缺了就装、哈希变了才换、版本变了才换、
 * 其余不动。模板里那个 "a"（全都重装）会把哈希检查绕过去，所以不能留。
 *
 * 小包不带资源文件，但照样要声明这些组件（只有注册表值，没有 File）：
 * 组件 GUID 是跟着目标路径走的，完整包装着的用户换成小包时，
 * 组件的归属转到新安装包名下，旧安装包卸载时就不会把六百多兆的模型删掉。
 * 只声明注册表值的组件不算"装过这个文件"，所以小包还是小包。
 * 两种包的 KeyPath 是同一个注册表值，组件也就还是同一个组件。
 */
function writeWixFragment(packaged, known) {
  const packagedByTarget = new Map(packaged.map(([file, target]) => [target, file]));
  const targets = [...new Set([...known.map(([, target]) => target), ...packagedByTarget.keys()])].sort();
  const dirs = new Set(targets.map((target) => target.split('\\')[0]));
  if (dirs.size > 1) {
    throw new Error(
      `WiX 片段目前只支持资源放在同一个目录下，现在有：${[...dirs].join('、')}` +
        '。要分开的话，给每个目录各出一个 ComponentGroup，并在 tauri.msi.conf.json 里列出来。',
    );
  }
  // 装在用户目录下时，组件的 KeyPath 要用 HKCU 下的注册表值（ICE38）。
  // KeyPath 一致，组件才是同一个组件，升级时 Windows Installer 才认得出
  // "还是那个组件"，再按哈希与版本逐个比文件：没变的大文件不用重写。
  const config = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8'));
  // 发布者没写就取标识符的第二段 —— 与 Tauri 自己的算法一致（MSI 的 Manufacturer）。
  // tauri.conf.json 里显式写了 bundle.publisher，两边因此永远取同一个值：
  // KeyPath 的注册表路径跟着它走，中途改了值，MSI 就不再认得旧组件，
  // 六百多兆的模型会被重写一遍。
  const manufacturer =
    config.bundle?.publisher ?? (config.identifier ?? 'com.secret-tangyuan.inkdown.desktop').split('.')[1] ?? 'inkdown';
  const regKey = `Software\\${manufacturer}\\${config.productName ?? 'inkdown'}\\Resources`;
  const dirName = targets.length > 0 ? [...dirs][0] : 'inference';
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- Generated by apps/desktop/scripts/prepare-bundle.mjs. Do not edit. -->',
    '<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">',
    '  <Fragment>',
    '    <DirectoryRef Id="INSTALLDIR">',
  ];
  if (targets.length > 0) {
    lines.push(`      <Directory Id="InkDownResourcesDir" Name="${dirName}">`);
    targets.forEach((target, index) => {
      const name = target.split('\\').pop();
      const source = packagedByTarget.get(target);
      lines.push(`        <Component Id="${wiId('InkDownRes', name)}" Guid="${stableGuid(target)}" Win64="yes">`);
      if (source) {
        // File 上带 Checksum：light 打包时把文件的哈希写进 MsiFileHash 表，
        // 升级时 Windows Installer 拿它跟磁盘上的文件比，一模一样就不动这个文件 ——
        // 六百多兆的模型权重因此不用每次升级都重写一遍。
        lines.push(`          <File Id="${wiId('InkDownFile', name)}" Source="${source}" Checksum="yes" />`);
      }
      // KeyPath 用 HKCU 下的注册表值（装在用户目录下的组件必须这样，ICE38）。
      // 完整包与小包的 KeyPath 一样，组件才是同一个组件：
      // 完整包装着的用户换成小包时，组件的归属转到新安装包名下，
      // 旧安装包卸载时不会把六百多兆的模型删掉。
      lines.push(
        `          <RegistryValue Root="HKCU" Key="${regKey}" Name="${name}" Type="string"` +
          ` Value="[INSTALLDIR]${target}" KeyPath="yes" />`,
      );
      // 卸载时把目录带走，不然用户目录里会留个空壳（ICE64）。
      // RemoveFolder 只能放在组件里，不能直接放在目录下。
      if (index === 0) {
        lines.push('          <RemoveFolder Id="InkDownResourcesDir" On="uninstall" />');
      }
      lines.push('        </Component>');
    });
    lines.push('      </Directory>');
  }
  lines.push('    </DirectoryRef>');
  // ComponentGroup 不能放在 Directory 里，只能在片段层用 ComponentRef 指回去
  lines.push('    <ComponentGroup Id="InkDownResources">');
  for (const target of targets) {
    const name = target.split('\\').pop();
    lines.push(`      <ComponentRef Id="${wiId('InkDownRes', name)}" />`);
  }
  lines.push('    </ComponentGroup>');
  lines.push('  </Fragment>');
  lines.push('</Wix>');
  lines.push('');
  mkdirSync(dirname(wixFragmentPath), { recursive: true });
  writeFileSync(wixFragmentPath, lines.join('\n'));
  return { total: targets.length, packaged: packagedByTarget.size };
}

async function writeManifest() {
  // 先删旧清单：万一后面出错，宁可没有清单（全部解压），也不能留一份过期的
  rmSync(manifestPath, { force: true });
  const lines = [];
  const resources = resourceTargets();
  let bytes = 0;
  let listed = 0;
  for (const [index, [file, target]] of resources.entries()) {
    bytes += statSync(file).size;
    // 非 ASCII、$ 和引号在 NSIS 字符串里不可靠：这种文件不写条目，安装时无条件解压
    if (/[^\x20-\x7E]|[$"]/.test(target)) {
      console.warn(`[desktop] 警告：目标路径 ${target} 不能安全地写进 NSIS 清单，安装时会无条件解压`);
      continue;
    }
    lines.push(`!define INKDOWN_RESOURCE_TARGET_${index} "${target}"`);
    lines.push(`!define INKDOWN_RESOURCE_HASH_${index} "${await sha256(file)}"`);
    listed++;
  }
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(
    manifestPath,
    [
      '; Generated by apps/desktop/scripts/prepare-bundle.mjs. Do not edit.',
      `!define ${MANIFEST_COUNT} ${resources.length}`,
      ...lines,
      '',
    ].join('\n'),
  );
  console.log(`[desktop] 资源哈希清单：${listed}/${resources.length} 个文件，共 ${(bytes / 1048576).toFixed(0)} MB`);
}

if (process.argv.includes('--dump-default')) {
  process.stdout.write(defaultTemplate());
} else {
  checkTemplate();
  await writeManifest();
  if (process.argv.includes('--msi')) {
    // 这个包里带的资源，和"应用一共认哪些资源"（完整包的清单）。
    // 小包不带文件也要声明组件，否则完整包装着的用户换成小包时，
    // 旧安装包卸载会把六百多兆的模型删掉。
    const packaged = resourceTargets();
    const known = resourceTargets(fullConfigPath());
    const { total, packaged: count } = writeWixFragment(packaged, known);
    console.log(`[desktop] WiX 资源片段：${total} 个组件（其中 ${count} 个带文件）`);
  }
}
