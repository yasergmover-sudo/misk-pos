/* Node 16 compatibility.

   The Windows 7 build runs inside Electron 22.3.27, which ships Node 16.17.1.
   Node 16 has no global fetch/Request/Response/Headers and no global crypto, so
   the worker's runtime needs them supplied before it is imported. undici 5 and
   crypto.webcrypto are the same implementations Node later made global. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function installGlobals() {
  const installed = [];

  if (typeof globalThis.fetch !== 'function' || typeof globalThis.Response !== 'function') {
    const undici = require('undici');
    for (const name of ['fetch', 'Request', 'Response', 'Headers', 'FormData', 'Blob', 'File']) {
      if (globalThis[name] === undefined && undici[name] !== undefined) {
        globalThis[name] = undici[name];
        installed.push(name);
      }
    }
  }

  if (!globalThis.crypto || typeof globalThis.crypto.subtle?.deriveBits !== 'function') {
    const { webcrypto } = require('crypto');
    globalThis.crypto = webcrypto;
    installed.push('crypto');
  }

  if (typeof globalThis.btoa !== 'function') {
    globalThis.btoa = value => Buffer.from(String(value), 'binary').toString('base64');
    installed.push('btoa');
  }

  if (typeof globalThis.atob !== 'function') {
    globalThis.atob = value => Buffer.from(String(value), 'base64').toString('binary');
    installed.push('atob');
  }

  return installed;
}
