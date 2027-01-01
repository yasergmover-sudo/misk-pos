/* Runs tests/ against the local server, over HTTP.
   Usage: node local/test-http/run-suite.mjs [script ...]

   Node 16 (the Electron 22 runtime for Windows 7) has no --import, so the
   preload and loader are passed the older way there. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ALL = ['t8b','t8c','t9','t9c','t9d','t9e','t9f','t9g','t10','t10b','t10c','t11','t12','t16','t17','t18','t18b','t19','t20','t20b','t21','t23','t24','t25','t26','t27','t28','t29','t30','t31','z5-idempotency'];

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const HERE = path.join(ROOT, 'local', 'test-http');
const NODE = process.env.MISK_NODE || process.execPath;
const major = Number(process.versions.node.split('.')[0]);

const preload = major >= 20
  ? ['--import', path.join(HERE, 'hook.mjs')]
  : ['--require', path.join(HERE, 'globals.cjs'), '--experimental-loader', path.join(HERE, 'resolve-hook.mjs')];

const picked = process.argv.slice(2);
const scripts = picked.length ? picked : ALL;

let failed = 0;

for (const name of scripts) {
  const started = Date.now();
  const run = spawnSync(NODE, [...preload, `tests/${name}.mjs`], {
    cwd: ROOT,
    env: { ...process.env, W: './server/worker.js' },
    encoding: 'utf8',
    timeout: 90000
  });
  const ms = Date.now() - started;
  const ok = run.status === 0;
  if (!ok) failed += 1;

  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(13)} ${String(ms).padStart(6)}ms`);

  if (!ok) {
    const tail = `${run.stdout || ''}${run.stderr || ''}`.trim().split('\n').slice(-16).join('\n');
    console.log(tail);
  }
}

console.log(`\n${scripts.length - failed}/${scripts.length} passed (local server, over HTTP, node ${process.versions.node})`);
process.exit(failed === 0 ? 0 : 1);
