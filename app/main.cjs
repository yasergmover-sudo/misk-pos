/* Electron shell: owns the local server, then the window.
   Same file for the modern shell and the Windows 7 shell (Electron 22). */
const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');

/* Two layouts: electron-builder (the server folders beside app/) and the
   portable folder (everything inside resources/app). */
const ROOT = fs.existsSync(path.join(__dirname, 'public'))
  ? __dirname
  : path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'local', 'server.mjs');

/* The log lives in the same per-user folder as the database (%LOCALAPPDATA%\Misk
   on Windows), so the two are found together when something goes wrong. */
function logPath() {
  if (process.env.MISK_DATA_DIR) return path.join(process.env.MISK_DATA_DIR, 'server.log');
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Misk', 'server.log');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Misk', 'server.log');
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'misk', 'server.log');
}

const LOG = logPath();
let tail = [];

function log(line) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); } catch (error) { /* a log that cannot be written must not stop the app */ }
}

function openLog() {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, `${LOG}.1`);
    fs.appendFileSync(LOG, `\n===== Misk ${app.getVersion()} starting ${new Date().toISOString()} =====\n`);
    log(`electron ${process.versions.electron} | node ${process.versions.node} | ${process.platform} ${process.arch}`);
    log(`root   ${ROOT}`);
    log(`server ${SERVER}`);
    log(`exe    ${process.execPath}`);
  } catch (error) { /* ignore */ }
}

/* Keep the last lines of what the server said, so the dialog can show them. */
function note(chunk) {
  const text = chunk.toString();
  log(text.replace(/\s+$/, ''));
  for (const line of text.split(/\r?\n/)) if (line.trim()) tail.push(line);
  if (tail.length > 40) tail = tail.slice(-40);
}

function lastWords() {
  return tail.slice(-12).join('\n');
}

let serverProcess = null;
let quitting = false;

function startServer() {
  return new Promise((resolve, reject) => {
    openLog();

    try {
      serverProcess = spawn(process.execPath, [SERVER, '--port', '0'], {
        cwd: ROOT,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MISK_PARENT_WATCH: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (error) {
      log(`spawn failed: ${error.message}`);
      reject(new Error(`the local server could not be started: ${error.message}`));
      return;
    }

    let out = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      log('no port reported within 20s');
      reject(new Error('the local server did not report a port in 20 seconds'));
    }, 20000);

    serverProcess.stdout.on('data', chunk => {
      note(chunk);
      out += chunk.toString();
      const match = out.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });

    serverProcess.stderr.on('data', chunk => {
      note(chunk);
      try { process.stderr.write(chunk); } catch (error) { /* no console in a packaged app */ }
    });

    serverProcess.on('error', error => {
      log(`spawn error: ${error.message}`);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`the local server could not be started: ${error.message}`));
    });

    serverProcess.on('exit', (code, signal) => {
      serverProcess = null;
      log(`server exited code=${code} signal=${signal}`);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const detail = lastWords();
        reject(new Error(`the local server stopped before it was ready (exit ${code})${detail ? `\n\n${detail}` : ''}`));
      } else if (!quitting) {
        dialog.showErrorBox('مسك', `توقف السيرفر الداخلي. البرنامج هيتقفل.\n\nملف السجل:\n${LOG}`);
        app.quit();
      }
    });
  });
}

function waitForServer(port, tries = 100) {
  return new Promise((resolve, reject) => {
    const attempt = left => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 500 }, res => {
        res.resume();
        resolve();
      });
      req.on('error', () => (left <= 0 ? reject(new Error('server did not answer')) : setTimeout(() => attempt(left - 1), 100)));
      req.on('timeout', () => { req.destroy(); });
    };
    attempt(tries);
  });
}

function stopServer() {
  if (!serverProcess) return;
  const child = serverProcess;
  serverProcess = null;
  try { child.kill(); } catch (error) { /* already gone */ }
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; log('quitting'); stopServer(); });
process.on('exit', stopServer);

app.whenReady().then(async () => {
  try {
    const port = await startServer();
    log(`server ready on port ${port}`);
    await waitForServer(port);
    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      show: false,
      backgroundColor: '#F4F1EA',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    win.once('ready-to-show', () => win.show());
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    await win.loadURL(`http://127.0.0.1:${port}/`);
    log(`window loaded http://127.0.0.1:${port}/`);
  } catch (error) {
    log(`start failed: ${error.message}`);
    dialog.showErrorBox('مسك', `البرنامج ماقدرش يبدأ.\n\n${error.message}\n\nملف السجل:\n${LOG}`);
    app.quit();
  }
});
