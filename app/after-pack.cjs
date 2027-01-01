/* electron-builder hook, runs after the app folder is packed and before the
   installer is made.

   The local server's dependencies live in ../local/node_modules, and
   electron-builder's extraResources drops node_modules on the floor: the first
   build shipped resources/local without them, so the server died at start-up
   with "Cannot find module 'better-sqlite3'" and the window never opened.
   Copying here, after packing, is not subject to those filters. */
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function afterPack(context) {
  const src = path.join(__dirname, '..', 'local', 'node_modules');
  const dest = path.join(context.appOutDir, 'resources', 'local', 'node_modules');

  if (!fs.existsSync(src)) {
    throw new Error(`local/node_modules is missing (${src}); run npm install in local/ before packaging`);
  }

  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true, dereference: true });

  const needed = [
    path.join(dest, 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node'),
    path.join(dest, 'better-sqlite3', 'package.json'),
    path.join(dest, 'bindings', 'package.json'),
    path.join(dest, 'undici', 'package.json')
  ];
  const missing = needed.filter(file => !fs.existsSync(file));
  if (missing.length) {
    throw new Error(`the packaged server is missing files it needs:\n${missing.join('\n')}`);
  }

  console.log(`[after-pack] copied local/node_modules into ${dest}`);
};
