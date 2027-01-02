// بيشغّل كل سكربتات الـregression على الـworker اللي في الريبو،
// وبيفشل لو أي واحد رجع exit غير صفر.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const SCRIPTS = ['t8b','t8c','t9','t9c','t9d','t9e','t9f','t9g','t10','t10b','t10c','t11','t12','t16','t17','t18','t18b','t19','t20','t20b','t21','t23','t24','t25','t26','t27','t28','t29','t30','t31','z5-idempotency','t32','t33','t34','t35','t36','t37','t38'];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const worker = process.env.W || './server/worker.js';

let failed = 0;

for (const name of SCRIPTS) {
  const started = Date.now();
  const run = spawnSync(process.execPath, [`tests/${name}.mjs`], {
    cwd: ROOT,
    env: { ...process.env, W: worker },
    encoding: 'utf8'
  });
  const ms = Date.now() - started;
  const ok = run.status === 0;

  if (!ok) failed += 1;

  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(5)} ${String(ms).padStart(5)}ms`);

  if (!ok) {
    const tail = `${run.stdout || ''}${run.stderr || ''}`.trim().split('\n').slice(-12).join('\n');
    console.log(tail);
  }
}

console.log(`\n${SCRIPTS.length - failed}/${SCRIPTS.length} passed`);
process.exit(failed === 0 ? 0 : 1);
