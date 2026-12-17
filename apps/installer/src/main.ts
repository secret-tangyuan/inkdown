// 安装器的界面逻辑。
//
// 界面是自己画的（HTML + CSS），不是系统的原生控件；
// 装文件的事交给 Rust 那边的 engine.rs。

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './styles.css';

interface InstallerInfo {
  version: string;
  defaultDir: string;
  payloadPath: string;
  payloadFound: boolean;
  payloadBytes: number;
  hasModels: boolean;
  installed: boolean;
  installedVersion: string;
  installedDir: string;
  dataDir: string;
  uninstaller: string;
}

interface InstallSummary {
  dir: string;
  version: string;
  added: number;
  updated: number;
  unchanged: number;
  userModified: string[];
  failed: string[];
  elapsedMs: number;
}

interface ProgressEvent {
  phase: string;
  file: string;
  done: number;
  total: number;
  bytesDone: number;
  bytesTotal: number;
  state: string | null;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`少了元素 ${id}`);
  return el as T;
};

const pageWelcome = $('page-welcome');
const pageProgress = $('page-progress');
const pageDone = $('page-done');
const pageUninstall = $('page-uninstall');

function showPage(target: HTMLElement): void {
  for (const page of [pageWelcome, pageProgress, pageDone, pageUninstall]) {
    page.hidden = page !== target;
  }
  fitWindow();
}

/** 让窗口跟着内容长：与其留一条能拖的滚动条，不如把窗口调高。 */
function fitWindow(): void {
  const page = [pageWelcome, pageProgress, pageDone, pageUninstall].find((p) => !p.hidden);
  if (!page) return;
  const titlebar = 44;
  const height = Math.ceil(page.scrollHeight) + titlebar;
  window.requestAnimationFrame(() => {
    void invoke('installer_set_height', { height });
  });
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1048576)} MB`;
}

/** 状态小圆点 */
function statRow(cls: string, label: string): HTMLLIElement {
  const li = document.createElement('li');
  const mark = document.createElement('span');
  mark.className = `mark ${cls}`;
  const text = document.createElement('span');
  text.textContent = label;
  li.append(mark, text);
  return li;
}

let info: InstallerInfo | null = null;
let mode: 'install' | 'uninstall' = 'install';

async function boot(): Promise<void> {
  const args = await invoke<string[]>('installer_args');
  // The copy in the install directory is the uninstaller: Windows starts it
  // without arguments, so it has to recognise itself by its own name.
  const isUninstaller = await invoke<boolean>('installer_is_uninstaller');
  mode = args.includes('--uninstall') || isUninstaller ? 'uninstall' : 'install';

  $('btn-minimize').addEventListener('click', () => void invoke('installer_minimize'));
  $('btn-close').addEventListener('click', () => void invoke('installer_close'));

  // 静默安装：没有窗口，直接装到默认目录。
  // 自动化安装走这条路：命令行带 --silent，或者环境变量
  // INKDOWN_INSTALLER_SILENT=1（外层那个 NSIS 引导器用后者 ——
  // 它没法在运行时看出用户有没有要求静默）。
  const silentEnv = await invoke<boolean>('installer_silent_env');
  if (args.includes('--silent') || silentEnv) {
    await invoke('installer_hide');
    if (mode === 'uninstall') {
      await silentUninstall(args);
      return;
    }
    await silentInstall(args);
    return;
  }

  if (mode === 'uninstall') {
    await setupUninstall();
    return;
  }
  await setupInstall();
}

/** 从命令行里取目录：支持 `--dir=路径` 与 `--dir 路径` 两种写法。 */
function dirFromArgs(args: string[], fallback: string): string {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg.startsWith('--dir=')) return arg.slice('--dir='.length);
    if (arg === '--dir') {
      const next = args[i + 1];
      if (next !== undefined) return next;
    }
  }
  return fallback;
}

/** 静默卸载：删程序文件，应用数据默认留着。 */
async function silentUninstall(args: string[]): Promise<void> {
  const info = await invoke<InstallerInfo>('installer_info');
  let dir = info.installedDir || info.defaultDir;
  dir = dirFromArgs(args, dir);
  const deleteData = args.includes('--delete-data');
  try {
    await invoke('installer_uninstall', { dir, deleteData });
  } catch {
    // 静默模式没有界面可报错
  }
  await invoke('installer_close');
}

/** 静默安装：装到默认目录，保留用户改过的文件。 */
async function silentInstall(args: string[]): Promise<void> {
  const info = await invoke<InstallerInfo>('installer_info');
  let dir = info.installed && info.installedDir ? info.installedDir : info.defaultDir;
  // --dir <path> 指定别的目录（自动化测试用）
  dir = dirFromArgs(args, dir);
  try {
    await invoke<InstallSummary>('installer_install', { dir, overwriteUserEdits: false });
    // 装成了：把失败标记撤掉，外层引导器靠它判断成没成
    await invoke('installer_failure_marker', { message: '', failed: false });
  } catch (error) {
    // 静默模式没有界面可报错：写日志，也写失败标记
    await invoke('installer_log', { message: `安装失败：${String(error)}` });
    await invoke('installer_failure_marker', { message: String(error), failed: true });
  }
  await invoke('installer_close');
}

/** 安装模式：填欢迎页。 */
async function setupInstall(): Promise<void> {
  info = await invoke<InstallerInfo>('installer_info');

  const facts = $('welcome-facts');
  facts.replaceChildren();

  const addFact = (text: string): void => {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dot';
    const span = document.createElement('span');
    span.textContent = text;
    li.append(dot, span);
    facts.append(li);
  };

  if (!info.payloadFound) {
    addFact('没找到安装包内容（payload.zip）—— 这个安装器得跟安装包放在一起。');
  } else if (info.hasModels) {
    addFact(`模型权重随安装包一起装，约 ${formatMb(info.payloadBytes)}，装完离线可用。`);
  } else {
    addFact(`应用本体约 ${formatMb(info.payloadBytes)}；模型可以装完再补齐。`);
  }
  addFact('只装到当前用户目录，不需要管理员权限。');
  if (info.installed) {
    addFact(`已经装过 ${info.installedVersion}（${info.installedDir}），这次是覆盖升级：不会卸载，没变的文件也不重写。`);
  }

  const dirInput = $<HTMLInputElement>('input-dir');
  dirInput.value = info.installed ? info.installedDir : info.defaultDir;

  // 精简包：给出「装完顺手把模型补齐」这个选择
  const rowFetch = $('row-fetch');
  if (!info.hasModels) {
    rowFetch.hidden = false;
    $('fetch-hint').textContent = `装完打开应用时自动下载（约 645 MB），也可以之后在应用里点「补齐模型」`;
  }

  if (info.installed) {
    const notice = $('welcome-notice');
    notice.hidden = false;
    notice.textContent =
      '这次是覆盖升级：你改过的模型与运行库会保留（除非你勾上「覆盖我改过的文件」），没变的文件一个字节都不重写。';
  }

  $('btn-install').addEventListener('click', () => void runInstall());
  $('btn-cancel').addEventListener('click', () => void invoke('installer_close'));

  showPage(pageWelcome);
  fitWindow();
}

/** 卸载模式。 */
async function setupUninstall(): Promise<void> {
  info = await invoke<InstallerInfo>('installer_info');
  const dir = info.installedDir || info.defaultDir;
  $('uninstall-sub').textContent = `会把 ${dir} 里的程序文件删掉。`;
  $('data-hint').textContent = info.dataDir;
  $('btn-cancel-uninstall').addEventListener('click', () => void invoke('installer_close'));
  $('btn-do-uninstall').addEventListener('click', () => void runUninstall(dir));
  showPage(pageUninstall);
}

/** 装。 */
async function runInstall(): Promise<void> {
  const dir = $<HTMLInputElement>('input-dir').value.trim();
  const overwrite = $<HTMLInputElement>('check-overwrite').checked;
  if (!dir) {
    $('welcome-notice').hidden = false;
    $('welcome-notice').textContent = '先说清楚装到哪儿。';
    return;
  }

  showPage(pageProgress);
  $('progress-sub').textContent = '准备中…';
  $('progress-stats').replaceChildren();

  const counts = { added: 0, updated: 0, unchanged: 0, kept: 0, failed: 0 };
  const stats = $('progress-stats');
  const renderStats = (): void => {
    stats.replaceChildren();
    if (counts.added) stats.append(statRow('added', `装了 ${counts.added} 个`));
    if (counts.updated) stats.append(statRow('updated', `更新了 ${counts.updated} 个`));
    if (counts.unchanged) stats.append(statRow('unchanged', `跳过 ${counts.unchanged} 个没变的`));
    if (counts.kept) stats.append(statRow('kept', `保留了你改过的 ${counts.kept} 个`));
    if (counts.failed) stats.append(statRow('failed', `失败 ${counts.failed} 个`));
  };

  // The listener is set up inside the try: if it fails, the user must see
  // why instead of a progress page that never moves.
  let unlisten: (() => void) | null = null;
  try {
    unlisten = await listen<ProgressEvent>('install-progress', (event) => {
      const p = event.payload;
      if (p.phase === 'done') return;
      const ratio = p.total > 0 ? p.done / p.total : 0;
      $('progress-bar').style.width = `${Math.round(ratio * 100)}%`;
      $('progress-file').textContent = p.file;
      $('progress-sub').textContent = `正在处理第 ${p.done} / ${p.total} 个文件`;
      switch (p.state) {
        case 'added':
          counts.added += 1;
          break;
        case 'updated':
          counts.updated += 1;
          break;
        case 'unchanged':
          counts.unchanged += 1;
          break;
        case 'userModified':
          counts.kept += 1;
          break;
        case 'failed':
          counts.failed += 1;
          break;
        default:
          break;
      }
      renderStats();
      fitWindow();
    });

    const summary = await invoke<InstallSummary>('installer_install', {
      dir,
      overwriteUserEdits: overwrite,
    });
    unlisten();
    showDone(summary, dir);
  } catch (error) {
    if (unlisten) unlisten();
    showPage(pageWelcome);
    const notice = $('welcome-notice');
    notice.hidden = false;
    notice.textContent = `装不下去：${String(error)}`;
  }
}

/** 完成页。 */
function showDone(summary: InstallSummary, dir: string): void {
  showPage(pageDone);
  $('done-title').textContent = summary.failed.length ? '装了大半' : '装好了';
  $('done-sub').textContent = `墨落笔 已经装到 ${summary.dir}（用时 ${(summary.elapsedMs / 1000).toFixed(1)} 秒）。`;

  const stats = $('done-stats');
  stats.replaceChildren();
  stats.append(statRow('added', `新装了 ${summary.added} 个文件`));
  stats.append(statRow('updated', `更新了 ${summary.updated} 个文件`));
  stats.append(statRow('unchanged', `${summary.unchanged} 个文件没变，没有重写`));
  if (summary.userModified.length) {
    stats.append(statRow('kept', `${summary.userModified.length} 个你改过的文件保留了下来`));
  }
  if (summary.failed.length) {
    stats.append(statRow('failed', `${summary.failed.length} 个文件没装上`));
  }

  const notice = $('done-notice');
  if (summary.userModified.length) {
    notice.hidden = false;
    notice.replaceChildren();
    const title = document.createElement('div');
    title.textContent = '下面这些你改过，没有被覆盖：';
    const list = document.createElement('ul');
    for (const path of summary.userModified) {
      const li = document.createElement('li');
      li.textContent = path;
      list.append(li);
    }
    notice.append(title, list);
  } else {
    notice.hidden = true;
  }

  const fetch = $<HTMLInputElement>('check-fetch');
  const launch = document.createElement('button');
  launch.className = 'btn primary';
  launch.type = 'button';
  launch.textContent = fetch.checked && !info?.hasModels ? '打开并补齐模型' : '打开墨落笔';
  launch.addEventListener('click', () => {
    void invoke('installer_launch_app', { dir, fetchModels: fetch.checked && !info?.hasModels });
    void invoke('installer_close');
  });

  fitWindow();

  $('btn-open-folder').addEventListener('click', () => void invoke('installer_open_folder', { path: dir }));
  $('btn-finish').addEventListener('click', () => void invoke('installer_close'));
  // The button bar of THIS page: the welcome page has one too, and
  // querySelector('.actions') would find that one first -- the buttons
  // would end up on a hidden page.
  const actions = $('page-done').querySelector('.actions');
  if (actions) actions.replaceChildren(launch, $('btn-open-folder'), $('btn-finish'));
}

/** 卸载。 */
async function runUninstall(dir: string): Promise<void> {
  const deleteData = $<HTMLInputElement>('check-delete-data').checked;
  showPage(pageProgress);
  $('progress-sub').textContent = '正在卸载…';
  $('progress-bar').style.width = '100%';
  try {
    await invoke('installer_uninstall', { dir, deleteData });
    $('progress-sub').textContent = '卸掉了。';
    window.setTimeout(() => void invoke('installer_close'), 900);
  } catch (error) {
    $('progress-sub').textContent = `卸不掉：${String(error)}`;
  }
}

void boot();
