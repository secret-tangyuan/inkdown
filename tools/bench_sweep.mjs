// 在 dev 上扫几组权重，看哪组好。
//
//   node tools/bench_sweep.mjs [基准文件] [配置清单]
//     基准文件 默认 data/bench/dev_tune.json
//     配置清单 默认 tools/bench_sweep.json
//
// 每组跑一遍真链路（浏览器内），跑完把统计里"全部"那一行摘出来，
// 并排比。test 集不参与调参。
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';

const file = process.argv[2] ?? 'data/bench/dev_tune.json';
const configsFile = process.argv[3] ?? 'tools/bench_sweep.json';
const configs = JSON.parse(readFileSync(configsFile, 'utf8'));

if (!existsSync('shots')) mkdirSync('shots');

/** 跑一遍，拿到统计里"全部"那一行。 */
function run(name, env) {
  return new Promise((resolve) => {
    const out = `shots/sweep_${name}.json`;
    const child = spawn('node', ['tools/bench.mjs', file, out], {
      env: { ...process.env, SKIP_VLM: '1', MSYS_NO_PATHCONV: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('close', () => {
      if (!existsSync(out)) {
        resolve({ name, env, line: `失败：${err.slice(0, 300)}` });
        return;
      }
      const r = spawnSync('node', ['tools/bench_stats.mjs', out], { encoding: 'utf8' });
      const line = (r.stdout ?? '').split('\n').find((l) => l.trim().startsWith('全部'));
      resolve({ name, env, line: (line ?? '').trim().replace(/\s+/g, ' ') });
    });
  });
}

const results = [];
for (const cfg of configs) {
  // env 的键直接是环境变量名（BENCH_BASELINE 这样）
  const env = {};
  for (const [k, v] of Object.entries(cfg.env ?? {})) env[k] = String(v);
  const r = await run(cfg.name, env);
  results.push(r);
  console.log(`\n[${cfg.name}] ${JSON.stringify(cfg.env ?? {})}`);
  console.log(`  ${r.line}`);
  console.log('');
}
