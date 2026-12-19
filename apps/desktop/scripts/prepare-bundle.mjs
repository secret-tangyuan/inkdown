// MSI 打包前的准备，由 tauri build 的 beforeBundleCommand 调用：
// 生成 wix/resources.wxs —— 推理资源与第三方许可文本都写在这一个片段里。
//
// 每个文件一个组件、File 带 Checksum="yes"，
// Windows Installer 按哈希比对，没变的不重写（六百多兆的模型权重因此不用每次升级都重写）。
//
// NSIS 那条路已经不用了：Windows 安装包改由自研的安装器出
// （apps/installer/，界面是 WebView2 里画的 HTML），构建脚本是
// tools/build_installer.ps1。
//
// 用法：
//   node scripts/prepare-bundle.mjs --msi           小包的 MSI
//   node scripts/prepare-bundle.mjs --full --msi    完整包的 MSI
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tauriDir = resolve(here, '..', 'src-tauri');
const repoRoot = resolve(tauriDir, '..', '..', '..');
const wixFragmentPath = join(tauriDir, 'wix', 'resources.wxs');

/**
 * 每个资源文件在安装目录里的目标路径（Windows 下用反斜杠）。
 * 顺序按源文件的绝对路径排序。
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
      console.warn(`[desktop] 警告：看不懂的资源写法 ${src}`);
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
 * 完整包构建时带 --full，否则会按小包算出一份空清单。
 */
function configPath() {
  if (process.argv.includes('--full')) {
    return join(tauriDir, 'tauri.full.conf.json');
  }
  return join(tauriDir, 'tauri.conf.json');
}

/**
 * 目录里的所有文件（递归），路径相对目录本身，用反斜杠分隔。
 */
function walkFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) {
      for (const rel of walkFiles(file)) out.push(name + '\\' + rel);
    } else {
      out.push(name);
    }
  }
  return out.sort();
}

/**
 * 第三方许可文本：装到安装目录的 licenses/ 下。
 *
 * MIT / Apache-2.0 / BSD / Zlib 这些许可都要求再分发时把许可文本一并交给接收方，
 * 所以清单与文本都得跟着安装包走。
 *
 * 四个来源，与自研安装器那一条路（tools/make_installer_payload.py）用同一批：
 *   licenses/                 仓库里已有的标准文本
 *   THIRD_PARTY_NOTICES.md    第三方组件清单
 *   dist/licenses-rust/       Rust 依赖的许可文本（打包时生成）
 *   dist/licenses-npm/        npm 生产依赖的许可文本（打包时生成）
 *
 * 后两个是打包时生成的（收集脚本缺 crate 就直接报错）。这里不替它们生成 ——
 * 少了就说清楚缺什么，别打出一个缺许可文本的包。
 */
function licenseTargets() {
  const out = [];

  const addTree = (dir, prefix) => {
    if (!existsSync(dir)) {
      throw new Error(
        `找不到许可文本目录 ${dir}。` +
          '先用 python tools/collect_rust_licenses.py 与 python tools/collect_npm_licenses.py 生成。',
      );
    }
    for (const rel of walkFiles(dir)) out.push([join(dir, rel), prefix + '\\' + rel]);
  };

  addTree(join(repoRoot, 'licenses'), 'licenses');

  const notices = join(repoRoot, 'THIRD_PARTY_NOTICES.md');
  if (!existsSync(notices)) {
    throw new Error('找不到 THIRD_PARTY_NOTICES.md —— 第三方组件的清单不能少。');
  }
  out.push([notices, 'licenses\\THIRD_PARTY_NOTICES.md']);

  addTree(join(repoRoot, 'dist', 'licenses-rust'), 'licenses\\rust');
  addTree(join(repoRoot, 'dist', 'licenses-npm'), 'licenses\\npm');

  return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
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

/** WiX 的 Id 最长 72 个字符。 */
const ID_MAX = 72;

/**
 * 生成一个短且唯一的 Id。
 *
 * 许可文本的路径可能有几十个字符（crate 名 + 版本 + 文件名），
 * 直接拼起来会超过 WiX 的 72 字符上限 —— 截断后要补一段哈希，
 * 否则两个长名字会截成同一个 Id。
 */
function shortId(prefix, key) {
  const flat = key.replace(/[^A-Za-z0-9_]/g, '_');
  const room = ID_MAX - prefix.length - 1;
  if (flat.length <= room) return `${prefix}_${flat}`;
  const hash = createHash('sha1').update(key).digest('hex').slice(0, 8);
  return `${prefix}_${flat.slice(0, room - 9)}_${hash}`;
}

/** XML 属性里的转义。 */
function xmlAttr(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 一棵目录树：节点对应安装目录里的一个文件夹。
 */
function buildTree(entries) {
  const root = { path: '', name: null, depth: 0, children: new Map(), files: [] };
  for (const [source, target, kind] of entries) {
    const parts = target.split('\\');
    const fileName = parts.pop();
    let node = root;
    let path = '';
    for (const part of parts) {
      path = path ? path + '\\' + part : part;
      let child = node.children.get(part);
      if (!child) {
        child = { path, name: part, depth: node.depth + 1, children: new Map(), files: [] };
        node.children.set(part, child);
      }
      node = child;
    }
    node.files.push({ source, target, fileName, kind });
  }
  return root;
}

/** 树里最深的目录有几层。 */
function maxDepth(node) {
  let depth = node.depth;
  for (const child of node.children.values()) depth = Math.max(depth, maxDepth(child));
  return depth;
}

/**
 * 生成 WiX 的资源片段。
 *
 * Tauri 自己生成的资源组件不带 Checksum，MSI 每次升级都会把六百多兆重写一遍。
 * 这里自己写一份：File 上带 Checksum="yes"，light 打包时会把文件的哈希写进
 * MsiFileHash 表，Windows Installer 升级时拿它跟磁盘上的文件比：
 * 一模一样就不动这个文件。
 *
 * REINSTALLMODE 在模板里设成 "muscv"：缺了就装、哈希变了才换、版本变了才换、
 * 其余不动。模板里那个 "a"（全都重装）会把哈希检查绕过去，所以不能留。
 *
 * 小包不带推理资源，但照样要声明这些组件（只有注册表值，没有 File）：
 * 组件 GUID 是跟着目标路径走的，完整包装着的用户换成小包时，
 * 组件的归属转到新安装包名下，旧安装包卸载时就不会把六百多兆的模型删掉。
 * 许可文本两个包都带 —— 体积很小，而且 MIT / Apache-2.0 都要求随附。
 *
 * 每个目录都要写进 RemoveFile 表（ICE64）：卸载时文件夹才不留空壳。
 */
function writeWixFragment(packaged, known, licenses) {
  const packagedByTarget = new Map(packaged.map(([file, target]) => [target, file]));
  const targets = [...new Set([...known.map(([, target]) => target), ...packagedByTarget.keys()])].sort();
  const tree = buildTree([
    ...targets.map((target) => [packagedByTarget.get(target) ?? null, target, 'resource']),
    ...licenses.map(([file, target]) => [file, target, 'license']),
  ]);

  // 装在用户目录下时，组件的 KeyPath 要用 HKCU 下的注册表值（ICE38）。
  const config = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8'));
  // 发布者没写就取标识符的第二段 —— 与 Tauri 自己的算法一致（MSI 的 Manufacturer）。
  const manufacturer =
    config.bundle?.publisher ?? (config.identifier ?? 'com.secret-tangyuan.inkdown.desktop').split('.')[1] ?? 'inkdown';
  const regKey = `Software\\${manufacturer}\\${config.productName ?? 'inkdown'}\\Resources`;

  const componentIds = [];
  const usedIds = new Set();
  /** Id 在整个片段里必须唯一（WiX 会报错）。 */
  const uniqueId = (id) => {
    let candidate = id;
    let n = 2;
    while (usedIds.has(candidate)) {
      const suffix = `_${n++}`;
      candidate = id.slice(0, ID_MAX - suffix.length) + suffix;
    }
    usedIds.add(candidate);
    return candidate;
  };

  /**
   * 目录的 Id。
   *
   * 序号放在最前面，越深的目录序号越小 —— RemoveFile 表按 FileKey 排序，
   * 卸载时先删深的、再删浅的，父目录才删得掉（否则它还不是空的）。
   */
  const dirIds = new Map();
  const assignDirIds = (node) => {
    for (const child of node.children.values()) {
      const level = String(deepest - child.depth).padStart(3, '0');
      dirIds.set(child.path, uniqueId(shortId(`D${level}`, child.path)));
      assignDirIds(child);
    }
  };
  const deepest = maxDepth(tree);
  assignDirIds(tree);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- Generated by apps/desktop/scripts/prepare-bundle.mjs. Do not edit. -->',
    '<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">',
    '  <Fragment>',
    '    <DirectoryRef Id="INSTALLDIR">',
  ];

  /**
   * 一个文件一个组件。
   *
   * removeDirId 不为空时，这个组件顺带把所在目录写进 RemoveFile 表
   * （ICE64：卸载时文件夹才不留空壳）。RemoveFolder 的 Id 是所在目录的 Id。
   */
  const emitComponent = (file, target, kind, indent, removeDirId) => {
    const name = basename(target);
    const compId = uniqueId(kind === 'license' ? shortId('InkDownLic', target) : wiId('InkDownRes', name));
    const fileId = uniqueId(kind === 'license' ? shortId('InkDownLicFile', target) : wiId('InkDownFile', name));
    // 注册表值的名字：许可文本用相对路径（不同 crate 里有同名的 LICENSE-MIT，
    // 只用文件名会撞），资源沿用原来的文件名。
    const regName = kind === 'license' ? target.replace(/\\/g, '/') : name;
    lines.push(`${indent}<Component Id="${compId}" Guid="${stableGuid(target)}" Win64="yes">`);
    if (file) {
      lines.push(`${indent}  <File Id="${fileId}" Source="${xmlAttr(file)}" Checksum="yes" />`);
    }
    lines.push(
      `${indent}  <RegistryValue Root="HKCU" Key="${xmlAttr(regKey)}" Name="${xmlAttr(regName)}" Type="string"` +
        ` Value="[INSTALLDIR]${xmlAttr(target)}" KeyPath="yes" />`,
    );
    if (removeDirId) {
      lines.push(`${indent}  <RemoveFolder Id="${removeDirId}" On="uninstall" />`);
    }
    lines.push(`${indent}</Component>`);
    componentIds.push(compId);
  };

  /** 一个目录：里面的文件与子目录。 */
  const emitDirectory = (node, indent) => {
    const dirId = dirIds.get(node.path);
    lines.push(`${indent}<Directory Id="${dirId}" Name="${xmlAttr(node.name)}">`);
    // 子目录先写：这个顺序决定 RemoveFile 表里的行序，
    // 卸载时先删子目录再删父目录 —— 父目录才删得掉（否则它还不是空的）。
    for (const child of node.children.values()) {
      emitDirectory(child, indent + '  ');
    }
    if (node.files.length > 0) {
      node.files.forEach((file, index) => {
        // 目录写进 RemoveFile 表：卸载时这个文件夹才不留空壳。
        emitComponent(file.source, file.target, file.kind, indent + '  ', index === 0 ? dirId : null);
      });
    } else {
      // 只有子目录、自己没有文件的目录（npm 的 @scope 那一层就是）：
      // 补一个空组件，把这个目录也写进 RemoveFile 表。
      const markId = uniqueId(shortId('InkDownDirMark', node.path));
      lines.push(`${indent}  <Component Id="${markId}" Guid="${stableGuid('dir:' + node.path)}" Win64="yes">`);
      lines.push(
        `${indent}    <RegistryValue Root="HKCU" Key="${xmlAttr(regKey)}" Name="${xmlAttr(node.path.replace(/\\/g, '/'))}"` +
          ` Type="string" Value="[INSTALLDIR]${xmlAttr(node.path)}" KeyPath="yes" />`,
      );
      lines.push(`${indent}    <RemoveFolder Id="${dirId}" On="uninstall" />`);
      lines.push(`${indent}  </Component>`);
      componentIds.push(markId);
    }
    lines.push(`${indent}</Directory>`);
  };

  for (const child of tree.children.values()) {
    emitDirectory(child, '      ');
  }

  lines.push('    </DirectoryRef>');
  lines.push('    <ComponentGroup Id="InkDownResources">');
  for (const id of componentIds) {
    lines.push(`      <ComponentRef Id="${id}" />`);
  }
  lines.push('    </ComponentGroup>');
  lines.push('  </Fragment>');
  lines.push('</Wix>');
  lines.push('');
  mkdirSync(dirname(wixFragmentPath), { recursive: true });
  writeFileSync(wixFragmentPath, lines.join('\n'));
  return { total: componentIds.length, packaged: packagedByTarget.size };
}

// 这个包里带的资源，和"应用一共认哪些资源"（完整包的清单）。
// 小包不带文件也要声明组件，否则完整包装着的用户换成小包时，
// 旧安装包卸载会把六百多兆的模型删掉。
const packaged = resourceTargets();
const known = resourceTargets(fullConfigPath());
// 许可文本两个包都带：体积很小，而且 MIT / Apache-2.0 都要求随附。
const licenses = licenseTargets();
const { total, packaged: count } = writeWixFragment(packaged, known, licenses);
console.log(
  `[desktop] WiX 资源片段：${total} 个组件（其中 ${count} 个带推理资源文件，` +
    `${licenses.length} 个是许可文本）`,
);
