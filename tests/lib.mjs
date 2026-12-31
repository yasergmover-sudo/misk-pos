import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { D1, makeEnv } from './d1-shim.mjs';

export const ROOT = path.dirname(new URL(import.meta.url).pathname);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${dk.toString('base64')}`;
}

export function applySqlFile(db, file) {
  const sql = fs.readFileSync(path.join(ROOT, file), 'utf8');
  db.db.exec(sql);
}

export function applySqlText(db, sql) {
  db.db.exec(sql);
}

export async function loadWorker(dbFile) {
  const db = new D1(dbFile);
  const env = makeEnv(db);
  const mod = await import(`./worker.js?cachebust=${Date.now()}`);
  const worker = mod.default;

  async function call(method, urlPath, { body, cookie, headers = {}, raw } = {}) {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    let payload;
    if (raw !== undefined) {
      payload = raw;
    } else if (body !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const req = new Request(`https://misk.test${urlPath}`, {
      method,
      headers: h,
      body: payload
    });
    const res = await worker.fetch(req, env);
    let json = null;
    const text = await res.text();
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, headers: res.headers };
  }

  return { db, env, worker, call };
}

export function q(db, sql, ...args) {
  return db.db.prepare(sql).all(...args).map(row => {
    const out = {};
    for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'bigint' ? Number(v) : v;
    return out;
  });
}

export function one(db, sql, ...args) {
  const rows = q(db, sql, ...args);
  return rows[0] || null;
}

export function loginCookie(username, password, res) {
  const sc = res.headers.get('set-cookie') || '';
  const m = sc.match(/misk_session=([a-f0-9]{64})/);
  return m ? `misk_session=${m[1]}` : null;
}

export function log(label, value) {
  console.log(`\n### ${label}`);
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
