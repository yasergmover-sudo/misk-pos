/* env.ASSETS: serves public/ the way the Cloudflare assets binding does with
   `not_found_handling = "single-page-application"` — unknown paths fall back to
   index.html, which the worker then turns into a real 404 for file-looking paths. */
import fs from 'node:fs';
import path from 'node:path';

const TYPES = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm'
}));

const contentType = file => TYPES.get(path.extname(file).toLowerCase()) || 'application/octet-stream';

function statOf(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

function notFound() {
  return new Response('Not Found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  });
}

export function createAssets(root) {
  const base = path.resolve(root);
  const indexFile = path.join(base, 'index.html');

  function respond(request, file, stat) {
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: { etag, 'content-type': contentType(file) } });
    }

    const headers = {
      'content-type': contentType(file),
      'content-length': String(stat.size),
      etag,
      'last-modified': new Date(stat.mtimeMs).toUTCString()
    };

    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });

    return new Response(fs.readFileSync(file), { status: 200, headers });
  }

  return {
    async fetch(request) {
      const url = new URL(request.url);

      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return notFound();
      }

      if (pathname.endsWith('/')) pathname += 'index.html';

      const target = path.resolve(base, `.${pathname}`);

      /* anything that escapes public/ is not an asset */
      if (target !== base && !target.startsWith(base + path.sep)) return notFound();

      const stat = statOf(target);
      if (stat) return respond(request, target, stat);

      /* SPA fallback: an unknown path gets the app shell */
      const shell = statOf(indexFile);
      if (!shell) return notFound();

      return respond(request, indexFile, shell);
    }
  };
}
