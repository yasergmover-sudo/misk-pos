# Misk — desktop shell

The web app (Cloudflare Worker + D1) runs unchanged on the shop's own machine.
`server/worker.js` is the same file that is deployed; nothing in `public/` changed.

## What is here

| Path | What it is |
| --- | --- |
| `app/main.cjs` | Electron main process. Spawns the local server with `ELECTRON_RUN_AS_NODE=1`, reads the port from its stdout line `listening on http://127.0.0.1:<port>`, waits for it to answer, then opens the window. Kills the child on quit, and the child also exits on its own when the shell dies (stdin pipe watch). |
| `app/package.json` | electron-builder config. `files` packs only `main.cjs`; `extraResources` carries `public/`, `server/`, `schema.sql` and `local/` (with its `node_modules`) next to `app.asar`, which is where `main.cjs` looks for them. |
| `local/server.mjs` | The local server: `node:http` on `127.0.0.1`, the worker's `fetch` on every request. Flags: `--port`, `--data-dir`, `--db`, `--no-migrate`, `--no-bootstrap`. |
| `local/d1.mjs` | D1 binding emulation over better-sqlite3. The only file that touches the driver. |
| `local/assets.mjs` | `env.ASSETS`: serves `public/` with the SPA fallback the Cloudflare config uses. |
| `local/cache.mjs` | `caches.default` emulation (product images under `/img/`). |
| `local/migrate.mjs` | Migration runner. Fresh database = `schema.sql` then every migration in order, recorded in `schema_migrations`; skips `002` (it rebuilds `stock_movements` into an older shape — see the note at the top of the file). |
| `local/bootstrap.mjs` | Safety net that creates a manager account if the database somehow has none. On the current tree `schema.sql` already inserts it, so this does not fire. |
| `local/bridge.mjs` | node:http ⇄ Fetch API conversion, including `cf-connecting-ip` for the login throttle. |
| `local/runtime.mjs` | Node 16 shims (fetch/Request/Response/Headers, WebCrypto, btoa/atob) — Electron 22 ships Node 16.17.1. |
| `local/test-http/` | Runs the shipped `tests/` suite against the local server over a real socket. `node local/test-http/run-suite.mjs`. |
| `.github/workflows/build-windows.yml` | Two `windows-latest` jobs, one per shell. Artifacts only, no release step. |

## Dependencies, per build

| Build | Electron | better-sqlite3 | Prebuilt binary |
| --- | --- | --- | --- |
| Windows 7 | 22.3.27 (ABI 110) | 8.5.2 | `better-sqlite3-v8.5.2-electron-v110-win32-x64.tar.gz` |
| Windows 10/11 | 33.4.11 (ABI 130) | 11.10.0 | `better-sqlite3-v11.10.0-electron-v130-win32-x64.tar.gz` |

`local/package.json` pins `better-sqlite3` 8.5.2 and `undici` 5.28.4. The modern job
overrides better-sqlite3 to 11.10.0 on the runner — the shim needs no change, because
`local/d1.mjs` is the only consumer and both versions expose the same API.

Electron 22.3.27 is the last line that supports Windows 7; it needs the SHA-2 update
(KB4474419) on a stock Windows 7 SP1. `better-sqlite3`'s prebuilt imports only
`KERNEL32.dll` — the C runtime is statically linked, so no VC++ redistributable is needed.

## Running it by hand

```
cd local && npm install
node server.mjs --data-dir /tmp/misk-data      # http://127.0.0.1:7317
cd ../app && npm install && npx electron .     # the shell, against the same tree
```

The database lives in the per-user data directory (`%LOCALAPPDATA%\Misk` on Windows),
never next to the executable, so an upgrade cannot touch it.
