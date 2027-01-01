/* Node 16 preload (--require): the Fetch API and WebCrypto globals the worker
   and the test files use. Runs before the test module on every Node version. */
const undici = require('undici');

/* keep-alive sockets must not hold the process open for seconds after a test ends */
undici.setGlobalDispatcher(new undici.Agent({ keepAliveTimeout: 50, keepAliveMaxTimeout: 50, connections: 8 }));
const { webcrypto } = require('crypto');

if (typeof globalThis.fetch !== 'function') {
  for (const name of ['fetch', 'Request', 'Response', 'Headers', 'FormData', 'Blob', 'File']) {
    if (globalThis[name] === undefined && undici[name] !== undefined) globalThis[name] = undici[name];
  }
}

if (!globalThis.crypto || typeof globalThis.crypto.subtle !== 'object') {
  globalThis.crypto = webcrypto;
}

if (typeof globalThis.btoa !== 'function') {
  globalThis.btoa = value => Buffer.from(String(value), 'binary').toString('base64');
}

if (typeof globalThis.atob !== 'function') {
  globalThis.atob = value => Buffer.from(String(value), 'base64').toString('binary');
}
