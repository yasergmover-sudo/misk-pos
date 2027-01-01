/* Test harness: the same module shape as server/worker.js, but every request
   travels over a real TCP socket to a real local server built from local/.
   The server shares the test's D1 handle, so the SQL the tests write directly
   and the SQL the server runs see one database. */
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { installGlobals } from '../runtime.mjs';
import { APP_ROOT, publicDir } from '../config.mjs';
import { createAssets } from '../assets.mjs';
import { createCache } from '../cache.mjs';
import { toRequest, writeResponse } from '../bridge.mjs';

installGlobals();

if (!globalThis.caches) globalThis.caches = createCache();

const servers = new WeakMap();

async function serverFor(env) {
  const existing = servers.get(env);
  if (existing) return existing;

  const pending = (async () => {
    const fullEnv = {
      ASSETS: createAssets(publicDir()),
      ADMIN_USERNAME: process.env.ADMIN_USERNAME || '',
      ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || '',
      ...env
    };

    const worker = (await import(
      pathToFileURL(path.join(APP_ROOT, 'server', 'worker.js')).href + '?miskreal=' + Date.now()
    )).default;

    const server = http.createServer(async (req, res) => {
      try {
        const request = await toRequest(req, { fallbackHost: `127.0.0.1:${server.address().port}` });
        const response = await worker.fetch(request, fullEnv);
        await writeResponse(res, response, request.method);
      } catch (error) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json; charset=utf-8');
        }
        res.end(JSON.stringify({ error: 'server_error', message: String(error && error.message) }));
      }
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    server.unref();

    return { port: server.address().port, server };
  })();

  servers.set(env, pending);
  return pending;
}

export default {
  async fetch(request, env) {
    const { port } = await serverFor(env);
    const url = new URL(request.url);
    const method = (request.method || 'GET').toUpperCase();

    const headers = new Headers(request.headers);
    headers.delete('content-length');
    headers.delete('host');

    let body;
    if (method !== 'GET' && method !== 'HEAD') {
      const buffer = Buffer.from(await request.arrayBuffer());
      if (buffer.byteLength) body = buffer;
    }

    const response = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method,
      headers,
      body,
      redirect: 'manual'
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    return new Response(buffer.byteLength ? buffer : null, {
      status: response.status,
      headers: new Headers(response.headers)
    });
  }
};
