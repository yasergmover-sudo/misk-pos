/* caches.default emulation. The worker uses it for /img/ responses keyed by the
   immutable ?v= revision, so a small in-memory LRU is enough and behaves the same. */
export function createCache(limit = 128) {
  const store = new Map();
  const keyOf = request => (typeof request === 'string' ? request : request.url);

  function trim() {
    while (store.size > limit) store.delete(store.keys().next().value);
  }

  return {
    async match(request) {
      const hit = store.get(keyOf(request));
      if (!hit) return undefined;
      store.delete(keyOf(request));
      store.set(keyOf(request), hit);
      return new Response(hit.body, { status: hit.status, headers: hit.headers });
    },

    async put(request, response) {
      const body = Buffer.from(await response.arrayBuffer());
      store.set(keyOf(request), { status: response.status, headers: [...response.headers], body });
      trim();
    },

    async delete(request) {
      return store.delete(keyOf(request));
    }
  };
}
