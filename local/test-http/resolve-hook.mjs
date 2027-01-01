/* Module redirects for running the shipped suite against the local server:
   - `worker.js` imports go to the HTTP proxy, so requests travel over a real
     socket instead of calling worker.fetch in-process;
   - `node:sqlite` goes to the better-sqlite3 polyfill, because Node 16 has none.
   The proxy's own worker import carries `?miskreal` and is left alone. */
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node:sqlite') {
    return { url: new URL('./node-sqlite-polyfill.mjs', import.meta.url).href, shortCircuit: true };
  }

  if (/worker\.js(\?|$)/.test(specifier) && !specifier.includes('miskreal')) {
    return { url: new URL('./proxy-worker.mjs', import.meta.url).href, shortCircuit: true };
  }

  return nextResolve(specifier, context);
}
