// 主检出目录。
//
// 审计脚本在 worktree 里跑时，量的是**主检出**那份代码，不是 worktree 里的。
// 路径别写死：主检出改了文件夹名，写死的路径就废了。
// 这里从 git 问出来 —— worktree 的公共 git 目录就是主检出的 .git，
// 它的上一级就是主检出。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** 主检出的绝对路径，斜杠分隔（可以直接拼到 /@fs/ 后面给 Vite 用）。 */
export function mainCheckout() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const common = execFileSync(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    { cwd: here, encoding: 'utf8' },
  ).trim();
  return path.dirname(common).replace(/\\/g, '/');
}
