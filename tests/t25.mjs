// مسار شكله ملف ومش موجود = 404 حقيقي، مش شل التطبيق.
// ومسار عادي (client route) لسه بيرجع الشل عشان التنقل يشتغل.
import fs from 'node:fs';
import { D1, makeEnv } from './d1-shim.mjs';
const W = process.env.W ? new URL(process.env.W, 'file://' + process.cwd() + '/').href : new URL('./worker.js', import.meta.url).href;
const dbPath = '/tmp/misk-t25.sqlite';
try { fs.unlinkSync(dbPath); } catch {}
const db = new D1(dbPath);
db.db.exec('PRAGMA foreign_keys = ON;');
db.db.exec(fs.readFileSync('schema.sql', 'utf8'));
const env = makeEnv(db);
const shell = '<!doctype html><title>مشك</title>';
env.ASSETS = {
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\nDisallow: /api/\n', { status: 200, headers: { 'content-type': 'text/plain' } });
    if (u.pathname === '/css/app.css') return new Response('body{}', { status: 200, headers: { 'content-type': 'text/css' } });
    // أي حاجة تانية: الشل (زي not_found_handling = single-page-application)
    return new Response(shell, { status: 200, headers: { 'content-type': 'text/html' } });
  }
};
const worker = (await import(W + '?f=' + Date.now())).default;
async function get(p) {
  const r = await worker.fetch(new Request('https://misk.test' + p), env);
  return { status: r.status, ct: r.headers.get('content-type'), cache: r.headers.get('cache-control'), xfo: r.headers.get('x-frame-options') };
}
const cases = [
  ['/sw.js', 404],
  ['/anything.js', 404],
  ['/missing.css', 404],
  ['/robots.txt', 200],
  ['/css/app.css', 200],
  ['/reports', 200],
  ['/', 200]
];
let failed = 0;
for (const [path, expected] of cases) {
  const r = await get(path);
  const ok = r.status === expected && !!r.xfo;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${path.padEnd(16)} ${r.status} (متوقع ${expected}) | ct ${r.ct} | cache ${r.cache} | xfo ${r.xfo}`);
}
console.log(failed === 0 ? '\nكل المسارات اللي شكلها ملف بترجع 404، والمسارات العادية بترجع الشل' : `\n${failed} حالة فشلت`);
process.exit(failed === 0 ? 0 : 1);
