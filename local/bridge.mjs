/* node:http <-> Fetch API. The worker is written against the Fetch API, so every
   request becomes a Request, runs through worker.fetch, and the Response is
   written back with its status and headers untouched. */
function clientIp(req) {
  const address = req.socket?.remoteAddress || '';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

export async function toRequest(req, { fallbackHost }) {
  const host = req.headers.host || fallbackHost;
  const headers = new Headers();

  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }

  /* Cloudflare always sets cf-connecting-ip; the login throttle keys on it. */
  if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', clientIp(req) || '127.0.0.1');

  const method = (req.method || 'GET').toUpperCase();
  let body;

  if (method !== 'GET' && method !== 'HEAD') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = chunks.length ? Buffer.concat(chunks) : undefined;
  }

  return new Request(`http://${host}${req.url}`, { method, headers, body });
}

export async function writeResponse(res, response, method) {
  res.statusCode = response.status;

  const cookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [];

  for (const [name, value] of response.headers) {
    if (name === 'set-cookie' || name === 'content-length') continue;
    res.setHeader(name, value);
  }

  if (cookies.length) res.setHeader('set-cookie', cookies);

  if (method === 'HEAD' || response.status === 204 || response.status === 304) {
    res.end();
    return;
  }

  const body = Buffer.from(await response.arrayBuffer());
  res.setHeader('content-length', String(body.byteLength));
  res.end(body);
}
