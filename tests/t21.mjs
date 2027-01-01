// هيدرز الأمان والكاش لازم تطلع على كل رد: API، ملف ثابت، وملف ثابت بإصدار.
// بنحط ASSETS وهمي بيرجّع نفس الهيدرز اللي كلاودفلير بيرجعها للملفات،
// وبنقيس الرد اللي خارج من الـworker نفسه.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t21.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));

const env = makeEnv(db);

// ASSETS وهمي: بيرجّع رد فيه نفس الهيدرز اللي شفناها على الحي للملفات الثابتة
env.ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/missing.js') return new Response('Not Found', { status: 404 });
    return new Response(url.pathname.endsWith('.js') ? 'console.log(1)' : '<!doctype html>', {
      status: 200,
      headers: {
        'content-type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/html',
        'cache-control': 'public, max-age=0, must-revalidate'
      }
    });
  }
};

const worker = (await import(W + '?h=' + Date.now())).default;

async function call(path) {
  const r = await worker.fetch(new Request('https://misk.test' + path), env);
  return { status: r.status, h: Object.fromEntries(r.headers) };
}

const security = ['x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'strict-transport-security'];
const cases = [
  ['/login', 'no-cache'],
  ['/js/app.js?v=61', 'public, max-age=31536000, immutable'],
  ['/js/app.js', 'no-cache'],
  ['/api/state', 'no-store'],
  ['/missing.js', 'no-cache']
];

let failed = 0;

for (const [path, expectedCache] of cases) {
  const { status, h } = await call(path);
  const missing = security.filter(name => !h[name]);
  const cacheOk = h['cache-control'] === expectedCache;
  const ok = missing.length === 0 && cacheOk;

  if (!ok) failed += 1;

  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${path.padEnd(18)} status ${status}`,
    `| cache-control: ${h['cache-control'] || '(none)'}`,
    `| missing: ${missing.length ? missing.join(',') : 'none'}`
  );
}

console.log(failed === 0 ? '\nall responses carry the security headers' : `\n${failed} response(s) missing headers`);
process.exit(failed === 0 ? 0 : 1);
