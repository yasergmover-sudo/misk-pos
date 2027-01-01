// A6/A7 UI proof: drives the settings users section and the forced password change
// in real headless Chrome against the local dev server.
//
//   node tests/a6-ui.mjs [port] [cdpPort]
//
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.argv[2] || 8787);
const CDP = Number(process.argv[3] || 9222);
const BASE = `http://localhost:${PORT}`;
const OUT = '/workspace/misk-fix/docs/review/shots';
const DB_FILE = process.env.MISK_DB || '/tmp/misk-dev.sqlite';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 300) : ''}`);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve: r, reject: rj } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rj(new Error(JSON.stringify(msg.error))) : r(msg.result);
      } else if (msg.method) {
        events.push(msg);
        // the settings screen confirms deactivation with window.confirm
        if (msg.method === 'Page.javascriptDialogOpening') {
          ws.send(JSON.stringify({
            id: ++id,
            method: 'Page.handleJavaScriptDialog',
            params: { accept: true }
          }));
        }
      }
    };
    ws.onerror = (e) => reject(e);
    ws.onopen = () => resolve({
      events,
      send(method, params = {}) {
        const msgId = ++id;
        ws.send(JSON.stringify({ id: msgId, method, params }));
        return new Promise((r, rj) => {
          const timer = setTimeout(() => {
            pending.delete(msgId);
            rj(new Error(`cdp ${method} timed out`));
          }, 20000);
          pending.set(msgId, {
            resolve: (v) => { clearTimeout(timer); r(v); },
            reject: (e) => { clearTimeout(timer); rj(e); }
          });
        });
      },
      close: () => ws.close()
    });
  });
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  const login = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin' })
  });
  const token = ((login.headers.getSetCookie?.() || []).join(';').match(/misk_session=([a-f0-9]{64})/) || [])[1];
  if (!token) throw new Error('no session token from /api/login');

  const targets = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.setCookie', { name: 'misk_session', value: token, domain: 'localhost', path: '/' });

  async function setViewport(width, height) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 500
    });
  }

  async function evalJs(expression) {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  }

  function consoleErrors() {
    return cdp.events
      .filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
      .map(e => (e.params.args || []).map(a => a.value || a.description || '').join(' ').slice(0, 200));
  }

  async function shot(name) {
    process.stderr.write(`step: screenshot ${name}\n`);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const file = `${OUT}/${name}.png`;
    fs.writeFileSync(file, Buffer.from(s.data, 'base64'));
    return file;
  }

  /* ---------------------------------------------------------------- users section */
  await setViewport(1440, 900);
  cdp.events.length = 0;
  await cdp.send('Page.navigate', { url: `${BASE}/#/settings` });
  await wait(3000);

  const tabClicked = await evalJs(`(() => {
    const b = document.querySelector('[data-tab="security"]');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  check('the security tab exists', tabClicked);
  await wait(2000);

  const shape = JSON.parse(await evalJs(`(() => {
    const list = document.querySelector('[data-role="users-list"]');
    const form = document.getElementById('settings-add-user-form');
    return JSON.stringify({
      list: !!list,
      rows: list ? list.querySelectorAll('[data-user-id]').length : 0,
      form: !!form,
      formInputs: form ? [...form.querySelectorAll('input,select')].map(i => i.name || i.id) : [],
      addButtonForm: (() => {
        const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('إضافة مستخدم'));
        return b ? (b.getAttribute('form') || 'none') : 'no-button';
      })(),
      text: list ? list.innerText.replace(/\\s+/g, ' ').slice(0, 200) : ''
    });
  })()`));
  check('the users list renders', shape.list && shape.rows > 0, shape);
  check('the add-user form is in the DOM', shape.form, shape.formInputs);
  check('the add-user button does not point at a missing form',
    shape.addButtonForm === 'none' || shape.addButtonForm === 'settings-add-user-form', shape.addButtonForm);
  check('no console errors on the security tab', consoleErrors().length === 0, consoleErrors());

  /* add a user through the form */
  const added = await evalJs(`(() => {
    const form = document.getElementById('settings-add-user-form');
    if (!form) return 'no-form';
    const set = (el, v) => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set(form.querySelector('[name="username"]'), 'sara');
    set(form.querySelector('[name="password"]'), 'sara-pass-1');
    set(form.querySelector('[name="role"]'), 'cashier');
    form.requestSubmit ? form.requestSubmit() : form.submit();
    return 'submitted';
  })()`);
  check('the add-user form submitted', added === 'submitted', added);
  await wait(2500);

  const afterAdd = JSON.parse(await evalJs(`(() => {
    const list = document.querySelector('[data-role="users-list"]');
    const feedback = document.querySelector('[data-role="users-feedback"]');
    return JSON.stringify({
      hasSara: list ? list.innerText.includes('sara') : false,
      feedback: feedback ? feedback.innerText.trim() : '',
      rows: list ? list.querySelectorAll('[data-user-id]').length : 0,
      text: list ? list.innerText.replace(/\\s+/g, ' ').slice(0, 300) : ''
    });
  })()`));
  check('the new user appears in the list', afterAdd.hasSara, afterAdd);
  check('adding a user gave feedback', afterAdd.feedback.length > 0, afterAdd.feedback);
  check('no console errors after adding a user', consoleErrors().length === 0, consoleErrors());

  const settingsShot1440 = await shot('settings-users-1440');

  /* deactivate, then reactivate */
  async function clickUserAction(action) {
    return evalJs(`(() => {
      const list = document.querySelector('[data-role="users-list"]');
      if (!list) return 'no-list';
      const row = [...list.querySelectorAll('.settings-field')].find(el => el.innerText.includes('sara'));
      if (!row) return 'no-row';
      const b = row.querySelector('[data-action="${action}"]');
      if (!b) return 'no-button';
      if (b.disabled) return 'disabled';
      b.click();
      return 'clicked';
    })()`);
  }

  const off = await clickUserAction('user-active');
  check('the deactivate button was clickable', off === 'clicked', off);
  await wait(2000);
  const offState = JSON.parse(await evalJs(`(() => {
    const list = document.querySelector('[data-role="users-list"]');
    const row = [...list.querySelectorAll('.settings-field')].find(el => el.innerText.includes('sara'));
    return JSON.stringify({
      text: row ? row.innerText.replace(/\\s+/g, ' ') : '',
      badge: row ? !!row.querySelector('.badge') : false,
      next: row ? (row.querySelector('[data-action="user-active"]')?.textContent || '').trim() : ''
    });
  })()`));
  check('the inactive badge appears', offState.badge && offState.text.includes('غير نشط'), offState);
  check('the button flipped to activate', offState.next.includes('تفعيل'), offState.next);

  const back = await clickUserAction('user-active');
  check('the activate button was clickable', back === 'clicked', back);
  await wait(2000);
  const onState = JSON.parse(await evalJs(`(() => {
    const list = document.querySelector('[data-role="users-list"]');
    const row = [...list.querySelectorAll('.settings-field')].find(el => el.innerText.includes('sara'));
    return JSON.stringify({
      badge: row ? !!row.querySelector('.badge') : false,
      next: row ? (row.querySelector('[data-action="user-active"]')?.textContent || '').trim() : ''
    });
  })()`));
  check('reactivating clears the badge', !onState.badge && onState.next.includes('تعطيل'), onState);

  /* reset that user's password from the screen */
  const pwOpen = await clickUserAction('user-password');
  check('the password button opens its form', pwOpen === 'clicked', pwOpen);
  await wait(1200);
  const pwSaved = await evalJs(`(() => {
    const form = document.querySelector('[data-user-password-form]');
    if (!form) return 'no-form';
    const input = form.querySelector('[name="new_password"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'sara-reset-1');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.requestSubmit ? form.requestSubmit() : form.submit();
    return 'submitted';
  })()`);
  check('the password form submitted', pwSaved === 'submitted', pwSaved);
  await wait(2500);
  const pwFeedback = await evalJs(`(() => {
    const f = document.querySelector('[data-role="users-feedback"]');
    return f ? f.innerText.trim() : '';
  })()`);
  check('the password reset reported success', pwFeedback.length > 0, pwFeedback);

  /* the server really took it */
  const saraLogin = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'sara', password: 'sara-reset-1' })
  });
  const saraBody = await saraLogin.json().catch(() => ({}));
  check('the reset password works at the server', saraLogin.status === 200, { status: saraLogin.status, body: saraBody });
  check('a new account starts flagged', saraBody?.user?.must_change_password === 1, saraBody?.user);

  /* narrow screen */
  await setViewport(390, 844);
  await cdp.send('Page.navigate', { url: `${BASE}/#/settings` });
  await wait(2500);
  await evalJs(`(() => { const b = document.querySelector('[data-tab="security"]'); if (b) b.click(); return true; })()`);
  await wait(2000);
  const narrow = JSON.parse(await evalJs(`(() => {
    const list = document.querySelector('[data-role="users-list"]');
    return JSON.stringify({
      scrollW: document.documentElement.scrollWidth,
      viewW: window.innerWidth,
      rows: list ? list.querySelectorAll('[data-user-id]').length : 0
    });
  })()`));
  check('no horizontal overflow at 390px', narrow.scrollW <= narrow.viewW + 1, narrow);
  const settingsShot390 = await shot('settings-users-390');

  /* ---------------------------------------------------------------- forced change */
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.prepare("UPDATE users SET must_change_password = 1 WHERE username = 'admin'").run();
  db.close();

  await setViewport(1440, 900);
  cdp.events.length = 0;
  await cdp.send('Page.navigate', { url: `${BASE}/` });
  await wait(3500);
  const landed = await evalJs('location.pathname');
  check('a flagged account is sent to the change screen', landed === '/change-password.html', landed);
  const changeShot1440 = await shot('change-password-1440');

  const cpShape = JSON.parse(await evalJs(`(() => {
    const cur = document.getElementById('currentPassword');
    const curField = document.getElementById('currentPasswordField');
    return JSON.stringify({
      hasForm: !!document.getElementById('changePasswordForm'),
      currentVisible: !!(cur && curField && curField.offsetParent !== null),
      fields: ['newPassword', 'confirmPassword'].map(id => !!document.getElementById(id))
    });
  })()`));
  check('the change screen has the new-password fields', cpShape.hasForm && cpShape.fields.every(Boolean), cpShape);
  check('a manager is not asked for the old password', cpShape.currentVisible === false, cpShape);

  const mismatch = await evalJs(`(() => {
    const set = (id, v) => {
      const el = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('newPassword', 'brand-new-1');
    set('confirmPassword', 'brand-new-2');
    document.getElementById('changePasswordForm').requestSubmit();
    return 'submitted';
  })()`);
  check('the mismatched form submitted', mismatch === 'submitted', mismatch);
  await wait(1200);
  const mismatchData = JSON.parse(await evalJs(`(() => JSON.stringify({
    error: (document.getElementById('error') || {}).innerText || '',
    url: location.pathname
  }))()`));
  check('a confirmation mismatch is caught before the request', mismatchData.error.length > 0 && mismatchData.url === '/change-password.html', mismatchData);

  const done = await evalJs(`(() => {
    const set = (id, v) => {
      const el = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('newPassword', 'brand-new-1');
    set('confirmPassword', 'brand-new-1');
    document.getElementById('changePasswordForm').requestSubmit();
    return 'submitted';
  })()`);
  check('the change form submitted', done === 'submitted', done);
  await wait(4000);
  const afterChange = JSON.parse(await evalJs(`(() => JSON.stringify({
    url: location.pathname,
    shell: !!document.querySelector('#app [data-route]'),
    text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 120)
  }))()`));
  check('after the change the app opens', afterChange.url === '/' && afterChange.shell, afterChange);
  check('no console errors during the change flow', consoleErrors().length === 0, consoleErrors());

  const newLogin = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'brand-new-1' })
  });
  check('the new password works at the server', newLogin.status === 200, { status: newLogin.status });

  await setViewport(390, 844);
  await cdp.send('Page.navigate', { url: `${BASE}/change-password.html` });
  await wait(2000);
  const changeShot390 = await shot('change-password-390');

  const failed = results.filter(r => !r.ok);
  fs.writeFileSync('/workspace/misk-fix/docs/review/a6-ui.json', JSON.stringify({
    ran_at: new Date().toISOString(),
    results,
    screenshots: [settingsShot1440, settingsShot390, changeShot1440, changeShot390]
  }, null, 2));
  console.log(`\nA6/A7 UI: ${results.length - failed.length}/${results.length} checks passed`);
  console.log(failed.length ? 'RESULT: FAIL' : 'RESULT: PASS');
  cdp.close();
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error('a6 ui failed:', error.message);
  process.exit(1);
});
