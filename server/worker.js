/* worker.js */

const SESSION_COOKIE = "misk_session";
const SESSION_MAX_AGE = 2592000;
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEY_LENGTH = 64;
const EGYPT_TIME_ZONE = "Africa/Cairo";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

const CAIRO_TZ = "Africa/Cairo";

function n(value, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
}

function positive(value) {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : null;
}

function cairoParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CAIRO_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const result = {};

  for (const part of parts) {
    if (part.type !== "literal") result[part.type] = part.value;
  }

  return result;
}

function cairoDate(date = new Date()) {
  const p = cairoParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

function cairoMonth(date = new Date()) {
  return cairoDate(date).slice(0, 7);
}

function validMonth(value) {
  return typeof value === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function shiftIsoDate(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));

  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")
  ].join("-");
}

function monthDays(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

/*
 * يحوّل منتصف الليل في القاهرة إلى UTC.
 * يبدأ بتقدير UTC ثم يصحح الفرق الفعلي الذي تعرضه Intl،
 * وبالتالي لا يفترض أن القاهرة ثابتة على UTC+2.
 */
function cairoMidnightUtc(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  let guess = target;

  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: CAIRO_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(guess));

    const p = {};

    for (const part of parts) {
      if (part.type !== "literal") p[part.type] = part.value;
    }

    const represented = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second)
    );

    const correction = target - represented;
    guess += correction;

    if (correction === 0) break;
  }

  return new Date(guess).toISOString();
}

function cairoRange(fromDate, untilDateExclusive) {
  return {
    from: cairoMidnightUtc(fromDate),
    until: cairoMidnightUtc(untilDateExclusive)
  };
}

function dateRangeForMonth(month) {
  const fromDate = `${month}-01`;
  const untilDate = `${shiftIsoDate(fromDate, monthDays(month))}`;

  return cairoRange(fromDate, untilDate);
}

function dateRangeForToday() {
  const today = cairoDate();
  return cairoRange(today, shiftIsoDate(today, 1));
}

function dateRangeForLastDays(count) {
  const today = cairoDate();
  const from = shiftIsoDate(today, -(count - 1));

  return {
    fromDate: from,
    today,
    ...cairoRange(from, shiftIsoDate(today, 1))
  };
}

function rows(result) {
  return result?.results || [];
}

function sumBy(items, key) {
  return items.reduce((total, item) => total + n(item[key]), 0);
}

function makeDayList(from, today) {
  const result = [];
  let current = from;

  while (current <= today) {
    result.push(current);
    current = shiftIsoDate(current, 1);
  }

  return result;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...extraHeaders
    }
  });
}

function errorResponse(error, status) {
  return json({ error }, status);
}

function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");

    if (separator === -1) continue;

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === name) {
      return value;
    }
  }

  return null;
}

function randomHex(byteLength) {
  const bytes = crypto.getRandomValues(
    new Uint8Array(byteLength)
  );

  return Array.from(bytes, byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

/* سجل الأخطاء: بيكتب الصف ويرجّع رقم الخطأ. لو الكتابة نفسها فشلت
   (قاعدة مقفولة مثلًا) بنطبع في الـconsole ومش بنرمي — التسجيل
   ما ينفعش يبقى سبب فشل تاني. */
async function logError(env, error, context = {}) {
  const id = randomHex(8);
  const message = String(error?.message || error || "unknown_error").slice(0, 2000);
  const stack = String(error?.stack || "").slice(0, 4000);

  console.error(
    `[misk] error ${id} ${context.method || ""} ${context.path || ""}: ${message}`,
    stack
  );

  try {
    await env.DB.prepare(`
      INSERT INTO error_log (id, created_at, level, message, stack, method, path, user_id, context)
      VALUES (?, ?, 'error', ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      new Date().toISOString(),
      message,
      stack,
      context.method || null,
      context.path || null,
      context.userId ?? null,
      context.context ? JSON.stringify(context.context).slice(0, 2000) : null
    ).run();
  } catch (logFailure) {
    console.error(`[misk] error ${id} could not be written to error_log`, String(logFailure));
  }

  return id;
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function constantTimeEqual(a, b) {
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);

  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index++) {
    difference |=
      (left[index % (left.length || 1)] || 0) ^
      (right[index % (right.length || 1)] || 0);
  }

  return difference === 0;
}

async function verifyPassword(password, encodedHash) {
  if (
    typeof password !== "string" ||
    typeof encodedHash !== "string"
  ) {
    return false;
  }

  const parts = encodedHash.split("$");

  if (parts.length !== 4 || parts[0] !== "pbkdf2") {
    return false;
  }

  const iterations = Number(parts[1]);

  if (
    !Number.isInteger(iterations) ||
    iterations !== PBKDF2_ITERATIONS
  ) {
    return false;
  }

  let salt;
  let expectedHash;

  try {
    salt = base64ToBytes(parts[2]);
    expectedHash = base64ToBytes(parts[3]);
  } catch {
    return false;
  }

  if (
    salt.length < 8 ||
    expectedHash.length !== PBKDF2_KEY_LENGTH
  ) {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256"
    },
    keyMaterial,
    PBKDF2_KEY_LENGTH * 8
  );

  return constantTimeEqual(
    new Uint8Array(derivedBits),
    expectedHash
  );
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256"
    },
    keyMaterial,
    PBKDF2_KEY_LENGTH * 8
  );

  const toBase64 = (bytes) => {
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  };

  return `pbkdf2$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(derivedBits))}`;
}

async function listRoles(env) {
  const rolesResult = await env.DB.prepare(`
    SELECT
      r.id,
      r.name,
      r.is_system,
      COUNT(ur.user_id) AS users_count
    FROM roles r
    LEFT JOIN user_roles ur ON ur.role_id = r.id
    GROUP BY r.id
    ORDER BY
      CASE WHEN r.name = 'manager' THEN 0
           WHEN r.name = 'cashier' THEN 1
           ELSE 2 END,
      r.name COLLATE NOCASE
  `).all();

  const permissionNames = [
    'sales',
    'returns',
    'line_price',
    'line_discount',
    'blends.manage',
    'stock',
    'stock_cost',
    'suppliers',
    'customers',
    'expenses',
    'reports',
    'users',
    'settings'
  ];

  const roles = [];

  for (const role of rolesResult.results || []) {
    const grantsResult = await env.DB.prepare(`
      SELECT permission, allowed
      FROM role_grants
      WHERE role_id = ?
    `).bind(role.id).all();

    const grants = new Map(
      (grantsResult.results || []).map(row => [
        row.permission,
        Number(row.allowed) === 1
      ])
    );

    roles.push({
      ...role,
      is_system: Number(role.is_system),
      users_count: Number(role.users_count),
      permissions: permissionNames.map(permission => ({
        permission,
        allowed: grants.get(permission) === true
      }))
    });
  }

  return json({ roles });
}

async function createRole(request, env, currentUser) {
  if (currentUser.role !== 'manager') {
    return errorResponse('forbidden', 403);
  }

  const body = await readJson(request);

  if (!body || typeof body !== 'object') {
    return errorResponse('invalid_request', 400);
  }

  const name = typeof body.name === 'string'
    ? body.name.trim()
    : '';

  if (!name || name.length > 40) {
    return errorResponse('invalid_role_name', 400);
  }

  if (
    !body.permissions ||
    typeof body.permissions !== 'object' ||
    Array.isArray(body.permissions)
  ) {
    return errorResponse('invalid_permissions', 400);
  }

  const permissionNames = [
    'sales',
    'returns',
    'line_price',
    'line_discount',
    'blends.manage',
    'stock',
    'stock_cost',
    'suppliers',
    'customers',
    'expenses',
    'reports',
    'users',
    'settings'
  ];

  for (const key of Object.keys(body.permissions)) {
    if (
      !permissionNames.includes(key) ||
      typeof body.permissions[key] !== 'boolean'
    ) {
      return errorResponse('invalid_permissions', 400);
    }
  }

  const statements = [
    env.DB.prepare(`
      INSERT INTO roles (name)
      VALUES (?)
    `).bind(name)
  ];

  for (const permission of permissionNames) {
    statements.push(
      env.DB.prepare(`
        INSERT OR IGNORE INTO role_grants (
          role_id, permission, allowed
        )
        SELECT id, ?, ?
        FROM roles
        WHERE name = ?
      `).bind(
        permission,
        body.permissions[permission] === true ? 1 : 0,
        name
      )
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    const existing = await env.DB.prepare(`
      SELECT id FROM roles WHERE name = ? LIMIT 1
    `).bind(name).first();

    if (existing) {
      return errorResponse('role_name_taken', 409);
    }

    throw error;
  }

  const role = await env.DB.prepare(`
    SELECT id, name, is_system
    FROM roles
    WHERE name = ?
  `).bind(name).first();

  return json({
    ok: true,
    role: {
      ...role,
      is_system: Number(role.is_system)
    }
  }, 201);
}

async function updateRole(request, env, id, currentUser) {
  if (currentUser.role !== 'manager') {
    return errorResponse('forbidden', 403);
  }

  if (!/^\d+$/.test(String(id))) {
    return errorResponse('not_found', 404);
  }

  const roleId = Number(id);
  const body = await readJson(request);

  if (!body || typeof body !== 'object') {
    return errorResponse('invalid_request', 400);
  }

  const name = typeof body.name === 'string'
    ? body.name.trim()
    : '';

  if (!name || name.length > 40) {
    return errorResponse('invalid_role_name', 400);
  }

  if (
    !body.permissions ||
    typeof body.permissions !== 'object' ||
    Array.isArray(body.permissions)
  ) {
    return errorResponse('invalid_permissions', 400);
  }

  const permissionNames = [
    'sales',
    'returns',
    'line_price',
    'line_discount',
    'blends.manage',
    'stock',
    'stock_cost',
    'suppliers',
    'customers',
    'expenses',
    'reports',
    'users',
    'settings'
  ];

  for (const key of Object.keys(body.permissions)) {
    if (
      !permissionNames.includes(key) ||
      typeof body.permissions[key] !== 'boolean'
    ) {
      return errorResponse('invalid_permissions', 400);
    }
  }

  const existing = await env.DB.prepare(`
    SELECT id, name, is_system
    FROM roles
    WHERE id = ?
    LIMIT 1
  `).bind(roleId).first();

  if (!existing) {
    return errorResponse('not_found', 404);
  }

  if (existing.is_system === 1 || existing.name === 'manager') {
    return errorResponse('system_role', 400);
  }

  const statements = [
    env.DB.prepare(`
      UPDATE roles
      SET name = ?, updated_at = datetime('now')
      WHERE id = ?
    `).bind(name, roleId)
  ];

  for (const permission of permissionNames) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO role_grants (role_id, permission, allowed)
        VALUES (?, ?, ?)
        ON CONFLICT(role_id, permission)
        DO UPDATE SET allowed = excluded.allowed
      `).bind(
        roleId,
        permission,
        body.permissions[permission] === true ? 1 : 0
      )
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    const duplicate = await env.DB.prepare(`
      SELECT id
      FROM roles
      WHERE name = ? AND id != ?
      LIMIT 1
    `).bind(name, roleId).first();

    if (duplicate) {
      return errorResponse('role_name_taken', 409);
    }

    throw error;
  }

  return json({ ok: true });
}

async function deleteRole(env, id, currentUser) {
  if (currentUser.role !== 'manager') {
    return errorResponse('forbidden', 403);
  }

  if (!/^\d+$/.test(String(id))) {
    return errorResponse('not_found', 404);
  }

  const roleId = Number(id);

  const role = await env.DB.prepare(`
    SELECT id, name, is_system
    FROM roles
    WHERE id = ?
    LIMIT 1
  `).bind(roleId).first();

  if (!role) {
    return errorResponse('not_found', 404);
  }

  if (role.name === 'manager') {
    return errorResponse('last_manager', 409);
  }

  if (Number(role.is_system) === 1) {
    return errorResponse('system_role', 409);
  }

  const usersResult = await env.DB.prepare(`
    SELECT COUNT(*) AS total
    FROM user_roles
    WHERE role_id = ?
  `).bind(roleId).first();

  if (Number(usersResult.total) > 0) {
    return errorResponse('role_in_use', 409);
  }

  await env.DB.batch([
    env.DB.prepare(`
      DELETE FROM role_grants WHERE role_id = ?
    `).bind(roleId),
    env.DB.prepare(`
      DELETE FROM roles WHERE id = ?
    `).bind(roleId)
  ]);

  return json({ ok: true });
}

async function changeUserRole(request, env, id, currentUser) {
  if (currentUser.role !== 'manager') {
    return errorResponse('forbidden', 403);
  }

  if (!/^\d+$/.test(String(id))) {
    return errorResponse('not_found', 404);
  }

  const userId = Number(id);
  const body = await readJson(request);

  if (!body) {
    return errorResponse('invalid_request', 400);
  }

  const roleId = Number(body.role_id);

  if (!Number.isInteger(roleId) || roleId <= 0) {
    return errorResponse('invalid_role', 400);
  }

  const user = await env.DB.prepare(`
    SELECT
      u.id,
      u.username,
      u.role AS legacy_role,
      u.active,
      r.name AS current_role
    FROM users u
    LEFT JOIN user_roles ur ON ur.user_id = u.id
    LEFT JOIN roles r ON r.id = ur.role_id
    WHERE u.id = ?
    LIMIT 1
  `).bind(userId).first();

  if (!user) {
    return errorResponse('not_found', 404);
  }

  const targetRole = await env.DB.prepare(`
    SELECT id, name
    FROM roles
    WHERE id = ?
    LIMIT 1
  `).bind(roleId).first();

  if (!targetRole) {
    return errorResponse('invalid_role', 400);
  }

  if (
    user.current_role === 'manager' &&
    targetRole.name !== 'manager' &&
    Number(user.active) === 1
  ) {
    const managers = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM users u
      JOIN user_roles ur ON ur.user_id = u.id
      JOIN roles r ON r.id = ur.role_id
      WHERE r.name = 'manager'
        AND u.active = 1
        AND u.id != ?
    `).bind(userId).first();

    if (Number(managers.total) === 0) {
      return errorResponse('last_manager', 409);
    }
  }

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE user_roles
      SET role_id = ?, assigned_at = datetime('now')
      WHERE user_id = ?
    `).bind(roleId, userId),
    env.DB.prepare(`
      UPDATE users
      SET role = ?
      WHERE id = ?
    `).bind(
      targetRole.name === 'manager' ? 'manager' : 'cashier',
      userId
    )
  ]);

  await writeAudit(env, currentUser, {
    action: 'user.role',
    entity: 'user',
    entityId: userId,
    details: {
      username: user.username,
      from: user.current_role ?? null,
      to: targetRole.name
    }
  });

  return json({
    ok: true,
    user: {
      id: userId,
      username: user.username,
      role: targetRole.name,
      role_id: roleId
    }
  });
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return String(text);
  }
}

/* ===== نسخة احتياطية كاملة: كل جداول بيانات المحل ===== */
/* الترتيب: الأبناء قبل الآباء عند الحذف، والعكس عند الإدخال */
const BACKUP_DELETE_ORDER = [
  /* sale_cancellations قبل sales: عنده FOREIGN KEY على sales(id) من غير
     ON DELETE، فلو sales اتمسح الأول الاسترجاع بيرجع 500 ويفضل واقف. */
  'sale_items', 'sale_cancellations', 'refunds', 'return_items', 'returns', 'purchases_items_placeholder',
  'purchase_items', 'purchases', 'supplier_payments', 'customer_payments',
  'stock_operation_requests', 'stock_movements', 'drawer_movements', 'approvals',
  'sales', 'shifts', 'expenses', 'product_images', 'products', 'categories',
  'customer_blends', 'customers', 'suppliers', 'notifications', 'audit_log',
  'role_permissions', 'role_grants', 'user_roles', 'users', 'roles',
  'expense_categories', 'settings',
  /* اللوجو والاسم اللي صاحب المحل رافعهوم بنفسه — استرجاع على قاعدة جديدة
     من غيرهم بيرجّع البرنامج لعلامة مش بتاعته. */
  'branding'
];

const BACKUP_TABLES = BACKUP_DELETE_ORDER.filter(name => name !== 'purchases_items_placeholder');

/* سجل المراجعة بره نطاق الاسترجاع: الاسترجاع بيمسح ويكتب الجداول اللي في
   القائمة، ولو audit_log كان فيها كان الاسترجاع بيمسح سجل نفسه. الاسترجاع
   بيتسجل في السجل بعد ما يخلص، والسجل بيفضل زي ما هو. */
const RESTORE_EXCLUDED_TABLES = new Set(['audit_log']);

/* الجداول اللي الاسترجاع بيمسحها ويكتبها فعلاً — ودي بالظبط اللي لازم تكون
   في نسخة الأمان قبل الاسترجاع. أي جدول هنا ونسيانه في النسخة = ضياع بيانات
   مش راجع. */
const RESTORE_TABLES = BACKUP_TABLES.filter(name => !RESTORE_EXCLUDED_TABLES.has(name));

const BACKUP_SECRET_COLUMNS = { users: ['password_hash', 'must_change_password'] };

/* جداول بتتمسح في الاسترجاع ومابتترجعش. مفاتيح منع التكرار: بعد الاسترجاع
   الفاتورة اللي المفتاح بيشاور عليها مش موجودة، فلو المفتاح فضل بيرد
   «الفاتورة دي اتسجلت» على فاتورة مش في القاعدة، الكاشير بياخد رد نجاح
   والدرج ماخدش فلوس. */
const RESTORE_CLEAR_TABLES = ['sale_requests'];

/* سقف بيانات الاسترجاع. مقاس فعلياً: ٢٠ ألف فاتورة = ٥١ شريحة + ٣١ حذف =
   ~٨٢ بيان. السقف ده بيسيب مساحة ٦ أضعاف، ولو نسخة عدّته بنرفض قبل ما
   نبدأ بدل ما نبدأ استرجاع ويفشل في النص. */
const MAX_RESTORE_STATEMENTS = 500;

/* أعمدة BLOB في JSON بتتحول لكائن أرقام وترجع تلف — فبتتخزن base64 */
const BACKUP_BLOB_COLUMNS = { product_images: ['bytes'], branding: ['bytes'] };
const BLOB_MARK = '$b64';

/* حجم الشريحة الواحدة من النسخة. حد D1 للصف الواحد ٢ ميجا (الحد الرسمي:
   Maximum string, BLOB or table row size = 2,000,000 bytes)، فبنسيب مساحة
   أمان كبيرة ونقصّ عند ٤٠٠ كيلو. */
const SNAPSHOT_CHUNK_BYTES = 400000;

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes) {
  let out = '';
  let i = 0;

  for (; i + 2 < bytes.length; i += 3) {
    const value = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64_ALPHABET[(value >> 18) & 63]
      + B64_ALPHABET[(value >> 12) & 63]
      + B64_ALPHABET[(value >> 6) & 63]
      + B64_ALPHABET[value & 63];
  }

  const left = bytes.length - i;

  if (left === 1) {
    const value = bytes[i] << 16;
    out += B64_ALPHABET[(value >> 18) & 63] + B64_ALPHABET[(value >> 12) & 63] + '==';
  } else if (left === 2) {
    const value = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64_ALPHABET[(value >> 18) & 63]
      + B64_ALPHABET[(value >> 12) & 63]
      + B64_ALPHABET[(value >> 6) & 63]
      + '=';
  }

  return out;
}

/* اسم عمود جاي من ملف بره البرنامج — بيتفلتر قبل ما يدخل في أي SQL */
const SQL_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isSafeColumnName(name) {
  return typeof name === 'string' && SQL_IDENTIFIER_RE.test(name);
}

/* أي إعداد اسمه فيه واحد من دول مش بيتصدّر ومش بيتمسح في الاسترجاع */
const BACKUP_SECRET_KEY_RE = /password|hash|secret|token|key/i;

function isSecretSettingKey(key) {
  return BACKUP_SECRET_KEY_RE.test(String(key || ''));
}

function cleanBackupRow(table, row) {
  const skip = BACKUP_SECRET_COLUMNS[table] || [];
  const out = {};

  if (table === 'settings' && isSecretSettingKey(row && row.key)) return null;

  for (const [key, value] of Object.entries(row || {})) {
    if (!skip.includes(key)) out[key] = value;
  }

  return out;
}

/* صف جاهز للتحويل لـJSON: الأسرار بره، والـBLOB بقى base64 */
function encodeBackupRow(table, row) {
  const clean = cleanBackupRow(table, row);

  if (!clean) return null;

  for (const column of BACKUP_BLOB_COLUMNS[table] || []) {
    const value = clean[column];

    if (value == null) {
      clean[column] = null;
    } else if (value instanceof Uint8Array) {
      clean[column] = { [BLOB_MARK]: bytesToBase64(value) };
    } else if (value instanceof ArrayBuffer) {
      clean[column] = { [BLOB_MARK]: bytesToBase64(new Uint8Array(value)) };
    } else if (typeof value === 'string') {
      /* سايق قديم كان بيحفظ البايتات كنص — بنحولها زي ما هي */
      const bytes = new Uint8Array(value.length);
      for (let i = 0; i < value.length; i += 1) bytes[i] = value.charCodeAt(i) & 255;
      clean[column] = { [BLOB_MARK]: bytesToBase64(bytes) };
    }
  }

  return clean;
}

/* القيمة الراجعة للـSQL: BLOB بيترجع بايتات، وأي حاجة تانية زي ما هي */
function decodeBackupValue(column, value, blobColumns) {
  if (!blobColumns.includes(column)) return value;
  if (value == null) return null;

  if (typeof value === 'object' && value !== null && typeof value[BLOB_MARK] === 'string') {
    return base64ToBytes(value[BLOB_MARK]);
  }

  if (typeof value === 'string') return base64ToBytes(value);

  return value;
}

async function exportBackup(env, currentUser) {
  const tables = {};

  for (const table of BACKUP_TABLES) {
    const result = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    tables[table] = rows(result)
      .map(row => encodeBackupRow(table, row))
      .filter(row => row !== null);
  }

  await writeAudit(env, currentUser, {
    action: 'backup.export',
    entity: 'backup',
    details: {
      tables: Object.keys(tables).length,
      rows: Object.values(tables).reduce((sum, list) => sum + list.length, 0)
    }
  });

  return json({
    ok: true,
    format: 'misk-backup',
    version: 2,
    at: new Date().toISOString(),
    tables
  });
}

/* ===== نسخة الأمان: دامب كامل لكل جدول قبل أي استرجاع ===== */

/* تقسيم صفوف جدول لشرائح JSON. الشريحة الواحدة بتتحفظ في صف واحد، فحجمها
   لازم يفضل تحت حد D1 للصف (٢ ميجا) بمساحة أمان. */
function chunkRows(list, limit = SNAPSHOT_CHUNK_BYTES) {
  const chunks = [];
  let buffer = [];
  let size = 2;

  const flush = () => {
    if (!buffer.length) return;
    chunks.push(buffer);
    buffer = [];
    size = 2;
  };

  for (const row of list) {
    const text = JSON.stringify(row);

    /* صف لوحده أكبر من الشريحة — بيتحفظ لوحده بدل ما يتقسم */
    if (text.length + 2 > limit) {
      flush();
      chunks.push([row]);
      continue;
    }

    if (size + text.length + 1 > limit) flush();

    buffer.push(row);
    size += text.length + 1;
  }

  flush();

  return chunks;
}

/* بتكتب نسخة الأمان وبترجع الـmanifest. أي فشل هنا بيرجع للكولر —
   الاسترجاع مابيبدأش من غير نسخة أمان كاملة. */
async function writeSafetySnapshot(env, currentUser, snapshotId, at) {
  const manifest = {
    format: 'misk-snapshot',
    version: 1,
    chunked: true,
    at,
    tables: {},
    missing: [],
    rows: 0,
    bytes: 0,
    chunks: 0
  };

  const statements = [];
  let seq = 0;

  for (const table of RESTORE_TABLES) {
    let list;

    try {
      const result = await env.DB.prepare(`SELECT * FROM ${table}`).all();
      list = rows(result)
        .map(row => encodeBackupRow(table, row))
        .filter(row => row !== null);
    } catch (error) {
      /* جدول مش موجود في القاعدة دي — بيتسجل في النسخة، مش بيتبلع */
      manifest.missing.push(table);
      manifest.tables[table] = 0;
      continue;
    }

    manifest.tables[table] = list.length;
    manifest.rows += list.length;

    for (const chunk of chunkRows(list)) {
      const payload = JSON.stringify(chunk);
      manifest.bytes += payload.length;
      statements.push(
        env.DB.prepare(`
          INSERT INTO backup_snapshot_chunks (snapshot_id, seq, table_name, payload)
          VALUES (?, ?, ?, ?)
        `).bind(snapshotId, seq, table, payload)
      );
      seq += 1;
    }
  }

  manifest.chunks = seq;

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO backup_snapshots (id, at, user_name, payload, kind, bytes, chunk_count)
      VALUES (?, ?, ?, ?, 'full', ?, ?)
    `).bind(
      snapshotId,
      at,
      currentUser?.username || currentUser?.name || null,
      JSON.stringify(manifest),
      manifest.bytes,
      manifest.chunks
    ),
    ...statements
  ]);

  /* آخر ٥ نسخ بس */
  await env.DB.prepare(`
    DELETE FROM backup_snapshots
    WHERE id NOT IN (
      SELECT id FROM backup_snapshots ORDER BY at DESC, rowid DESC LIMIT 5
    )
  `).run();

  /* شرائح النسخ المتمسوحة بتتمسح معاها — مفيش شرائح يتيمة بتاكل مساحة */
  await env.DB.prepare(`
    DELETE FROM backup_snapshot_chunks
    WHERE snapshot_id NOT IN (SELECT id FROM backup_snapshots)
  `).run();

  return manifest;
}

function parseSnapshotManifest(payload) {
  let parsed = null;

  try {
    parsed = JSON.parse(String(payload == null ? '' : payload));
  } catch (error) {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  return parsed;
}

/* قراءة نسخة محفوظة: بترجع الجداول كاملة أو نسخة قديمة (إعدادات وأصناف) */
async function loadSnapshot(env, snapshotId) {
  const meta = await env.DB.prepare(`
    SELECT id, at, user_name, payload, kind, bytes, chunk_count
    FROM backup_snapshots
    WHERE id = ?
    LIMIT 1
  `).bind(snapshotId).first();

  if (!meta) return null;

  const manifest = parseSnapshotManifest(meta.payload) || {};

  if (manifest.format === 'misk-snapshot' && manifest.chunked) {
    const chunkRowsResult = await env.DB.prepare(`
      SELECT table_name, seq, payload
      FROM backup_snapshot_chunks
      WHERE snapshot_id = ?
      ORDER BY seq
    `).bind(snapshotId).all();

    const tables = {};

    /* الجداول اللي كانت فاضية وقت النسخة مالهاش شرائح، فكانت بتغيب عن
       الاسترجاع وتفضل زي ما هي بعد الرجوع (وتمنع الحذف بمفتاح أجنبي).
       الـmanifest بيسجّل كل جدول بعدّه، فبنفتح له مصفوفة فاضية هنا. */
    const recorded = manifest.tables && typeof manifest.tables === 'object' ? manifest.tables : {};
    const missingTables = new Set(Array.isArray(manifest.missing) ? manifest.missing.map(String) : []);

    for (const table of Object.keys(recorded)) {
      if (!RESTORE_TABLES.includes(table)) continue;
      if (missingTables.has(table)) continue;
      if (!tables[table]) tables[table] = [];
    }

    for (const chunk of rows(chunkRowsResult)) {
      const table = String(chunk.table_name);

      if (!RESTORE_TABLES.includes(table)) return { error: 'snapshot_corrupt' };

      let list;

      try {
        list = JSON.parse(String(chunk.payload));
      } catch (error) {
        return { error: 'snapshot_corrupt' };
      }

      if (!Array.isArray(list)) return { error: 'snapshot_corrupt' };

      if (!tables[table]) tables[table] = [];

      for (const row of list) tables[table].push(row);
    }

    return { legacy: false, meta, manifest, tables };
  }

  /* نسخة من قبل ٠٥٠: {settings, products} بس — مش دامب كامل */
  if (manifest.settings && typeof manifest.settings === 'object' && Array.isArray(manifest.products)) {
    return { legacy: true, meta, manifest };
  }

  return { error: 'snapshot_corrupt' };
}

/* عدد البيانات اللي الاسترجاع هيكتبها — من غير أي كتابة. بيتحسب قبل نسخة
   الأمان عشان الرفض ماياكلش واحدة من الخمس نسخ. */
function countRestoreStatements(tables) {
  let count = RESTORE_CLEAR_TABLES.length;

  for (const table of RESTORE_TABLES) {
    if (Array.isArray(tables[table])) count += 1;
  }

  for (const table of RESTORE_TABLES) {
    let list = tables[table];

    if (!Array.isArray(list) || !list.length) continue;

    if (table === 'settings') {
      list = list.filter(row => !isSecretSettingKey(row.key));
      if (!list.length) continue;
    }

    const blobColumns = BACKUP_BLOB_COLUMNS[table] || [];

    if (blobColumns.length) {
      count += list.length;
      continue;
    }

    const groups = new Map();

    for (const row of list) {
      const signature = Object.keys(row).join('\u0000');
      if (!groups.has(signature)) groups.set(signature, []);
      groups.get(signature).push(row);
    }

    for (const group of groups.values()) count += chunkRows(group).length;
  }

  return count;
}

/* كتابة الاسترجاع: حذف جداول النطاق ثم إدخالها بالترتيب المعكوس، في دفعة
   واحدة ذرّية. الإدخال على شكل JSON لكل شريحة — مش بيان لكل صف — عشان
   استرجاع ٢٠ ألف فاتورة يفضل عشرات البيانات مش عشرين ألف. */
async function applyRestoreTables(env, currentUser, tables) {
  const present = RESTORE_TABLES.filter(table => Array.isArray(tables[table]));

  if (!present.length) return { error: 'invalid_backup' };

  /* أسماء الأعمدة جاية من الملف — أي اسم مش مُعرِّف SQL صحيح = ملف مرفوض */
  for (const table of present) {
    for (const row of tables[table]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return { error: 'invalid_backup' };

      for (const column of Object.keys(row)) {
        if (!isSafeColumnName(column)) return { error: 'invalid_backup' };
      }
    }
  }

  const statements = [];

  /* كلمات السر مش في النسخة — بنحافظ على اللي موجود، واليوزر الجديد بيتقفل
     لحد ما يغيّر كلمة السر */
  const existingHashes = new Map();

  try {
    const currentUsers = await env.DB.prepare('SELECT username, password_hash FROM users').all();

    for (const row of rows(currentUsers)) {
      existingHashes.set(String(row.username), String(row.password_hash || ''));
    }
  } catch (error) {
    /* أول تركيب: مفيش جدول مستخدمين بعد */
  }

  /* مفاتيح الإعدادات السرية بتفضل زي ما هي — مش بتتمسح ولا بتترجع من الملف */
  const secretSettingKeys = [];

  try {
    const currentSettings = await env.DB.prepare('SELECT key FROM settings').all();

    for (const row of rows(currentSettings)) {
      if (isSecretSettingKey(row.key)) secretSettingKeys.push(String(row.key));
    }
  } catch (error) {
    /* مفيش جدول إعدادات */
  }

  for (const table of RESTORE_CLEAR_TABLES) {
    statements.push(env.DB.prepare(`DELETE FROM ${table}`));
  }

  for (const table of RESTORE_TABLES) {
    if (!Array.isArray(tables[table])) continue;

    if (table === 'settings' && secretSettingKeys.length) {
      const marks = secretSettingKeys.map(() => '?').join(', ');
      statements.push(
        env.DB.prepare(`DELETE FROM settings WHERE key NOT IN (${marks})`).bind(...secretSettingKeys)
      );
      continue;
    }

    statements.push(env.DB.prepare(`DELETE FROM ${table}`));
  }

  const insertOrder = [...RESTORE_TABLES].reverse();

  for (const table of insertOrder) {
    let list = tables[table];

    if (!Array.isArray(list) || !list.length) continue;

    if (table === 'settings') {
      list = list.filter(row => !isSecretSettingKey(row.key));
      if (!list.length) continue;
    }

    if (table === 'users') {
      list = list.map(row => ({
        ...row,
        password_hash: row.password_hash == null
          ? (existingHashes.get(String(row.username)) || '!locked')
          : row.password_hash,
        must_change_password: row.must_change_password == null ? 0 : row.must_change_password
      }));
    }

    const blobColumns = BACKUP_BLOB_COLUMNS[table] || [];

    if (blobColumns.length) {
      /* جداول فيها BLOB: صف صف بالقيم مفكوكة (SQL مابيفكش base64) */
      for (const row of list) {
        const columns = Object.keys(row);

        if (!columns.length) continue;

        statements.push(
          env.DB.prepare(
            `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
          ).bind(...columns.map(column => decodeBackupValue(column, row[column], blobColumns)))
        );
      }

      continue;
    }

    /* الصفوف اللي بنفس الأعمدة بتتحط في شريحة واحدة. صفوف بأعمدة مختلفة
       بتتقسم مجموعات، عشان العمود الناقص ياخد قيمته الافتراضية زي الأول. */
    const groups = new Map();

    for (const row of list) {
      const signature = Object.keys(row).join('\u0000');
      if (!groups.has(signature)) groups.set(signature, []);
      groups.get(signature).push(row);
    }

    for (const group of groups.values()) {
      for (const chunk of chunkRows(group)) {
        const columns = Object.keys(chunk[0] || {});

        if (!columns.length) continue;

        statements.push(
          env.DB.prepare(`
            INSERT INTO ${table} (${columns.join(', ')})
            SELECT ${columns.map(column => `json_extract(value, '$.${column}')`).join(', ')}
            FROM json_each(?)
          `).bind(JSON.stringify(chunk))
        );
      }
    }
  }

  if (statements.length > MAX_RESTORE_STATEMENTS) {
    return {
      error: 'restore_too_large',
      statements: statements.length,
      limit: MAX_RESTORE_STATEMENTS
    };
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    const errorId = await logError(env, error, {
      method: 'POST',
      path: '/api/backup/restore',
      userId: currentUser?.id ?? null
    });

    return { error: 'restore_failed', errorId };
  }

  return {
    ok: true,
    statements: statements.length,
    tables: present.length,
    rows: present.reduce((sum, table) => sum + tables[table].length, 0)
  };
}

/* استرجاع نسخة: مدير · كلمة تأكيد · نسخة أمان كاملة قبل الاسترجاع · رفض الملف غير المتوافق */
async function restoreBackup(request, env, currentUser) {
  const body = await readJson(request);

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("invalid_request", 400);
  }

  if (String(body.confirm || "").trim() !== "استرجاع") {
    return errorResponse("confirm_required", 400);
  }

  const data = body.data;

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return errorResponse("invalid_backup", 400);
  }

  const isFullBackup = data.format === "misk-backup" && data.tables && typeof data.tables === "object";

  if (isFullBackup) {
    const tableNames = Object.keys(data.tables);

    if (!tableNames.length) return errorResponse("invalid_backup", 400);

    for (const name of tableNames) {
      if (!BACKUP_TABLES.includes(name)) return errorResponse("invalid_backup", 400);
      if (!Array.isArray(data.tables[name])) return errorResponse("invalid_backup", 400);
    }
  } else if (
    !data.settings ||
    typeof data.settings !== "object" ||
    Array.isArray(data.settings) ||
    !Array.isArray(data.products)
  ) {
    return errorResponse("invalid_backup", 400);
  }

  const at = new Date().toISOString();
  const restoreId = randomHex(16);

  /* السقف قبل نسخة الأمان: استرجاع مرفوض ماياخدش مكان نسخة حقيقية */
  if (isFullBackup) {
    const planned = countRestoreStatements(data.tables);

    if (planned > MAX_RESTORE_STATEMENTS) {
      return json({
        error: 'restore_too_large',
        statements: planned,
        limit: MAX_RESTORE_STATEMENTS,
        message: 'النسخة دي أكبر من اللي البرنامج بيرجّعها في مرة واحدة. مفيش حاجة اتغيّرت. كلّم الدعم.'
      }, 413);
    }
  }

  /* نسخة الأمان الأول، قبل أي كتابة. لو النسخة نفسها فشلت، الاسترجاع
     مابيبدأش: نسخة أمان ناقصة أسوأ من مفيش استرجاع. */
  let manifest;

  try {
    manifest = await writeSafetySnapshot(env, currentUser, restoreId, at);
  } catch (error) {
    const errorId = await logError(env, error, {
      method: 'POST',
      path: '/api/backup/restore',
      userId: currentUser?.id ?? null
    });

    return json({ error: 'snapshot_failed', error_id: errorId }, 500);
  }

  if (isFullBackup) {
    const result = await applyRestoreTables(env, currentUser, data.tables);

    if (result.error === 'invalid_backup') return errorResponse("invalid_backup", 400);

    if (result.error === 'restore_failed') {
      return json({ error: 'restore_failed', error_id: result.errorId }, 500);
    }

    if (result.error === 'restore_too_large') {
      return json({
        error: 'restore_too_large',
        statements: result.statements,
        limit: result.limit,
        message: 'النسخة دي أكبر من اللي البرنامج بيرجّعها في مرة واحدة. مفيش حاجة اتغيّرت. كلّم الدعم.'
      }, 413);
    }

    await writeAudit(env, currentUser, {
      action: "backup.restore",
      entity: "backup",
      entityId: restoreId,
      details: {
        full: true,
        tables: result.tables,
        rows: result.rows,
        safety_rows: manifest.rows
      }
    });

    return json({
      ok: true,
      restore_id: restoreId,
      full: true,
      tables: result.tables,
      rows: result.rows,
      safety: {
        id: restoreId,
        rows: manifest.rows,
        chunks: manifest.chunks,
        bytes: manifest.bytes,
        missing: manifest.missing
      }
    });
  }

  const applied = await saveState(
    new Request("https://misk.internal/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        settings: data.settings,
        products: data.products
      })
    }),
    env,
    currentUser
  );

  if (applied && applied.status >= 400) {
    return applied;
  }

  await writeAudit(env, currentUser, {
    action: "backup.restore",
    entity: "backup",
    entityId: restoreId,
    details: {
      products: data.products.length,
      settings_keys: Object.keys(data.settings).length,
      safety_rows: manifest.rows
    }
  });

  return json({
    ok: true,
    restore_id: restoreId,
    at,
    products: data.products.length,
    safety: {
      id: restoreId,
      rows: manifest.rows,
      chunks: manifest.chunks,
      bytes: manifest.bytes,
      missing: manifest.missing
    }
  });
}

/* استرجاع من نسخة الأمان نفسها: بيمسح ويكتب كل جداول النطاق من النسخة.
   مش بيكتب نسخة أمان جديدة: دي هتزيح أقدم نسخة من الخمسة — وممكن تكون هي
   نفسها اللي بنسترجع منها. الاسترجاع ده إعادة تشغيله آمنة (نفس المدخلات
   بتدي نفس النتيجة)، فإعادة المحاولة هي خطة الرجوع. */
async function recoverSnapshot(request, env, currentUser, snapshotId) {
  const body = await readJson(request);

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("invalid_request", 400);
  }

  if (String(body.confirm || "").trim() !== "استرجاع") {
    return errorResponse("confirm_required", 400);
  }

  const snapshot = await loadSnapshot(env, snapshotId);

  if (!snapshot) return errorResponse("not_found", 404);
  if (snapshot.error) return errorResponse(snapshot.error, 400);

  if (snapshot.legacy) {
    /* نسخة قديمة: إعدادات وأصناف بس — بتترجع، بس بتقول إنها ناقصة */
    const data = snapshot.manifest;
    const applied = await saveState(
      new Request("https://misk.internal/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: data.settings, products: data.products })
      }),
      env,
      currentUser
    );

    if (applied && applied.status >= 400) return applied;

    await writeAudit(env, currentUser, {
      action: "backup.recover",
      entity: "backup",
      entityId: snapshotId,
      details: { partial: true, products: data.products.length }
    });

    return json({
      ok: true,
      partial: true,
      snapshot_id: snapshotId,
      products: data.products.length
    });
  }

  const result = await applyRestoreTables(env, currentUser, snapshot.tables);

  if (result.error === 'invalid_backup') return errorResponse("invalid_backup", 400);

  if (result.error === 'restore_failed') {
    return json({ error: 'restore_failed', error_id: result.errorId }, 500);
  }

  if (result.error === 'restore_too_large') {
    return json({
      error: 'restore_too_large',
      statements: result.statements,
      limit: result.limit,
      message: 'النسخة دي أكبر من اللي البرنامج بيرجّعها في مرة واحدة. مفيش حاجة اتغيّرت. كلّم الدعم.'
    }, 413);
  }

  await writeAudit(env, currentUser, {
    action: "backup.recover",
    entity: "backup",
    entityId: snapshotId,
    details: {
      partial: false,
      tables: result.tables,
      rows: result.rows
    }
  });

  return json({
    ok: true,
    partial: false,
    snapshot_id: snapshotId,
    tables: result.tables,
    rows: result.rows
  });
}

/* قائمة نسخ الأمان المحفوظة (مدير فقط) */
async function listSnapshots(env) {
  const result = await env.DB.prepare(`
    SELECT id, at, user_name, payload, kind, bytes, chunk_count
    FROM backup_snapshots
    ORDER BY at DESC, rowid DESC
    LIMIT 5
  `).all();

  const items = rows(result).map(row => {
    const manifest = parseSnapshotManifest(row.payload) || {};
    const full = manifest.format === 'misk-snapshot' && manifest.chunked;

    return {
      id: row.id,
      at: row.at,
      user_name: row.user_name || null,
      kind: full ? 'full' : 'partial',
      tables: full ? Object.keys(manifest.tables || {}).length : 2,
      rows: full ? n(manifest.rows) : (Array.isArray(manifest.products) ? manifest.products.length : 0),
      bytes: full ? n(manifest.bytes) : String(row.payload || '').length,
      chunks: n(row.chunk_count)
    };
  });

  return json({ ok: true, count: items.length, items });
}

/* تنزيل نسخة أمان كملف — نفس صيغة التصدير عشان تترجع بنفس الشاشة */
async function downloadSnapshot(env, snapshotId) {
  const snapshot = await loadSnapshot(env, snapshotId);

  if (!snapshot) return errorResponse("not_found", 404);
  if (snapshot.error) return errorResponse(snapshot.error, 400);

  if (snapshot.legacy) {
    return json({
      ...snapshot.manifest,
      partial: true,
      at: snapshot.meta.at
    });
  }

  return json({
    ok: true,
    format: 'misk-backup',
    version: 2,
    at: snapshot.meta.at,
    partial: false,
    tables: snapshot.tables
  });
}

/* قراءة سجل المراجعة (مدير فقط) */
async function listAudit(url, env) {
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(200, Math.floor(rawLimit))
    : 50;

  const rows = await env.DB.prepare(`
    SELECT id, at, user_id, user_name, action, entity, entity_id, details
    FROM audit_log
    ORDER BY at DESC
    LIMIT ?
  `).bind(limit).all();

  return json({
    ok: true,
    count: rows.results?.length || 0,
    items: (rows.results || []).map(row => ({
      id: row.id,
      at: row.at,
      user_id: row.user_id,
      user_name: row.user_name,
      action: row.action,
      entity: row.entity,
      entity_id: row.entity_id,
      details: row.details ? parseJsonSafe(row.details) : null
    }))
  });
}

/* سجل المراجعة — الكتابة ما بتكسرش العملية الأصلية لو فشلت */
async function writeAudit(env, currentUser, entry) {
  try {
    const at = new Date().toISOString();
    const id = randomHex(16);

    await env.DB.prepare(`
      INSERT INTO audit_log (
        id, at, user_id, user_name, action, entity, entity_id, details
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      at,
      currentUser?.id == null ? null : String(currentUser.id),
      currentUser?.username || currentUser?.name || null,
      String(entry.action || ""),
      entry.entity == null ? null : String(entry.entity),
      entry.entityId == null ? null : String(entry.entityId),
      entry.details == null ? null : JSON.stringify(entry.details)
    ).run();
  } catch (error) {
    /* السجل مش شرط لنجاح العملية */
  }
}

/* دفعة سجل مراجعة واحدة: حفظ أصناف كتير بيكتب صف لكل صنف اتغيّر،
   ونداء لكل صف على D1 = ثواني زيادة في الحفظ. الدفعة نداء واحد. */
async function writeAuditMany(env, currentUser, entries) {
  if (!Array.isArray(entries) || !entries.length) return;

  try {
    const at = new Date().toISOString();

    await env.DB.batch(entries.map(entry => env.DB.prepare(`
      INSERT INTO audit_log (
        id, at, user_id, user_name, action, entity, entity_id, details
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      randomHex(16),
      at,
      currentUser?.id == null ? null : String(currentUser.id),
      currentUser?.username || currentUser?.name || null,
      String(entry.action || ""),
      entry.entity == null ? null : String(entry.entity),
      entry.entityId == null ? null : String(entry.entityId),
      entry.details == null ? null : JSON.stringify(entry.details)
    )));
  } catch (error) {
    /* السجل مش شرط لنجاح العملية */
  }
}

async function createUser(request, env, currentUser) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const username = typeof body.username === "string"
    ? body.username.trim()
    : "";

  const password = body.password;
  const role = body.role || "cashier";

  if (
    username.length < 3 ||
    username.length > 40 ||
    !/^[a-zA-Z0-9._-]+$/.test(username)
  ) {
    return errorResponse("invalid_username", 400);
  }

  if (typeof password !== "string" || password.length < 8) {
    return errorResponse("invalid_password", 400);
  }

  if (typeof role !== "string" || !role.trim() || role.length > 60) {
    return errorResponse("invalid_role", 400);
  }

  const existing = await env.DB.prepare(`
    SELECT id
    FROM users
    WHERE username = ? COLLATE NOCASE
    LIMIT 1
  `).bind(username).first();

  if (existing) {
    return errorResponse("username_taken", 409);
  }

  /* الرتب المسموحة في users.role هي manager/cashier بس.
     أي رتبة تانية (زي warehouse) بترجع 400 واضح بدل ما تتحول صامت لكاشير. */
  if (!["manager", "cashier"].includes(role)) {
    return json({
      error: "invalid_role",
      allowed: ["manager", "cashier"],
      message: "الرتبة دي مش مدعومة. المتاح: مدير أو كاشير."
    }, 400);
  }

  const roleRecord = await env.DB.prepare(`
    SELECT id FROM roles WHERE name = ? LIMIT 1
  `).bind(role).first();

  if (!roleRecord) {
    return json({
      error: "invalid_role",
      allowed: ["manager", "cashier"],
      message: "الرتبة دي مش مدعومة. المتاح: مدير أو كاشير."
    }, 400);
  }

  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();

  try {
    const userInsert = env.DB.prepare(`
      INSERT INTO users (
        username,
        password_hash,
        role,
        active,
        created_at,
        must_change_password
      )
      VALUES (?, ?, ?, 1, ?, 1)
    `).bind(
      username,
      passwordHash,
      role,
      now
    );

    const result = await userInsert.run();
    const userId = result.meta.last_row_id;

    await env.DB.prepare(`
      INSERT INTO user_roles (user_id, role_id)
      VALUES (?, ?)
    `).bind(userId, roleRecord.id).run();

    await writeAudit(env, currentUser, {
      action: 'user.create',
      entity: 'user',
      entityId: userId,
      details: { username, role }
    });

    return json({
      ok: true,
      user: { id: userId, username, role }
    });
  } catch (error) {
    const duplicate = await env.DB.prepare(`
      SELECT id
      FROM users
      WHERE username = ? COLLATE NOCASE
      LIMIT 1
    `).bind(username).first();

    if (duplicate) {
      return errorResponse("username_taken", 409);
    }

    throw error;
  }
}


async function changeUserPassword(request, env, id, currentUser) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("not_found", 404);
  }

  const targetId = Number(id);

  const user = await env.DB.prepare(`
    SELECT id, password_hash
    FROM users
    WHERE id = ?
    LIMIT 1
  `).bind(targetId).first();

  if (!user) {
    return errorResponse("not_found", 404);
  }

  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const newPassword = body.new_password;

  if (
    typeof newPassword !== "string" ||
    newPassword.length < 8
  ) {
    return errorResponse("invalid_password", 400);
  }

  const isManager = currentUser.role === "manager";
  const isSelf = Number(currentUser.id) === targetId;

  if (!isManager && !isSelf) {
    return errorResponse("forbidden", 403);
  }

  /* أي حد بيغيّر باسورده هو نفسه لازم يدخل الباسورد الحالي — حتى المدير.
     المدير بيفضل قادر يعيّن باسورد لغيره من غير ما يعرف القديم. */
  if (isSelf) {
    if (
      typeof body.current_password !== "string" ||
      !body.current_password ||
      !(await verifyPassword(body.current_password, user.password_hash))
    ) {
      return errorResponse("invalid_credentials", 401);
    }
  }

  const passwordHash = await hashPassword(newPassword);

  if (isSelf) {
    const ownToken = getCookie(request, SESSION_COOKIE);

    await env.DB.batch([
      env.DB.prepare(`
        UPDATE users
        SET
          password_hash = ?,
          must_change_password = 0
        WHERE id = ?
      `).bind(passwordHash, targetId),
      env.DB.prepare(`
        DELETE FROM sessions
        WHERE user_id = ?
          AND token != ?
      `).bind(targetId, ownToken || "")
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE users
        SET
          password_hash = ?,
          must_change_password = 1
        WHERE id = ?
      `).bind(passwordHash, targetId),
      env.DB.prepare(`
        DELETE FROM sessions
        WHERE user_id = ?
      `).bind(targetId)
    ]);
  }

  await writeAudit(env, currentUser, {
    action: 'user.password',
    entity: 'user',
    entityId: targetId,
    details: { by_manager: currentUser.role === 'manager' }
  });

  return json({ ok: true });
}

async function setUserActive(request, env, id, currentUser) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  if (!/^\d+$/.test(id)) {
    return errorResponse("not_found", 404);
  }

  const targetId = Number(id);
  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  if (typeof body.active !== "boolean") {
    return errorResponse("invalid_active", 400);
  }

  const user = await env.DB.prepare(`
    SELECT id, role, active
    FROM users
    WHERE id = ?
    LIMIT 1
  `).bind(targetId).first();

  if (!user) {
    return errorResponse("not_found", 404);
  }

  if (!body.active && Number(currentUser.id) === targetId) {
    return errorResponse("self_deactivate", 409);
  }

  if (!body.active && user.role === "manager" && user.active === 1) {
    const result = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM users
      WHERE role = 'manager'
        AND active = 1
        AND id != ?
    `).bind(targetId).first();

    if (Number(result.total) === 0) {
      return errorResponse("last_manager", 409);
    }
  }

  const now = new Date().toISOString();

  if (body.active) {
    await env.DB.prepare(`
      UPDATE users
      SET active = 1
      WHERE id = ?
    `).bind(targetId).run();
  } else {
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE users
        SET active = 0
        WHERE id = ?
      `).bind(targetId),
      env.DB.prepare(`
        DELETE FROM sessions
        WHERE user_id = ?
      `).bind(targetId)
    ]);
  }

  await writeAudit(env, currentUser, {
    action: 'user.update',
    entity: 'user',
    entityId: targetId,
    details: {
      active: {
        from: Number(user.active) === 1,
        to: !!body.active
      }
    }
  });

  return json({
    ok: true,
    user: {
      id: targetId,
      active: body.active
    }
  });
}


async function readJson(request) {
  try {
    const contentType = request.headers.get("content-type") || "";

    if (!contentType.toLowerCase().includes("application/json")) {
      return null;
    }

    const value = await request.json();

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }

    return value;
  } catch {
    return null;
  }
}

function numberValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0
    ? number
    : null;
}

function egyptDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EGYPT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const result = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      result[part.type] = part.value;
    }
  }

  return result;
}

function todayString() {
  const parts = egyptDateParts();
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function currentMonthString() {
  const parts = egyptDateParts();
  return `${parts.year}-${parts.month}`;
}

function monthStart(month) {
  return `${month}-01`;
}

function nextMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber, 1));

  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0")
  ].join("-");
}

function daysAgoIso(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString();
}

function parseItems(value) {
  if (!Array.isArray(value)) return null;

  if (value.length > 500) return null;

  const items = [];

  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }

    const name = String(item.name ?? "").trim();
    const type = String(item.type ?? "").trim();
    const qty = positiveNumber(item.qty);
    const price = numberValue(item.price, NaN);
    const cost = numberValue(item.cost, 0);

    if (
      !name ||
      !type ||
      !qty ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isFinite(cost) ||
      cost < 0
    ) {
      return null;
    }

    const productId = item.product_id == null
      ? null
      : Number(item.product_id);

    if (
      productId !== null &&
      (!Number.isInteger(productId) || productId <= 0)
    ) {
      return null;
    }

    items.push({
      product_id: productId,
      type,
      name,
      qty,
      price,
      cost,
      oils: item.oils ?? null,
      bottle_id: item.bottle_id ?? null,
      bag_qty: item.bag_qty == null
        ? null
        : numberValue(item.bag_qty, 0),
      alcohol_g: item.alcohol_g == null
        ? null
        : numberValue(item.alcohol_g, 0)
    });
  }

  return items;
}

async function requireSession(request, env) {
  const token = getCookie(request, SESSION_COOKIE);

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const now = new Date().toISOString();

  const user = await env.DB.prepare(`
    SELECT
      u.id,
      u.username,
      u.role,
      u.must_change_password
    FROM sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
      AND s.expires_at > ?
      AND u.active = 1
    LIMIT 1
  `).bind(token, now).first();

  if (!user) return null;

  return {
    id: user.id,
    username: user.username,
    role: user.role,
    must_change_password: user.must_change_password
  };
}

async function requireManager(request, env) {
  const user = await requireSession(request, env);

  if (!user || user.role !== "manager") {
    return null;
  }

  return user;
}

// فحص صلاحية واحدة لمستخدم من user_roles → role_grants. المدير عنده كل الصلاحيات.
async function hasPermission(env, user, permission) {
  if (!user) return false;
  if (user.role === "manager") return true;

  const row = await env.DB.prepare(`
    SELECT 1 AS ok
    FROM user_roles ur
    JOIN role_grants g ON g.role_id = ur.role_id
    WHERE ur.user_id = ?
      AND g.permission = ?
      AND g.allowed = 1
    LIMIT 1
  `).bind(user.id, permission).first();

  return !!row;
}

/* ============================================================
   syncNotifications — توليد الإشعارات (INSERT OR IGNORE على dedupe_key)
   بتشتغل قبل قراءة الإشعارات. مفيش تعديل على الجداول الموجودة.
   ============================================================ */
/* إعدادات الضريبة: المفتاح هو اللي بيحدد، والنسبة رقم 0..100 */
async function taxSettings(env) {
  const result = await env.DB.prepare(
    "SELECT key, value FROM settings WHERE key IN ('tax_enabled', 'tax_rate')"
  ).all();

  const map = new Map();

  for (const row of rows(result)) {
    map.set(String(row.key), String(row.value ?? '').replace(/^"|"$/g, '').trim());
  }

  const enabledRaw = String(map.get('tax_enabled') || '').trim().toLowerCase();
  const enabled = enabledRaw === '1' || enabledRaw === 'true';

  const rate = Number(String(map.get('tax_rate') || '').trim());
  const safeRate = Number.isFinite(rate) && rate > 0 && rate <= 100 ? rate : 0;

  return { enabled: enabled && safeRate > 0, rate: safeRate };
}

function taxOn(net, settings) {
  if (!settings.enabled) return 0;
  return money2(Math.round(net * settings.rate) / 100);
}

async function notifEnabled(env, type) {
  const row = await env.DB.prepare(
    `SELECT value FROM settings WHERE key = ? LIMIT 1`
  ).bind(`notif.${type}`).first();
  return String(row?.value ?? '0').trim() === '1';
}

async function syncNotifications(env) {
  const now = new Date();
  const today = cairoDate(now);
  const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const in30Str = cairoDate(in30);
  const eightHoursAgo = new Date(now.getTime() - 8 * 60 * 60 * 1000).toISOString();
  const sevenDaysAgo = daysAgoIso(7);
  const nowIso = now.toISOString();

  // 1) low_stock
  if (await notifEnabled(env, 'low_stock')) {
    /* التنبيه القديم بيتشال لما الرصيد يرجع فوق الحد الأدنى —
       من غير كده الإشعار بيفضل مفتوح للأبد بيقول رصيد قديم */
    await env.DB.prepare(`
      DELETE FROM notifications
      WHERE type = 'low_stock'
        AND entity_id IN (
          SELECT CAST(id AS TEXT) FROM products
          WHERE active = 1
            AND (min_qty <= 0 OR stock_qty > min_qty)
        )
    `).run();

    const result = await env.DB.prepare(`
      SELECT id, name, stock_qty, min_qty
      FROM products
      WHERE active = 1 AND min_qty > 0 AND stock_qty <= min_qty
    `).all();

    for (const p of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('low_stock', 'warn', ?, ?, 'product', ?, 'all', ?, ?)
      `).bind(
        'رصيد قرب يخلص',
        `${p.name} — المتاح ${n(p.stock_qty)} والحد الأدنى ${n(p.min_qty)}`,
        String(p.id),
        `low_stock:${p.id}`,
        nowIso
      ).run();
    }
  }

  // 2) expiring
  if (await notifEnabled(env, 'expiring')) {
    const result = await env.DB.prepare(`
      SELECT id, name, expiry_date
      FROM products
      WHERE active = 1 AND expiry_date IS NOT NULL AND expiry_date <= ?
    `).bind(in30Str).all();

    for (const p of rows(result)) {
      const expired = String(p.expiry_date) < today;
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('expiring', ?, ?, ?, 'product', ?, 'all', ?, ?)
      `).bind(
        expired ? 'danger' : 'warn',
        expired ? 'صلاحية انتهت' : 'قرب ينتهي',
        `${p.name} — الصلاحية ${p.expiry_date}`,
        String(p.id),
        `expiring:${p.id}:${today}`,
        nowIso
      ).run();
    }
  }

  // 3) customer_debt (manager)
  if (await notifEnabled(env, 'customer_debt')) {
    const result = await env.DB.prepare(`
      SELECT id, name, balance FROM customers WHERE balance > 0
    `).all();

    for (const c of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('customer_debt', 'warn', ?, ?, 'customer', ?, 'manager', ?, ?)
      `).bind(
        'عميل عليه فلوس',
        `${c.name} — عليه ${n(c.balance)}`,
        String(c.id),
        `customer_debt:${c.id}:${today}`,
        nowIso
      ).run();
    }
  }

  // 4) shift_long (all)
  if (await notifEnabled(env, 'shift_long')) {
    const result = await env.DB.prepare(`
      SELECT id, opened_at FROM shifts
      WHERE status = 'open' AND opened_at <= ?
    `).bind(eightHoursAgo).all();

    for (const s of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('shift_long', 'warn', ?, ?, 'shift', ?, 'all', ?, ?)
      `).bind(
        'وردية مفتوحة من فترة',
        `الوردية مفتوحة من ${s.opened_at}`,
        String(s.id),
        `shift_long:${s.id}`,
        nowIso
      ).run();
    }
  }

  // 5) drawer_diff (manager)
  if (await notifEnabled(env, 'drawer_diff')) {
    const result = await env.DB.prepare(`
      SELECT id, closed_at, difference FROM shifts
      WHERE status = 'closed'
        AND difference IS NOT NULL
        AND difference <> 0
        AND closed_at >= ?
    `).bind(sevenDaysAgo).all();

    for (const s of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('drawer_diff', 'danger', ?, ?, 'shift', ?, 'manager', ?, ?)
      `).bind(
        'فرق في الدرج',
        `الوردية ${s.id} — الفرق ${n(s.difference)}`,
        String(s.id),
        `drawer_diff:${s.id}`,
        nowIso
      ).run();
    }
  }

  // الخمسة المقفولة — الاستعلامات موجودة، بس متولّدش لو المفتاح '0'
  if (await notifEnabled(env, 'supplier_due')) {
    const result = await env.DB.prepare(`
      SELECT s.id, s.name, COALESCE(SUM(p.remaining), 0) AS balance
      FROM suppliers s
      LEFT JOIN purchases p
        ON p.supplier_id = s.id AND p.status <> 'canceled'
      GROUP BY s.id
      HAVING balance > 0
    `).all();

    for (const s of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('supplier_due', 'warn', ?, ?, 'supplier', ?, 'manager', ?, ?)
      `).bind(
        'مستحق لمورد',
        `${s.name} — عليه ${n(s.balance)}`,
        String(s.id),
        `supplier_due:${s.id}:${today}`,
        nowIso
      ).run();
    }
  }

  if (await notifEnabled(env, 'big_expense')) {
    const result = await env.DB.prepare(`
      SELECT id, category, amount FROM expenses
      WHERE created_at >= ? AND amount >= 1000
      ORDER BY created_at DESC LIMIT 20
    `).bind(today).all();

    for (const e of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('big_expense', 'warn', ?, ?, 'expense', ?, 'manager', ?, ?)
      `).bind(
        'مصروف كبير',
        `${e.category} — ${n(e.amount)}`,
        String(e.id),
        `big_expense:${e.id}`,
        nowIso
      ).run();
    }
  }

  if (await notifEnabled(env, 'big_return')) {
    const result = await env.DB.prepare(`
      SELECT id, total FROM returns
      WHERE created_at >= ? AND total >= 1000
      ORDER BY created_at DESC LIMIT 20
    `).bind(sevenDaysAgo).all();

    for (const r of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('big_return', 'warn', ?, ?, 'return', ?, 'manager', ?, ?)
      `).bind(
        'مرتجع كبير',
        `مرتجع بقيمة ${n(r.total)}`,
        String(r.id),
        `big_return:${r.id}`,
        nowIso
      ).run();
    }
  }

  if (await notifEnabled(env, 'dead_stock')) {
    const result = await env.DB.prepare(`
      SELECT p.id, p.name, p.stock_qty
      FROM products p
      WHERE p.active = 1 AND p.stock_qty > 0
        AND p.id NOT IN (
          SELECT DISTINCT si.product_id FROM sale_items si
          JOIN sales s ON s.id = si.sale_id
          WHERE s.created_at >= ?
        )
      LIMIT 50
    `).bind(sevenDaysAgo).all();

    for (const p of rows(result)) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('dead_stock', 'info', ?, ?, 'product', ?, 'manager', ?, ?)
      `).bind(
        'صنف راكد',
        `${p.name} — رصيد ${n(p.stock_qty)} مفيش حركة 7 أيام`,
        String(p.id),
        `dead_stock:${p.id}:${today}`,
        nowIso
      ).run();
    }
  }

  if (await notifEnabled(env, 'backup_stale')) {
    const lastBackup = await env.DB.prepare(
      `SELECT value FROM settings WHERE key = 'last_backup_at' LIMIT 1`
    ).first();

    const lastIso = String(lastBackup?.value || '').trim();
    if (!lastIso || lastIso < sevenDaysAgo) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO notifications
          (type, severity, title, body, entity_kind, entity_id, audience, dedupe_key, created_at)
        VALUES ('backup_stale', 'warn', ?, ?, 'settings', '', 'manager', ?, ?)
      `).bind(
        'نسخة احتياطية متأخرة',
        lastIso ? `آخر نسخة ${lastIso}` : 'مفيش نسخة احتياطية مسجلة',
        `backup_stale:${today}`,
        nowIso
      ).run();
    }
  }
}

const NOTIF_TYPES = [
  { type: 'low_stock', label: 'رصيد قرب يخلص', when: 'لما الصنف ينزل عند الحد الأدنى أو تحته', audience: 'all', live: true },
  { type: 'expiring', label: 'صلاحية قربت تنتهي', when: 'قبل الانتهاء بـ30 يوم، وأحمر لما تنتهي', audience: 'all', live: true },
  { type: 'customer_debt', label: 'عميل عليه فلوس', when: 'لما يبقى على العميل رصيد', audience: 'manager', live: true },
  { type: 'shift_long', label: 'وردية مفتوحة من فترة', when: 'لما الوردية تفتح أكتر من 8 ساعات', audience: 'all', live: true },
  { type: 'drawer_diff', label: 'فرق في الدرج', when: 'عند إغلاق وردية بفرق عجز أو زيادة', audience: 'manager', live: true },
  { type: 'supplier_due', label: 'مستحق لمورد', when: 'لما يبقى للمورد رصيد مستحق', audience: 'manager', live: false },
  { type: 'big_expense', label: 'مصروف كبير', when: 'مصروف بـ1000 أو أكتر', audience: 'manager', live: false },
  { type: 'big_return', label: 'مرتجع كبير', when: 'مرتجع بـ1000 أو أكتر', audience: 'manager', live: false },
  { type: 'dead_stock', label: 'صنف راكد', when: 'صنف مالوش حركة بيع 7 أيام', audience: 'manager', live: false },
  { type: 'backup_stale', label: 'نسخة احتياطية متأخرة', when: 'لما تعدّي 7 أيام من غير نسخة', audience: 'manager', live: false }
];

async function listNotifications(url, env, currentUser) {
  await syncNotifications(env);

  const limitParam = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(limitParam) && limitParam > 0
    ? Math.min(limitParam, 50)
    : 20;

  const isManager = currentUser?.role === 'manager';
  const audienceFilter = isManager
    ? `audience IN ('manager', 'all')`
    : `audience = 'all'`;

  const itemsResult = await env.DB.prepare(`
    SELECT id, type, severity, title, body, entity_kind, entity_id, created_at, read_at
    FROM notifications
    WHERE ${audienceFilter}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).bind(limit).all();

  const unreadResult = await env.DB.prepare(`
    SELECT COUNT(*) AS c FROM notifications
    WHERE ${audienceFilter} AND read_at IS NULL
  `).first();

  return json({
    items: rows(itemsResult).map(item => ({
      id: item.id,
      type: item.type,
      severity: item.severity,
      title: item.title,
      body: item.body,
      entity_kind: item.entity_kind,
      entity_id: item.entity_id,
      created_at: item.created_at,
      read_at: item.read_at || null
    })),
    unread_count: n(unreadResult?.c || 0)
  });
}

async function markNotificationsRead(request, env, currentUser) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);

  const isManager = currentUser?.role === 'manager';
  const audienceFilter = isManager
    ? `audience IN ('manager', 'all')`
    : `audience = 'all'`;
  const nowIso = new Date().toISOString();

  if (body.all === true) {
    await env.DB.prepare(`
      UPDATE notifications SET read_at = ?
      WHERE read_at IS NULL AND ${audienceFilter}
    `).bind(nowIso).run();
    return json({ ok: true, marked: 'all' });
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.map(Number).filter(x => Number.isInteger(x) && x > 0)
    : [];

  if (!ids.length) return errorResponse("invalid_request", 400);

  await env.DB.prepare(`
    UPDATE notifications SET read_at = ?
    WHERE id IN (SELECT value FROM json_each(?))
      AND read_at IS NULL
      AND ${audienceFilter}
  `).bind(nowIso, JSON.stringify(ids)).run();

  return json({ ok: true, marked: ids.length });
}

async function getNotificationSettings(env) {
  const keys = NOTIF_TYPES.map(t => `notif.${t.type}`);
  const placeholders = keys.map(() => '?').join(',');
  const result = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN (${placeholders})`
  ).bind(...keys).all();

  const map = new Map();
  for (const row of rows(result)) map.set(row.key, row.value);

  return json({
    types: NOTIF_TYPES.map(t => ({
      type: t.type,
      label: t.label,
      when: t.when,
      audience: t.audience,
      live: t.live,
      enabled: String(map.get(`notif.${t.type}`) ?? '0').trim() === '1'
    }))
  });
}

async function updateNotificationSetting(request, env) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);

  const type = String(body.type ?? '').trim();
  if (!NOTIF_TYPES.some(t => t.type === type)) {
    return errorResponse("invalid_type", 400);
  }

  const enabled = body.enabled === true || body.enabled === '1' || body.enabled === 1;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).bind(`notif.${type}`, enabled ? '1' : '0', nowIso).run();

  return json({ ok: true, type, enabled });
}

function stripMoneyForRole(payload, role) {
  if (role !== "cashier" || payload == null) {
    return payload;
  }

  const forbiddenKeys = new Set([
    "cost",
    "profit",
    "cost_per_unit",
    "avg_cost",
    "last_cost",
    "unit_cost"
  ]);

  function clean(value) {
    if (Array.isArray(value)) {
      return value.map(clean);
    }

    if (!value || typeof value !== "object") {
      return value;
    }

    const result = {};

    for (const [key, item] of Object.entries(value)) {
      if (forbiddenKeys.has(key)) continue;
      result[key] = clean(item);
    }

    return result;
  }

  return clean(payload);
}

async function stripResponseForRole(response, role) {
  if (role !== "cashier" || !response.ok) {
    return response;
  }

  const payload = await response.clone().json();
  const safePayload = stripMoneyForRole(payload, role);

  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");

  return new Response(JSON.stringify(safePayload), {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function stripForRole(payload, role) {
  if (role !== "cashier" || !payload || typeof payload !== "object") {
    return payload;
  }

  const result = stripMoneyForRole(payload, role);

  if (result.totals && typeof result.totals === "object") {
    for (const period of ["today", "month"]) {
      if (
        result.totals[period] &&
        typeof result.totals[period] === "object"
      ) {
        delete result.totals[period].net;
      }
    }
  }

  return result;
}


// القيمة ممكن تكون متخزنة نص خام أو JSON.stringify (بعلامات) — بنوحّدها
function normalizeCredentialValue(value) {
  if (typeof value !== "string") return "";

  const trimmed = value.trim();

  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch (error) {
      return trimmed.slice(1, -1);
    }
  }

  return trimmed;
}

async function getAdminCreds(env) {
  let username = env.ADMIN_USERNAME || "";
  let hash = env.ADMIN_PASSWORD_HASH || "";

  try {
    const credRows = await env.DB.prepare(`
      SELECT key, value FROM settings
      WHERE key IN ('admin_username', 'admin_password_hash')
    `).all();

    for (const row of rows(credRows)) {
      const value = normalizeCredentialValue(row.value);

      if (row.key === "admin_username" && value) username = value;
      if (row.key === "admin_password_hash" && value) hash = value;
    }
  } catch (error) {
    console.error("Misk: admin creds read failed.", error);
  }

  return { username, hash };
}

async function verifyAdminPassword(env, password) {
  const creds = await getAdminCreds(env);

  if (!creds.hash || typeof password !== "string") return false;

  return verifyPassword(password, creds.hash);
}


async function productUsage(env, productId) {
  const row = await env.DB.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sale_items
        WHERE product_id = ?1 OR bottle_id = ?1 OR bag_id = ?1 OR alcohol_id = ?1) AS sale_lines,
      (SELECT COUNT(*) FROM return_items WHERE product_id = ?1) AS return_lines,
      (SELECT COUNT(*) FROM purchase_items WHERE product_id = ?1) AS purchase_lines,
      (SELECT COUNT(*) FROM stock_movements WHERE product_id = ?1) AS movements
  `).bind(productId).first();

  return {
    sale_lines: n(row?.sale_lines),
    return_lines: n(row?.return_lines),
    purchase_lines: n(row?.purchase_lines),
    movements: n(row?.movements)
  };
}

async function productDeletePreview(request, env, id) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const productId = Number(id);

  const product = await env.DB.prepare(
    "SELECT id, name, unit, stock_qty, active FROM products WHERE id = ? LIMIT 1"
  ).bind(productId).first();

  if (!product) return errorResponse("not_found", 404);

  const usage = await productUsage(env, productId);
  const total =
    usage.sale_lines + usage.return_lines + usage.purchase_lines + usage.movements;

  return json({
    product: {
      id: product.id,
      name: product.name,
      unit: product.unit,
      stock_qty: n(product.stock_qty),
      active: n(product.active) ? 1 : 0
    },
    usage,
    can_delete: total === 0,
    recommendation: total === 0
      ? "الصنف مالوش أي حركة — ينفع يتحذف نهائيًا."
      : "الصنف عليه حركة — الأفضل إيقافه بدل حذفه عشان التقارير القديمة تفضل سليمة."
  });
}

async function setProductStatus(request, env, id, currentUser) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const body = await readJson(request);

  if (!body || typeof body.active !== "boolean") {
    return errorResponse("invalid_request", 400);
  }

  const productId = Number(id);
  const active = body.active ? 1 : 0;
  const now = new Date().toISOString();

  const result = await env.DB.prepare(
    "UPDATE products SET active = ?, updated_at = ? WHERE id = ?"
  ).bind(active, now, productId).run();

  if (!result.meta.changes) {
    const exists = await env.DB.prepare(
      "SELECT 1 AS found FROM products WHERE id = ?"
    ).bind(productId).first();

    if (!exists) return errorResponse("not_found", 404);
  }

  const product = await env.DB.prepare(
    "SELECT name FROM products WHERE id = ?"
  ).bind(productId).first();

  await writeAudit(env, currentUser, {
    action: active ? 'product.activate' : 'product.deactivate',
    entity: 'product',
    entityId: productId,
    details: { name: product?.name ?? null }
  });

  return json({ ok: true, product_id: productId, active });
}

async function deleteProduct(request, env, id, currentUser) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const productId = Number(id);

  const exists = await env.DB.prepare(
    "SELECT 1 AS found FROM products WHERE id = ?1"
  ).bind(productId).first();

  if (!exists) return errorResponse("not_found", 404);

  const usage = await productUsage(env, productId);
  const total =
    usage.sale_lines + usage.return_lines + usage.purchase_lines + usage.movements;

  if (total > 0) {
    return json({
      error: "product_in_use",
      usage,
      recommendation: "استخدم الإيقاف بدل الحذف."
    }, 409);
  }

  const product = await env.DB.prepare(
    "SELECT name, sale_price, stock_qty FROM products WHERE id = ?1"
  ).bind(productId).first();

  await env.DB.prepare("DELETE FROM products WHERE id = ?1").bind(productId).run();

  await writeAudit(env, currentUser, {
    action: 'product.delete',
    entity: 'product',
    entityId: productId,
    details: {
      name: product?.name ?? null,
      sale_price: product?.sale_price ?? null,
      stock_qty: product?.stock_qty ?? null
    }
  });

  return json({ ok: true, deleted: true });
}

/* الباسورد الافتراضي اللي بيتحط في الدامب — أي حساب عليه بيتجبر يغيّره */
const DEFAULT_ADMIN_PASSWORD = "admin";

async function login(request, env) {
  const body = await readJson(request);

  if (
    !body ||
    typeof body.username !== "string" ||
    typeof body.password !== "string"
  ) {
    return errorResponse("invalid_credentials", 401);
  }

  const username = body.username.trim();

  if (!username || !body.password) {
    return errorResponse("invalid_credentials", 401);
  }

  const ip = request.headers.get("cf-connecting-ip") || "";
  const now = new Date();
  const nowMs = now.getTime();
  const createdAt = now.toISOString();
  const windowStart = new Date(nowMs - 15 * 60 * 1000).toISOString();

  const attemptsResult = await env.DB.prepare(`
    SELECT COUNT(*) AS count
    FROM login_attempts
    WHERE username = ?
      AND ip = ?
      AND created_at >= ?
  `).bind(username, ip, windowStart).first();

  if (n(attemptsResult?.count) >= 5) {
    const oldestAttempt = await env.DB.prepare(`
      SELECT created_at
      FROM login_attempts
      WHERE username = ?
        AND ip = ?
        AND created_at >= ?
      ORDER BY created_at ASC, id ASC
      LIMIT 1 OFFSET 4
    `).bind(username, ip, windowStart).first();

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(
        (new Date(oldestAttempt.created_at).getTime() +
          15 * 60 * 1000 -
          nowMs) / 1000
      )
    );

    return json({
      error: "too_many_attempts",
      retry_after_seconds: retryAfterSeconds
    }, 429);
  }

  const user = await env.DB.prepare(`
    SELECT
      id,
      username,
      password_hash,
      role,
      must_change_password
    FROM users
    WHERE username = ?
      AND active = 1
    LIMIT 1
  `).bind(username).first();

  if (
    !user ||
    !(await verifyPassword(body.password, user.password_hash))
  ) {
    await env.DB.prepare(`
      INSERT INTO login_attempts (username, ip, created_at)
      VALUES (?, ?, ?)
    `).bind(username, ip, createdAt).run();

    return errorResponse("invalid_credentials", 401);
  }

  /* أي حساب لسه على الباسورد الافتراضي (admin) بيتقفل عليه كل حاجة
     لحد ما يحدد باسورد خاص بيه — الجيت في handleApi بتمنع أي روت تاني */
  const usingDefaultPassword = await verifyPassword(
    DEFAULT_ADMIN_PASSWORD,
    user.password_hash
  );

  let mustChange = Number(user.must_change_password) === 1;

  if (usingDefaultPassword && !mustChange) {
    await env.DB.prepare(
      "UPDATE users SET must_change_password = 1 WHERE id = ?"
    ).bind(user.id).run();

    mustChange = true;
  }

  const token = randomHex(32);
  const expiresAt = new Date(
    nowMs + SESSION_MAX_AGE * 1000
  ).toISOString();

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO sessions (
        token,
        user_id,
        created_at,
        expires_at
      )
      VALUES (?, ?, ?, ?)
    `).bind(
      token,
      user.id,
      createdAt,
      expiresAt
    ),
    env.DB.prepare(`
      DELETE FROM login_attempts
      WHERE username = ?
        AND ip = ?
    `).bind(username, ip)
  ]);

  /* تسجيل الدخول نفسه بيتسجل: «مين دخل امتى» أول سؤال لما حد يشك في حركة.
     المحاولات الفاشلة مابتتسجلش هنا — بتتسجل في login_attempts، وسجل
     المراجعة مليان محاولات فاشلة مش بيفيد حد. */
  await writeAudit(env, { id: user.id, username: user.username }, {
    action: 'auth.login',
    entity: 'user',
    entityId: user.id,
    details: {
      username: user.username,
      role: user.role,
      ip: ip || null,
      must_change_password: mustChange ? 1 : 0
    }
  });

  return json({
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      must_change_password: mustChange ? 1 : 0
    }
  }, 200, {
    "set-cookie":
      `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`
  });
}

async function logout(request, env) {
  const token = getCookie(request, SESSION_COOKIE);

  if (token) {
    await env.DB.prepare(`
      DELETE FROM sessions
      WHERE token = ?
    `).bind(token).run();
  }

  return json({ ok: true }, 200, {
    "set-cookie":
      `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
  });
}


/* بيانات المحل اللي بتطلع في هيدر الطباعة — متاحة لأي مستخدم مسجل */
async function shopInfoResponse(env) {
  const result = await env.DB.prepare(`
    SELECT key, value
    FROM settings
    WHERE key IN ('shop_name', 'shop_phone', 'shop_address')
  `).all();

  const map = {};
  for (const row of result.results || []) {
    if (!row || !row.key) continue;

    /* قيم الإعدادات متخزنة JSON-encoded زي ما getState بيقراها */
    try {
      map[row.key] = JSON.parse(row.value);
    } catch {
      map[row.key] = row.value;
    }
  }

  return json({
    shop_name: String(map.shop_name == null ? "" : map.shop_name),
    shop_phone: String(map.shop_phone == null ? "" : map.shop_phone),
    shop_address: String(map.shop_address == null ? "" : map.shop_address)
  });
}

async function getState(env, currentUserOrRole) {
  const currentUser = typeof currentUserOrRole === "string"
    ? { role: currentUserOrRole, id: null, username: null }
    : (currentUserOrRole || {});
  const role = currentUser.role;

  /* المصروفات مش بتظهر لمستخدم مالوش صلاحية expenses */
  const canSeeExpenses = role === "manager" ||
    (currentUser.id != null
      ? await hasPermission(env, currentUser, "expenses")
      : false);
  const today = cairoDate();
  const month = cairoMonth();
  const todayRange = dateRangeForToday();
  const monthRange = dateRangeForMonth(month);

  /* شريط آخر ١٤ يوم: بنسأل SQL عن الأيام اللي فيها حركة بس.
     قبل كده كان بيسحب كل صفوف الفواتير والمصروفات (10500 صف في اليوم لوحده)
     عشان يستخرج منها قايمة تواريخ مكررة. */
  const chartDays = Array.from({ length: 14 }, (_, index) => {
    const day = shiftIsoDate(today, index - 13);

    return {
      day,
      from_ts: cairoMidnightUtc(day),
      until_ts: cairoMidnightUtc(shiftIsoDate(day, 1))
    };
  });

  const [
    settingsResult,
    productsResult,
    todaySalesResult,
    todayExpensesResult,
    todaySalesTotals,
    monthSalesTotals,
    todayExpenseTotals,
    monthExpenseTotals,
    categoriesResult,
    daysResult,
    customersResult,
    creditTotals,
    collectedToday
  ] = await Promise.all([
    env.DB.prepare(`
      SELECT key, value
      FROM settings
    `).all(),

    env.DB.prepare(`
      SELECT
        id, name, kind, unit, stock_qty,
        cost_per_unit, avg_cost, last_cost,
        sale_price, wholesale_price, size_ml,
        category, min_qty,
        code, barcode, manufacturer,
        pack_unit, pack_factor, pack_price, allow_pack_break,
        description, image_key, rev, expiry_date,
        active
      FROM products
      ORDER BY active DESC, id DESC
    `).all(),

    /* آخر ٢٠٠ فاتورة بس — الشاشة بترسم قايمة، والإجماليات بتيجي من SQL.
       قبل كده كان بيرجع كل فواتير اليوم وبيلف عليها في JS (162KB عند 3000 فاتورة) */
    env.DB.prepare(`
      SELECT id, created_at, total, cost, profit, cancelled_at, cancel_reason, invoice_no
      FROM sales INDEXED BY idx_sales_created_at
      WHERE created_at >= ? AND created_at < ?
      ORDER BY created_at DESC, id DESC
      LIMIT 200
    `).bind(todayRange.from, todayRange.until).all(),

    env.DB.prepare(`
      SELECT id, category, amount, note, payment_method, recorded_by, created_at
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
      ORDER BY created_at DESC, id DESC
      LIMIT 200
    `).bind(todayRange.from, todayRange.until).all(),

    /* استعلام واحد لمبيعات اليوم: الإجمالي والتكلفة والعدد مع بعض —
       استعلامين على نفس المدى بيفرقوا في COUNT(*) كانوا بيمسحوا نفس
       الصفوف مرتين (D1 بيحسب الصفوف الممسوحة مش الراجعة). */
    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS sales,
        COALESCE(SUM(cost), 0) AS cost,
        COUNT(*) AS count
      FROM sales INDEXED BY idx_sales_created_at
      WHERE created_at >= ? AND created_at < ? AND cancelled_at IS NULL
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS sales,
        COALESCE(SUM(cost), 0) AS cost
      FROM sales INDEXED BY idx_sales_created_at
      WHERE created_at >= ? AND created_at < ? AND cancelled_at IS NULL
    `).bind(monthRange.from, monthRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS expenses
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS expenses
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
    `).bind(monthRange.from, monthRange.until).first(),

    env.DB.prepare(`
      SELECT c.id, c.name, COALESCE(c.active, 1) AS active,
             (SELECT COUNT(*) FROM expenses e WHERE e.category = c.name) AS uses
      FROM expense_categories c
      ORDER BY uses DESC, c.name COLLATE NOCASE
    `).all(),

    env.DB.prepare(`
      WITH d AS (
        SELECT json_extract(value, '$.day') AS day,
               json_extract(value, '$.from_ts') AS from_ts,
               json_extract(value, '$.until_ts') AS until_ts
        FROM json_each(?)
      )
      SELECT day
      FROM d
      WHERE EXISTS (
        SELECT 1 FROM sales s
        WHERE s.created_at >= d.from_ts AND s.created_at < d.until_ts
      ) OR EXISTS (
        SELECT 1 FROM expenses e
        WHERE e.created_at >= d.from_ts AND e.created_at < d.until_ts
      )
      ORDER BY day ASC
    `).bind(JSON.stringify(chartDays)).all(),

    env.DB.prepare(`
      SELECT id, name, phone, balance
      FROM customers
      ORDER BY name COLLATE NOCASE ASC
    `).all(),

    /* الرصيد المستحق من جدول العملاء مش من الفواتير: الاستعلام القديم كان
       بيمشي على تاريخ الفواتير كله (٢٠,٠٠٠ صف لـ٢٠,٠٠٠ فاتورة) في كل تحميل
       للصفحة عشان يرجع رقمين. customers.balance محدَّث بالفعل ومصدره هو. */
    env.DB.prepare(`
      SELECT
        COALESCE(SUM(balance), 0) AS outstanding,
        COALESCE(SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END), 0) AS debtors
      FROM customers
    `).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM customer_payments
      WHERE created_at >= ? AND created_at < ?
    `).bind(todayRange.from, todayRange.until).first()
  ]);

  const settings = {};

  for (const row of rows(settingsResult)) {
    if (
      row.key === "admin_password" ||
      row.key === "ADMIN_PASSWORD_HASH" ||
      row.key.toLowerCase().startsWith("admin_") ||
      row.key.toLowerCase().includes("password") ||
      row.key.toLowerCase().includes("secret")
    ) {
      continue;
    }

    try {
      settings[row.key] = JSON.parse(row.value);
    } catch {
      settings[row.key] = row.value;
    }
  }

  const salesRows = rows(todaySalesResult);

  /* بنود الفواتير مش بتيجي هنا خالص: الشاشة بترسم ٦ صفوف (رقم/وقت/إجمالي)
     والفاتورة بتفتح بندها من /api/sales/:id. سحب بنود ٢٠٠ فاتورة كان
     نص حجم الرد وأغلى جزء في الـCPU. */
  const salesToday = salesRows.map(sale => ({
    id: sale.id,
    at: sale.created_at,
    total: n(sale.total),
    cost: n(sale.cost),
    profit: n(sale.profit),
    cancelled_at: sale.cancelled_at || null,
    cancel_reason: sale.cancel_reason || '',
    invoice_no: sale.invoice_no == null ? null : Number(sale.invoice_no)
  }));

  const expensesToday = rows(todayExpensesResult).map(expense => ({
    id: expense.id,
    category: expense.category,
    amount: n(expense.amount),
    note: expense.note,
    payment_method: expense.payment_method,
    recorded_by: expense.recorded_by,
    at: expense.created_at
  }));

  const returnsTodayResult = await env.DB.prepare(`
    SELECT id, sale_id, total, cost, reason, created_at
    FROM returns
    WHERE created_at >= ? AND created_at < ?
      AND status = 'posted'
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  `).bind(todayRange.from, todayRange.until).all();

  const returnsTodayTotals = await env.DB.prepare(`
    SELECT
      COALESCE(SUM(total), 0) AS total,
      COALESCE(SUM(cost), 0) AS cost,
      COUNT(*) AS count
    FROM returns
    WHERE created_at >= ? AND created_at < ?
      AND status = 'posted'
  `).bind(todayRange.from, todayRange.until).first();

  const returnsMonthTotals = await env.DB.prepare(`
    SELECT
      COALESCE(SUM(total), 0) AS total,
      COALESCE(SUM(cost), 0) AS cost,
      COUNT(*) AS count
    FROM returns
    WHERE created_at >= ? AND created_at < ?
  `).bind(monthRange.from, monthRange.until).first();

  const returnsToday = rows(returnsTodayResult).map(item => ({
    id: item.id,
    sale_id: item.sale_id,
    total: n(item.total),
    cost: n(item.cost),
    reason: item.reason,
    at: item.created_at
  }));

  const returnsTodayTotal = n(returnsTodayTotals?.total);
  const returnsTodayCost = n(returnsTodayTotals?.cost);

  const returnsMonthTotal = n(returnsMonthTotals?.total);
  const returnsMonthCost = n(returnsMonthTotals?.cost);

  const todaySales = n(todaySalesTotals?.sales) - returnsTodayTotal;
  const todayCost = n(todaySalesTotals?.cost) - returnsTodayCost;
  const todayExpenses = n(todayExpenseTotals?.expenses);
  const monthSales = n(monthSalesTotals?.sales) - returnsMonthTotal;
  const monthCost = n(monthSalesTotals?.cost) - returnsMonthCost;
  const monthExpenses = n(monthExpenseTotals?.expenses);

  const payload = {
    settings,
    today: {
      day: today,
      month
    },
    products: rows(productsResult).map(product => ({
      id: product.id,
      name: product.name,
      kind: product.kind,
      unit: product.unit,
      stock_qty: n(product.stock_qty),
      cost_per_unit: n(product.cost_per_unit),
      avg_cost: n(product.avg_cost),
      last_cost: n(product.last_cost),
      sale_price: n(product.sale_price),
      wholesale_price: product.wholesale_price == null ? null : n(product.wholesale_price),
      size_ml: product.size_ml == null ? null : n(product.size_ml),
      category: product.category,
      min_qty: n(product.min_qty),
      code: product.code || "",
      barcode: product.barcode || "",
      manufacturer: product.manufacturer || "",
      pack_unit: product.pack_unit || "",
      pack_factor: n(product.pack_factor),
      pack_price: n(product.pack_price),
      allow_pack_break: n(product.allow_pack_break) ? 1 : 0,
      description: product.description || "",
      image_key: product.image_key || "",
      rev: product.rev || "",
      expiry_date: product.expiry_date || null,
      active: n(product.active) ? 1 : 0
    })),
    totals: {
      today: {
        net: todaySales - todayCost - todayExpenses,
        sales: todaySales,
        cost: todayCost,
        expenses: todayExpenses,
        count: n(todaySalesTotals?.count)
      },
      month: {
        net: monthSales - monthCost - monthExpenses,
        sales: monthSales,
        cost: monthCost,
        expenses: monthExpenses
      },
      returns: {
        today: returnsTodayTotal,
        month: returnsMonthTotal,
        count_today: n(returnsTodayTotals?.count),
        count_month: n(returnsMonthTotals?.count)
      },
      credit: {
        outstanding: money2(n(creditTotals?.outstanding)),
        debtors: n(creditTotals?.debtors),
        customers: rows(customersResult).length,
        collected_today: money2(n(collectedToday?.total))
      }
    },
    customers: rows(customersResult).map(row => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      balance: n(row.balance)
    })),
    sales_today: salesToday,
    returns_today: returnsToday,
    expenses_today: canSeeExpenses ? expensesToday : [],
    expense_categories: canSeeExpenses ? rows(categoriesResult) : [],
    days: rows(daysResult).map(row => row.day).sort()
  };

  if (!canSeeExpenses && payload.totals) {
    for (const period of ["today", "month"]) {
      if (payload.totals[period]) {
        delete payload.totals[period].expenses;
      }
    }
  }

  return stripForRole(payload, role);
}


async function saveState(request, env, currentUser) {
  const body = await readJson(request);

  if (!body || !Array.isArray(body.products)) {
    return errorResponse("invalid_request", 400);
  }

  /* طلب كتابة أصناف صافي ممكن ييجي من غير settings — بنعامله كإعدادات فاضية. */
  if (body.settings === undefined && String(body.intent || '') === 'products') {
    body.settings = {};
  }

  if (
    !body.settings ||
    typeof body.settings !== "object" ||
    Array.isArray(body.settings)
  ) {
    return errorResponse("invalid_request", 400);
  }

  /* الحفظ ده ممكن يبقى حفظ إعدادات أو حفظ أصناف، مش الاتنين مع بعض.
     طلب فيه إعدادات + قائمة أصناف معناه عميل قديم (تاب مفتوح من زمان أو
     نسخة متكاشة) شايل قائمة أسعار قديمة — ولو كتبناها بترجّع أسعار المحل
     لورا. فبنطنّش الأصناف في الحالة دي، وتعديل الأصناف بيفضل لطلبات
     الأصناف لوحدها. */
  const productsIntent = String(body.intent || '') === 'products';
  const settingsGiven = Object.keys(body.settings).length > 0;

  /* طلب فيه إعدادات + قائمة أصناف من غير نية صريحة = عميل قديم مش عارف
     يفرّق. بنرفضه بصوت عالي بدل ما نطنّش الأصناف ونسيب الشاشة تقول
     «اتحفظ» — ضياع صامت لمدخلات المحل أسوأ من رسالة تحديث الصفحة. */
  if (!productsIntent && settingsGiven && body.products.length > 0) {
    return errorResponse("ambiguous_product_write", 400);
  }

  const products = (productsIntent || !settingsGiven) ? body.products : [];

  const statements = [];
  const newProducts = [];
  const existingProducts = [];
  const now = new Date().toISOString();

  /* الضريبة: النسبة رقم بين 0 و100، ولو المفتاح مفتوح النسبة لازم تبقى أكبر من صفر */
  const incomingSettings = body.settings;

  if ('tax_rate' in incomingSettings) {
    const rawRate = incomingSettings.tax_rate;
    const rate = Number(String(rawRate ?? '').trim());

    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return errorResponse("invalid_tax_rate", 400);
    }
  }

  const taxEnabledRaw = String(incomingSettings.tax_enabled ?? '').trim().toLowerCase();
  const taxEnabledOn = taxEnabledRaw === '1' || taxEnabledRaw === 'true' || incomingSettings.tax_enabled === true;

  if (taxEnabledOn) {
    const rate = Number(String(incomingSettings.tax_rate ?? '').trim());

    if (!Number.isFinite(rate) || rate <= 0) {
      return errorResponse("tax_rate_required", 400);
    }
  }

  const settingsChanges = [];
  const secretPattern = /password|hash|secret|token|apikey|api_key/i;

  for (const [key, value] of Object.entries(body.settings)) {
    const normalizedKey = key.toLowerCase();

    if (
      key.length > 100 ||
      normalizedKey.startsWith("admin_") ||
      normalizedKey.includes("password") ||
      normalizedKey.includes("secret")
    ) {
      continue;
    }

    settingsChanges.push({ key, value, secret: secretPattern.test(key) });
  }

  for (const product of products) {
    if (
      !product ||
      typeof product !== "object" ||
      Array.isArray(product) ||
      !String(product.name ?? "").trim()
    ) {
      return errorResponse("invalid_product", 400);
    }

    const id = product.id == null ? null : Number(product.id);
    const kind = String(product.kind ?? "");

    if (
      (id !== null && (!Number.isInteger(id) || id <= 0)) ||
      !["oil", "bottle", "supply", "resale"].includes(kind)
    ) {
      return errorResponse("invalid_product", 400);
    }

    const unit = String(product.unit ?? "");
    const name = String(product.name).trim();
    const stockQty = n(product.stock_qty, NaN);
    const costPerUnit = n(product.cost_per_unit, NaN);
    const salePrice = n(product.sale_price, NaN);
    const wholesalePrice = product.wholesale_price == null
      ? null
      : n(product.wholesale_price, NaN);
    const sizeMl = product.size_ml == null
      ? null
      : n(product.size_ml, NaN);
    const category = String(product.category ?? "");
    const code = String(product.code ?? "").trim();
    const barcode = String(product.barcode ?? "").trim();
    const manufacturer = String(product.manufacturer ?? "").trim();
    const minQty = n(product.min_qty, 0);
    const packUnit = String(product.pack_unit ?? "").trim();
    const packFactor = n(product.pack_factor, 0);
    const packPrice = n(product.pack_price, 0);
    const allowPackBreak = n(product.allow_pack_break) ? 1 : 0;
    const description = String(product.description ?? "").slice(0, 160);
    const imageKey = String(product.image_key ?? "").slice(0, 40);
    const imageRev = String(product.rev ?? "").slice(0, 40);

    if (
      !Number.isFinite(stockQty) ||
      !Number.isFinite(costPerUnit) ||
      !Number.isFinite(salePrice) ||
      (wholesalePrice !== null && !Number.isFinite(wholesalePrice)) ||
      !Number.isFinite(minQty) ||
      (sizeMl !== null && !Number.isFinite(sizeMl)) ||
      stockQty < 0 ||
      costPerUnit < 0 ||
      salePrice < 0 ||
      (wholesalePrice !== null && wholesalePrice < 0) ||
      minQty < 0 ||
      (sizeMl !== null && sizeMl < 0) ||
      !Number.isFinite(packFactor) ||
      !Number.isFinite(packPrice) ||
      packFactor < 0 ||
      packPrice < 0 ||
      (packFactor > 0 && !packUnit) ||
      (packFactor > 0 && packFactor < 1)
    ) {
      return errorResponse("invalid_product", 400);
    }

    const values = {
      id,
      name,
      kind,
      unit,
      stockQty,
      costPerUnit,
      salePrice,
      wholesalePrice,
      sizeMl,
      category,
      minQty,
      code,
      barcode,
      manufacturer,
      packUnit,
      packFactor,
      packPrice,
      allowPackBreak,
      description,
      imageKey,
      imageRev
    };

    if (id === null) {
      newProducts.push(values);
    } else {
      existingProducts.push(values);
    }
  }

  /* التكلفة الحالية للأصناف الموجودة — عشان نعرف التكلفة اتغيرت ولا لأ */
  const existingCostMap = new Map();

  if (existingProducts.length) {
    const ids = existingProducts.map(item => Number(item.id));
    const costRows = await env.DB.prepare(`
      SELECT
        p.id, p.cost_per_unit, p.avg_cost, p.stock_qty,
        p.name, p.kind, p.unit, p.sale_price, p.wholesale_price, p.size_ml,
        p.category, p.min_qty, p.code, p.barcode, p.manufacturer,
        p.pack_unit, p.pack_factor, p.pack_price, p.allow_pack_break,
        p.description,
        (SELECT COUNT(*) FROM stock_movements m WHERE m.product_id = p.id) AS movements
      FROM products p
      WHERE p.id IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(ids)).all();

    for (const row of rows(costRows)) {
      existingCostMap.set(Number(row.id), row);
    }
  }

  /* اللي اتغيّر فعلاً في الأصناف الموجودة — عشان سجل المراجعة يقول
     «مين غيّر السعر» مش «اتحفظت الأصناف» مرة كل ما حد يفتح الشاشة */
  const productAudit = [];

  /* [اسم العمود في القاعدة, المفتاح في الكائن اللي جاي من الطلب, التسمية]
     الاتنين لازم يكونوا هنا: القاعدة snake_case والطلب camelCase، وخلطهم
     كان بيخلي كل حفظ يكتب «السعر بقى null» وهو ما اتغيّرش. */
  const AUDITED_PRODUCT_FIELDS = [
    ['name', 'name', 'الاسم'],
    ['kind', 'kind', 'النوع'],
    ['unit', 'unit', 'الوحدة'],
    ['cost_per_unit', 'costPerUnit', 'التكلفة'],
    ['sale_price', 'salePrice', 'سعر البيع'],
    ['wholesale_price', 'wholesalePrice', 'سعر الجملة'],
    ['size_ml', 'sizeMl', 'الحجم'],
    ['category', 'category', 'التصنيف'],
    ['min_qty', 'minQty', 'حد التنبيه'],
    ['code', 'code', 'الكود'],
    ['barcode', 'barcode', 'الباركود'],
    ['manufacturer', 'manufacturer', 'الماركة'],
    ['pack_unit', 'packUnit', 'وحدة العلبة'],
    ['pack_factor', 'packFactor', 'عدد العلبة'],
    ['pack_price', 'packPrice', 'سعر العلبة'],
    ['allow_pack_break', 'allowPackBreak', 'فتح العلبة'],
    ['description', 'description', 'الوصف']
  ];

  const sameValue = (a, b) => String(a == null ? '' : a) === String(b == null ? '' : b);

  for (const product of existingProducts) {
    const before = existingCostMap.get(Number(product.id));

    if (!before) continue;

    const changed = {};

    for (const [column, key, label] of AUDITED_PRODUCT_FIELDS) {
      const from = before[column];
      const to = product[key];

      if (sameValue(from, to)) continue;

      changed[label] = {
        from: from == null ? null : from,
        to: to == null ? null : to
      };
    }

    if (Object.keys(changed).length) {
      productAudit.push({
        action: 'product.update',
        entityId: product.id,
        details: { name: product.name, changes: changed }
      });
    }
  }

  /* الأصناف الجديدة الأول: التقليم بعد كده مابياكلهمش. صنف جديد لازم يبان
     في السجل مهما كان عدد الأصناف في المحل. */
  const productCreates = newProducts.map(product => ({
    action: 'product.create',
    /* الـid بيتحدد بعد كده في نفس الدالة — بنقراه وقت الكتابة */
    product,
    details: {
      name: product.name,
      sale_price: product.salePrice,
      cost_per_unit: product.costPerUnit,
      stock_qty: product.stockQty,
      kind: product.kind
    }
  }));

  /* الأصناف الجديدة بتاخد ids من بعد آخر id — كده كل الكتابة بتحصل في
     دفعة واحدة ذرّية، بدل إدخال صنف صنف قبل الدفعة (ده اللي كان بيخلّي
     الحفظ ينصف ويضيّع أصناف من غير أي رسالة) */
  const lastIdRow = await env.DB.prepare(
    'SELECT COALESCE(MAX(id), 0) AS last_id FROM products'
  ).first();

  let nextId = n(lastIdRow?.last_id) + 1;

  for (const product of newProducts) {
    product.assignedId = nextId;
    nextId += 1;
  }

  const openingMovements = [];

  for (const product of newProducts) {
    if (product.stockQty > 0) {
      openingMovements.push({
        product_id: product.assignedId,
        qty: product.stockQty,
        cost: product.costPerUnit,
        ref: `opening:${product.assignedId}`
      });
    }
  }

  const costAdjustments = [];

  for (const product of existingProducts) {
    const beforeCost = existingCostMap.get(Number(product.id));
    const oldCost = beforeCost ? n(beforeCost.cost_per_unit) : null;

    if (
      beforeCost &&
      Math.abs(oldCost - n(product.costPerUnit)) > 1e-9 &&
      (n(beforeCost.movements) > 0 || n(beforeCost.avg_cost) > 0)
    ) {
      costAdjustments.push({
        product_id: Number(product.id),
        cost: n(product.costPerUnit),
        note: `تعديل تكلفة الصنف من شاشة المنتجات: ${oldCost} → ${n(product.costPerUnit)}`
      });
    }
  }

  const productJson = (product, withId) => ({
    id: withId ? product.assignedId : product.id,
    name: product.name,
    kind: product.kind,
    unit: product.unit,
    stock_qty: product.stockQty,
    cost_per_unit: product.costPerUnit,
    sale_price: product.salePrice,
    wholesale_price: product.wholesalePrice,
    size_ml: product.sizeMl,
    category: product.category,
    min_qty: product.minQty,
    code: product.code,
    barcode: product.barcode,
    manufacturer: product.manufacturer,
    pack_unit: product.packUnit,
    pack_factor: product.packFactor,
    pack_price: product.packPrice,
    allow_pack_break: product.allowPackBreak,
    description: product.description,
    image_key: product.imageKey,
    rev: product.imageRev
  });

  const newProductRows = newProducts.map(product => productJson(product, true));
  const existingProductRows = existingProducts.map(product => productJson(product, false));

  if (settingsChanges.length) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO settings (key, value, updated_at)
        SELECT json_extract(value, '$.key'), json_extract(value, '$.value'), ?
        FROM json_each(?)
        WHERE true
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `).bind(
        now,
        JSON.stringify(settingsChanges.map(change => ({
          key: change.key,
          value: JSON.stringify(change.value)
        })))
      )
    );
  }

  if (newProductRows.length) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO products (
          id, name, kind, unit, stock_qty,
          cost_per_unit, avg_cost, last_cost,
          sale_price, wholesale_price, size_ml,
          category, min_qty,
          code, barcode, manufacturer,
          pack_unit, pack_factor, pack_price, allow_pack_break,
          description, image_key, rev,
          created_at, updated_at
        )
        SELECT
          json_extract(value, '$.id'),
          json_extract(value, '$.name'),
          json_extract(value, '$.kind'),
          json_extract(value, '$.unit'),
          json_extract(value, '$.stock_qty'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.sale_price'),
          json_extract(value, '$.wholesale_price'),
          json_extract(value, '$.size_ml'),
          json_extract(value, '$.category'),
          json_extract(value, '$.min_qty'),
          json_extract(value, '$.code'),
          json_extract(value, '$.barcode'),
          json_extract(value, '$.manufacturer'),
          json_extract(value, '$.pack_unit'),
          json_extract(value, '$.pack_factor'),
          json_extract(value, '$.pack_price'),
          json_extract(value, '$.allow_pack_break'),
          json_extract(value, '$.description'),
          json_extract(value, '$.image_key'),
          json_extract(value, '$.rev'),
          ?, ?
        FROM json_each(?)
      `).bind(now, now, JSON.stringify(newProductRows))
    );
  }

  if (existingProductRows.length) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO products (
          id, name, kind, unit, stock_qty,
          cost_per_unit, avg_cost, last_cost,
          sale_price, wholesale_price, size_ml,
          category, min_qty,
          code, barcode, manufacturer,
          pack_unit, pack_factor, pack_price, allow_pack_break,
          description, image_key, rev,
          created_at, updated_at
        )
        SELECT
          json_extract(value, '$.id'),
          json_extract(value, '$.name'),
          json_extract(value, '$.kind'),
          json_extract(value, '$.unit'),
          json_extract(value, '$.stock_qty'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.cost_per_unit'),
          json_extract(value, '$.sale_price'),
          json_extract(value, '$.wholesale_price'),
          json_extract(value, '$.size_ml'),
          json_extract(value, '$.category'),
          json_extract(value, '$.min_qty'),
          json_extract(value, '$.code'),
          json_extract(value, '$.barcode'),
          json_extract(value, '$.manufacturer'),
          json_extract(value, '$.pack_unit'),
          json_extract(value, '$.pack_factor'),
          json_extract(value, '$.pack_price'),
          json_extract(value, '$.allow_pack_break'),
          json_extract(value, '$.description'),
          json_extract(value, '$.image_key'),
          json_extract(value, '$.rev'),
          COALESCE(
            (SELECT created_at FROM products WHERE id = json_extract(value, '$.id')),
            ?
          ),
          ?
        FROM json_each(?)
        WHERE true
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          unit = excluded.unit,
          stock_qty = products.stock_qty,
          cost_per_unit = excluded.cost_per_unit,
          /* المتوسط وآخر تكلفة محسوبين من تاريخ الحركات — مش بيتكتبوا من شاشة المنتجات */
          avg_cost = products.avg_cost,
          last_cost = products.last_cost,
          sale_price = excluded.sale_price,
          wholesale_price = excluded.wholesale_price,
          size_ml = excluded.size_ml,
          category = excluded.category,
          min_qty = excluded.min_qty,
          code = excluded.code,
          barcode = excluded.barcode,
          manufacturer = excluded.manufacturer,
          pack_unit = excluded.pack_unit,
          pack_factor = excluded.pack_factor,
          pack_price = excluded.pack_price,
          allow_pack_break = excluded.allow_pack_break,
          description = excluded.description,
          image_key = excluded.image_key,
          rev = excluded.rev,
          updated_at = excluded.updated_at
      `).bind(now, now, JSON.stringify(existingProductRows))
    );
  }

  if (openingMovements.length) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty, unit_cost,
          reference_id, note, created_at, user_id
        )
        SELECT
          json_extract(value, '$.product_id'),
          'stock_in',
          json_extract(value, '$.qty'),
          json_extract(value, '$.cost'),
          json_extract(value, '$.ref'),
          'رصيد افتتاحي',
          ?, ?
        FROM json_each(?)
      `).bind(now, currentUser.id, JSON.stringify(openingMovements))
    );
  }

  if (costAdjustments.length) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty, unit_cost,
          reference_id, note, created_at, user_id
        )
        SELECT
          json_extract(value, '$.product_id'),
          'cost_adjustment',
          0,
          json_extract(value, '$.cost'),
          NULL,
          json_extract(value, '$.note'),
          ?, ?
        FROM json_each(?)
      `).bind(now, currentUser?.id ?? null, JSON.stringify(costAdjustments))
    );
  }

  let settingsAudit = [];

  if (settingsChanges.length) {
    try {
      /* المفاتيح جاية من الطلب — قائمة JSON بباراميتر واحد بدل ? لكل مفتاح */
      const previousRows = await env.DB.prepare(
        "SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))"
      ).bind(JSON.stringify(settingsChanges.map(change => change.key))).all();

      const previous = new Map();

      for (const row of rows(previousRows)) {
        previous.set(String(row.key), row.value);
      }

      settingsAudit = settingsChanges.map(change => {
        const before = previous.has(change.key)
          ? parseJsonSafe(previous.get(change.key))
          : null;
        const after = change.value;

        if (change.secret) {
          return {
            key: change.key,
            from: before == null ? null : "***",
            to: after == null ? null : "***"
          };
        }

        return {
          key: change.key,
          from: before,
          to: after
        };
      });
    } catch (error) {
      settingsAudit = [];
    }
  }

  if (statements.length) {
    try {
      await env.DB.batch(statements);
    } catch (error) {
      const message = String(error?.message || error || '');

      if (
        message.includes('UNIQUE constraint failed: products.code')
      ) {
        return errorResponse('duplicate_product_code', 400);
      }

      if (
        message.includes('UNIQUE constraint failed: products.barcode')
      ) {
        return errorResponse('duplicate_product_barcode', 400);
      }

      const errorId = await logError(env, error, {
        method: 'POST',
        path: '/api/state',
        userId: currentUser?.id ?? null
      });

      return json({ error: 'server_error', error_id: errorId }, 500);
    }
  }

  await writeAuditMany(env, currentUser, [
    ...productCreates,
    ...productAudit.slice(0, 200)
  ].map(entry => ({
    action: entry.action,
    entity: 'product',
    entityId: entry.entityId ?? entry.product?.assignedId ?? null,
    details: entry.details
  })));

  await writeAudit(env, currentUser, {
    action: 'settings.update',
    entity: 'settings',
    details: {
      products: Array.isArray(body.products) ? body.products.length : 0,
      keys: Object.keys(body.settings || {}).slice(0, 40),
      changes: settingsAudit.slice(0, 60)
    }
  });

  return json({ ok: true });
}


async function getSale(request, env, id) {
  const sale = await env.DB.prepare(`
    SELECT
      s.id, s.created_at, s.total, s.subtotal, s.cost, s.profit,
      s.discount, s.override, s.customer_id, s.paid, s.remaining,
      s.line_discount_total, s.payment_method,
      s.invoice_no, s.invoice_type,
      s.cancelled_at, s.cancel_reason,
      COALESCE(s.tax_rate, 0) AS tax_rate,
      COALESCE(s.tax_amount, 0) AS tax_amount,
      c.name AS customer_name, c.phone AS customer_phone
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    WHERE s.id = ?
  `).bind(id).first();

  if (!sale) return errorResponse("not_found", 404);

  const itemsResult = await env.DB.prepare(`
    SELECT si.id, si.name, si.type, si.qty, si.price, si.cost, si.line_total,
           si.product_id, si.unit_kind, si.factor, si.base_qty,
           si.discount_mode, si.discount_value,
           si.line_discount, si.net_line_total, si.size_ml,
           p.unit AS base_unit, p.pack_unit AS pack_unit
    FROM sale_items si
    LEFT JOIN products p ON p.id = si.product_id
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `).bind(id).all();

  const saleReturnsResult = await env.DB.prepare(`
    SELECT
      r.id, r.created_at, r.total, COALESCE(r.tax_amount, 0) AS tax_amount,
      r.reason,
      (SELECT COALESCE(SUM(f.amount), 0) FROM refunds f WHERE f.return_id = r.id) AS refund_amount,
      (SELECT COUNT(*) FROM return_items ri WHERE ri.return_id = r.id) AS items_count
    FROM returns r
    WHERE r.sale_id = ? AND r.status = 'posted'
    ORDER BY r.created_at ASC, r.id ASC
  `).bind(id).all();

  const saleReturns = rows(saleReturnsResult).map(item => ({
    id: item.id,
    at: item.created_at,
    total: money2(n(item.total) + n(item.tax_amount)),
    reason: item.reason || "",
    refund: money2(n(item.refund_amount)),
    items_count: n(item.items_count)
  }));

  const saleGross = money2(n(sale.total) + n(sale.tax_amount));
  const returnsGross = money2(
    saleReturns.reduce((sum, item) => money2(sum + n(item.total)), 0)
  );

  return json({
    returns: saleReturns,
    returns_total: returnsGross,
    net_after_returns: money2(Math.max(0, saleGross - returnsGross)),
    sale: {
      id: sale.id,
      at: sale.created_at,
      total: sale.total,
      subtotal: sale.subtotal,
      cost: sale.cost,
      profit: sale.profit,
      discount: sale.discount,
      line_discount_total: n(sale.line_discount_total) || 0,
      override: Boolean(sale.override),
      customer_id: sale.customer_id,
      customer_name: sale.customer_name || null,
      customer_phone: sale.customer_phone || "",
      paid: n(sale.paid),
      remaining: n(sale.remaining),
      payment_method: sale.payment_method || "cash",
      invoice_no: sale.invoice_no == null ? null : Number(sale.invoice_no),
      invoice_type: sale.invoice_type || "sale",
      cancelled_at: sale.cancelled_at || null,
      cancel_reason: sale.cancel_reason || "",
      tax_rate: n(sale.tax_rate),
      tax_amount: n(sale.tax_amount)
    },
    items: rows(itemsResult).map(item => ({
      id: item.id,
      name: item.name,
      type: item.type,
      qty: item.qty,
      price: item.price,
      cost: item.cost,
      line_total: item.line_total,
      discount_mode: item.discount_mode || "amount",
      discount_value: n(item.discount_value) || 0,
      line_discount: n(item.line_discount) || 0,
      net_line_total: n(item.net_line_total) || n(item.line_total),
      size_ml: item.size_ml == null ? null : n(item.size_ml),
      product_id: item.product_id,
      unit_kind: item.unit_kind || "base",
      factor: n(item.factor) || 1,
      base_qty: n(item.base_qty) || n(item.qty),
      unit_label: item.unit_kind === "pack"
        ? (item.pack_unit || "علبة")
        : (item.base_unit || "قطعة")
    }))
  });
}


function money2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

// مكونات البند اللي لازم ترجع للمخزون لما يترجع منه كمية
function returnRequirements(item, qty) {
  const requirements = [];

  const push = (productId, amount) => {
    const id = Number(productId);
    const value = Number(amount);

    if (!Number.isInteger(id) || id <= 0) return;
    if (!Number.isFinite(value) || value <= 0) return;

    requirements.push({ product_id: id, qty: value });
  };

  if (item.type === "item") {
    push(item.product_id, qty);
    return requirements;
  }

  push(item.bottle_id, qty);

  let oils = [];

  try {
    oils = JSON.parse(item.oils || "[]");
  } catch {
    oils = [];
  }

  if (Array.isArray(oils)) {
    for (const oil of oils) {
      push(oil?.product_id, n(oil?.grams) * qty);
    }
  }

  push(item.alcohol_id, n(item.alcohol_g) * qty);
  push(item.bag_id, n(item.bag_qty) * qty);

  return requirements;
}


function purchaseNumber(now) {
  const day = cairoDate(new Date(now)).replace(/-/g, "");
  return `P-${day}-${randomHex(3).toUpperCase()}`;
}

async function currencyValue(env) {
  const row = await env.DB.prepare(
    "SELECT value FROM settings WHERE key = 'currency' LIMIT 1"
  ).first();

  if (!row) return "";

  try {
    return JSON.parse(row.value);
  } catch {
    return row.value || "";
  }
}

/* مورد: صلاحية suppliers أو مدير — والمدير دايمًا مسموح */
async function canManageSuppliers(env, currentUser) {
  if (!currentUser) return false;
  if (currentUser.role === "manager") return true;
  return hasPermission(env, currentUser, "suppliers");
}

/* تليفون المورد: أرقام ومسافات و+ وشرطة، من 7 لـ15 رقم */
function normalizeSupplierPhone(value) {
  const raw = String(value ?? "").trim().slice(0, 40);

  if (!raw) return { ok: true, phone: "" };

  if (!/^[+]?[\d\s-]+$/.test(raw)) return { ok: false };

  const digits = raw.replace(/\D/g, "");

  if (digits.length < 7 || digits.length > 15) return { ok: false };

  return { ok: true, phone: raw };
}

/* نفس الاسم بنفس التليفون ممنوع — لكن نفس الاسم بتليفون مختلف مسموح */
async function supplierDuplicate(env, name, phone, exceptId) {
  const row = await env.DB.prepare(`
    SELECT id FROM suppliers
    WHERE name = ? COLLATE NOCASE
      AND phone = ?
      AND (? IS NULL OR id != ?)
    LIMIT 1
  `).bind(name, phone, exceptId ?? null, exceptId ?? null).first();

  return !!row;
}

async function getSupplier(env, id, options = {}) {
  const supplierId = Number(id);

  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const supplier = await env.DB.prepare(`
    SELECT
      s.id, s.name, s.phone, s.note, s.created_at, s.updated_at,
      COUNT(p.id) AS purchases_count,
      COALESCE(SUM(p.remaining), 0) AS balance,
      MAX(p.purchase_date) AS last_purchase_date
    FROM suppliers s
    LEFT JOIN purchases p
      ON p.supplier_id = s.id AND p.status <> 'canceled'
    WHERE s.id = ?
    GROUP BY s.id
    LIMIT 1
  `).bind(supplierId).first();

  if (!supplier) return errorResponse("not_found", 404);

  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(options.from || ""))
    ? String(options.from)
    : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(options.to || ""))
    ? String(options.to)
    : null;

  /* حدود اليوم بتوقيت القاهرة للدفعات (created_at فيه وقت).
     تواريخ فواتير الشراء عمود تاريخ بحت، فمقارنتها بالتاريخ نفسه صح. */
  const fromUtc = from ? cairoMidnightUtc(from) : null;
  const toUtc = to ? cairoMidnightUtc(shiftIsoDate(to, 1)) : null;

  const purchasesResult = await env.DB.prepare(`
    SELECT
      p.id, p.number, p.purchase_date, p.total, p.paid, p.remaining,
      p.payment_method, p.status
    FROM purchases p
    WHERE p.supplier_id = ? AND p.status <> 'canceled'
      AND (? IS NULL OR date(p.purchase_date) >= date(?))
      AND (? IS NULL OR date(p.purchase_date) <= date(?))
    ORDER BY p.purchase_date ASC, p.id ASC
  `).bind(supplierId, from, from, to, to).all();

  const paymentsResult = await env.DB.prepare(`
    SELECT id, amount, method, note, created_at, created_by
    FROM supplier_payments
    WHERE supplier_id = ?
      AND (? IS NULL OR created_at >= ?)
      AND (? IS NULL OR created_at < ?)
    ORDER BY created_at DESC, id DESC
  `).bind(supplierId, fromUtc, fromUtc, toUtc, toUtc).all();

  /* الرصيد الجاري: بنمشي على الحركات بالترتيب الزمني ونحسب رصيد بعد كل حركة */
  const ledger = [
    ...rows(purchasesResult).map(item => ({
      at: String(item.purchase_date || ""),
      kind: "purchase",
      ref: item.number,
      debit: n(item.total),
      /* المدفوع على الفاتورة مش بنحسبه هنا — الدفعات بتيجي كسطور لوحدها،
         وإلا الفلوس كانت بتتحسب مرتين والرصيد الجاري يطلع سالب */
      credit: 0
    })),
    ...rows(paymentsResult).map(item => ({
      at: String(item.created_at || ""),
      kind: "payment",
      ref: "",
      debit: 0,
      credit: n(item.amount)
    }))
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));

  /* رصيد افتتاحي للمورد: كل حركة قبل «من» */
  let opening = 0;

  if (from) {
    const beforePurchases = await env.DB.prepare(`
      SELECT COALESCE(SUM(total), 0) AS total
      FROM purchases
      WHERE supplier_id = ? AND status <> 'canceled'
        AND date(purchase_date) < date(?)
    `).bind(supplierId, from).first();

    const beforePayments = await env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM supplier_payments
      WHERE supplier_id = ?
        AND created_at < ?
    `).bind(supplierId, fromUtc).first();

    opening = money2(n(beforePurchases?.total) - n(beforePayments?.total));
  }

  let running = opening;
  const ledgerRows = ledger.map(item => {
    running = money2(running + item.debit - item.credit);
    return { ...item, balance: running };
  });

  if (from) {
    ledgerRows.unshift({
      at: "",
      kind: "opening",
      ref: "",
      debit: 0,
      credit: 0,
      balance: opening
    });
  }

  return json({
    currency: await currencyValue(env),
    opening,
    supplier: {
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone,
      note: supplier.note,
      balance: n(supplier.balance),
      purchases_count: n(supplier.purchases_count),
      last_purchase_date: supplier.last_purchase_date || null,
      created_at: supplier.created_at,
      updated_at: supplier.updated_at
    },
    purchases: rows(purchasesResult).map(item => ({
      id: item.id,
      number: item.number,
      purchase_date: item.purchase_date,
      total: n(item.total),
      paid: n(item.paid),
      remaining: n(item.remaining),
      payment_method: item.payment_method,
      status: item.status
    })),
    payments: rows(paymentsResult).map(item => ({
      id: item.id,
      amount: n(item.amount),
      method: item.method,
      note: item.note,
      created_at: item.created_at,
      created_by: item.created_by
    })),
    from,
    to,
    ledger: ledgerRows
  });
}

async function updateSupplier(request, env, id, currentUser) {
  const supplierId = Number(id);

  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  const name = String(body.name ?? "").trim();

  if (!name || name.length > 120) {
    return errorResponse("invalid_name", 400);
  }

  const phoneCheck = normalizeSupplierPhone(body.phone);

  if (!phoneCheck.ok) return errorResponse("invalid_phone", 400);

  const phone = phoneCheck.phone;
  const note = String(body.note ?? "").trim().slice(0, 300);
  const now = new Date().toISOString();

  const existing = await env.DB.prepare(
    "SELECT id, name, phone, note FROM suppliers WHERE id = ?"
  ).bind(supplierId).first();

  if (!existing) return errorResponse("not_found", 404);

  if (await supplierDuplicate(env, name, phone, supplierId)) {
    return errorResponse("duplicate_supplier", 409);
  }

  await env.DB.prepare(`
    UPDATE suppliers
    SET name = ?, phone = ?, note = ?, updated_at = ?
    WHERE id = ?
  `).bind(name, phone, note, now, supplierId).run();

  await writeAudit(env, currentUser, {
    action: 'supplier.update',
    entity: 'supplier',
    entityId: supplierId,
    details: {
      changes: [
        { key: 'name', from: existing.name, to: name },
        { key: 'phone', from: existing.phone, to: phone },
        { key: 'note', from: existing.note, to: note }
      ].filter(change => String(change.from) !== String(change.to))
    }
  });

  return json({ ok: true, supplier: { id: supplierId, name, phone, note } });
}

async function deleteSupplier(env, id, currentUser) {
  const supplierId = Number(id);

  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const existing = await env.DB.prepare(
    "SELECT id, name, phone FROM suppliers WHERE id = ?"
  ).bind(supplierId).first();

  if (!existing) return errorResponse("not_found", 404);

  const used = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM purchases WHERE supplier_id = ? AND status <> 'canceled'"
  ).bind(supplierId).first();

  if (n(used?.c) > 0) return errorResponse("supplier_in_use", 409);

  await env.DB.prepare("DELETE FROM suppliers WHERE id = ?").bind(supplierId).run();

  await writeAudit(env, currentUser, {
    action: 'supplier.delete',
    entity: 'supplier',
    entityId: supplierId,
    details: { name: existing.name, phone: existing.phone }
  });

  return json({ ok: true });
}

async function recordDrawerMovement(env, kind, amount, reason, reference, userId) {
  const shift = await env.DB.prepare(
    "SELECT id FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1"
  ).first();

  if (!shift) return { ok: false, error: "shift_required" };

  await env.DB.prepare(`
    INSERT INTO drawer_movements (
      shift_id, kind, amount, reason, reference, user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    shift.id, kind, money2(amount), reason, reference, userId ?? null, new Date().toISOString()
  ).run();

  return { ok: true, shift_id: shift.id };
}


async function paySupplier(request, env, currentUser, id) {
  const supplierId = Number(id);

  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  const amountRaw = Number(body.amount);

  if (!Number.isFinite(amountRaw) || amountRaw <= 0) {
    return errorResponse("invalid_amount", 400);
  }

  const amount = money2(amountRaw);
  const method = String(body.method || "cash");

  if (!["cash", "transfer"].includes(method)) {
    return errorResponse("invalid_method", 400);
  }

  const note = String(body.note ?? "").trim().slice(0, 300);

  const supplier = await env.DB.prepare(
    "SELECT id, name FROM suppliers WHERE id = ?"
  ).bind(supplierId).first();

  if (!supplier) return errorResponse("not_found", 404);

  const openPurchasesResult = await env.DB.prepare(`
    SELECT id, paid, remaining
    FROM purchases
    WHERE supplier_id = ? AND status <> 'canceled' AND remaining > 0
    ORDER BY purchase_date ASC, id ASC
  `).bind(supplierId).all();

  const openPurchases = rows(openPurchasesResult);
  const totalOpen = money2(openPurchases.reduce((sum, item) => sum + n(item.remaining), 0));

  if (amount > totalOpen) {
    return errorResponse("invalid_amount", 400);
  }

  if (method === "cash") {
    const openShift = await env.DB.prepare(
      "SELECT id FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1"
    ).first();

    if (!openShift) {
      return errorResponse("shift_required", 400);
    }
  }

  const now = new Date().toISOString();
  const createdBy = String(currentUser?.username ?? "").trim().slice(0, 120);

  /* حركة الدرج بتتحسب هنا قبل أي كتابة، عشان لو مفيش وردية مفيش حاجة تتكتب */
  let shiftId = null;

  if (method === "cash") {
    const openShift = await env.DB.prepare(
      "SELECT id FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1"
    ).first();

    shiftId = openShift?.id ?? null;
  }

  let left = amount;
  const statements = [];

  for (const purchase of openPurchases) {
    if (left <= 0) break;

    const remaining = n(purchase.remaining);
    const apply = money2(Math.min(remaining, left));
    const newRemaining = money2(remaining - apply);
    const newPaid = money2(n(purchase.paid) + apply);

    statements.push(
      env.DB.prepare(`
        UPDATE purchases
        SET remaining = ?, paid = ?, updated_at = ?
        WHERE id = ?
      `).bind(newRemaining, newPaid, now, purchase.id)
    );

    left = money2(left - apply);
  }

  const nextIdRow = await env.DB.prepare(
    "SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM supplier_payments"
  ).first();

  const paymentId = Number(nextIdRow?.next_id || 1);

  /* كل حاجة في batch واحدة: الدفعة + أرصدة الفواتير + حركة الدرج.
     لو أي واحدة فشلت، D1 بيرجع الكل (rollback) ومفيش نص عملية. */
  const batchStatements = [
    env.DB.prepare(`
      INSERT INTO supplier_payments (id, supplier_id, amount, method, note, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(paymentId, supplierId, amount, method, note, now, createdBy),
    ...statements
  ];

  if (method === "cash") {
    batchStatements.push(
      env.DB.prepare(`
        INSERT INTO drawer_movements (
          shift_id, kind, amount, reason, reference, user_id, created_at
        ) VALUES (?, 'cash_out', ?, ?, ?, ?, ?)
      `).bind(
        shiftId,
        money2(amount),
        "دفعة مورد: " + (supplier.name || ""),
        "supplier_payment:" + paymentId,
        currentUser?.id ?? null,
        now
      )
    );
  }

  try {
    await env.DB.batch(batchStatements);
  } catch (error) {
    console.error("Misk: supplier payment failed.", error);
    return errorResponse("payment_failed", 500);
  }

  const balanceResult = await env.DB.prepare(
    "SELECT COALESCE(SUM(remaining), 0) AS balance FROM purchases WHERE supplier_id = ? AND status <> 'canceled'"
  ).bind(supplierId).first();

  await writeAudit(env, currentUser, {
    action: 'supplier.payment',
    entity: 'supplier',
    entityId: supplierId,
    details: {
      amount,
      method,
      note,
      payment_id: paymentId,
      applied_to: openPurchases
        .filter(item => n(item.remaining) > 0)
        .map(item => item.id),
      balance_after: n(balanceResult?.balance)
    }
  });

  return json({
    ok: true,
    paid: amount,
    balance: n(balanceResult?.balance)
  });
}

async function listSuppliers(request, env, currentUser) {
  if (!(await hasPermission(env, currentUser, "suppliers"))) {
    return errorResponse("forbidden", 403);
  }

  const result = await env.DB.prepare(`
    SELECT
      s.id, s.name, s.phone, s.note, s.created_at, s.updated_at,
      COUNT(p.id) AS purchases_count,
      COALESCE(SUM(p.remaining), 0) AS balance,
      MAX(p.purchase_date) AS last_purchase_date
    FROM suppliers s
    LEFT JOIN purchases p
      ON p.supplier_id = s.id AND p.status <> 'canceled'
    GROUP BY s.id
    ORDER BY s.name COLLATE NOCASE ASC
  `).all();

  const supplierRows = rows(result);

  const totalOutstanding = money2(
    supplierRows.reduce((sum, row) => sum + n(row.balance), 0)
  );

  const topBalance = supplierRows.reduce(
    (max, row) => Math.max(max, n(row.balance)),
    0
  );

  return json({
    currency: await currencyValue(env),
    can_edit: await canManageSuppliers(env, currentUser),
    totals: {
      count: supplierRows.length,
      outstanding: totalOutstanding,
      top_balance: money2(topBalance),
      with_balance: supplierRows.filter(row => n(row.balance) > 0).length
    },
    suppliers: supplierRows.map(row => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      note: row.note,
      balance: n(row.balance),
      purchases_count: n(row.purchases_count),
      last_purchase_date: row.last_purchase_date || null,
      created_at: row.created_at,
      updated_at: row.updated_at
    }))
  });
}

async function createSupplier(request, env, currentUser) {
  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  const name = String(body.name ?? "").trim();

  if (!name || name.length > 120) {
    return errorResponse("invalid_name", 400);
  }

  const phoneCheck = normalizeSupplierPhone(body.phone);

  if (!phoneCheck.ok) return errorResponse("invalid_phone", 400);

  const phone = phoneCheck.phone;
  const note = String(body.note ?? "").trim().slice(0, 300);
  const now = new Date().toISOString();

  if (await supplierDuplicate(env, name, phone, null)) {
    return errorResponse("duplicate_supplier", 409);
  }

  const result = await env.DB.prepare(`
    INSERT INTO suppliers (name, phone, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).bind(name, phone, note, now, now).run();

  const newId = Number(result.meta?.last_row_id || 0);

  await writeAudit(env, currentUser, {
    action: 'supplier.create',
    entity: 'supplier',
    entityId: newId,
    details: { name, phone, note }
  });

  return json({
    ok: true,
    supplier: {
      id: newId,
      name,
      phone,
      note
    }
  });
}

async function listPurchases(url, env) {
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0
    ? Math.min(limitParam, 50)
    : 20;

  const purchasesResult = await env.DB.prepare(`
    SELECT
      p.id, p.number, p.supplier_id, p.purchase_date,
      p.subtotal, p.discount, p.total, p.paid, p.remaining,
      p.payment_method, p.status, p.note, p.created_at,
      s.name AS supplier_name
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ?
  `).bind(limit).all();

  const purchases = rows(purchasesResult);
  const currency = await currencyValue(env);

  if (!purchases.length) {
    const emptySuppliers = await env.DB.prepare(
      "SELECT id, name, phone FROM suppliers ORDER BY name COLLATE NOCASE ASC"
    ).all();
    const emptyProducts = await env.DB.prepare(
      "SELECT id, name, unit, stock_qty, cost_per_unit, avg_cost FROM products ORDER BY name COLLATE NOCASE ASC"
    ).all();

    return json({
      currency,
      purchases: [],
      suppliers: rows(emptySuppliers),
      products: rows(emptyProducts)
    });
  }

  const ids = purchases.map(item => item.id);

  const itemsResult = await env.DB.prepare(`
    SELECT
      pi.id, pi.purchase_id, pi.product_id, pi.qty,
      pi.received_qty, pi.unit_cost, pi.line_total,
      pr.name AS product_name, pr.unit
    FROM purchase_items pi
    LEFT JOIN products pr ON pr.id = pi.product_id
    WHERE pi.purchase_id IN (SELECT value FROM json_each(?))
    ORDER BY pi.id ASC
  `).bind(JSON.stringify(ids)).all();

  const itemsByPurchase = new Map();

  for (const item of rows(itemsResult)) {
    if (!itemsByPurchase.has(item.purchase_id)) {
      itemsByPurchase.set(item.purchase_id, []);
    }

    itemsByPurchase.get(item.purchase_id).push({
      id: item.id,
      product_id: item.product_id,
      name: item.product_name || "",
      unit: item.unit || "",
      qty: n(item.qty),
      received_qty: n(item.received_qty),
      unit_cost: n(item.unit_cost),
      line_total: n(item.line_total)
    });
  }

  const supplierRows = await env.DB.prepare(
    "SELECT id, name, phone FROM suppliers ORDER BY name COLLATE NOCASE ASC"
  ).all();

  const productRows = await env.DB.prepare(
    "SELECT id, name, unit, stock_qty, cost_per_unit, avg_cost FROM products ORDER BY name COLLATE NOCASE ASC"
  ).all();

  return json({
    currency,
    suppliers: rows(supplierRows),
    products: rows(productRows),
    purchases: purchases.map(item => ({
      id: item.id,
      number: item.number,
      supplier_id: item.supplier_id,
      supplier_name: item.supplier_name || "",
      purchase_date: item.purchase_date,
      subtotal: n(item.subtotal),
      discount: n(item.discount),
      total: n(item.total),
      paid: n(item.paid),
      remaining: n(item.remaining),
      payment_method: item.payment_method,
      status: item.status,
      note: item.note,
      at: item.created_at,
      items: itemsByPurchase.get(item.id) || []
    }))
  });
}


async function recalcCustomerBalance(env, customerId) {
  const id = Number(customerId);

  if (!Number.isInteger(id) || id <= 0) return;

  await env.DB.prepare(`
    UPDATE customers
    SET balance = COALESCE((
      SELECT SUM(remaining) FROM sales WHERE customer_id = ? AND cancelled_at IS NULL AND cancelled_at IS NULL AND cancelled_at IS NULL
    ), 0),
    updated_at = ?
    WHERE id = ?
  `).bind(id, new Date().toISOString(), id).run();
}

async function blendPermissionAllowed(env, user) {
  if (user.role === "manager") return true;

  const row = await env.DB.prepare(`
    SELECT g.allowed
    FROM user_roles ur
    JOIN role_grants g ON g.role_id = ur.role_id
    WHERE ur.user_id = ?
      AND g.permission = 'blends.manage'
  `).bind(user.id).first();

  return row?.allowed === 1;
}


async function listCustomerBlends(env, customerId) {
  const result = await env.DB.prepare(`
    SELECT *
    FROM customer_blends
    WHERE customer_id = ?
    ORDER BY created_at DESC, id DESC
  `).bind(customerId).all();

  const blendRows = rows(result);

  if (blendRows.length === 0) {
    return [];
  }

  const parsedOils = [];
  const productIdSet = new Set();

  for (const row of blendRows) {
    let oils = [];
    try {
      const parsed = JSON.parse(row.oils);
      if (Array.isArray(parsed)) oils = parsed;
    } catch {
      oils = [];
    }

    parsedOils.push(oils);

    for (const oil of oils) {
      const pid = oil && oil.product_id != null ? Number(oil.product_id) : null;
      if (Number.isInteger(pid) && pid > 0) {
        productIdSet.add(pid);
      }
    }
  }

  const productNames = new Map();

  if (productIdSet.size > 0) {
    const ids = [...productIdSet];

    const productsResult = await env.DB.prepare(`
      SELECT id, name
      FROM products
      WHERE id IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(ids)).all();

    for (const product of rows(productsResult)) {
      productNames.set(Number(product.id), product.name || "");
    }
  }

  return blendRows.map((row, index) => {
    const oils = parsedOils[index].map(oil => {
      const pid = oil && oil.product_id != null ? Number(oil.product_id) : null;
      const name = pid != null ? (productNames.get(pid) || "") : "";
      const grams = oil && oil.grams != null ? Number(oil.grams) : null;

      return {
        ...oil,
        name,
        ml: grams
      };
    });

    return {
      ...row,
      oils
    };
  });
}

async function createBlend(request, env, currentUser) {
  if (!(await blendPermissionAllowed(env, currentUser))) {
    return json({ error: "forbidden" }, 403);
  }

  const body = await request.json();
  const customerId = Number(body.customer_id);

  if (!Number.isInteger(customerId) || customerId <= 0) {
    return json({ error: "invalid_customer" }, 400);
  }

  const customer = await env.DB.prepare(`
    SELECT id FROM customers WHERE id = ?
  `).bind(customerId).first();

  if (!customer) {
    return json({ error: "customer_not_found" }, 404);
  }

  const oils = JSON.stringify(body.oils ?? []);

  const result = await env.DB.prepare(`
    INSERT INTO customer_blends (
      customer_id, name, bottle_id, oils,
      alcohol_id, alcohol_g, bag_id, bag_qty,
      sale_price, created_by
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    customerId,
    body.name,
    body.bottle_id ?? null,
    oils,
    body.alcohol_id ?? null,
    body.alcohol_g ?? 0,
    body.bag_id ?? null,
    body.bag_qty ?? 0,
    body.sale_price ?? 0,
    currentUser.id
  ).run();

  const blend = await env.DB.prepare(`
    SELECT * FROM customer_blends WHERE id = ?
  `).bind(result.meta.last_row_id).first();

  return json({
    blend: {
      ...blend,
      oils: JSON.parse(blend.oils)
    }
  }, 201);
}

async function deleteBlend(env, id, currentUser) {
  if (!(await blendPermissionAllowed(env, currentUser))) {
    return json({ error: "forbidden" }, 403);
  }

  const blend = await env.DB.prepare(`
    SELECT id FROM customer_blends WHERE id = ?
  `).bind(id).first();

  if (!blend) {
    return json({ error: "not_found" }, 404);
  }

  await env.DB.prepare(`
    DELETE FROM customer_blends WHERE id = ?
  `).bind(id).run();

  return json({ ok: true });
}

async function listCustomers(env, currentUser) {
  const canSeeCustomers = await hasPermission(env, currentUser, "customers");
  const canSeeSales = canSeeCustomers || (await hasPermission(env, currentUser, "sales"));

  if (!canSeeSales) {
    return errorResponse("forbidden", 403);
  }

  const result = await env.DB.prepare(`
    SELECT
      c.id, c.name, c.phone, c.note, c.balance,
      c.created_at, c.updated_at,
      COUNT(s.id) AS sales_count,
      COALESCE(SUM(s.remaining), 0) AS outstanding,
      MAX(s.created_at) AS last_sale_at
    FROM customers c
    LEFT JOIN sales s ON s.customer_id = c.id
    GROUP BY c.id
    ORDER BY c.name COLLATE NOCASE ASC
  `).all();

  const customers = rows(result);

  return json({
    currency: await currencyValue(env),
    total_outstanding: canSeeCustomers
      ? money2(customers.reduce((total, row) => total + n(row.outstanding), 0))
      : 0,
    customers: customers.map(row => (canSeeCustomers ? {
      id: row.id,
      name: row.name,
      phone: row.phone,
      note: row.note,
      balance: n(row.outstanding),
      sales_count: n(row.sales_count),
      last_sale_at: row.last_sale_at || null,
      created_at: row.created_at,
      updated_at: row.updated_at
    } : {
      /* من غير صلاحية العملاء: الاسم والتليفون بس، من غير أرصدة */
      id: row.id,
      name: row.name,
      phone: row.phone
    }))
  });
}

/* عميل: صلاحية customers أو مدير — والمدير دايمًا مسموح */
async function canManageCustomers(env, currentUser) {
  if (!currentUser) return false;
  if (currentUser.role === "manager") return true;
  return hasPermission(env, currentUser, "customers");
}

/* تليفون العميل: أرقام ومسافات و+ وشرطة، من 7 لـ15 رقم */
function normalizeCustomerPhone(value) {
  const raw = String(value ?? "").trim().slice(0, 40);

  if (!raw) return { ok: true, phone: "" };

  if (!/^[+]?[\d\s-]+$/.test(raw)) return { ok: false };

  const digits = raw.replace(/\D/g, "");

  if (digits.length < 7 || digits.length > 15) return { ok: false };

  return { ok: true, phone: raw };
}

/* نفس الاسم بنفس التليفون ممنوع — نفس الاسم بتليفون مختلف مسموح */
async function customerDuplicate(env, name, phone, exceptId) {
  const row = await env.DB.prepare(`
    SELECT id FROM customers
    WHERE name = ? COLLATE NOCASE
      AND phone = ?
      AND (? IS NULL OR id != ?)
    LIMIT 1
  `).bind(name, phone, exceptId ?? null, exceptId ?? null).first();

  return !!row;
}

async function createCustomer(request, env, currentUser) {
  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  const name = String(body.name ?? "").trim();

  if (!name || name.length > 120) {
    return errorResponse("invalid_name", 400);
  }

  const phoneCheck = normalizeCustomerPhone(body.phone);

  if (!phoneCheck.ok) return errorResponse("invalid_phone", 400);

  const phone = phoneCheck.phone;
  const note = String(body.note ?? "").trim().slice(0, 300);
  const now = new Date().toISOString();

  if (await customerDuplicate(env, name, phone, null)) {
    return errorResponse("duplicate_customer", 409);
  }

  const result = await env.DB.prepare(`
    INSERT INTO customers (name, phone, note, balance, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?)
  `).bind(name, phone, note, now, now).run();

  const newCustomerId = Number(result.meta?.last_row_id || 0);

  await writeAudit(env, currentUser, {
    action: 'customer.create',
    entity: 'customer',
    entityId: newCustomerId,
    details: { name, phone, note }
  });

  return json({
    ok: true,
    customer: {
      id: newCustomerId,
      name,
      phone,
      note,
      balance: 0
    }
  });
}

async function updateCustomer(request, env, id, currentUser) {
  const customerId = Number(id);

  if (!Number.isInteger(customerId) || customerId <= 0) {
    return errorResponse("not_found", 404);
  }

  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  /* الرصيد مش قابل للكتابة من برة: بيُحسب من الحركات في كل مسار بيع،
     فأي رقم مكتوب بالإيد بيفضل صح لحد أول فاتورة وبعدها يختفي من غير ما
     حد يعرف. الرفض الصريح أوضح من تجاهل صامت. (الرصيد الافتتاحي ميزة
     لسه مش موجودة — محتاجة عمود/حركة لو اتعملت.) */
  if (body.balance !== undefined) {
    return errorResponse("balance_not_settable", 400);
  }

  const existing = await env.DB.prepare(
    "SELECT id, name, phone, note FROM customers WHERE id = ? LIMIT 1"
  ).bind(customerId).first();

  if (!existing) return errorResponse("not_found", 404);

  const name = String(body.name ?? "").trim();

  if (!name || name.length > 120) {
    return errorResponse("invalid_name", 400);
  }

  const phoneCheck = normalizeCustomerPhone(body.phone);

  if (!phoneCheck.ok) return errorResponse("invalid_phone", 400);

  const phone = phoneCheck.phone;
  const note = String(body.note ?? "").trim().slice(0, 300);

  if (await customerDuplicate(env, name, phone, customerId)) {
    return errorResponse("duplicate_customer", 409);
  }

  await env.DB.prepare(`
    UPDATE customers
    SET name = ?, phone = ?, note = ?, updated_at = ?
    WHERE id = ?
  `).bind(name, phone, note, new Date().toISOString(), customerId).run();

  await writeAudit(env, currentUser, {
    action: 'customer.update',
    entity: 'customer',
    entityId: customerId,
    details: {
      changes: [
        { key: 'name', from: existing.name, to: name },
        { key: 'phone', from: existing.phone, to: phone },
        { key: 'note', from: existing.note, to: note }
      ].filter(change => String(change.from) !== String(change.to))
    }
  });

  return json({ ok: true, customer: { id: customerId, name, phone, note } });
}

async function deleteCustomer(env, id, currentUser) {
  const customerId = Number(id);

  if (!Number.isInteger(customerId) || customerId <= 0) {
    return errorResponse("not_found", 404);
  }

  const used = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM sales WHERE customer_id = ?"
  ).bind(customerId).first();

  if (n(used?.total) > 0) {
    return errorResponse("customer_in_use", 409);
  }

  const existing = await env.DB.prepare(
    "SELECT name, phone FROM customers WHERE id = ? LIMIT 1"
  ).bind(customerId).first();

  await env.DB.prepare("DELETE FROM customers WHERE id = ?")
    .bind(customerId).run();

  await writeAudit(env, currentUser, {
    action: 'customer.delete',
    entity: 'customer',
    entityId: customerId,
    details: { name: existing?.name ?? null, phone: existing?.phone ?? null }
  });

  return json({ ok: true });
}

async function getCustomer(env, id, options = {}) {
  const customerId = Number(id);

  if (!Number.isInteger(customerId) || customerId <= 0) {
    return errorResponse("not_found", 404);
  }

  const customer = await env.DB.prepare(`
    SELECT id, name, phone, note, balance, created_at, updated_at
    FROM customers
    WHERE id = ?
  `).bind(customerId).first();

  if (!customer) return errorResponse("not_found", 404);

  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(options.from || ""))
    ? String(options.from)
    : null;

  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(options.to || ""))
    ? String(options.to)
    : null;

  /* حدود اليوم بتوقيت القاهرة مش UTC: الفاتورة اللي بتتعمل ١٢:٣٠ بالليل
     بتقع في يوم UTC السابق، فكانت بتطلع في كشف اليوم الغلط. */
  const fromUtc = from ? cairoMidnightUtc(from) : null;
  const toUtc = to ? cairoMidnightUtc(shiftIsoDate(to, 1)) : null;

  const [salesResult, paymentsResult, refundsResult, returnsResult, cancellationResult, totals] = await Promise.all([
    env.DB.prepare(`
      SELECT id, invoice_no, created_at, total, paid, remaining, profit,
             COALESCE(tax_amount, 0) AS tax_amount
      FROM sales
      WHERE customer_id = ?
        AND (? IS NULL OR created_at >= ?)
        AND (? IS NULL OR created_at < ?)
      ORDER BY created_at DESC, id DESC
    `).bind(customerId, fromUtc, fromUtc, toUtc, toUtc).all(),

    env.DB.prepare(`
      SELECT id, sale_id, amount, method, note, created_at
      FROM customer_payments
      WHERE customer_id = ?
        AND (? IS NULL OR created_at >= ?)
        AND (? IS NULL OR created_at < ?)
      ORDER BY created_at DESC, id DESC
    `).bind(customerId, fromUtc, fromUtc, toUtc, toUtc).all(),

    env.DB.prepare(`
      SELECT
        f.id, f.amount, f.created_at, f.return_id,
        s.invoice_no
      FROM refunds f
      LEFT JOIN sales s ON s.id = f.sale_id
      WHERE f.customer_id = ?
        AND (? IS NULL OR f.created_at >= ?)
        AND (? IS NULL OR f.created_at < ?)
      ORDER BY f.created_at DESC, f.id DESC
    `).bind(customerId, fromUtc, fromUtc, toUtc, toUtc).all(),

    env.DB.prepare(`
      SELECT
        r.id, r.created_at, COALESCE(r.total, 0) AS total,
        COALESCE(r.tax_amount, 0) AS tax_amount,
        s.invoice_no
      FROM returns r
      JOIN sales s ON s.id = r.sale_id
      WHERE s.customer_id = ? AND r.status = 'posted'
        AND (? IS NULL OR r.created_at >= ?)
        AND (? IS NULL OR r.created_at < ?)
      ORDER BY r.created_at DESC, r.id DESC
    `).bind(customerId, fromUtc, fromUtc, toUtc, toUtc).all(),

    env.DB.prepare(`
      SELECT
        c.id, c.created_at, c.amount, c.sale_total, c.method, c.reason,
        s.invoice_no
      FROM sale_cancellations c
      LEFT JOIN sales s ON s.id = c.sale_id
      WHERE c.customer_id = ?
        AND (? IS NULL OR c.created_at >= ?)
        AND (? IS NULL OR c.created_at < ?)
      ORDER BY c.created_at DESC, c.id DESC
    `).bind(customerId, fromUtc, fromUtc, toUtc, toUtc).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS sales_total,
        COALESCE(SUM(remaining), 0) AS outstanding,
        COUNT(*) AS sales_count
      FROM sales
      WHERE customer_id = ?
    `).bind(customerId).first()
  ]);

  /* الرصيد الجاري: كل فاتورة مدين بإجماليها، وكل دفعة دائن.
     المدفوع وقت البيع بيتسجل دائن منفصل (sale_paid) عشان آخر رصيد في الكشف
     يساوي بالظبط إجمالي المتبقي على العميل. */
  const paidPerSaleResult = await env.DB.prepare(`
    SELECT sale_id, COALESCE(SUM(amount), 0) AS paid
    FROM customer_payments
    WHERE customer_id = ?
    GROUP BY sale_id
  `).bind(customerId).all();

  const paidPerSale = new Map();
  for (const row of rows(paidPerSaleResult)) {
    if (row.sale_id == null) continue;
    paidPerSale.set(String(row.sale_id), n(row.paid));
  }

  const ledger = [];

  for (const sale of rows(salesResult)) {
    const at = String(sale.created_at || "");
    const ref = sale.invoice_no == null ? "" : String(sale.invoice_no);

    /* مدين الفاتورة = الصافي + الضريبة (الإجمالي اللي على العميل فعلاً) */
    ledger.push({
      at,
      kind: "sale",
      ref,
      debit: money2(n(sale.total) + n(sale.tax_amount)),
      credit: 0
    });

    const paidAtSale = money2(
      n(sale.paid) - (paidPerSale.get(String(sale.id)) || 0)
    );

    if (paidAtSale > 0) {
      ledger.push({ at, kind: "sale_paid", ref, debit: 0, credit: paidAtSale });
    }
  }

  for (const payment of rows(paymentsResult)) {
    /* تخصيص المرتجع على فاتورة تانية مش سطر جديد في الكشف:
       سطر «مرتجع» نفسه هو اللي خفّض الرصيد، ولو سجلناه تاني الفلوس بتتحسب مرتين */
    if (String(payment.note || "").startsWith("تخصيص مرتجع")) continue;

    ledger.push({
      at: String(payment.created_at || ""),
      kind: "payment",
      ref: "",
      debit: 0,
      credit: n(payment.amount)
    });
  }

  /* المرتجع بيقلل قيمة الفاتورة (دائن)، والكاش اللي اترد للعميل مدين */
  for (const item of rows(returnsResult)) {
    ledger.push({
      at: String(item.created_at || ""),
      kind: "return",
      ref: item.invoice_no == null ? "" : String(item.invoice_no),
      debit: 0,
      credit: money2(n(item.total) + n(item.tax_amount))
    });
  }

  /* الإلغاء بيفتح سطر لوحده: الفاتورة فضلت مدين بإجماليها فوق،
     والسطر ده بيرجّع الجزء اللي ما اتدفعش (الدين اللي اتشال).
     الجزء المدفوع بيتسجل دائن في sale_paid، فالصافي للفاتورة الملغية = صفر. */
  for (const cancel of rows(cancellationResult)) {
    const wiped = money2(n(cancel.sale_total) - n(cancel.amount));

    if (wiped <= 0) continue;

    ledger.push({
      at: String(cancel.created_at || ""),
      kind: "sale_cancelled",
      ref: cancel.invoice_no == null ? "" : String(cancel.invoice_no),
      debit: 0,
      credit: wiped
    });
  }

  for (const refund of rows(refundsResult)) {
    ledger.push({
      at: String(refund.created_at || ""),
      kind: "refund_paid",
      ref: refund.invoice_no == null ? "" : String(refund.invoice_no),
      debit: n(refund.amount),
      credit: 0
    });
  }

  ledger.sort((a, b) => String(a.at).localeCompare(String(b.at)));

  /* رصيد افتتاحي: كل حركة قبل «من» بتتحسب عشان الكشف ما يبدأش من صفر */
  let opening = 0;

  if (from) {
    const beforeSalesResult = await env.DB.prepare(`
      SELECT id, total, paid, COALESCE(tax_amount, 0) AS tax_amount
      FROM sales
      WHERE customer_id = ?
        AND created_at < ?
    `).bind(customerId, fromUtc).all();

    /* سطر «تخصيص مرتجع» مش دفعة: سطر المرتجع نفسه هو اللي خفّض الرصيد،
       ولو دخل الرصيد الافتتاحي الفلوس بتتحسب مرتين (الكشف كان بيطلع
       -60 لعميل رصيده صفر). نفس الاستثناء اللي في بناء الكشف تحت. */
    const beforePayments = await env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM customer_payments
      WHERE customer_id = ?
        AND created_at < ?
        AND COALESCE(note, '') NOT LIKE 'تخصيص مرتجع%'
    `).bind(customerId, fromUtc).first();

    const beforeRefunds = await env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM refunds
      WHERE customer_id = ?
        AND created_at < ?
    `).bind(customerId, fromUtc).first();

    const beforeReturns = await env.DB.prepare(`
      SELECT COALESCE(SUM(r.total + COALESCE(r.tax_amount, 0)), 0) AS total
      FROM returns r
      JOIN sales s ON s.id = r.sale_id
      WHERE s.customer_id = ? AND r.status = 'posted'
        AND r.created_at < ?
    `).bind(customerId, fromUtc).first();

    const beforeCancels = await env.DB.prepare(`
      SELECT COALESCE(SUM(sale_total - amount), 0) AS total
      FROM sale_cancellations
      WHERE customer_id = ?
        AND created_at < ?
    `).bind(customerId, fromUtc).first();

    let beforeDebit = n(beforeRefunds?.total);
    let beforeCredit = money2(n(beforeReturns?.total) + n(beforeCancels?.total));

    for (const sale of rows(beforeSalesResult)) {
      beforeDebit = money2(beforeDebit + n(sale.total) + n(sale.tax_amount));

      const paidAtSale = money2(
        n(sale.paid) - (paidPerSale.get(String(sale.id)) || 0)
      );

      if (paidAtSale > 0) beforeCredit = money2(beforeCredit + paidAtSale);
    }

    opening = money2(beforeDebit - beforeCredit - n(beforePayments?.total));
  }

  let running = opening;
  const ledgerRows = ledger.map(item => {
    running = money2(running + item.debit - item.credit);
    return { ...item, balance: running };
  });

  if (from) {
    ledgerRows.unshift({
      at: "",
      kind: "opening",
      ref: "",
      debit: 0,
      credit: 0,
      balance: opening
    });
  }

  return json({
    currency: await currencyValue(env),
    from,
    to,
    opening,
    ledger: ledgerRows,
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      note: customer.note,
      balance: n(customer.balance),
      created_at: customer.created_at,
      updated_at: customer.updated_at
    },
    totals: {
      sales_total: money2(n(totals?.sales_total)),
      outstanding: money2(n(totals?.outstanding)),
      sales_count: n(totals?.sales_count)
    },
    sales: rows(salesResult).map(sale => ({
      id: sale.id,
      invoice_no: sale.invoice_no == null ? null : Number(sale.invoice_no),
      at: sale.created_at,
      total: n(sale.total),
      paid: n(sale.paid),
      remaining: n(sale.remaining),
      profit: n(sale.profit)
    })),
    payments: rows(paymentsResult).map(payment => ({
      id: payment.id,
      sale_id: payment.sale_id,
      amount: n(payment.amount),
      method: payment.method,
      note: payment.note,
      at: payment.created_at
    }))
  });
}

async function paySale(request, env, id, currentUser) {
  const body = await readJson(request);

  if (!body) return errorResponse("invalid_request", 400);

  const amount = money2(n(body.amount, NaN));

  const method = String(body.method || "cash");

  if (method !== "cash" && method !== "transfer") {
    return errorResponse("invalid_method", 400);
  }

  // الوردية المفتوحة (لو فيه): التحصيل الكاش بيتسجّل في الدرج بس لو فيه وردية.
  // من غير وردية مفتوحة التحصيل بيتسجل على الفاتورة زي الأول، ومفيش درج يتحاسب.
  const openShift = await env.DB.prepare(`
    SELECT id, opened_at
    FROM shifts
    WHERE status = 'open'
    ORDER BY opened_at DESC
    LIMIT 1
  `).first();


  const note = String(body.note ?? "").trim().slice(0, 300);
  const now = new Date().toISOString();

  let sale = await env.DB.prepare(`
    SELECT id, total, paid, remaining, customer_id, payment_method, created_at
    FROM sales
    WHERE id = ?
  `).bind(id).first();

  if (!sale) return errorResponse("not_found", 404);

  for (let attempt = 0; attempt < 2; attempt++) {
    if (!sale.customer_id) {
      return errorResponse("no_customer", 409);
    }

    const customer = await env.DB.prepare(`
      SELECT id
      FROM customers
      WHERE id = ?
    `).bind(sale.customer_id).first();

    if (!customer) {
      return errorResponse("no_customer", 409);
    }

    const remaining = money2(n(sale.remaining));

    if (remaining <= 0) {
      return errorResponse("nothing_due", 409);
    }

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > remaining
    ) {
      return errorResponse("invalid_amount", 400);
    }

    const oldPaid = money2(n(sale.paid));
    const newPaid = money2(oldPaid + amount);
    const newRemaining = money2(remaining - amount);

    /* الدفعة كلها في batch واحدة: تحديث الفاتورة + صف الدفعة + رصيد العميل
       (+ حركة الدرج لو الفاتورة مش كاش أو من وردية سابقة). أي فشل = rollback. */
    const saleFromEarlierShiftEarly = !!(
      openShift?.opened_at &&
      sale.created_at &&
      String(sale.created_at) < String(openShift.opened_at)
    );

    const needsDrawer = method === "cash" && openShift &&
      (String(sale.payment_method || "cash") !== "cash" || saleFromEarlierShiftEarly);

    const nextPaymentRow = await env.DB.prepare(
      "SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM customer_payments"
    ).first();

    const paymentId = Number(nextPaymentRow?.next_id || 1);

    const paymentStatements = [
      env.DB.prepare(`
        UPDATE sales
        SET paid = ?, remaining = ?
        WHERE id = ?
          AND paid = ?
          AND remaining = ?
      `).bind(newPaid, newRemaining, sale.id, sale.paid, sale.remaining),

      env.DB.prepare(`
        INSERT INTO customer_payments (
          id, customer_id, sale_id, amount, method, note, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(paymentId, sale.customer_id, sale.id, amount, method, note, now),

      env.DB.prepare(`
        UPDATE customers
        SET balance = COALESCE((
              SELECT SUM(remaining) FROM sales WHERE customer_id = ?
            ), 0),
            updated_at = ?
        WHERE id = ?
      `).bind(sale.customer_id, now, sale.customer_id)
    ];

    if (needsDrawer) {
      paymentStatements.push(
        env.DB.prepare(`
          INSERT INTO drawer_movements (
            shift_id, kind, amount, reason, reference, user_id, created_at
          ) VALUES (?, 'cash_in', ?, ?, ?, ?, ?)
        `).bind(
          openShift.id,
          money2(amount),
          "تحصيل آجل",
          `customer_payment:${paymentId}`,
          currentUser?.id ?? null,
          now
        )
      );
    }

    let batchResults;

    try {
      batchResults = await env.DB.batch(paymentStatements);
    } catch (error) {
      console.error("Misk: customer payment failed.", error);
      return errorResponse("payment_failed", 500);
    }

    if (Number(batchResults?.[0]?.meta?.changes) !== 1) {
      /* حد تاني عدّل الفاتورة في نفس اللحظة — بنشيل الدفعة اللي اتسجلت ونرجع */
      try {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM customer_payments WHERE id = ?").bind(paymentId),
          env.DB.prepare("DELETE FROM drawer_movements WHERE reference = ?")
            .bind(`customer_payment:${paymentId}`)
        ]);
      } catch (cleanupError) {
        console.error("Misk: payment cleanup failed.", cleanupError);
      }

      if (attempt === 1) {
        return errorResponse("payment_conflict", 409);
      }

      sale = await env.DB.prepare(`
        SELECT id, total, paid, remaining, customer_id
        FROM sales
        WHERE id = ?
      `).bind(id).first();

      if (!sale) return errorResponse("not_found", 404);

      continue;
    }

    const updatedCustomer = await env.DB.prepare(
      "SELECT balance FROM customers WHERE id = ?"
    ).bind(sale.customer_id).first();

    await writeAudit(env, currentUser, {
      action: 'customer.payment',
      entity: 'sale',
      entityId: sale.id,
      details: {
        amount,
        method,
        note,
        paid: newPaid,
        remaining: newRemaining,
        customer_id: sale.customer_id
      }
    });

    return json({
      ok: true,
      sale: {
        id: sale.id,
        paid: newPaid,
        remaining: newRemaining
      },
      customer: {
        id: sale.customer_id,
        balance: n(updatedCustomer?.balance)
      }
    });
  }

  return errorResponse("payment_conflict", 409);
}


async function getPurchase(env, id) {
  const purchaseId = Number(id);

  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const purchase = await env.DB.prepare(`
    SELECT
      p.*, s.name AS supplier_name
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
    LIMIT 1
  `).bind(purchaseId).first();

  if (!purchase) return errorResponse("not_found", 404);

  const itemsResult = await env.DB.prepare(`
    SELECT
      pi.id, pi.product_id, pi.qty, pi.received_qty,
      pi.unit_cost, pi.line_total, pr.name AS product_name, pr.unit
    FROM purchase_items pi
    LEFT JOIN products pr ON pr.id = pi.product_id
    WHERE pi.purchase_id = ?
    ORDER BY pi.id ASC
  `).bind(purchaseId).all();

  return json({
    currency: await currencyValue(env),
    purchase: {
      id: purchase.id,
      number: purchase.number,
      supplier_id: purchase.supplier_id,
      supplier_name: purchase.supplier_name || "",
      purchase_date: purchase.purchase_date,
      subtotal: n(purchase.subtotal),
      discount: n(purchase.discount),
      total: n(purchase.total),
      paid: n(purchase.paid),
      remaining: n(purchase.remaining),
      payment_method: purchase.payment_method,
      status: purchase.status,
      note: purchase.note,
      at: purchase.created_at,
      items: rows(itemsResult).map(item => ({
        id: item.id,
        product_id: item.product_id,
        name: item.product_name || "",
        unit: item.unit || "",
        qty: n(item.qty),
        received_qty: n(item.received_qty),
        unit_cost: n(item.unit_cost),
        line_total: n(item.line_total)
      }))
    }
  });
}

/* حركة استلام الصنف: الرصيد نسبي (+) والمتوسط بيتحسب في SQL من قيم الصف
   الحالية. مستخدمة في إنشاء المشتريات وفي الاستلام الصريح — عشان الصنف
   اللي على أكتر من سطر في نفس الفاتورة ما يكتبش فوق نفسه. */
function productReceiveStatement(env, productId, aggregate, now) {
  return env.DB.prepare(`
    UPDATE products
    SET stock_qty = stock_qty + ?,
        avg_cost = CASE
          WHEN stock_qty + ? > 0
            THEN ROUND(((stock_qty * COALESCE(NULLIF(avg_cost, 0), cost_per_unit)) + ?) / (stock_qty + ?), 2)
          ELSE ?
        END,
        last_cost = ?,
        updated_at = ?
    WHERE id = ?
  `).bind(
    aggregate.addedQty,
    aggregate.addedQty,
    aggregate.addedCost,
    aggregate.addedQty,
    aggregate.lastUnitCost,
    aggregate.lastUnitCost,
    now,
    productId
  );
}

async function createPurchase(request, env, currentUser) {
  const body = await readJson(request);

  if (
    !body ||
    !Array.isArray(body.items) ||
    body.items.length === 0 ||
    body.items.length > 100
  ) {
    return errorResponse("invalid_request", 400);
  }

  const supplierId = body.supplier_id == null ? null : Number(body.supplier_id);

  if (supplierId !== null) {
    const supplier = await env.DB.prepare(
      "SELECT id FROM suppliers WHERE id = ?"
    ).bind(supplierId).first();

    if (!supplier) return errorResponse("supplier_not_found", 404);
  }

  const paymentMethod = String(body.payment_method || "cash");

  if (!["cash", "credit", "transfer"].includes(paymentMethod)) {
    return errorResponse("invalid_payment_method", 400);
  }

  const discount = n(body.discount, 0);

  if (!Number.isFinite(discount) || discount < 0) {
    return errorResponse("invalid_discount", 400);
  }

  const lines = [];
  let subtotal = 0;

  for (const raw of body.items) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return errorResponse("invalid_item", 400);
    }

    const productId = Number(raw.product_id);
    const qty = Number(raw.qty);
    const unitCost = Number(raw.unit_cost);

    if (
      !Number.isInteger(productId) || productId <= 0 ||
      !Number.isFinite(qty) || qty <= 0 ||
      !Number.isFinite(unitCost) || unitCost < 0
    ) {
      return errorResponse("invalid_item", 400);
    }

    const product = await env.DB.prepare(
      "SELECT id FROM products WHERE id = ?"
    ).bind(productId).first();

    if (!product) return errorResponse("invalid_product", 400);

    const lineTotal = money2(qty * unitCost);
    subtotal = money2(subtotal + lineTotal);
    lines.push({
      product_id: productId,
      qty,
      unit_cost: unitCost,
      line_total: lineTotal
    });
  }

  if (discount > subtotal) {
    return errorResponse("invalid_discount", 400);
  }

  const total = money2(subtotal - discount);
  const paidRaw = body.paid == null ? total : Number(body.paid);

  if (!Number.isFinite(paidRaw) || paidRaw < 0 || paidRaw > total) {
    return errorResponse("invalid_paid", 400);
  }

  const paid = money2(paidRaw);
  const remaining = money2(total - paid);
  const now = new Date().toISOString();
  const purchaseDate = String(body.purchase_date || cairoDate(new Date(now)));
  const note = String(body.note ?? "").trim().slice(0, 300);
  const number = String(body.number || "").trim().slice(0, 40) || purchaseNumber(now);

  let purchaseId;

  try {
    const insertResult = await env.DB.prepare(`
      INSERT INTO purchases (
        number, supplier_id, purchase_date, subtotal, discount,
        total, paid, remaining, payment_method, status, note,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
    `).bind(
      number, supplierId, purchaseDate, subtotal, discount,
      total, paid, remaining, paymentMethod, note, now, now
    ).run();

    purchaseId = insertResult?.meta?.last_row_id;

    if (!Number.isInteger(Number(purchaseId)) || Number(purchaseId) <= 0) {
      throw new Error("Purchase insert did not return a valid id.");
    }

    purchaseId = Number(purchaseId);

    /* كل بند في فاتورة الشراء بيدخل المخزون في نفس الـbatch:
       صف البند + رصيد الصنف + حركة purchase + (حركة الدرج لو كاش) */
    const statements = [];
    /* مجموع كل صنف على حدة (الصنف ممكن يتكرر على أكتر من سطر) */
    const productTotals = new Map();

    for (const line of lines) {
      const product = await env.DB.prepare(`
        SELECT id, stock_qty, cost_per_unit, avg_cost, last_cost
        FROM products
        WHERE id = ?
      `).bind(line.product_id).first();

      if (!product) throw new Error("Product missing: " + line.product_id);

      /* نفس الصنف ممكن يبقى على أكتر من سطر: بنجمع الكمية والتكلفة لكل صنف
         وبعدين نكتب مرة واحدة نسبيًا — الكتابة المطلقة كانت بتخلي السطر
         الأخير يكتب فوق اللي قبله (5 + 5 = 5). */
      const aggregate = productTotals.get(line.product_id) || {
        addedQty: 0,
        addedCost: 0,
        lastUnitCost: line.unit_cost
      };

      aggregate.addedQty = money2(aggregate.addedQty + line.qty);
      aggregate.addedCost = money2(aggregate.addedCost + (line.qty * line.unit_cost));
      aggregate.lastUnitCost = line.unit_cost;
      productTotals.set(line.product_id, aggregate);

      statements.push(
        env.DB.prepare(`
          INSERT INTO purchase_items (
            purchase_id, product_id, qty, received_qty, unit_cost, line_total
          )
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(
          purchaseId,
          line.product_id,
          line.qty,
          line.qty,
          line.unit_cost,
          line.line_total
        )
      );

      statements.push(
        env.DB.prepare(`
          INSERT INTO stock_movements (
            product_id, movement_type, qty, unit_cost,
            reference_id, note, created_at, user_id
          )
          VALUES (?, 'purchase', ?, ?, ?, 'purchase', ?, ?)
        `).bind(
          line.product_id,
          line.qty,
          line.unit_cost,
          `purchase:${purchaseId}`,
          now,
          currentUser?.id ?? null
        )
      );
    }

    for (const [productId, aggregate] of productTotals) {
      statements.push(productReceiveStatement(env, productId, aggregate, now));
    }

    /* الفاتورة بتبقى مستلمة بالكامل من أول لحظة — الاستلام القديم بيفضل شغال
       للفواتير المفتوحة اللي عليها باقي، وبيتخطى البنود المستلمة */
    statements.push(
      env.DB.prepare(`
        UPDATE purchases
        SET status = 'received', updated_at = ?
        WHERE id = ?
      `).bind(now, purchaseId)
    );

    /* الدفعة المدفوعة وقت الشراء بتتسجل كدفعة مورد في نفس الـbatch:
       كشف المورد بيبني الدائن من supplier_payments بس، فمن غير الصف ده
       الرصيد الجاري في الكشف ما كانش يطابق الرصيد النهائي. */
    if (paid > 0 && Number.isInteger(supplierId) && supplierId > 0) {
      statements.push(
        env.DB.prepare(`
          INSERT INTO supplier_payments (supplier_id, amount, method, note, created_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(
          supplierId,
          paid,
          paymentMethod === "cash" ? "cash" : "transfer",
          "دفعة على فاتورة الشراء " + number,
          now,
          String(currentUser?.username ?? currentUser?.name ?? "")
        )
      );
    }

    if (paymentMethod === "cash" && paid > 0) {
      const openShift = await env.DB.prepare(`
        SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
      `).first();

      if (openShift) {
        statements.push(
          env.DB.prepare(`
            INSERT INTO drawer_movements (
              shift_id, kind, amount, reason, reference, user_id, created_at
            )
            VALUES (?, 'cash_out', ?, ?, ?, ?, ?)
          `).bind(
            openShift.id,
            paid,
            "شراء نقدي: " + number,
            "purchase:" + purchaseId,
            currentUser?.id ?? null,
            now
          )
        );
      }
    }

    if (statements.length > 0) {
      await env.DB.batch(statements);
    }
  } catch (error) {
    console.error("Misk: create purchase failed.", error);

    if (purchaseId) {
      try {
        await env.DB.prepare(
          "DELETE FROM purchases WHERE id = ?"
        ).bind(purchaseId).run();
      } catch (cleanupError) {
        console.error("Misk: purchase cleanup failed.", cleanupError);
      }
    }

    return errorResponse("purchase_failed", 500);
  }

  await writeAudit(env, currentUser, {
    action: 'purchase.create',
    entity: 'purchase',
    entityId: purchaseId,
    details: {
      number,
      supplier_id: supplierId,
      total,
      paid,
      remaining
    }
  });

  return json({
    ok: true,
    purchase: {
      id: purchaseId,
      number,
      total,
      paid,
      remaining
    }
  });
}
async function receivePurchase(request, env, id, url, currentUser) {
  const purchaseId = Number(id);

  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const purchase = await env.DB.prepare(
    "SELECT id, status, subtotal, total FROM purchases WHERE id = ?"
  ).bind(purchaseId).first();

  if (!purchase) return errorResponse("not_found", 404);

  if (purchase.status === "canceled") {
    return errorResponse("purchase_canceled", 409);
  }

  const rawBody = await request.text().catch(() => "");
  let body = null;

  if (rawBody.trim()) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return errorResponse("invalid_request", 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return errorResponse("invalid_request", 400);
    }
  }

  const requested = body && Array.isArray(body.items) ? body.items : null;

  const itemsResult = await env.DB.prepare(`
    SELECT id, product_id, qty, received_qty, unit_cost
    FROM purchase_items
    WHERE purchase_id = ?
    ORDER BY id ASC
  `).bind(purchaseId).all();

  const items = rows(itemsResult);

  if (!items.length) return errorResponse("not_found", 404);

  const now = new Date().toISOString();
  const statements = [];
  const received = [];
  /* مجموع كل صنف على حدة (الصنف ممكن يتكرر على أكتر من سطر) */
  const productTotals = new Map();

  const subtotal = n(purchase.subtotal);
  const total = n(purchase.total);
  const costFactor = subtotal > 0 ? total / subtotal : 1;

  for (const item of items) {
    const outstanding = money2(n(item.qty) - n(item.received_qty));

    if (outstanding <= 0) continue;

    let amount = outstanding;

    if (requested) {
      const match = requested.find(entry =>
        Number(entry?.id ?? entry?.purchase_item_id) === Number(item.id)
      );
      amount = match ? Number(match.qty) : 0;

      if (!Number.isFinite(amount) || amount < 0) {
        return errorResponse("invalid_qty", 400);
      }

      if (amount > outstanding + 1e-9) {
        return json({
          error: "invalid_qty",
          purchase_item_id: item.id,
          outstanding
        }, 409);
      }
    }

    if (amount <= 0) continue;

    const product = await env.DB.prepare(`
      SELECT id, stock_qty, cost_per_unit, avg_cost, last_cost
      FROM products WHERE id = ?
    `).bind(item.product_id).first();

    if (!product) return errorResponse("invalid_product", 400);

    const oldQty = n(product.stock_qty);
    const oldAvg = n(product.avg_cost) || n(product.cost_per_unit);
    const unitCost = money2(n(item.unit_cost) * costFactor);

    /* نفس الصنف ممكن يبقى على أكتر من سطر. بنجمع الكميات والتكلفة لكل صنف
       وبعدين نكتب مرة واحدة بـstock_qty = stock_qty + ? — الكتابة المطلقة
       كانت بتخلي السطر الأخير يكتب فوق اللي قبله (5 + 5 = 5). */
    const aggregate = productTotals.get(item.product_id) || {
      oldQty,
      oldAvg,
      addedQty: 0,
      addedCost: 0,
      lastUnitCost: unitCost
    };

    aggregate.addedQty = money2(aggregate.addedQty + amount);
    aggregate.addedCost = money2(aggregate.addedCost + (amount * unitCost));
    aggregate.lastUnitCost = unitCost;
    productTotals.set(item.product_id, aggregate);

    const newQty = money2(oldQty + amount);
    const newAvg = newQty > 0
      ? money2(((oldQty * oldAvg) + (amount * unitCost)) / newQty)
      : unitCost;

    statements.push(
      env.DB.prepare(`
        UPDATE purchase_items
        SET received_qty = received_qty + ?
        WHERE id = ?
      `).bind(amount, item.id)
    );

    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty, unit_cost,
          reference_id, note, created_at, user_id
        )
        VALUES (?, 'purchase', ?, ?, ?, 'purchase', ?, ?)
      `).bind(
        item.product_id, amount, unitCost,
        `purchase:${purchaseId}`, now, currentUser.id
      )
    );

    received.push({
      purchase_item_id: item.id,
      product_id: item.product_id,
      qty: amount,
      unit_cost: unitCost,
      new_avg_cost: newAvg
    });
  }

  /* المتوسط في الرد لازم يبقى نتيجة كل الكميات مش سطر واحد */
  for (const entry of received) {
    const aggregate = productTotals.get(entry.product_id);

    if (aggregate && aggregate.oldQty + aggregate.addedQty > 0) {
      entry.new_avg_cost = money2(
        ((aggregate.oldQty * aggregate.oldAvg) + aggregate.addedCost) /
        (aggregate.oldQty + aggregate.addedQty)
      );
    }
  }

  /* كتابة واحدة لكل صنف: الرصيد نسبي (+)، والمتوسط بيتحسب من قيم الصف
     القديمة في نفس الجملة — فمفيش قراءة قديمة بتضيع. */
  for (const [productId, aggregate] of productTotals) {
    statements.push(productReceiveStatement(env, productId, aggregate, now));
  }

  /* 200 من غير ما يعمل حاجة بيعلّم أي حد بيبني على الـAPI إن النداء نجح.
     مفيش بند عليه باقي = 409 صريحة. */
  if (!received.length) {
    return json({
      error: "nothing_outstanding",
      status: purchase.status,
      received: []
    }, 409);
  }

  statements.push(
    env.DB.prepare(`
      UPDATE purchases
      SET status = CASE
            WHEN (SELECT COUNT(*) FROM purchase_items
                  WHERE purchase_id = ?1 AND received_qty < qty) = 0
            THEN 'received'
            ELSE 'partial'
          END,
          updated_at = ?2
      WHERE id = ?1
    `).bind(purchaseId, now)
  );

  try {
    await env.DB.batch(statements);
  } catch (error) {
    console.error("Misk: receive purchase failed.", error);
    return errorResponse("receive_failed", 500);
  }

  const updated = await env.DB.prepare(
    "SELECT status, number FROM purchases WHERE id = ?"
  ).bind(purchaseId).first();

  await writeAudit(env, currentUser, {
    action: 'purchase.receive',
    entity: 'purchase',
    entityId: purchaseId,
    details: {
      number: updated?.number ?? null,
      lines: received.length,
      qty: money2(received.reduce((sum, item) => sum + n(item.qty ?? item.received_qty), 0)),
      status: updated?.status || "partial"
    }
  });

  return json({ ok: true, received, status: updated?.status || "partial" });
}

async function cancelPurchase(request, env, currentUser, id) {
  const purchaseId = Number(id);

  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return errorResponse("invalid_id", 400);
  }

  const purchase = await env.DB.prepare(`
    SELECT id, number, payment_method, paid, status
    FROM purchases
    WHERE id = ?
    LIMIT 1
  `).bind(purchaseId).first();

  if (!purchase) return errorResponse("not_found", 404);

  if (purchase.status === "canceled") {
    return errorResponse("already_canceled", 400);
  }

  const receiptsRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(received_qty), 0) AS received
    FROM purchase_items
    WHERE purchase_id = ?
  `).bind(purchaseId).first();

  if (n(receiptsRow?.received) > 0) {
    return errorResponse("purchase_has_receipts", 409);
  }

  const paymentMethod = String(purchase.payment_method || "cash");
  const paid = money2(n(purchase.paid));

  if (paymentMethod === "cash" && paid > 0) {
    const openShift = await env.DB.prepare(
      "SELECT id FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1"
    ).first();

    if (!openShift) {
      return errorResponse("shift_required", 400);
    }
  }

  const now = new Date().toISOString();

  await env.DB.prepare(`
    UPDATE purchases
    SET status = 'canceled', remaining = 0, updated_at = ?
    WHERE id = ?
  `).bind(now, purchaseId).run();

  if (paymentMethod === "cash" && paid > 0) {
    const movement = await recordDrawerMovement(
      env,
      "cash_in",
      paid,
      "إلغاء شراء: " + (purchase.number || ""),
      "purchase_cancel:" + purchaseId,
      currentUser?.id ?? null
    );

    if (!movement.ok) {
      return errorResponse("shift_required", 400);
    }
  }

  await writeAudit(env, currentUser, {
    action: 'purchase.cancel',
    entity: 'purchase',
    entityId: purchaseId,
    details: {
      number: purchase.number || null,
      paid,
      payment_method: paymentMethod
    }
  });

  return json({ ok: true, status: "canceled" });
}

async function listSales(url, env) {
  /* صفحة حقيقية: limit/offset (أو page) + بحث وتاريخ على السيرفر،
     والإجمالي بيتحسب على كل الصفوف مش على الصفحة المحمّلة. */
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0
    ? Math.min(limitParam, 200)
    : 50;

  const offsetParam = Number(url.searchParams.get("offset"));
  const pageParam = Number(url.searchParams.get("page"));

  const offset = Number.isInteger(offsetParam) && offsetParam > 0
    ? offsetParam
    : (Number.isInteger(pageParam) && pageParam > 1 ? (pageParam - 1) * limit : 0);

  const search = String(url.searchParams.get("q") || "").trim();
  const from = String(url.searchParams.get("from") || "").trim();
  const to = String(url.searchParams.get("to") || "").trim();

  const where = [];
  const params = [];

  if (from) { where.push("s.created_at >= ?"); params.push(from); }
  if (to) { where.push("s.created_at < ?"); params.push(to); }

  if (search) {
    /* البحث على رقم الفاتورة واسم العميل — مش على الـid،
       عشان أي رقم صغير كان بيطابق كل الصفوف */
    where.push(`(
      CAST(COALESCE(s.invoice_no, 0) AS TEXT) LIKE ?
      OR COALESCE(c.name, '') LIKE ?
    )`);
    const like = `%${search}%`;
    params.push(like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalsRow = await env.DB.prepare(`
    /* الفاتورة الملغية بتفضل في القائمة (عشان تبان ويتشوف إنها ملغية)،
       لكن مش بتتحسب في إجمالي المبيعات — الإجمالي ده رقم فلوس،
       والفاتورة الملغية مش مبيعات. */
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN s.cancelled_at IS NULL THEN s.total ELSE 0 END), 0) AS sum_total,
      COALESCE(SUM(CASE WHEN s.cancelled_at IS NULL THEN s.paid ELSE 0 END), 0) AS sum_paid,
      COALESCE(SUM(CASE WHEN s.cancelled_at IS NULL THEN s.remaining ELSE 0 END), 0) AS sum_remaining,
      COALESCE(SUM(CASE WHEN s.cancelled_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS cancelled_count,
      COALESCE(SUM(CASE WHEN s.cancelled_at IS NOT NULL THEN s.total ELSE 0 END), 0) AS sum_cancelled
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ${whereSql}
  `).bind(...params).first();

  const total = n(totalsRow?.total);
  const pages = limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;

  const salesResult = await env.DB.prepare(`
    SELECT
      s.id, s.created_at, s.total, s.cost, s.profit, s.discount,
      s.customer_id, s.paid, s.remaining,
      s.payment_method, s.payment_status, s.invoice_type, s.invoice_no,
      s.cancelled_at, s.cancel_reason,
      c.name AS customer_name
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ${whereSql}
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT ? OFFSET ?
  `).bind(...params, limit, offset).all();

  const sales = rows(salesResult);

  if (!sales.length) {
    return json({
      sales: [],
      total,
      pages,
      limit,
      offset,
      page: Math.floor(offset / limit) + 1,
      sum_total: money2(n(totalsRow?.sum_total)),
      sum_paid: money2(n(totalsRow?.sum_paid)),
      sum_remaining: money2(n(totalsRow?.sum_remaining)),
      cancelled_count: n(totalsRow?.cancelled_count),
      sum_cancelled: money2(n(totalsRow?.sum_cancelled))
    });
  }

  const placeholders = sales.map(() => "?").join(",");

  const itemsResult = await env.DB.prepare(`
    SELECT
      si.id, si.sale_id, si.product_id, si.type, si.name, si.qty,
      si.price, si.cost, si.line_total,
      si.unit_kind, si.factor, si.base_qty,
      p.unit AS base_unit, p.pack_unit AS pack_unit
    FROM sale_items si
    LEFT JOIN products p ON p.id = si.product_id
    WHERE si.sale_id IN (SELECT value FROM json_each(?))
    ORDER BY si.id ASC
  `).bind(JSON.stringify(sales.map(sale => sale.id))).all();

  const returnedResult = await env.DB.prepare(`
    SELECT ri.sale_item_id, COALESCE(SUM(ri.qty), 0) AS returned
    FROM return_items ri
    JOIN returns r ON r.id = ri.return_id
    WHERE r.sale_id IN (SELECT value FROM json_each(?))
    GROUP BY ri.sale_item_id
  `).bind(JSON.stringify(sales.map(sale => sale.id))).all();

  const returnedMap = new Map(
    rows(returnedResult).map(row => [Number(row.sale_item_id), n(row.returned)])
  );

  const itemsBySale = new Map();

  for (const item of rows(itemsResult)) {
    if (!itemsBySale.has(item.sale_id)) {
      itemsBySale.set(item.sale_id, []);
    }

    const returnedQty = returnedMap.get(Number(item.id)) || 0;

    itemsBySale.get(item.sale_id).push({
      id: Number(item.id),
      product_id: item.product_id,
      type: item.type,
      name: item.name,
      qty: n(item.qty),
      price: n(item.price),
      cost: n(item.cost),
      line_total: n(item.line_total),
      unit_kind: item.unit_kind || "base",
      factor: n(item.factor) || 1,
      base_qty: n(item.base_qty) || n(item.qty),
      unit_label: item.unit_kind === "pack"
        ? (item.pack_unit || "علبة")
        : (item.base_unit || "قطعة"),
      returned: returnedQty,
      available: Math.max(0, money2(n(item.qty) - returnedQty))
    });
  }

  return json({
    total,
    pages,
    limit,
    offset,
    page: Math.floor(offset / limit) + 1,
    sum_total: money2(n(totalsRow?.sum_total)),
    sum_paid: money2(n(totalsRow?.sum_paid)),
    sum_remaining: money2(n(totalsRow?.sum_remaining)),
    cancelled_count: n(totalsRow?.cancelled_count),
    sum_cancelled: money2(n(totalsRow?.sum_cancelled)),
    sales: sales.map(sale => ({
      id: sale.id,
      at: sale.created_at,
      cancelled_at: sale.cancelled_at || null,
      cancel_reason: sale.cancel_reason || "",
      total: n(sale.total),
      cost: n(sale.cost),
      profit: n(sale.profit),
      customer_id: sale.customer_id,
      customer_name: sale.customer_name || null,
      paid: n(sale.paid),
      remaining: n(sale.remaining),
      payment_method: sale.payment_method || "cash",
      payment_status: sale.payment_status || "paid",
      invoice_type: sale.invoice_type || "sale",
      invoice_no: sale.invoice_no == null ? null : Number(sale.invoice_no),
      items: itemsBySale.get(sale.id) || []
    }))
  });
}

async function listReturns(url, env) {
  /* مفيش سقف ٢٠/٥٠: بنجيب الكل افتراضيًا، وlimit اختياري لحد ١٠٠٠ */
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0
    ? Math.min(limitParam, 1000)
    : 1000;

  const totalRow = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM returns`
  ).first();

  const returnsResult = await env.DB.prepare(`
    SELECT
      r.id, r.sale_id, r.total, r.cost, r.reason, r.note, r.status,
      r.created_at, r.customer_id,
      COALESCE(r.tax_rate, 0) AS tax_rate,
      COALESCE(r.tax_amount, 0) AS tax_amount,
      c.name AS customer_name
    FROM returns r
    LEFT JOIN customers c ON c.id = r.customer_id
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT ?
  `).bind(limit).all();

  const returns = rows(returnsResult);

  let itemsByReturn = new Map();
  let refundsByReturn = new Map();

  if (returns.length) {
    const ids = returns.map(item => item.id);
    const placeholders = ids.map(() => "?").join(",");

    const itemsResult = await env.DB.prepare(`
      SELECT
        ri.return_id, ri.sale_item_id, ri.product_id, ri.type,
        ri.name, ri.qty, ri.price, ri.cost, ri.restocked,
        ri.unit_kind, ri.factor, ri.base_qty
      FROM return_items ri
      WHERE ri.return_id IN (SELECT value FROM json_each(?))
      ORDER BY ri.id ASC
    `).bind(JSON.stringify(ids)).all();

    for (const item of rows(itemsResult)) {
      if (!itemsByReturn.has(item.return_id)) {
        itemsByReturn.set(item.return_id, []);
      }

      itemsByReturn.get(item.return_id).push({
        sale_item_id: item.sale_item_id,
        product_id: item.product_id,
        type: item.type,
        name: item.name,
        qty: n(item.qty),
        price: n(item.price),
        cost: n(item.cost),
        restocked: n(item.restocked) ? 1 : 0,
        unit_kind: item.unit_kind || "base",
        factor: n(item.factor) || 1,
        base_qty: n(item.base_qty)
      });
    }

    const refundsResult = await env.DB.prepare(`
      SELECT return_id, COALESCE(SUM(amount), 0) AS amount,
             MAX(method) AS method
      FROM refunds
      WHERE return_id IN (SELECT value FROM json_each(?))
      GROUP BY return_id
    `).bind(JSON.stringify(ids)).all();

    for (const row of rows(refundsResult)) {
      refundsByReturn.set(row.return_id, {
        amount: n(row.amount),
        method: row.method || ""
      });
    }
  }

  return json({
    total_count: n(totalRow?.c),
    returns: returns.map(item => {
      const refund = refundsByReturn.get(item.id) || { amount: 0, method: "" };
      return {
        id: item.id,
        sale_id: item.sale_id,
        customer_id: item.customer_id == null ? null : Number(item.customer_id),
        customer_name: item.customer_name || null,
        at: item.created_at,
        total: n(item.total),
        tax_rate: n(item.tax_rate),
        tax_amount: n(item.tax_amount),
        cost: n(item.cost),
        reason: item.reason,
        note: item.note || "",
        status: item.status,
        refund: {
          amount: n(refund.amount),
          method: refund.method || ""
        },
        items: itemsByReturn.get(item.id) || []
      };
    })
  });
}

// صافي سطر البيع: net_line_total لو موجود، وإلا line_total − line_discount، وإلا line_total.
function saleItemNet(item) {
  if (item == null) return 0;
  const net = item.net_line_total;
  if (net != null && Number.isFinite(Number(net))) {
    return money2(Number(net));
  }
  const total = n(item.line_total);
  const discount = n(item.line_discount);
  if (total > 0) {
    return money2(Math.max(0, total - discount));
  }
  return money2(n(item.price) * n(item.qty));
}

/* ============================================================
   cancelSale — إلغاء فاتورة بيع (مدير فقط، بسبب إلزامي)
   الفاتورة ما بتتحذفش: بتتعلّم cancelled، والمخزون والدرج
   ورصيد العميل بيرجعوا في نفس الـbatch.
   ============================================================ */
async function cancelSale(request, env, currentUser, saleId) {
  if (currentUser?.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  if (!(await hasPermission(env, currentUser, "sales"))) {
    return errorResponse("forbidden", 403);
  }

  const body = (await readJson(request)) || {};
  const reason = String(body.reason ?? "").trim();

  if (reason.length < 3) {
    return json({
      error: "reason_required",
      message: "اكتب سبب الإلغاء (٣ حروف على الأقل)."
    }, 400);
  }

  const sale = await env.DB.prepare(`
    SELECT id, invoice_no, total, paid, remaining, customer_id,
           payment_method, cancelled_at
    FROM sales
    WHERE id = ?
    LIMIT 1
  `).bind(saleId).first();

  if (!sale) return errorResponse("not_found", 404);

  // إلغاء مرتين = نفس النتيجة من غير أي كتابة جديدة
  if (sale.cancelled_at) {
    return json({ ok: true, already_cancelled: true, sale: { id: sale.id } });
  }

  const returnsRow = await env.DB.prepare(`
    SELECT COUNT(*) AS n
    FROM return_items ri
    JOIN returns r ON r.id = ri.return_id
    WHERE r.sale_id = ?
  `).bind(saleId).first();

  if (Number(returnsRow?.n || 0) > 0) {
    return json({
      error: "has_returns",
      message: "فيها مرتجع — اعمل مرتجع بدل الإلغاء."
    }, 409);
  }

  const itemsResult = await env.DB.prepare(`
    SELECT product_id, type, qty, base_qty, bottle_id, oils,
           alcohol_g, alcohol_id, bag_qty, bag_id
    FROM sale_items
    WHERE sale_id = ?
  `).bind(saleId).all();

  const now = new Date().toISOString();
  const invoiceLabel = sale.invoice_no ? ("#" + String(sale.invoice_no).padStart(3, "0")) : "";

  const paidAmount = n(sale.paid);
  const cashBack = sale.payment_method === "cash" && paidAmount > 0;

  let openShift = null;

  if (cashBack) {
    openShift = await env.DB.prepare(`
      SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
    `).first();

    if (!openShift) {
      return json({
        error: "shift_required",
        message: "مفيش وردية مفتوحة — افتح وردية الأول عشان الكاش يرجع للدرج."
      }, 409);
    }
  }

  const statements = [];

  statements.push(
    env.DB.prepare(`
      UPDATE sales
      SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, remaining = 0
      WHERE id = ? AND cancelled_at IS NULL
    `).bind(now, currentUser?.id ?? null, reason, saleId)
  );

  const restock = new Map();

  function addRestock(productId, amount) {
    const id = Number(productId);
    const qty = n(amount);

    if (!Number.isInteger(id) || id <= 0 || !(qty > 0)) return;

    restock.set(id, money2((restock.get(id) || 0) + qty));
  }

  for (const item of rows(itemsResult)) {
    if (item.type === "item") {
      addRestock(item.product_id, item.base_qty || item.qty);
      continue;
    }

    addRestock(item.bottle_id, item.qty);

    let oils = [];

    try {
      oils = JSON.parse(item.oils || "[]");
    } catch {
      oils = [];
    }

    for (const oil of oils) {
      addRestock(oil.product_id, n(oil.grams) * n(item.qty));
    }

    if (n(item.alcohol_g) > 0) {
      addRestock(item.alcohol_id, n(item.alcohol_g) * n(item.qty));
    }

    if (n(item.bag_qty) > 0) {
      addRestock(item.bag_id, n(item.bag_qty) * n(item.qty));
    }
  }

  for (const [productId, qty] of restock) {
    const product = await env.DB.prepare(
      "SELECT id, name, avg_cost, cost_per_unit FROM products WHERE id = ? LIMIT 1"
    ).bind(productId).first();

    if (!product) continue;

    statements.push(
      env.DB.prepare(`
        UPDATE products
        SET stock_qty = stock_qty + ?, updated_at = ?
        WHERE id = ?
      `).bind(qty, now, productId)
    );

    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty, unit_cost,
          reference_id, note, created_at, user_id
        )
        VALUES (?, 'adjustment', ?, ?, ?, ?, ?, ?)
      `).bind(
        productId,
        qty,
        n(product.avg_cost) || n(product.cost_per_unit),
        saleId,
        "إلغاء فاتورة " + invoiceLabel,
        now,
        currentUser?.id ?? null
      )
    );
  }

  if (cashBack && openShift) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO drawer_movements (
          shift_id, kind, amount, reason, reference, user_id, created_at
        )
        VALUES (?, 'cash_out', ?, ?, ?, ?, ?)
      `).bind(
        openShift.id,
        paidAmount,
        "إلغاء فاتورة " + invoiceLabel,
        "sale_cancel:" + saleId,
        currentUser?.id ?? null,
        now
      )
    );
  }

  /* السجل المالي للإلغاء: اللي رجع للعميل هو اللي اتدفع فعلًا (paid)،
     والآجل بيتشال بتصفير remaining مش بردّ نقدي.
     مهم: ده سجل للعرض والتقارير، مش خصم تاني من الدرج — الكاش بيخرج
     مرة واحدة بس عبر drawer_movements فوق. */
  statements.push(
    env.DB.prepare(`
      INSERT INTO sale_cancellations (
        id, sale_id, customer_id, amount, sale_total, method, reason,
        cancelled_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      randomHex(8),
      saleId,
      sale.customer_id ?? null,
      paidAmount,
      money2(n(sale.total) + n(sale.tax_amount)),
      sale.payment_method === "cash" ? "cash" : "transfer",
      reason,
      currentUser?.id ?? null,
      now
    )
  );

  if (sale.customer_id != null) {
    statements.push(
      env.DB.prepare("DELETE FROM customer_payments WHERE sale_id = ?").bind(saleId)
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    console.error("Misk: cancel sale failed.", error);
    return errorResponse("cancel_failed", 500);
  }

  if (sale.customer_id != null) {
    await recalcCustomerBalance(env, sale.customer_id);
  }

  await writeAudit(env, currentUser, {
    action: "sale.cancel",
    entity: "sale",
    entityId: saleId,
    details: {
      invoice_no: sale.invoice_no ?? null,
      reason,
      paid: paidAmount,
      cash_back: cashBack,
      customer_id: sale.customer_id ?? null,
      restocked: [...restock.entries()].map(([product_id, qty]) => ({ product_id, qty }))
    }
  });

  return json({
    ok: true,
    sale: { id: saleId, cancelled_at: now, reason, cash_back: cashBack ? paidAmount : 0 }
  });
}


async function createReturn(request, env, currentUser) {
  const body = await readJson(request);

  if (
    !body ||
    typeof body.sale_id !== "string" ||
    !body.sale_id.trim() ||
    !Array.isArray(body.items) ||
    body.items.length === 0
  ) {
    return errorResponse("invalid_request", 400);
  }

  if (body.items.length > 100) {
    return errorResponse("too_many_items", 400);
  }

  const reason = String(body.reason ?? "").trim();

  if (!reason || reason.length > 300) {
    return errorResponse("invalid_reason", 400);
  }

  const note = String(body.note ?? "").trim().slice(0, 300);

  const saleId = body.sale_id.trim();

  const sale = await env.DB.prepare(`
    SELECT id, created_at, total, subtotal, discount, line_discount_total,
           paid, remaining, customer_id, payment_method,
           cancelled_at, cancel_reason,
           COALESCE(tax_rate, 0) AS tax_rate, COALESCE(tax_amount, 0) AS tax_amount
    FROM sales
    WHERE id = ?
    LIMIT 1
  `).bind(saleId).first();

  if (!sale) {
    return errorResponse("sale_not_found", 404);
  }

  /* فاتورة ملغية = المخزون رجع والفلوس رجعت وقت الإلغاء.
     مرتجع عليها كان بيرجّع المخزون تاني ويدفع للعميل تاني. */
  if (sale.cancelled_at) {
    return errorResponse("sale_cancelled", 409);
  }

  const saleTotal = money2(n(sale.total));
  const saleTaxRate = n(sale.tax_rate);
  const salePaid = money2(n(sale.paid));
  const saleDiscount = money2(Math.max(0, n(sale.discount)));
  const paymentMethod = String(sale.payment_method || "cash");

  const returnedTotalRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(total), 0) AS returned,
           COALESCE(SUM(COALESCE(tax_amount, 0)), 0) AS returned_tax
    FROM returns
    WHERE sale_id = ? AND status = 'posted'
  `).bind(saleId).first();

  const returnedBefore = money2(n(returnedTotalRow?.returned));
  const returnedTaxBefore = money2(n(returnedTotalRow?.returned_tax));

  const itemsResult = await env.DB.prepare(`
    SELECT
      id, sale_id, product_id, type, name, qty,
      price, cost, line_total, line_discount, net_line_total,
      oils, bottle_id, bag_qty, bag_id,
      alcohol_g, alcohol_id,
      unit_kind, factor, base_qty
    FROM sale_items
    WHERE sale_id = ?
  `).bind(saleId).all();

  const saleItems = new Map(
    rows(itemsResult).map(item => [Number(item.id), item])
  );

  let netLinesTotalAll = 0;
  for (const item of saleItems.values()) {
    netLinesTotalAll = money2(netLinesTotalAll + saleItemNet(item));
  }

  const returnedResult = await env.DB.prepare(`
    SELECT ri.sale_item_id, COALESCE(SUM(ri.qty), 0) AS returned
    FROM return_items ri
    JOIN returns r ON r.id = ri.return_id
    WHERE r.sale_id = ? AND r.status = 'posted'
    GROUP BY ri.sale_item_id
  `).bind(saleId).all();

  const returnedMap = new Map(
    rows(returnedResult).map(row => [Number(row.sale_item_id), n(row.returned)])
  );

  const lines = [];
  let grossTotal = 0;
  let totalCost = 0;
  const requestedBySaleItem = new Map();

  for (const raw of body.items) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return errorResponse("invalid_item", 400);
    }

    const saleItemId = Number(raw.sale_item_id);
    const qty = Number(raw.qty);

    if (
      !Number.isInteger(saleItemId) ||
      saleItemId <= 0 ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      return errorResponse("invalid_item", 400);
    }

    const item = saleItems.get(saleItemId);

    if (!item) {
      return errorResponse("invalid_item", 400);
    }

    const sold = n(item.qty);
    const already = returnedMap.get(saleItemId) || 0;
    const available = money2(sold - already);
    const accumulated = (requestedBySaleItem.get(saleItemId) || 0) + qty;

    if (accumulated > available + 1e-9) {
      return json({
        error: "invalid_return_qty",
        sale_item_id: saleItemId,
        name: item.name,
        sold,
        returned: already,
        available: Math.max(0, available)
      }, 409);
    }

    if (requestedBySaleItem.has(saleItemId)) {
      return errorResponse("invalid_item", 400);
    }

    requestedBySaleItem.set(saleItemId, accumulated);

    const unitPrice = n(item.price);
    const factor = n(item.factor) || 1;
    const baseQty = money2(qty * factor);
    const lineCost = money2(n(item.cost) * baseQty);

    const netLine = saleItemNet(item);
    const shareOfNetLine = sold > 0
      ? money2(netLine * (qty / sold))
      : 0;

    lines.push({
      item,
      qty: money2(qty),
      baseQty,
      factor,
      unit_kind: item.unit_kind || "base",
      price: unitPrice,
      cost: lineCost,
      shareOfNetLine,
      /* البند التالف بيرجع للعميل بس مش بيرجع للرف */
      damaged: raw.damaged === true
    });

    grossTotal = money2(grossTotal + shareOfNetLine);
    totalCost = money2(totalCost + lineCost);
  }

  let invoiceDiscountShare = 0;
  if (saleDiscount > 0 && netLinesTotalAll > 0) {
    invoiceDiscountShare = money2(saleDiscount * (grossTotal / netLinesTotalAll));
  }
  const total = money2(Math.max(0, grossTotal - invoiceDiscountShare));

  const maxAllowedReturn = money2(Math.max(0, saleTotal - returnedBefore));
  if (total > maxAllowedReturn + 1e-9) {
    return json({
      error: "invalid_return_total",
      returned_before: returnedBefore,
      requested: total,
      max_allowed: maxAllowedReturn
    }, 409);
  }

  const refundedSoFarRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS refunded
    FROM refunds
    WHERE sale_id = ?
  `).bind(saleId).first();
  const refundedSoFar = money2(n(refundedSoFarRow?.refunded));

  // الضريبة على صافي المرتجع بنفس نسبة الفاتورة الأصلية، والباقي/المرتجع بيتحسبوا على الإجمالي شامل الضريبة.
  const returnTax = money2(total * saleTaxRate / 100);
  const returnGross = money2(total + returnTax);
  const returnedGrossBefore = money2(returnedBefore + returnedTaxBefore);
  const saleGross = money2(saleTotal + n(sale.tax_amount));
  const newSaleTotal = money2(Math.max(0, saleGross - returnedGrossBefore - returnGross));
  const netPaid = money2(salePaid - refundedSoFar);

  /* المدفوع الزيادة على الفاتورة دي */
  const overpaidOnSale = money2(Math.max(0, netPaid - newSaleTotal));

  /* القاعدة: المرتجع بيتخصم من دين العميل الأول.
     الكاش بيخرج بس لو فضل زيادة بعد ما كل ديون العميل التانية اتغطت. */
  let allocateTotal = 0;
  const allocations = [];

  if (overpaidOnSale > 0 && sale.customer_id) {
    const othersResult = await env.DB.prepare(`
      SELECT id, paid, remaining
      FROM sales
      WHERE customer_id = ? AND id <> ? AND remaining > 0
      ORDER BY created_at ASC, id ASC
    `).bind(sale.customer_id, saleId).all();

    let left = overpaidOnSale;

    for (const other of rows(othersResult)) {
      if (left <= 0) break;

      const take = money2(Math.min(left, n(other.remaining)));
      if (take <= 0) continue;

      allocations.push({
        id: other.id,
        take,
        paid: n(other.paid),
        remaining: n(other.remaining)
      });

      left = money2(left - take);
    }

    allocateTotal = money2(overpaidOnSale - left);
  }

  const refundAmount = money2(Math.max(0, overpaidOnSale - allocateTotal));
  const remaining = money2(Math.max(0, newSaleTotal - netPaid));

  // refunds.method مقيدة بـ('cash','transfer') في الـschema: الكارت = غير نقدي.
  // refunds.method مقيدة بـ('cash','transfer') في الـschema: الكارت = غير نقدي.
  const refundMethod = paymentMethod === "card" ? "transfer" : "cash";

  // الكاش بيخرج من الدرج، فلازم وردية مفتوحة (زي المصروف الكاش)،
  // وبنسجّل الحركة نفسها في نفس الـbatch.
  let refundShiftId = null;

  if (refundAmount > 0 && refundMethod === "cash") {
    const openShift = await env.DB.prepare(`
      SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
    `).first();

    if (!openShift) {
      return errorResponse("no_open_shift", 409);
    }

    refundShiftId = openShift.id;
  }

  const returnId = randomHex(16);
  const now = new Date().toISOString();

  const nextPaymentRow = await env.DB.prepare(
    "SELECT COALESCE(MAX(id), 0) AS next_id FROM customer_payments"
  ).first();

  let nextPaymentId = Number(nextPaymentRow?.next_id || 0) + 1;

  const statements = [
    env.DB.prepare(`
      INSERT INTO returns (
        id, sale_id, customer_id, total, cost, reason, note, status, created_at,
        tax_rate, tax_amount
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)
    `).bind(
      returnId,
      saleId,
      sale.customer_id ?? null,
      total,
      totalCost,
      reason,
      note,
      now,
      saleTaxRate,
      returnTax
    )
  ];

  const requiredByProduct = new Map();

  for (const line of lines) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO return_items (
          return_id, sale_item_id, product_id, type,
          name, qty, price, cost, restocked,
          unit_kind, factor, base_qty,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        returnId,
        Number(line.item.id),
        line.item.product_id,
        line.item.type,
        line.item.name,
        line.qty,
        line.price,
        line.cost,
        line.damaged ? 0 : 1,
        line.unit_kind,
        line.factor,
        line.baseQty,
        now
      )
    );

    if (line.damaged) {
      /* التالف: مفيش زيادة في المخزون، بس سطر في السجل يوضح إنه مش رجع للرف */
      statements.push(
        env.DB.prepare(`
          INSERT INTO stock_movements (
            product_id, movement_type, qty, unit_cost,
            reference_id, note, created_at, user_id
          )
          VALUES (?, 'adjustment', 0, ?, ?, ?, ?, ?)
        `).bind(
          line.item.product_id,
          n(line.item.cost),
          returnId,
          `تالف — مرتجع: ${line.qty} (مش رجعت للمخزون)`,
          now,
          currentUser?.id ?? null
        )
      );

      continue;
    }

    const restockQty = line.item.type === "item" ? line.baseQty : line.qty;

    for (const requirement of returnRequirements(line.item, restockQty)) {
      const existing = requiredByProduct.get(requirement.product_id);

      requiredByProduct.set(requirement.product_id, {
        product_id: requirement.product_id,
        qty: money2((existing?.qty || 0) + requirement.qty)
      });
    }
  }

  const productIds = [...requiredByProduct.keys()];
  const productsResult = productIds.length
    ? await env.DB.prepare(`
        SELECT id, name, cost_per_unit, avg_cost, size_ml
        FROM products
        WHERE id IN (SELECT value FROM json_each(?))
      `).bind(JSON.stringify(productIds)).all()
    : { results: [] };

  const productMap = new Map(
    rows(productsResult).map(product => [Number(product.id), product])
  );

  for (const requirement of requiredByProduct.values()) {
    const product = productMap.get(requirement.product_id);

    if (!product) continue;

    statements.push(
      env.DB.prepare(`
        UPDATE products
        SET stock_qty = stock_qty + ?,
            updated_at = ?
        WHERE id = ?
      `).bind(requirement.qty, now, requirement.product_id)
    );

    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty,
          unit_cost, reference_id, note, created_at, user_id
        )
        VALUES (?, 'return', ?, ?, ?, ?, ?, ?)
      `).bind(
        requirement.product_id,
        requirement.qty,
        n(product.cost_per_unit),
        returnId,
        "return",
        now,
        currentUser.id
      )
    );
  }

  if (refundAmount > 0) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO refunds (
          id, sale_id, return_id, customer_id,
          amount, method, note, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        randomHex(16),
        saleId,
        returnId,
        sale.customer_id ?? null,
        refundAmount,
        refundMethod,
        `Refund for return ${returnId}`,
        now
      )
    );
  }

  /* حركة الدرج للاسترداد الكاش — جوه نفس الـbatch */
  if (refundAmount > 0 && refundShiftId) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO drawer_movements (
          shift_id, kind, amount, reason, reference, user_id, created_at
        )
        VALUES (?, 'cash_out', ?, ?, ?, ?, ?)
      `).bind(
        refundShiftId,
        refundAmount,
        "استرداد مرتجع",
        `return:${returnId}`,
        currentUser?.id ?? null,
        now
      )
    );
  }

  statements.push(
    env.DB.prepare(`
      UPDATE sales
      SET remaining = ?
      WHERE id = ?
    `).bind(remaining, saleId)
  );

  /* الزيادة اللي اتخصمت من فواتير تانية: دفعة على كل فاتورة — بنفس الـbatch */
  for (const allocation of allocations) {
    statements.push(
      env.DB.prepare(`
        UPDATE sales
        SET paid = ?, remaining = ?
        WHERE id = ?
      `).bind(
        money2(allocation.paid + allocation.take),
        money2(allocation.remaining - allocation.take),
        allocation.id
      )
    );

    statements.push(
      env.DB.prepare(`
        INSERT INTO customer_payments (
          id, customer_id, sale_id, amount, method, note, created_at
        )
        VALUES (?, ?, ?, ?, 'cash', ?, ?)
      `).bind(
        nextPaymentId++,
        sale.customer_id,
        allocation.id,
        allocation.take,
        "تخصيص مرتجع على فاتورة",
        now
      )
    );
  }

  /* رصيد العميل جوه نفس الـbatch — مفيش حساب بره */
  if (sale.customer_id) {
    statements.push(
      env.DB.prepare(`
        UPDATE customers
        SET balance = COALESCE((
              SELECT SUM(remaining) FROM sales WHERE customer_id = ?
            ), 0),
            updated_at = ?
        WHERE id = ?
      `).bind(sale.customer_id, now, sale.customer_id)
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    console.error("Misk: create return failed.", error);
    return errorResponse("return_failed", 500);
  }

  const refund = {
    amount: refundAmount,
    method: refundMethod
  };

  await writeAudit(env, currentUser, {
    action: 'return.create',
    entity: 'sale',
    entityId: saleId,
    details: { total, refund, reason, note }
  });

  return json({
    ok: true,
    return: {
      id: returnId,
      sale_id: saleId,
      total,
      cost: totalCost,
      reason,
      note,
      at: now,
      refund,
      items: lines.map(line => ({
        sale_item_id: Number(line.item.id),
        name: line.item.name,
        qty: line.qty,
        price: line.price,
        cost: line.cost,
        damaged: Boolean(line.damaged)
      }))
    }
  });
}
function calculateLineDiscount(lineTotal, discount) {
  const mode = discount?.mode;
  const value = Number(discount?.value);

  if (
    !Number.isFinite(value) ||
    value < 0 ||
    !["amount", "percent"].includes(mode)
  ) {
    return null;
  }

  if (mode === "percent" && value > 100) {
    return null;
  }

  const amount = mode === "percent"
    ? lineTotal * value / 100
    : value;

  if (amount > lineTotal) {
    return null;
  }

  return money2(amount);
}

async function createSale(request, env, currentUser) {
  const body = await readJson(request);

  if (!body || !Array.isArray(body.items) || body.items.length === 0) {
    return errorResponse("invalid_request", 400);
  }

  if (body.items.length > 100) {
    return errorResponse("too_many_items", 400);
  }

  /* مفتاح منع التكرار: العميل ببعته مع الفاتورة، وإعادة نفس الطلب
     (شبكة قطعت وأعادت المحاولة) بترجع نفس الفاتورة مش فاتورة تانية. */
  const idemKey = String(
    request.headers.get("idempotency-key")
    || body.idempotency_key
    || body.client_key
    || ""
  ).trim().slice(0, 80);

  /* بصمة الجسم: نفس المفتاح بجسم مختلف = تعارض، مش تكرار */
  const bodyFingerprint = JSON.stringify([
    body.items.map(i => [i.type, i.product_id, i.qty, i.price, i.discount ?? null]),
    body.payment_method ?? 'cash',
    body.customer_id ?? null,
    body.paid ?? null,
    body.discount ?? 0
  ]);

  if (idemKey) {
    const seen = await env.DB.prepare(
      "SELECT sale_id, body_hash FROM sale_requests WHERE key = ?"
    ).bind(idemKey).first();

    if (seen?.sale_id) {
      if (seen.body_hash && seen.body_hash !== bodyFingerprint) {
        return json({
          error: "idempotency_conflict",
          message: "نفس مفتاح الطلب بجسم مختلف — الفاتورة الأصلية اتسجلت بالفعل."
        }, 409);
      }

      const original = await env.DB.prepare(
        "SELECT invoice_no FROM sales WHERE id = ?"
      ).bind(seen.sale_id).first();

      return json({
        ok: true,
        duplicate: true,
        invoice_no: original?.invoice_no ?? null,
        message: original?.invoice_no
          ? `دي نفس الفاتورة رقم ${original.invoice_no} — ما اتسجلتش تاني.`
          : "دي نفس الفاتورة اللي اتسجلت — ما اتسجلتش تاني.",
        sale: { id: seen.sale_id, invoice_no: original?.invoice_no ?? null }
      });
    }
  } else {
    /* من غير مفتاح: إعادة إرسال خلال ١٠ ثوانٍ بنفس الجسم بترجع نفس الفاتورة.
       فاتورتين متطابقتين بجد بينهم دقايق بيعدّوا عادي — النافذة قصيرة
       عشان تغطي إعادة المحاولة على الشبكة بس. */
    const recent = await env.DB.prepare(`
      SELECT sale_id FROM sale_requests
      WHERE user_id = ? AND body_hash = ? AND created_at >= ?
      ORDER BY created_at DESC LIMIT 1
    `).bind(
      currentUser?.id ?? null,
      bodyFingerprint,
      new Date(Date.now() - 10000).toISOString()
    ).first();

    if (recent?.sale_id) {
      const original = await env.DB.prepare(
        "SELECT invoice_no FROM sales WHERE id = ?"
      ).bind(recent.sale_id).first();

      return json({
        ok: true,
        duplicate: true,
        invoice_no: original?.invoice_no ?? null,
        message: original?.invoice_no
          ? `دي نفس الفاتورة رقم ${original.invoice_no} — ما اتسجلتش تاني.`
          : "دي نفس الفاتورة اللي اتسجلت — ما اتسجلتش تاني.",
        sale: { id: recent.sale_id, invoice_no: original?.invoice_no ?? null }
      });
    }
  }

  const discount = n(body.discount, 0);

  if (!Number.isFinite(discount) || discount < 0) {
    return errorResponse("invalid_discount", 400);
  }

  const override = body.override === true;

  if (override) {
    const validAdmin = await verifyAdminPassword(
      env,
      typeof body.admin_password === "string"
        ? body.admin_password
        : ""
    );

    if (!validAdmin) {
      return errorResponse("invalid_credentials", 401);
    }
  }

  const normalizedItems = [];
  const requiredByProduct = new Map();
  const productIds = new Set();

  function addRequirement(productId, amount, expectedKind) {
    const id = Number(productId);
    const qty = Number(amount);

    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      throw new Error("invalid_component");
    }

    productIds.add(id);

    const existing = requiredByProduct.get(id);

    if (existing && existing.kind !== expectedKind) {
      throw new Error("invalid_component_kind");
    }

    requiredByProduct.set(id, {
      product_id: id,
      qty: (existing?.qty || 0) + qty,
      kind: expectedKind
    });
  }

  try {
    for (const raw of body.items) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return errorResponse("invalid_item", 400);
      }

      const type = String(raw.type || "");
      const qty = positive(raw.qty);
      const price = n(raw.price, NaN);
      const isPackItem = type === "item" && raw.unit === "pack";
      const lineDiscount = raw.discount;

      if (
        !qty ||
        (!isPackItem && !Number.isFinite(price)) ||
        (Number.isFinite(price) && price < 0) ||
        (type !== "item" && type !== "bottle")
      ) {
        return errorResponse("invalid_item", 400);
      }

      // سطر من غير خصم = خصم صفر، مش خطأ (توافق مع أي عميل قديم)
      const lineDiscountInput = lineDiscount == null
        ? { mode: "amount", value: 0 }
        : lineDiscount;

      if (
        typeof lineDiscountInput !== "object" ||
        Array.isArray(lineDiscountInput) ||
        !["amount", "percent"].includes(lineDiscountInput.mode) ||
        !Number.isFinite(Number(lineDiscountInput.value)) ||
        Number(lineDiscountInput.value) < 0 ||
        (lineDiscountInput.mode === "percent" &&
          Number(lineDiscountInput.value) > 100)
      ) {
        return errorResponse("invalid_line_discount", 400);
      }

      if (type === "item") {
        const productId = Number(raw.product_id);

        if (!Number.isInteger(productId) || productId <= 0) {
          return errorResponse("invalid_product", 400);
        }

        // الوحدة: أساسية (قطعة) أو كبيرة (علبة/دستة) — التحويل بيتحسب في السيرفر
        const unitKind = raw.unit === "pack" ? "pack" : "base";

        productIds.add(productId);

        normalizedItems.push({
          type,
          product_id: productId,
          qty,
          price,
          unit_kind: unitKind,
          factor: 1,
          base_qty: 0,
          discount_mode: lineDiscountInput.mode,
          discount_value: Number(lineDiscountInput.value),
          oils: [],
          bottle_id: null,
          bag_qty: 0,
          bag_id: null,
          alcohol_g: 0,
          alcohol_id: null
        });

        continue;
      }

      const bottleId = Number(raw.bottle_id);

      if (!Number.isInteger(bottleId) || bottleId <= 0) {
        return errorResponse("invalid_bottle", 400);
      }

      addRequirement(bottleId, qty, "bottle");

      const oils = Array.isArray(raw.oils) ? raw.oils : [];

      if (oils.length > 50) {
        return errorResponse("invalid_oils", 400);
      }

      const normalizedOils = [];

      for (const oil of oils) {
        const grams = positive(oil?.grams);

        if (!grams) {
          return errorResponse("invalid_oils", 400);
        }

        addRequirement(
          oil.product_id,
          grams * qty,
          "oil"
        );

        normalizedOils.push({
          product_id: Number(oil.product_id),
          grams
        });
      }

      const alcoholGrams = n(raw.alcohol_g);
      const bagQty = n(raw.bag_qty);

      if (
        !Number.isFinite(alcoholGrams) ||
        alcoholGrams < 0 ||
        !Number.isFinite(bagQty) ||
        bagQty < 0
      ) {
        return errorResponse("invalid_components", 400);
      }

      const alcoholId = alcoholGrams > 0
        ? Number(raw.alcohol_id)
        : null;

      const bagId = bagQty > 0
        ? Number(raw.bag_id)
        : null;

      if (alcoholGrams > 0) {
        if (!Number.isInteger(alcoholId) || alcoholId <= 0) {
          return errorResponse("invalid_alcohol", 400);
        }

        addRequirement(
          alcoholId,
          alcoholGrams * qty,
          "supply"
        );
      }

      if (bagQty > 0) {
        if (!Number.isInteger(bagId) || bagId <= 0) {
          return errorResponse("invalid_bag", 400);
        }

        addRequirement(
          bagId,
          bagQty * qty,
          "supply"
        );
      }

      normalizedItems.push({
        type,
        product_id: null,
        qty,
        price,
        unit_kind: "base",
        factor: 1,
        base_qty: qty,
        discount_mode: lineDiscountInput.mode,
        discount_value: Number(lineDiscountInput.value),
        oils: normalizedOils,
        bottle_id: bottleId,
        bag_qty: bagQty,
        bag_id: bagId,
        alcohol_g: alcoholGrams,
        alcohol_id: alcoholId
      });
    }
  } catch {
    return errorResponse("invalid_components", 400);
  }

  const ids = [...productIds];
  const placeholders = ids.map(() => "?").join(",");

  const productResult = await env.DB.prepare(`
    /* size_ml مطلوبة لبند البيع — من غيرها كل سطر فاتورة بيتسجل بـNULL */
    SELECT
      id, name, kind, unit, stock_qty,
      cost_per_unit, avg_cost, sale_price, category,
      pack_unit, pack_factor, pack_price, allow_pack_break,
      size_ml,
      active
    FROM products
    WHERE id IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify(ids)).all();

  const productMap = new Map(
    rows(productResult).map(product => [product.id, product])
  );

  // الصنف الموقوف مايتباعش
  for (const product of productMap.values()) {
    if (n(product.active) === 0) {
      return json({
        error: "product_inactive",
        product_id: product.id,
        name: product.name
      }, 409);
    }
  }

  // تحويل كل بند للوحدة الأساسية قبل أي حساب مخزون أو فلوس
  for (const item of normalizedItems) {
    if (item.type !== "item") {
      item.factor = 1;
      item.base_qty = item.qty;
      continue;
    }

    const product = productMap.get(item.product_id);

    if (!product) {
      return json({
        error: "product_not_found",
        product_id: item.product_id,
        message: "الصنف مش موجود في المخزن."
      }, 404);
    }

    const packFactor = n(product.pack_factor);
    const hasPack =
      packFactor > 0 && String(product.pack_unit || "").trim() !== "";

    if (item.unit_kind === "pack") {
      if (!hasPack) {
        return errorResponse("invalid_unit", 400);
      }

      // ممنوع كسر العلبة: الكمية بالوحدة الكبيرة عدد صحيح
      if (!Number.isInteger(item.qty)) {
        return errorResponse("invalid_qty", 400);
      }

      item.factor = packFactor;

      if (!Number.isFinite(item.price)) {
        item.price = n(product.pack_price);
      }
    } else {
      item.factor = 1;
    }

    item.base_qty = item.qty * item.factor;

    addRequirement(item.product_id, item.base_qty, "resale");
  }

  const problems = [];

  for (const requirement of requiredByProduct.values()) {
    const product = productMap.get(requirement.product_id);

    if (!product) {
      return json({
        error: "product_not_found",
        product_id: requirement.product_id,
        message: "الصنف مش موجود في المخزن."
      }, 404);
    }

    /* الصنف اللي نوعه مش زي اللي السطر بيطلبه (مثلاً كحول/خامة اتحطت كصنف بيع)
       بيرجع رسالة مفهومة باسم الصنف ونوعه بدل invalid_product_component العام. */
    if (product.kind !== requirement.kind) {
      return json({
        error: "product_not_sellable",
        product_id: product.id,
        name: product.name,
        kind: product.kind,
        expected_kind: requirement.kind,
        message: requirement.kind === "resale"
          ? `الصنف «${product.name}» مش مخصص للبيع (نوعه ${product.kind}).`
          : `الصنف «${product.name}» مش مناسب كمكوّن في التركيبة (نوعه ${product.kind}).`
      }, 409);
    }

    const available = n(product.stock_qty);

    if (!override && available < requirement.qty) {
      problems.push({
        product_id: product.id,
        name: product.name,
        available,
        requested: requirement.qty
      });
    }
  }

  if (problems.length) {
    return json({
      error: "insufficient_stock",
      problems
    }, 409);
  }

  // صلاحيات سعر السطر وخصمه — قبل أي كتابة في القاعدة
  const canLinePrice = await hasPermission(env, currentUser, "line_price");
  const canLineDiscount = await hasPermission(env, currentUser, "line_discount");

  /* خصم الفاتورة نفس صلاحية خصم السطر: الكاشير ما ينفعش يحط خصم على الفاتورة كلها */
  if (discount > 0 && !canLineDiscount) {
    return errorResponse("forbidden_discount", 403);
  }

  for (const item of normalizedItems) {
    if (item.discount_value > 0 && !canLineDiscount) {
      return errorResponse("forbidden_discount", 403);
    }

    // سطور التركيبة (bottle) معفية من فحص السعر — الكاشير بيحدد سعر التركيبة
    if (item.type === "item" && !canLinePrice) {
      const product = productMap.get(item.product_id);

      if (!product) {
        return errorResponse("invalid_product_component", 400);
      }

      const expected = item.unit_kind === "pack"
        ? n(product.pack_price)
        : n(product.sale_price);

      // سعر مسجّل غير موجب (صفر أو null) → أي سعر يحتاج line_price
      if (expected <= 0 || Math.abs(item.price - expected) > 0.005) {
        return errorResponse("forbidden_price", 403);
      }
    }
  }

  let subtotal = 0;
  let totalCost = 0;
  let lineDiscountTotal = 0;

  const saleLines = [];

  for (const item of normalizedItems) {
    let lineCost = 0;
    let lineName = "";
    let sizeMl = null;

    if (item.type === "item") {
      const product = productMap.get(item.product_id);

      lineCost = n(product.avg_cost) || n(product.cost_per_unit);
      lineName = product.name;
      sizeMl = product.size_ml == null
        ? null
        : n(product.size_ml);
    } else {
      const bottle = productMap.get(item.bottle_id);

      lineCost += n(bottle.avg_cost) || n(bottle.cost_per_unit);
      sizeMl = bottle.size_ml == null
        ? null
        : n(bottle.size_ml);

      for (const oil of item.oils) {
        const product = productMap.get(oil.product_id);
        lineCost += oil.grams * (n(product.avg_cost) || n(product.cost_per_unit));
      }

      if (item.alcohol_g > 0) {
        const alcohol = productMap.get(item.alcohol_id);
        lineCost += item.alcohol_g * (n(alcohol.avg_cost) || n(alcohol.cost_per_unit));
      }

      if (item.bag_qty > 0) {
        const bag = productMap.get(item.bag_id);
        lineCost += item.bag_qty * (n(bag.avg_cost) || n(bag.cost_per_unit));
      }

      lineName = "تركيبة";
    }

    const lineTotal = money2(item.qty * item.price);

    const lineDiscount = calculateLineDiscount(
      lineTotal,
      {
        mode: item.discount_mode,
        value: item.discount_value
      }
    );

    if (lineDiscount === null) {
      return errorResponse("invalid_line_discount", 400);
    }

    const netLineTotal = money2(lineTotal - lineDiscount);
    const extendedCost = item.base_qty * lineCost;

    subtotal += lineTotal;
    lineDiscountTotal += lineDiscount;
    totalCost += extendedCost;

    saleLines.push({
      ...item,
      name: lineName,
      cost: lineCost,
      line_total: lineTotal,
      line_discount: lineDiscount,
      net_line_total: netLineTotal,
      size_ml: sizeMl
    });
  }

  subtotal = money2(subtotal);
  lineDiscountTotal = money2(lineDiscountTotal);
  totalCost = money2(totalCost);

  if (discount > money2(subtotal - lineDiscountTotal)) {
    return errorResponse("invalid_discount", 400);
  }

  /* total = الصافي قبل الضريبة (التقارير بتجمع منه)، والضريبة عمود لوحده */
  const total = money2(subtotal - lineDiscountTotal - discount);
  const profit = money2(total - totalCost);

  const tax = await taxSettings(env);
  const taxAmount = taxOn(total, tax);
  const grandTotal = money2(total + taxAmount);

  const customerId = body.customer_id === undefined ||
    body.customer_id === null ||
    body.customer_id === ""
    ? null
    : Number(body.customer_id);

  if (
    customerId !== null &&
    (!Number.isInteger(customerId) || customerId <= 0)
  ) {
    return errorResponse("invalid_customer", 400);
  }

  if (customerId !== null) {
    const customer = await env.DB.prepare(
      "SELECT id FROM customers WHERE id = ? LIMIT 1"
    ).bind(customerId).first();

    if (!customer) return errorResponse("invalid_customer", 400);
  }

  const paidInput = body.paid === undefined ||
    body.paid === null ||
    body.paid === ""
    ? grandTotal
    : n(body.paid, NaN);

  if (!Number.isFinite(paidInput) || paidInput < 0 || paidInput > grandTotal + 0.005) {
    return errorResponse("invalid_paid", 400);
  }

  const paid = money2(paidInput);
  const remaining = money2(grandTotal - paid);

  if (remaining > 0 && customerId === null) {
    return errorResponse("customer_required", 400);
  }

  const paymentMethod = body.payment_method === undefined
    ? "cash"
    : String(body.payment_method);

  if (!["cash", "card"].includes(paymentMethod)) {
    return errorResponse("invalid_payment_method", 400);
  }

  // createSale ينشئ فاتورة بيع فقط.
  // المرتجع له مسار مستقل createReturn.
  if (
    body.invoice_type !== undefined &&
    body.invoice_type !== "sale"
  ) {
    return errorResponse("invalid_invoice_type", 400);
  }

  const invoiceType = "sale";

  const saleId = randomHex(16);
  const now = new Date().toISOString();

  const paymentStatus = remaining > 0 ? "partial" : "paid";

  /* تسجيل المفتاح مع الفاتورة: لو الإدخال فشل، المفتاح ما بيتسجلش. */
  await env.DB.prepare(`
    INSERT OR IGNORE INTO sale_requests (key, user_id, sale_id, body_hash, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).bind(
    idemKey || `auto-${saleId}`,
    currentUser?.id ?? null,
    saleId,
    bodyFingerprint,
    now
  ).run();

  /* الكاش بس هو اللي بيلمس الدرج: مفيش وردية مفتوحة = الفلوس بتقع برة أي درج.
     البطاقة والآجل ما بيلمسوش الدرج فمسموحين من غير وردية. */
  const cashIntoDrawer = paymentMethod === "cash" && paid > 0;

  const openShift = await env.DB.prepare(`
    SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
  `).first();

  if (cashIntoDrawer && !openShift) {
    return json({
      error: "shift_required",
      message: "مفيش وردية مفتوحة — افتح وردية الأول."
    }, 409);
  }

  const statements = [
    env.DB.prepare(`
      INSERT INTO sales (
        id, created_at, total, subtotal,
        line_discount_total,
        cost, profit, discount, override,
        customer_id, paid, remaining,
        payment_method, payment_status, invoice_type, invoice_no,
        tax_rate, tax_amount, shift_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        (SELECT COALESCE(MAX(invoice_no), 0) + 1 FROM sales),
        ?, ?, ?)
    `).bind(
      saleId,
      now,
      total,
      subtotal,
      lineDiscountTotal,
      totalCost,
      profit,
      discount,
      override ? 1 : 0,
      customerId,
      paid,
      remaining,
      paymentMethod,
      paymentStatus,
      invoiceType,
      tax.enabled ? tax.rate : 0,
      taxAmount,
      openShift ? openShift.id : null
    )
  ];

  for (const item of saleLines) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO sale_items (
          sale_id, product_id, type, name,
          qty, price, cost, line_total,
          discount_mode, discount_value,
          line_discount, net_line_total, size_ml,
          oils, bottle_id, bag_qty, bag_id,
          alcohol_g, alcohol_id,
          unit_kind, factor, base_qty
        )
        VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `).bind(
        saleId,
        item.product_id,
        item.type,
        item.name,
        item.qty,
        item.price,
        item.cost,
        item.line_total,
        item.discount_mode,
        item.discount_value,
        item.line_discount,
        item.net_line_total,
        item.size_ml,
        JSON.stringify(item.oils),
        item.bottle_id,
        item.bag_qty,
        item.bag_id,
        item.alcohol_g,
        item.alcohol_id,
        item.unit_kind || "base",
        item.factor || 1,
        item.base_qty || item.qty
      )
    );
  }

  for (const requirement of requiredByProduct.values()) {
    const product = productMap.get(requirement.product_id);

    statements.push(
      env.DB.prepare(`
        UPDATE products
        SET stock_qty = CASE
          WHEN ? = 1 THEN MAX(0, stock_qty - ?)
          ELSE stock_qty - ?
        END,
        updated_at = ?
        WHERE id = ?
      `).bind(
        override ? 1 : 0,
        requirement.qty,
        requirement.qty,
        now,
        requirement.product_id
      )
    );

    statements.push(
      env.DB.prepare(`
        INSERT INTO stock_movements (
          product_id, movement_type, qty,
          unit_cost, reference_id, note, created_at, user_id
        )
        VALUES (?, 'sale', ?, ?, ?, ?, ?, ?)
      `).bind(
        requirement.product_id,
        -requirement.qty,
        n(product.avg_cost) || n(product.cost_per_unit),
        saleId,
        override ? "sale_override" : "sale",
        now,
        currentUser.id
      )
    );
  }

  /* طريقة الدفع في customer_payments مسموح فيها ('cash','transfer') بس —
     الكارت بيتسجل 'transfer' زي المرتجع بالظبط. والدفعة بتتكتب جوه نفس
     الباتش، فلو أي حاجة فشلت الفاتورة والدفعة بيرجعوا مع بعض. */
  const storedMethod = paymentMethod === "cash" ? "cash" : "transfer";

  if (customerId !== null && paid > 0) {
    statements.push(
      env.DB.prepare(`
        INSERT INTO customer_payments (
          customer_id, sale_id, amount, method, note, created_at
        )
        VALUES (?, ?, ?, ?, 'دفعة مع الفاتورة', ?)
      `).bind(customerId, saleId, paid, storedMethod, now)
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (error) {
    const message = String(error?.message || "");

    if (
      message.includes("negative_stock") ||
      message.includes("CHECK constraint failed")
    ) {
      return json({
        error: "insufficient_stock",
        problems: [...requiredByProduct.values()].map(requirement => {
          const product = productMap.get(requirement.product_id);

          return {
            product_id: requirement.product_id,
            name: product?.name || "",
            available: n(product?.stock_qty),
            requested: requirement.qty
          };
        })
      }, 409);
    }

    throw error;
  }

  if (customerId !== null) {
    await recalcCustomerBalance(env, customerId);
  }

  await writeAudit(env, currentUser, {
    action: 'sale.create',
    entity: 'sale',
    entityId: saleId,
    details: {
      total,
      paid,
      remaining,
      payment_status: paymentStatus,
      payment_method: paymentMethod,
      customer_id: customerId
    }
  });

  return json({
    ok: true,
    sale: {
      id: saleId,
      total,
      tax_rate: tax.enabled ? tax.rate : 0,
      tax_amount: taxAmount,
      cost: totalCost,
      profit,
      customer_id: customerId,
      paid,
      remaining,
      payment_status: paymentStatus
    }
  });
}


const EXPENSE_MAX_AMOUNT = 999999;
const EXPENSE_NOTE_LIMIT = 1000;

/* المبلغ: رقم أو نص رقمي، غير كده null */
function expenseAmount(value) {
  if (value === null || value === undefined) return null;
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

/* تاريخ المصروف: YYYY-MM-DD في الماضي أو النهارده، مفيش مستقبل */
function expenseCreatedAt(value) {
  const raw = String(value ?? "").trim();

  if (!raw) return { ok: true, at: new Date().toISOString() };

  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { ok: false };

  const today = cairoDate();

  if (raw > today) return { ok: false, future: true };

  if (raw === today) return { ok: true, at: new Date().toISOString() };

  return { ok: true, at: `${raw}T10:00:00.000Z` };
}

async function expenseCategoryExists(env, name) {
  const row = await env.DB.prepare(
    "SELECT id FROM expense_categories WHERE name = ? LIMIT 1"
  ).bind(name).first();

  return !!row;
}

async function createExpense(request, env, currentUser) {
  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  if (!(await hasPermission(env, currentUser, "expenses"))) {
    return errorResponse("forbidden", 403);
  }

  const category = String(body.category ?? "").trim();
  const amount = expenseAmount(body.amount);
  const note = String(body.note ?? "").trim().slice(0, EXPENSE_NOTE_LIMIT);
  const paymentMethod = String(body.payment_method ?? "cash").trim();

  if (!category || amount === null || amount <= 0) {
    return errorResponse("invalid_expense", 400);
  }

  if (amount > EXPENSE_MAX_AMOUNT) {
    return errorResponse("amount_too_large", 400);
  }

  if (!(await expenseCategoryExists(env, category))) {
    return errorResponse("invalid_category", 400);
  }

  const when = expenseCreatedAt(body.date ?? body.at);

  if (!when.ok) {
    return errorResponse(when.future ? "future_date" : "invalid_date", 400);
  }

  if (!["cash", "transfer"].includes(paymentMethod)) {
    return errorResponse("invalid_payment_method", 400);
  }

  const recordedBy = String(currentUser?.username ?? "").trim().slice(0, 120);
  const now = when.at;

  let shiftId = null;

  if (paymentMethod === "cash") {
    const openShift = await env.DB.prepare(`
      SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
    `).first();

    if (!openShift) {
      return errorResponse("no_open_shift", 409);
    }

    shiftId = openShift.id;
  }

  let expenseId;

  try {
    const result = await env.DB.prepare(`
      INSERT INTO expenses (
        category, amount, note, payment_method, recorded_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      category,
      amount,
      note,
      paymentMethod,
      recordedBy,
      now
    ).run();

    expenseId = Number(result.meta?.last_row_id || 0);

    if (!Number.isInteger(expenseId) || expenseId <= 0) {
      throw new Error("Expense insert did not return a valid id.");
    }

    if (paymentMethod === "cash") {
      await env.DB.prepare(`
        INSERT INTO drawer_movements (
          shift_id, kind, amount, reason, reference, user_id, created_at
        )
        VALUES (?, 'petty_expense', ?, ?, ?, ?, ?)
      `).bind(
        shiftId,
        amount,
        note || category,
        `expense:${expenseId}`,
        currentUser.id,
        now
      ).run();
    }
  } catch (error) {
    console.error("Misk: create expense failed.", error);

    if (expenseId) {
      try {
        await env.DB.prepare("DELETE FROM expenses WHERE id = ?").bind(expenseId).run();
      } catch (cleanupError) {
        console.error("Misk: expense cleanup failed.", cleanupError);
      }
    }

    return errorResponse("expense_failed", 500);
  }

  return json({
    ok: true,
    expense: {
      id: expenseId,
      category,
      amount,
      note,
      payment_method: paymentMethod,
      recorded_by: recordedBy,
      created_at: now
    }
  });
}

async function deleteExpense(id, env, currentUser) {
  if (!/^\d+$/.test(String(id))) {
    return errorResponse("invalid_id", 400);
  }

  const expenseId = Number(id);

  const existing = await env.DB.prepare(`
    SELECT id, category, amount, note, payment_method, created_at
    FROM expenses WHERE id = ? LIMIT 1
  `).bind(expenseId).first();

  if (!existing) {
    return errorResponse("not_found", 404);
  }

  // لو المصروف كاش وحركة الدرج المرتبطة بيه على وردية مقفولة، امنع الحذف.
  if (existing.payment_method === "cash") {
    const movement = await env.DB.prepare(`
      SELECT dm.id, s.status AS shift_status
      FROM drawer_movements dm
      JOIN shifts s ON s.id = dm.shift_id
      WHERE dm.reference = ?
      LIMIT 1
    `).bind(`expense:${expenseId}`).first();

    if (movement && movement.shift_status === "closed") {
      return errorResponse("shift_closed", 409);
    }
  }

  /* الحذف في عملية واحدة: حركة الدرج والمصروف مع بعض */
  await env.DB.batch([
    env.DB.prepare(`
      DELETE FROM drawer_movements
      WHERE reference = ?
    `).bind(`expense:${expenseId}`),
    env.DB.prepare(`
      DELETE FROM expenses WHERE id = ?
    `).bind(expenseId)
  ]);

  await writeAudit(env, currentUser, {
    action: 'expense.delete',
    entity: 'expense',
    entityId: expenseId,
    details: {
      category: existing.category,
      amount: n(existing.amount),
      payment_method: existing.payment_method,
      date: existing.created_at
    }
  });

  return json({ ok: true });
}

/* تعديل مصروف — مدير بس، وبيتسجل في سجل المراجعة */
async function updateExpense(request, env, currentUser, id) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const expenseId = Number(id);
  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const existing = await env.DB.prepare(`
    SELECT id, category, amount, note, payment_method, created_at
    FROM expenses
    WHERE id = ?
    LIMIT 1
  `).bind(expenseId).first();

  if (!existing) {
    return errorResponse("not_found", 404);
  }

  const category = body.category === undefined
    ? String(existing.category)
    : String(body.category ?? "").trim();

  const amount = body.amount === undefined
    ? n(existing.amount)
    : expenseAmount(body.amount);

  const note = body.note === undefined
    ? String(existing.note || "")
    : String(body.note ?? "").trim().slice(0, EXPENSE_NOTE_LIMIT);

  const paymentMethod = body.payment_method === undefined
    ? String(existing.payment_method || "cash")
    : String(body.payment_method ?? "cash").trim();

  if (!category || amount === null || !Number.isFinite(amount) || amount <= 0) {
    return errorResponse("invalid_expense", 400);
  }

  if (amount > EXPENSE_MAX_AMOUNT) {
    return errorResponse("amount_too_large", 400);
  }

  if (!["cash", "transfer"].includes(paymentMethod)) {
    return errorResponse("invalid_payment_method", 400);
  }

  if (!(await expenseCategoryExists(env, category))) {
    return errorResponse("invalid_category", 400);
  }

  let createdAt = String(existing.created_at);

  if (body.date !== undefined || body.at !== undefined) {
    const when = expenseCreatedAt(body.date ?? body.at);

    if (!when.ok) {
      return errorResponse(when.future ? "future_date" : "invalid_date", 400);
    }

    createdAt = when.at;
  }

  const reference = `expense:${expenseId}`;

  const movement = await env.DB.prepare(`
    SELECT dm.id, s.status AS shift_status
    FROM drawer_movements dm
    JOIN shifts s ON s.id = dm.shift_id
    WHERE dm.reference = ?
    LIMIT 1
  `).bind(reference).first();

  if (movement && movement.shift_status === "closed") {
    return errorResponse("shift_closed", 409);
  }

  let shiftId = null;

  if (paymentMethod === "cash") {
    const openShift = await env.DB.prepare(`
      SELECT id FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1
    `).first();

    if (!openShift) {
      return errorResponse("no_open_shift", 409);
    }

    shiftId = openShift.id;
  }

  const statements = [
    env.DB.prepare(`
      UPDATE expenses
      SET category = ?, amount = ?, note = ?, payment_method = ?, created_at = ?
      WHERE id = ?
    `).bind(category, amount, note, paymentMethod, createdAt, expenseId),
    env.DB.prepare(`
      DELETE FROM drawer_movements WHERE reference = ?
    `).bind(reference)
  ];

  if (paymentMethod === "cash") {
    statements.push(
      env.DB.prepare(`
        INSERT INTO drawer_movements (
          shift_id, kind, amount, reason, reference, user_id, created_at
        )
        VALUES (?, 'petty_expense', ?, ?, ?, ?, ?)
      `).bind(
        shiftId,
        amount,
        note || category,
        reference,
        currentUser.id,
        new Date().toISOString()
      )
    );
  }

  await env.DB.batch(statements);

  await writeAudit(env, currentUser, {
    action: 'expense.update',
    entity: 'expense',
    entityId: expenseId,
    details: {
      changes: [
        { key: 'category', from: existing.category, to: category },
        { key: 'amount', from: n(existing.amount), to: amount },
        { key: 'note', from: String(existing.note || ""), to: note },
        { key: 'payment_method', from: existing.payment_method, to: paymentMethod },
        { key: 'date', from: existing.created_at, to: createdAt }
      ].filter(change => String(change.from) !== String(change.to))
    }
  });

  return json({
    ok: true,
    expense: {
      id: expenseId,
      category,
      amount,
      note,
      payment_method: paymentMethod,
      created_at: createdAt
    }
  });
}

/* ليستة مصاريف بفترة — من/إلى بتاريخ القاهرة */
async function listExpenses(url, env, currentUser) {
  if (!(await hasPermission(env, currentUser, "expenses"))) {
    return errorResponse("forbidden", 403);
  }

  const today = cairoDate();
  const fromRaw = String(url.searchParams.get("from") || "").trim();
  const toRaw = String(url.searchParams.get("to") || "").trim();

  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : today;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : from;

  if (from > to) {
    return errorResponse("invalid_range", 400);
  }

  const start = cairoMidnightUtc(from);
  const end = cairoMidnightUtc(shiftIsoDate(to, 1));

  const result = await env.DB.prepare(`
    SELECT id, category, amount, note, payment_method, recorded_by, created_at
    FROM expenses
    WHERE created_at >= ? AND created_at < ?
    ORDER BY created_at DESC, id DESC
    LIMIT 500
  `).bind(start, end).all();

  const items = rows(result).map(item => ({
    id: item.id,
    category: item.category,
    amount: n(item.amount),
    note: item.note || "",
    payment_method: item.payment_method,
    recorded_by: item.recorded_by,
    at: item.created_at
  }));

  return json({
    ok: true,
    from,
    to,
    count: items.length,
    total: money2(items.reduce((sum, item) => sum + item.amount, 0)),
    expenses: items
  });
}

/* ===== تصنيفات المصاريف ===== */
async function listExpenseCategories(env) {
  const result = await env.DB.prepare(`
    SELECT c.id, c.name, COALESCE(c.active, 1) AS active,
           (SELECT COUNT(*) FROM expenses e WHERE e.category = c.name) AS uses
    FROM expense_categories c
    ORDER BY uses DESC, c.name COLLATE NOCASE
  `).all();

  return json({
    ok: true,
    categories: rows(result).map(row => ({
      id: row.id,
      name: row.name,
      active: n(row.active) ? 1 : 0,
      uses: n(row.uses)
    }))
  });
}

async function createExpenseCategory(request, env, currentUser) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const body = await readJson(request);
  const name = String(body?.name ?? "").trim().slice(0, 60);

  if (!name) return errorResponse("invalid_name", 400);

  const exists = await env.DB.prepare(
    "SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE LIMIT 1"
  ).bind(name).first();

  if (exists) return errorResponse("duplicate_category", 409);

  await env.DB.prepare(
    "INSERT INTO expense_categories (name) VALUES (?)"
  ).bind(name).run();

  await writeAudit(env, currentUser, {
    action: 'expense_category.create',
    entity: 'expense_category',
    details: { name }
  });

  return json({ ok: true, category: { name } });
}

async function updateExpenseCategory(request, env, currentUser, id) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const categoryId = Number(id);
  const body = await readJson(request);

  const existing = await env.DB.prepare(
    "SELECT id, name, COALESCE(active, 1) AS active FROM expense_categories WHERE id = ? LIMIT 1"
  ).bind(categoryId).first();

  if (!existing) return errorResponse("not_found", 404);

  const name = body?.name === undefined
    ? String(existing.name)
    : String(body.name ?? "").trim().slice(0, 60);

  if (!name) return errorResponse("invalid_name", 400);

  const active = body?.active === undefined
    ? (n(existing.active) ? 1 : 0)
    : (body.active ? 1 : 0);

  const duplicate = await env.DB.prepare(
    "SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE AND id != ? LIMIT 1"
  ).bind(name, categoryId).first();

  if (duplicate) return errorResponse("duplicate_category", 409);

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE expense_categories SET name = ?, active = ? WHERE id = ?"
    ).bind(name, active, categoryId),
    /* المصاريف القديمة بتفضل مربوطة بالاسم الجديد */
    env.DB.prepare(
      "UPDATE expenses SET category = ? WHERE category = ?"
    ).bind(name, existing.name)
  ]);

  await writeAudit(env, currentUser, {
    action: 'expense_category.update',
    entity: 'expense_category',
    entityId: categoryId,
    details: {
      changes: [
        { key: 'name', from: existing.name, to: name },
        { key: 'active', from: n(existing.active) ? 1 : 0, to: active }
      ].filter(change => String(change.from) !== String(change.to))
    }
  });

  return json({ ok: true, category: { id: categoryId, name, active } });
}

async function deleteExpenseCategory(env, currentUser, id) {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const categoryId = Number(id);

  const existing = await env.DB.prepare(
    "SELECT id, name FROM expense_categories WHERE id = ? LIMIT 1"
  ).bind(categoryId).first();

  if (!existing) return errorResponse("not_found", 404);

  const used = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM expenses WHERE category = ?"
  ).bind(existing.name).first();

  if (n(used?.total) > 0) {
    return errorResponse("category_in_use", 409);
  }

  await env.DB.prepare(
    "DELETE FROM expense_categories WHERE id = ?"
  ).bind(categoryId).run();

  await writeAudit(env, currentUser, {
    action: 'expense_category.delete',
    entity: 'expense_category',
    entityId: categoryId,
    details: { name: existing.name }
  });

  return json({ ok: true });
}

async function openShift(request, env, currentUser) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);
  if (Object.keys(body).some(key => key !== "opening_float")) {
    return errorResponse("invalid_request", 400);
  }


  const openingFloat = Number(body.opening_float);

  if (!Number.isFinite(openingFloat) || openingFloat < 0) {
    return errorResponse("invalid_opening_float", 400);
  }

  const now = new Date().toISOString();

  // INSERT ... SELECT يجعل فحص الوردية المفتوحة والإضافة
  // عملية ذرية واحدة، بدل SELECT ثم INSERT قابلين للتسابق.
  const result = await env.DB.prepare(`
    INSERT INTO shifts (
      opened_by_user_id,
      opening_float,
      opened_at,
      status
    )
    SELECT ?, ?, ?, 'open'
    WHERE NOT EXISTS (
      SELECT 1 FROM shifts WHERE status = 'open'
    )
    RETURNING id, opened_by_user_id, opening_float, opened_at, status
  `).bind(
    currentUser.id,
    openingFloat,
    now
  ).all();

  const shift = rows(result)[0];

  if (!shift) {
    return errorResponse("shift_already_open", 409);
  }

  await writeAudit(env, currentUser, {
    action: 'shift.open',
    entity: 'shift',
    entityId: shift.id,
    details: { opening_float: openingFloat }
  });

  return json({ ok: true, shift });
}

async function createShiftMovement(request, env, currentUser, shiftId) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);

  const id = Number(shiftId);
  const kind = String(body.kind ?? "");
  const amount = Number(body.amount);
  const reason = String(body.reason ?? "").trim();

  if (
    !Number.isInteger(id) ||
    id <= 0 ||
    !["cash_in", "cash_out", "petty_expense"].includes(kind) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    (kind === "petty_expense" && !reason)
  ) {
    return errorResponse("invalid_movement", 400);
  }

  const now = new Date().toISOString();

  // لا يمكن إضافة حركة إلا إذا كانت الوردية ما زالت مفتوحة.
  const result = await env.DB.prepare(`
    INSERT INTO drawer_movements (
      shift_id,
      kind,
      amount,
      reason,
      reference,
      user_id,
      created_at
    )
    SELECT ?, ?, ?, ?, NULL, ?, ?
    WHERE EXISTS (
      SELECT 1
      FROM shifts
      WHERE id = ? AND status = 'open'
    )
    RETURNING id, shift_id, kind, amount, reason, user_id, created_at
  `).bind(
    id,
    kind,
    amount,
    reason,
    currentUser.id,
    now,
    id
  ).all();

  const movement = rows(result)[0];

  if (!movement) {
    const shift = await env.DB.prepare(`
      SELECT id, status FROM shifts WHERE id = ? LIMIT 1
    `).bind(id).first();

    if (!shift) return errorResponse("shift_not_found", 404);
    return errorResponse("shift_closed", 409);
  }

  await writeAudit(env, currentUser, {
    action: 'drawer.movement',
    entity: 'shift',
    entityId: id,
    details: {
      movement_id: movement.id,
      kind,
      amount,
      reason
    }
  });

  return json({ ok: true, movement });
}

async function getCurrentShift(request, env) {
  const shift = await env.DB.prepare(`
    SELECT
      id,
      opened_by_user_id,
      opening_float,
      opened_at,
      status
    FROM shifts
    WHERE status = 'open'
    ORDER BY id DESC
    LIMIT 1
  `).first();

  if (!shift) {
    return json({
      ok: true,
      shift: null,
      movements: [],
      expected_cash: null
    });
  }

  const movementsResult = await env.DB.prepare(`
    SELECT
      id,
      kind,
      amount,
      reason,
      reference,
      user_id,
      created_at
    FROM drawer_movements
    WHERE shift_id = ?
    ORDER BY created_at, id
  `).bind(shift.id).all();

  const totals = await env.DB.prepare(`
    SELECT
      COALESCE(SUM(
        CASE WHEN kind = 'cash_in' THEN amount ELSE 0 END
      ), 0) AS cash_in,
      COALESCE(SUM(
        CASE WHEN kind = 'cash_out' THEN amount ELSE 0 END
      ), 0) AS cash_out,
      COALESCE(SUM(
        CASE WHEN kind = 'petty_expense' THEN amount ELSE 0 END
      ), 0) AS petty_expense
    FROM drawer_movements
    WHERE shift_id = ?
  `).bind(shift.id).first();

  /* الكاش المدفوع بيتحسب حتى على الفواتير الملغية: الفلوس دخلت الدرج فعلًا،
     والإلغاء بيسجّل حركة cash_out بنفس المبلغ فبيتساووا. الإيراد وحده هو اللي
     بيستثني الملغي. */
  const cashSales = await env.DB.prepare(`
    SELECT COALESCE(SUM(paid), 0) AS amount
    FROM sales
    WHERE payment_method = 'cash'
      AND invoice_type = 'sale'
      AND created_at >= ?
      AND created_at <= ?
  `).bind(
    shift.opened_at,
    new Date().toISOString()
  ).first();

  /* نفس شرط الإقفال بالظبط: التحويل بيتخصم بس من فاتورة كاش اتعملت جوه
     الوردية، لأن دي الوحيدة اللي الـpaid بتاعها داخل cashSales فوق. */
  const transferCollections = await env.DB.prepare(`
    SELECT COALESCE(SUM(cp.amount), 0) AS amount
    FROM customer_payments cp
    JOIN sales s ON s.id = cp.sale_id
    WHERE cp.method = 'transfer'
      AND cp.created_at >= ?
      AND cp.created_at <= ?
      AND s.invoice_type = 'sale'
      AND s.payment_method = 'cash'
      AND s.created_at >= ?
      AND s.created_at <= cp.created_at
  `).bind(
    shift.opened_at,
    new Date().toISOString(),
    shift.opened_at
  ).first();

  const cashRefunds = await env.DB.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount
    FROM refunds
    WHERE method = 'cash'
      AND created_at >= ?
      AND created_at <= ?
  `).bind(
    shift.opened_at,
    new Date().toISOString()
  ).first();

  /* المرتجع الكاش بيتخصم مرة واحدة بس: بيتسجل حركة cash_out في الدرج،
     وبنخصمه هنا كمان كان بيخصم مرتين (500 + 2049 − 433.55 = 2115.45
     كانت بتطلع 1681.90). الحركة هي مصدر الحقيقة للكاش اللي خرج. */
  const expectedCash = money2(
    Number(shift.opening_float) +
    Number(totals?.cash_in || 0) -
    Number(totals?.cash_out || 0) -
    Number(totals?.petty_expense || 0) +
    Number(cashSales?.amount || 0) -
    Number(transferCollections?.amount || 0)
  );

  return json({
    ok: true,
    shift,
    movements: rows(movementsResult),
    expected_cash: expectedCash
  });
}

// آخر وردية مقفولة + ملخصها — عشان الكاشير يقدر يشوفه بعد ما يقفل البرنامج.
async function getLastShift(env) {
  const shift = await env.DB.prepare(`
    SELECT
      id, opened_at, closed_at, opening_float,
      counted_cash, expected_cash, difference, close_note, status
    FROM shifts
    WHERE status = 'closed'
    ORDER BY closed_at DESC, id DESC
    LIMIT 1
  `).first();

  if (!shift) {
    return json({ shift: null, summary: null });
  }

  return json({
    shift,
    summary: await buildShiftSummary(env, shift)
  });
}

// ملخص الوردية: بيتحسب من الجداول نفسها لحظة الإقفال، مش من أرقام
// مرسلة من العميل. الاختبار بيعيد نفس الحساب بـSQL مستقل ويقارن.
async function buildShiftSummary(env, shift) {
  const from = shift.opened_at;
  const until = shift.closed_at;

  // الملخص بيتحسب بعد الإقفال بس: من غير closed_at مفيش نهاية للفترة.
  if (!from || !until) {
    return {
      shift_id: shift.id,
      opened_at: from || null,
      closed_at: until || null,
      sales: { count: 0, total: 0, cost: 0, profit: 0 },
      returns: { count: 0, total: 0, cost: 0 },
      expenses: { count: 0, total: 0 },
      net_cash: 0,
      net_cash_components: {
        cash_paid: 0,
        prior_collections: 0,
        cash_in: 0,
        cash_in_other: 0,
        cash_refunds: 0,
        cash_out: 0,
        petty: 0
      },
      cash_sales: 0,
      credit_sales: 0,
      non_cash_sales: 0,
      expected_cash_calc: money2(n(shift.opening_float)),
      profit: 0,
      drawer: { cash_in: 0, cash_out: 0, petty: 0 },
      cash: {
        opening_float: money2(n(shift.opening_float)),
        expected: money2(n(shift.expected_cash)),
        expected_recalc: money2(n(shift.opening_float)),
        counted: money2(n(shift.counted_cash)),
        difference: money2(n(shift.difference))
      },
      top_products: []
    };
  }

  const salesRow = await env.DB.prepare(`
    /* الملغي مستثنى من الإيراد والتكلفة والربح والآجل، لكن الكاش المدفوع
       بيفضل محسوب لأنه فلوس دخلت الدرج فعلًا (وخروجها مسجّل كحركة). */
    SELECT
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN 1 ELSE 0 END), 0) AS count,
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN total ELSE 0 END), 0) AS total,
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN cost ELSE 0 END), 0) AS cost,
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN profit ELSE 0 END), 0) AS profit,
      COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN paid ELSE 0 END), 0) AS cash_paid,
      COALESCE(SUM(CASE WHEN payment_method = 'cash' AND cancelled_at IS NOT NULL THEN paid ELSE 0 END), 0) AS cancelled_cash,
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL THEN remaining ELSE 0 END), 0) AS credit_remaining,
      COALESCE(SUM(CASE WHEN cancelled_at IS NULL AND payment_method <> 'cash' THEN total ELSE 0 END), 0) AS non_cash_total
    FROM sales
    WHERE invoice_type = 'sale'
      AND created_at >= ?
      AND created_at <= ?
  `).bind(from, until).first();

  const priorCollectionsRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(cp.amount), 0) AS amount
    FROM customer_payments cp
    JOIN sales s ON s.id = cp.sale_id
    WHERE cp.method = 'cash'
      AND cp.created_at >= ?
      AND cp.created_at <= ?
      AND s.created_at < ?
  `).bind(from, until, from).first();

  const cashRefundsRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount
    FROM refunds
    WHERE method = 'cash'
      AND created_at >= ?
      AND created_at <= ?
  `).bind(from, until).first();

  const returnsRow = await env.DB.prepare(`
    SELECT
      COUNT(*) AS count,
      COALESCE(SUM(total), 0) AS total,
      COALESCE(SUM(cost), 0) AS cost
    FROM returns
    WHERE status = 'posted'
      AND created_at >= ?
      AND created_at <= ?
  `).bind(from, until).first();

  const expensesRow = await env.DB.prepare(`
    SELECT
      COUNT(*) AS count,
      COALESCE(SUM(amount), 0) AS total
    FROM expenses
    WHERE created_at >= ?
      AND created_at <= ?
  `).bind(from, until).first();

  const drawerRow = await env.DB.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN kind = 'cash_in' THEN amount ELSE 0 END), 0) AS cash_in,
      COALESCE(SUM(CASE WHEN kind = 'cash_out' THEN amount ELSE 0 END), 0) AS cash_out,
      COALESCE(SUM(CASE WHEN kind = 'petty_expense' THEN amount ELSE 0 END), 0) AS petty
    FROM drawer_movements
    WHERE shift_id = ?
  `).bind(shift.id).first();

  const topRows = await env.DB.prepare(`
    SELECT
      si.name AS name,
      SUM(si.base_qty) AS qty,
      SUM(COALESCE(si.net_line_total, si.line_total)) AS revenue
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    WHERE s.invoice_type = 'sale'
      AND s.created_at >= ?
      AND s.created_at <= ?
    GROUP BY si.name
    ORDER BY qty DESC, revenue DESC
    LIMIT 5
  `).bind(from, until).all();

  const salesTotal = money2(n(salesRow?.total));
  const salesCost = money2(n(salesRow?.cost));
  const returnsTotal = money2(n(returnsRow?.total));
  const returnsCost = money2(n(returnsRow?.cost));
  const expensesTotal = money2(n(expensesRow?.total));

  // «الصافي النقدي» = نفس مكوّنات النقدية المتوقعة بالحرف، من غير الفكة:
  // مبيعات كاش المدفوعة + داخل الدرج − خارج الدرج − النثري − مرتجعات كاش.
  /* تحويل على فاتورة قديمة مش جزء من كاش الوردية: الفاتورة دي مش في
     SUM(paid) بتاع الوردية أصلاً، فخصمه كان بيطلّع فرق وهمي في الدرج.
     بنخصم بس التحويلات اللي بتخص فاتورة كاش اتعملت جوه الوردية. */
  const transferCollectionsRow = await env.DB.prepare(`
    SELECT COALESCE(SUM(cp.amount), 0) AS amount
    FROM customer_payments cp
    JOIN sales s ON s.id = cp.sale_id
    WHERE cp.method = 'transfer'
      AND cp.created_at >= ?
      AND cp.created_at <= ?
      AND s.invoice_type = 'sale'
      AND s.payment_method = 'cash'
      AND s.created_at >= ?
      AND s.created_at <= cp.created_at
  `).bind(from, until, from).first();

  const cashPaidRaw = money2(n(salesRow?.cash_paid));
  const transferCollections = money2(n(transferCollectionsRow?.amount));
  /* كاش الإلغاءات جزء من اللي دخل الدرج (وخرج بحركة cash_out)، فبيتسجل
     سطر لوحده عشان سطور الملخص تجمع على إجمالي الوردية بالظبط. */
  const cancelledCash = money2(n(salesRow?.cancelled_cash));
  const cashPaid = money2(cashPaidRaw - transferCollections);
  const cashPaidLive = money2(cashPaid - cancelledCash);
  const cashIn = money2(n(drawerRow?.cash_in));
  const cashOut = money2(n(drawerRow?.cash_out));
  const petty = money2(n(drawerRow?.petty));
  const cashRefunds = money2(n(cashRefundsRow?.amount));

  const priorCollections = money2(n(priorCollectionsRow?.amount));
  const drawerInOther = money2(cashIn - priorCollections);

  /* cashRefunds مش جزء من الحساب: المرتجع الكاش موجود في cashOut كحركة،
     وخصمه هنا تاني كان بيطلّع الدرج ناقص بقيمة المرتجع. */
  const netCash = money2(cashPaid + cashIn - cashOut - petty);
  const openingFloat = money2(n(shift.opening_float));
  const expectedCash = money2(openingFloat + netCash);

  return {
    shift_id: shift.id,
    opened_at: from,
    closed_at: until,
    sales: {
      count: n(salesRow?.count),
      total: salesTotal,
      cost: salesCost,
      profit: money2(n(salesRow?.profit))
    },
    returns: {
      count: n(returnsRow?.count),
      total: returnsTotal,
      cost: returnsCost
    },
    expenses: {
      count: n(expensesRow?.count),
      total: expensesTotal
    },
    // «الصافي النقدي» = اللي الكاشير يقارنه بالنقدية المتوقعة (كاش بس).
    // «الربح» = بعد تكلفة البضاعة المبيعة. مفيش «صافي» لوحده في أي مكان.
    net_cash: netCash,
    net_cash_components: {
      cash_paid: cashPaidRaw,
      prior_collections: priorCollections,
      cash_in: cashIn,
      cash_in_other: drawerInOther,
      cash_refunds: cashRefunds,
      cash_out: cashOut,
      petty
    },
    // تلات سطور بتجمع على إجمالي مبيعات الوردية بالظبط:
    //   مبيعات كاش (المدفوع فعلاً) + مبيعات آجل (المتبقي) + مبيعات غير كاش = الإجمالي
    /* سطور الملخص بتجمع على إجمالي الوردية: الكاش من الفواتير الملغية
       سطر لوحده، لأنه دخل الدرج فعلًا وخرج بحركة cash_out. */
    cash_sales: cashPaidLive,
    cancelled_cash: cancelledCash,
    transfer_collections: transferCollections,
    credit_sales: money2(n(salesRow?.credit_remaining)),
    non_cash_sales: money2(n(salesRow?.non_cash_total)),
    expected_cash_calc: expectedCash,
    profit: money2(
      salesTotal - returnsTotal - salesCost + returnsCost - expensesTotal
    ),
    drawer: {
      cash_in: money2(n(drawerRow?.cash_in)),
      cash_out: money2(n(drawerRow?.cash_out)),
      petty: money2(n(drawerRow?.petty))
    },
    cash: {
      opening_float: openingFloat,
      expected: money2(n(shift.expected_cash)),
      expected_recalc: expectedCash,
      counted: money2(n(shift.counted_cash)),
      difference: money2(n(shift.difference))
    },
    top_products: rows(topRows).map(row => ({
      name: row.name,
      qty: Math.round(n(row.qty) * 1000) / 1000,
      revenue: money2(n(row.revenue))
    }))
  };
}

async function closeShift(request, env, currentUser, shiftId) {
  const body = await readJson(request);
  if (!body) return errorResponse("invalid_request", 400);

  const id = Number(shiftId);
  const countedCash = Number(body.counted_cash);
  const closeNote = String(body.close_note ?? "").trim();

  if (
    !Number.isInteger(id) ||
    id <= 0 ||
    !Number.isFinite(countedCash) ||
    countedCash < 0 ||
    closeNote.length > 300
  ) {
    return errorResponse("invalid_close", 400);
  }

  const now = new Date().toISOString();

  // الحساب داخل UPDATE نفسه، حتى لا يتغير المتوقع بين
  // قراءته وتسجيل الإقفال. لا نستقبل expected_cash أو difference
  // من العميل.
  const expectedExpression = `
    (
      opening_float
      + COALESCE((
          SELECT SUM(
            CASE
              WHEN dm.kind = 'cash_in' THEN dm.amount
              WHEN dm.kind IN ('cash_out', 'petty_expense') THEN -dm.amount
              ELSE 0
            END
          )
          FROM drawer_movements dm
          WHERE dm.shift_id = shifts.id
        ), 0)
      + COALESCE((
          SELECT SUM(s.paid)
          FROM sales s
          WHERE s.payment_method = 'cash'
            AND s.invoice_type = 'sale'
            AND s.created_at >= shifts.opened_at
            AND s.created_at <= ?
        ), 0)
      /* التحويل بيتخصم بس من فاتورة كاش اتعملت جوه نفس الوردية — هي الوحيدة
         اللي الـpaid بتاعها داخل SUM فوق. تحويل على فاتورة قديمة أو آجلة
         مش دخل الدرج، فمايتخصمش (كان بيعمل فرق وهمي في كل وردية). */
      - COALESCE((
          SELECT SUM(cp.amount)
          FROM customer_payments cp
          JOIN sales s2 ON s2.id = cp.sale_id
          WHERE cp.method = 'transfer'
            AND s2.invoice_type = 'sale'
            AND s2.payment_method = 'cash'
            AND cp.created_at >= shifts.opened_at
            AND cp.created_at <= ?
            AND s2.created_at >= shifts.opened_at
            AND s2.created_at <= cp.created_at
        ), 0)
      /* مفيش خصم للمرتجعات هنا: المرتجع الكاش أصلاً حركة cash_out في الدرج.
         خصمه هنا كان بيخصمه مرتين (الشاشة 2115.45 والإقفال 1681.90). */
    )
  `;

  const sql = `
    UPDATE shifts
    SET
      closed_at = ?,
      counted_cash = ?,
      expected_cash = ${expectedExpression},
      difference = ? - ${expectedExpression},
      close_note = ?,
      status = 'closed'
    WHERE id = ?
      AND status = 'open'
      AND (
        ? = ${expectedExpression}
        OR length(trim(?)) > 0
      )
    RETURNING
      id,
      opened_at,
      closed_at,
      opening_float,
      counted_cash,
      expected_cash,
      difference,
      close_note,
      status
  `;

  /* ١٣ بارامتر بالترتيب: closed_at, counted, (expr), difference, (expr), note, id, (expr), note */
  const result = await env.DB.prepare(sql).bind(
    now,
    countedCash,
    now,
    now,
    countedCash,
    now,
    now,
    closeNote,
    id,
    countedCash,
    now,
    now,
    closeNote
  ).all();

  const closedShift = rows(result)[0];

  if (closedShift) {
    const summary = await buildShiftSummary(env, closedShift);

    await writeAudit(env, currentUser, {
      action: 'shift.close',
      entity: 'shift',
      entityId: closedShift.id,
      details: {
        opening_float: n(closedShift.opening_float),
        expected_cash: n(closedShift.expected_cash),
        counted_cash: n(closedShift.counted_cash),
        difference: n(closedShift.difference),
        note: closedShift.close_note || ""
      }
    });

    return json({
      ok: true,
      shift: closedShift,
      summary
    });
  }

  const existing = await env.DB.prepare(`
    SELECT id, status
    FROM shifts
    WHERE id = ?
    LIMIT 1
  `).bind(id).first();

  if (!existing) return errorResponse("shift_not_found", 404);
  if (existing.status !== "open") {
    return errorResponse("shift_closed", 409);
  }

  const preview = await getCurrentShift(request, env);
  const payload = await preview.json();
  const expected = Number(payload.expected_cash || 0);
  const difference = money2(countedCash - expected);

  if (difference !== 0 && !closeNote) {
    return json({
      error: "close_note_required",
      expected_cash: expected,
      counted_cash: countedCash,
      difference
    }, 422);
  }

  return errorResponse("shift_close_failed", 409);
}

// ===== جرد وتعديل رصيد مسبب + سجل حركة الصنف =====

async function createStockTester(request, env, currentUser) {
  if (
    currentUser?.role !== "manager" &&
    currentUser?.role !== "cashier"
  ) {
    return errorResponse("forbidden", 403);
  }

  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const productId = Number(body.product_id);
  const qty = positive(body.qty);

  const idempotencyKey =
    typeof body.idempotency_key === "string"
      ? body.idempotency_key.trim()
      : "";

  if (
    !Number.isSafeInteger(productId) ||
    productId <= 0 ||
    !qty ||
    !idempotencyKey ||
    idempotencyKey.length > 128
  ) {
    return errorResponse("invalid_tester", 400);
  }

  const requestJson = JSON.stringify({
    product_id: productId,
    qty
  });

  const now = new Date().toISOString();

  const reservation = await reserveStockOperation(
    env,
    "tester",
    idempotencyKey,
    requestJson,
    now
  );

  const reservationError =
    stockOperationError(reservation);

  if (reservationError) {
    return reservationError;
  }

  const product = await env.DB.prepare(`
    SELECT id, name, unit, stock_qty, cost_per_unit
    FROM products
    WHERE id = ?
    LIMIT 1
  `).bind(productId).first();

  if (!product) {
    return errorResponse("not_found", 404);
  }

  const oldQty = n(product.stock_qty);
  const newQty = oldQty - qty;

  if (newQty < 0) {
    return errorResponse("insufficient_stock", 409);
  }

  const responseBody = {
    ok: true,
    movement: {
      type: "tester",
      product_id: productId,
      product_name: product.name,
      qty: -qty,
      unit: product.unit,
      note: "تستر",
      at: now
    },
    stock_qty: newQty
  };

  const results = await env.DB.batch([
    env.DB.prepare(`
      UPDATE products
      SET
        stock_qty = stock_qty - ?,
        updated_at = ?
      WHERE id = ?
        AND stock_qty = ?
        AND stock_qty >= ?
    `).bind(
      qty,
      now,
      productId,
      oldQty,
      qty
    ),

    env.DB.prepare(`
      INSERT INTO stock_movements (
        product_id,
        movement_type,
        qty,
        unit_cost,
        reference_id,
        note,
        created_at,
        user_id
      )
      SELECT
        ?,
        'tester',
        ?,
        ?,
        NULL,
        'تستر',
        ?,
        ?
      WHERE changes() = 1
    `).bind(
      productId,
      -qty,
      n(product.cost_per_unit),
      now,
      currentUser.id
    ),

    env.DB.prepare(`
      UPDATE stock_operation_requests
      SET
        status = 'completed',
        response_json = ?,
        completed_at = ?
      WHERE operation = 'tester'
        AND idempotency_key = ?
        AND status = 'pending'
        AND request_json = ?
        AND changes() = 1
    `).bind(
      JSON.stringify(responseBody),
      now,
      idempotencyKey,
      requestJson
    )
  ]);

  if (results[0]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  if (results[1]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  if (results[2]?.meta?.changes !== 1) {
    return errorResponse("operation_in_progress", 409);
  }

  return json(responseBody);
}

async function reserveStockOperation(
  env,
  operation,
  idempotencyKey,
  requestJson,
  now
) {
  const inserted = await env.DB.prepare(`
    INSERT OR IGNORE INTO stock_operation_requests (
      operation,
      idempotency_key,
      request_json,
      status,
      response_json,
      created_at,
      completed_at
    )
    VALUES (?, ?, ?, 'pending', NULL, ?, NULL)
  `).bind(
    operation,
    idempotencyKey,
    requestJson,
    now
  ).run();

  if (inserted.meta.changes === 1) {
    return { status: "reserved" };
  }

  let existing = await env.DB.prepare(`
    SELECT
      id,
      request_json,
      status,
      response_json,
      created_at
    FROM stock_operation_requests
    WHERE operation = ?
      AND idempotency_key = ?
    LIMIT 1
  `).bind(operation, idempotencyKey).first();

  if (!existing) {
    return {
      status: "error",
      code: "operation_in_progress"
    };
  }

  if (existing.request_json !== requestJson) {
    return {
      status: "error",
      code: "idempotency_key_reused"
    };
  }

  if (existing.status === "completed") {
    return {
      status: "replay",
      response: JSON.parse(existing.response_json)
    };
  }

  const staleBefore = new Date(
    Date.parse(now) - 60_000
  ).toISOString();

  if (existing.created_at > staleBefore) {
    return {
      status: "error",
      code: "operation_in_progress"
    };
  }

  const takeover = await env.DB.prepare(`
    UPDATE stock_operation_requests
    SET created_at = ?
    WHERE id = ?
      AND status = 'pending'
      AND request_json = ?
      AND created_at <= ?
  `).bind(
    now,
    existing.id,
    requestJson,
    staleBefore
  ).run();

  if (takeover.meta.changes === 1) {
    return { status: "reserved" };
  }

  existing = await env.DB.prepare(`
    SELECT
      request_json,
      status,
      response_json
    FROM stock_operation_requests
    WHERE operation = ?
      AND idempotency_key = ?
    LIMIT 1
  `).bind(operation, idempotencyKey).first();

  if (
    existing &&
    existing.request_json === requestJson &&
    existing.status === "completed"
  ) {
    return {
      status: "replay",
      response: JSON.parse(existing.response_json)
    };
  }

  if (
    existing &&
    existing.request_json !== requestJson
  ) {
    return {
      status: "error",
      code: "idempotency_key_reused"
    };
  }

  return {
    status: "error",
    code: "operation_in_progress"
  };
}

function stockOperationError(result) {
  if (result.status === "replay") {
    return json(result.response);
  }

  if (result.status === "error") {
    if (result.code === "operation_in_progress") {
      return new Response(
        JSON.stringify({
          error: "operation_in_progress"
        }),
        {
          status: 409,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "2"
          }
        }
      );
    }

    return errorResponse(result.code, 409);
  }

  return null;
}

function categoryJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

async function listCategories(request, env) {
  const result = await env.DB.prepare(`
    SELECT
      c.id,
      c.name,
      COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category = c.name
    GROUP BY c.id, c.name
    ORDER BY c.name COLLATE NOCASE ASC
  `).all();

  return categoryJson({
    categories: result.results || []
  });
}

async function createCategory(request, env) {
  let body;

  try {
    body = await request.json();
  } catch {
    return errorResponse("invalid_json", 400);
  }

  const name = typeof body.name === "string"
    ? body.name.trim()
    : "";

  if (!name || name.length > 80) {
    return errorResponse("invalid_category_name", 400);
  }

  try {
    const result = await env.DB.prepare(`
      INSERT INTO categories (name, created_at)
      VALUES (?, CURRENT_TIMESTAMP)
    `).bind(name).run();

    const category = await env.DB.prepare(`
      SELECT
        id,
        name,
        0 AS product_count
      FROM categories
      WHERE id = ?
    `).bind(result.meta.last_row_id).first();

    return categoryJson({ category }, 201);

  } catch (error) {
    if (
      String(error.message || "").includes("UNIQUE constraint failed")
    ) {
      return errorResponse("category_exists", 409);
    }

    throw error;
  }
}

async function renameCategory(request, env, id) {
  let body;

  try {
    body = await request.json();
  } catch {
    return errorResponse("invalid_json", 400);
  }

  const name = typeof body.name === "string"
    ? body.name.trim()
    : "";

  if (!name || name.length > 80) {
    return errorResponse("invalid_category_name", 400);
  }

  const current = await env.DB.prepare(`
    SELECT id, name
    FROM categories
    WHERE id = ?
  `).bind(id).first();

  if (!current) {
    return errorResponse("category_not_found", 404);
  }

  if (current.name === name) {
    const category = await env.DB.prepare(`
      SELECT
        c.id,
        c.name,
        COUNT(p.id) AS product_count
      FROM categories c
      LEFT JOIN products p ON p.category = c.name
      WHERE c.id = ?
      GROUP BY c.id, c.name
    `).bind(id).first();

    return categoryJson({ category });
  }

  try {
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE categories
        SET name = ?
        WHERE id = ?
      `).bind(name, id),

      env.DB.prepare(`
        UPDATE products
        SET category = ?
        WHERE category = ?
      `).bind(name, current.name)
    ]);

  } catch (error) {
    if (
      String(error.message || "").includes("UNIQUE constraint failed")
    ) {
      return errorResponse("category_exists", 409);
    }

    throw error;
  }

  const category = await env.DB.prepare(`
    SELECT
      c.id,
      c.name,
      COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category = c.name
    WHERE c.id = ?
    GROUP BY c.id, c.name
  `).bind(id).first();

  return categoryJson({ category });
}

async function deleteCategory(request, env, id) {
  const current = await env.DB.prepare(`
    SELECT id, name
    FROM categories
    WHERE id = ?
  `).bind(id).first();

  if (!current) {
    return errorResponse("category_not_found", 404);
  }

  const result = await env.DB.prepare(`
    DELETE FROM categories
    WHERE id = ?
      AND NOT EXISTS (
        SELECT 1
        FROM products
        WHERE products.category = categories.name
      )
  `).bind(id).run();

  if (result.meta.changes === 1) {
    return categoryJson({
      ok: true,
      id: Number(id)
    });
  }

  const category = await env.DB.prepare(`
    SELECT id
    FROM categories
    WHERE id = ?
  `).bind(id).first();

  if (!category) {
    return errorResponse("category_not_found", 404);
  }

  const count = await env.DB.prepare(`
    SELECT COUNT(*) AS count
    FROM products
    WHERE category = ?
  `).bind(current.name).first();

  return categoryJson({
    error: "category_in_use",
    count: count.count
  }, 409);
}

async function listProductMovements(request, env, id) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const productId = Number(id);

  const product = await env.DB.prepare(`
    SELECT
      id, name, unit, stock_qty,
      cost_per_unit, avg_cost, expiry_date
    FROM products
    WHERE id = ?
    LIMIT 1
  `).bind(productId).first();

  if (!product) {
    return errorResponse("not_found", 404);
  }

  const url = new URL(request.url);
  const limitParam = Number(url.searchParams.get("limit"));

  const limit = Number.isInteger(limitParam) &&
    limitParam > 0
      ? Math.min(limitParam, 200)
      : 50;

  const result = await env.DB.prepare(`
    SELECT
      sm.id,
      sm.movement_type,
      sm.qty,
      sm.unit_cost,
      sm.reference_id,
      sm.note,
      sm.created_at,
      sm.expiry_date,
      u.username AS user_name
    FROM stock_movements sm
    LEFT JOIN users u ON u.id = sm.user_id
    WHERE sm.product_id = ?
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT ?
  `).bind(productId, limit).all();

  return json({
    product: {
      id: product.id,
      name: product.name,
      unit: product.unit,
      stock_qty: n(product.stock_qty),
      cost_per_unit: n(product.cost_per_unit),
      avg_cost: n(product.avg_cost),
      expiry_date: product.expiry_date
    },

    movements: rows(result).map(row => ({
      id: row.id,
      type: row.movement_type,
      qty: n(row.qty),
      unit_cost:
        row.unit_cost == null
          ? null
          : n(row.unit_cost),
      reference_id: row.reference_id || "",
      note: row.note || "",
      expiry_date: row.expiry_date || null,
      user_name: row.user_name || null,
      at: row.created_at
    }))
  });
}

async function adjustStock(request, env, id, currentUser) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const reason = String(
    body.reason == null ? "" : body.reason
  ).trim();

  if (reason.length < 3 || reason.length > 120) {
    return errorResponse("reason_required", 400);
  }

  const productId = Number(id);

  const hasNewQty =
    body.new_qty !== undefined &&
    body.new_qty !== null &&
    body.new_qty !== "";

  const hasDelta =
    body.delta !== undefined &&
    body.delta !== null &&
    body.delta !== "";

  if (hasNewQty === hasDelta) {
    return errorResponse("invalid_adjust", 400);
  }

  let requestedQty;

  if (hasNewQty) {
    requestedQty = n(body.new_qty, NaN);

    if (!Number.isFinite(requestedQty) || requestedQty < 0) {
      return errorResponse("invalid_adjust", 400);
    }
  } else {
    const delta = n(body.delta, NaN);

    if (!Number.isFinite(delta) || delta === 0) {
      return errorResponse("invalid_adjust", 400);
    }

    requestedQty = delta;
  }

  requestedQty = Math.round(
    (requestedQty + Number.EPSILON) * 1000
  ) / 1000;

  const approvedByCashier =
    currentUser?.role === "cashier";

  if (
    currentUser?.role !== "manager" &&
    !approvedByCashier
  ) {
    return errorResponse("forbidden", 403);
  }

  const idempotencyKey =
    typeof body.idempotency_key === "string"
      ? body.idempotency_key.trim()
      : "";

  if (!idempotencyKey || idempotencyKey.length > 128) {
    return errorResponse("idempotency_key_required", 400);
  }

  const now = new Date().toISOString();

  const requestJson = JSON.stringify({
    product_id: productId,
    mode: hasNewQty ? "absolute" : "delta",
    value: requestedQty,
    reason,
    approved_by_cashier: approvedByCashier
  });

  const reservation = await reserveStockOperation(
    env,
    "stock_adjustment",
    idempotencyKey,
    requestJson,
    now
  );

  const reservationError =
    stockOperationError(reservation);

  if (reservationError) {
    return reservationError;
  }

  let approval = null;

  if (approvedByCashier) {
    const approvalToken =
      typeof body.approval_token === "string"
        ? body.approval_token.trim()
        : "";

    if (!approvalToken) {
      return errorResponse("approval_required", 403);
    }

    approval = await env.DB.prepare(`
      SELECT id
      FROM approvals
      WHERE token = ?
        AND purpose = 'stock_adjust'
        AND target = ?
        AND used_at IS NULL
        AND expires_at > ?
      LIMIT 1
    `).bind(
      approvalToken,
      `product:${productId}`,
      now
    ).first();

    if (!approval) {
      return errorResponse("approval_required", 403);
    }
  }

  const product = await env.DB.prepare(`
    SELECT
      id, name, unit, stock_qty, cost_per_unit,
      expiry_date
    FROM products
    WHERE id = ?
    LIMIT 1
  `).bind(productId).first();

  if (!product) {
    return errorResponse("not_found", 404);
  }

  const oldQty = n(product.stock_qty);

  let newQty = hasNewQty
    ? requestedQty
    : oldQty + requestedQty;

  if (!Number.isFinite(newQty) || newQty < 0) {
    return errorResponse("insufficient_stock", 409);
  }

  newQty = Math.round(
    (newQty + Number.EPSILON) * 1000
  ) / 1000;

  if (newQty === oldQty) {
    return errorResponse("no_change", 400);
  }

  const diff = Math.round(
    (newQty - oldQty + Number.EPSILON) * 1000
  ) / 1000;

  const movementNote = approvedByCashier
    ? `${reason} — بموافقة المدير`
    : reason;

  const responseBody = {
    ok: true,
    product: {
      id: product.id,
      name: product.name,
      unit: product.unit,
      stock_qty: newQty,
      expiry_date: product.expiry_date
    },
    movement: {
      type: "adjustment",
      qty: diff,
      note: movementNote,
      at: now
    },
    approved_by_cashier: approvedByCashier
  };

  const statements = [
    env.DB.prepare(`
      UPDATE products
      SET stock_qty = ?, updated_at = ?
      WHERE id = ?
        AND stock_qty = ?
    `).bind(
      newQty,
      now,
      productId,
      oldQty
    ),

    env.DB.prepare(`
      INSERT INTO stock_movements (
        product_id,
        movement_type,
        qty,
        unit_cost,
        reference_id,
        note,
        created_at,
        user_id
      )
      SELECT
        ?,
        'adjustment',
        ?,
        ?,
        NULL,
        ?,
        ?,
        ?
      WHERE changes() = 1
    `).bind(
      productId,
      diff,
      n(product.cost_per_unit),
      movementNote,
      now,
      currentUser.id
    )
  ];

  if (approvedByCashier) {
    statements.push(
      env.DB.prepare(`
        UPDATE approvals
        SET used_at = ?
        WHERE id = ?
          AND used_at IS NULL
          AND expires_at > ?
          AND changes() = 1
      `).bind(
        now,
        approval.id,
        now
      ),

      env.DB.prepare(`
        SELECT CASE
          WHEN changes() = 1 THEN 1
          ELSE abs(-9223372036854775807 - 1)
        END
      `)
    );
  }

  statements.push(
    env.DB.prepare(`
      UPDATE stock_operation_requests
      SET
        status = 'completed',
        response_json = ?,
        completed_at = ?
      WHERE operation = 'stock_adjustment'
        AND idempotency_key = ?
        AND status = 'pending'
        AND request_json = ?
        AND changes() = 1
    `).bind(
      JSON.stringify(responseBody),
      now,
      idempotencyKey,
      requestJson
    )
  );

  const results = await env.DB.batch(statements);

  if (results[0]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  if (results[1]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  const completionIndex = statements.length - 1;

  if (
    results[completionIndex]?.meta?.changes !== 1
  ) {
    return errorResponse("operation_in_progress", 409);
  }

  await writeAudit(env, currentUser, {
    action: 'stock.adjust',
    entity: 'product',
    entityId: productId,
    details: {
      name: product.name,
      from: oldQty,
      to: newQty,
      diff,
      reason: movementNote,
      approved_by_cashier: approvedByCashier
    }
  });

  return json(responseBody);
}

async function approveAction(request, env, currentUser) {
  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  if (body.purpose !== "stock_adjust") {
    return errorResponse("invalid_purpose", 400);
  }

  if (
    typeof body.target !== "string" ||
    !/^product:[1-9]\d*$/.test(body.target) ||
    !Number.isSafeInteger(Number(body.target.slice(8)))
  ) {
    return errorResponse("invalid_target", 400);
  }

  const password =
    typeof body.password === "string"
      ? body.password
      : "";

  if (!password) {
    return errorResponse("invalid_credentials", 401);
  }

  const managers = await env.DB.prepare(`
    SELECT id, password_hash
    FROM users
    WHERE role = 'manager'
      AND active = 1
  `).all();

  let validPassword = false;

  for (const manager of managers.results || []) {
    if (await verifyPassword(password, manager.password_hash)) {
      validPassword = true;
      break;
    }
  }

  if (!validPassword) {
    return errorResponse("invalid_credentials", 401);
  }

  const id = randomHex(16);
  const token = randomHex(24);
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();

  await env.DB.prepare(`
    INSERT INTO approvals (
      id,
      token,
      purpose,
      target,
      approved_by,
      created_at,
      expires_at,
      used_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `).bind(
    id,
    token,
    body.purpose,
    body.target,
    currentUser.id,
    createdAt,
    expiresAt
  ).run();

  return json({
    ok: true,
    token,
    expires_at: expiresAt
  });
}


function isValidExpiryDate(value) {
  if (typeof value !== "string") return false;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

async function stockIn(request, id, env, currentUser) {
  if (!/^\d+$/.test(id)) {
    return errorResponse("invalid_id", 400);
  }

  const body = await readJson(request);

  if (!body) {
    return errorResponse("invalid_request", 400);
  }

  const qty = positive(body.qty);
  const isManager = currentUser?.role === "manager";

  const unitCost = isManager
    ? n(body.unit_cost, NaN)
    : null;

  const expiryDate =
    body.expiry_date == null || body.expiry_date === ""
      ? null
      : body.expiry_date;

  if (
    !qty ||
    (
      expiryDate !== null &&
      !isValidExpiryDate(expiryDate)
    ) ||
    (
      isManager &&
      (!Number.isFinite(unitCost) || unitCost < 0)
    )
  ) {
    return errorResponse("invalid_stock_in", 400);
  }

  if (
    currentUser?.role !== "manager" &&
    currentUser?.role !== "cashier"
  ) {
    return errorResponse("forbidden", 403);
  }

  const idempotencyKey =
    typeof body.idempotency_key === "string"
      ? body.idempotency_key.trim()
      : "";

  if (!idempotencyKey || idempotencyKey.length > 128) {
    return errorResponse("idempotency_key_required", 400);
  }

  const productId = Number(id);

  const requestJson = JSON.stringify({
    product_id: productId,
    qty,
    unit_cost: unitCost,
    expiry_date: expiryDate,
    role: isManager ? "manager" : "cashier"
  });

  const now = new Date().toISOString();

  const reservation = await reserveStockOperation(
    env,
    "stock_in",
    idempotencyKey,
    requestJson,
    now
  );

  const reservationError =
    stockOperationError(reservation);

  if (reservationError) {
    return reservationError;
  }

  const product = await env.DB.prepare(`
    SELECT
      id, name, kind, unit, stock_qty,
      cost_per_unit, avg_cost, last_cost,
      sale_price, size_ml, category, min_qty,
      expiry_date
    FROM products
    WHERE id = ?
    LIMIT 1
  `).bind(productId).first();

  if (!product) {
    return errorResponse("not_found", 404);
  }

  const oldQty = n(product.stock_qty);
  const oldCost = n(product.cost_per_unit);
  const oldAvg = n(product.avg_cost) || oldCost;
  const newQty = oldQty + qty;

  const movementCost = isManager
    ? unitCost
    : oldAvg;

  const newCost = isManager
    ? ((oldQty * oldCost) + (qty * unitCost)) / newQty
    : oldCost;

  const newAvg = isManager
    ? ((oldQty * oldAvg) + (qty * unitCost)) / newQty
    : oldAvg;

  const newLastCost = isManager
    ? unitCost
    : n(product.last_cost);

  const newExpiry = expiryDate !== null && (
    !product.expiry_date ||
    expiryDate < product.expiry_date
  )
    ? expiryDate
    : product.expiry_date;

  const note = isManager
    ? "stock_in"
    : "stock_in - بانتظار تأكيد التكلفة";

  const responseBody = {
    ok: true,
    product: {
      id: product.id,
      name: product.name,
      kind: product.kind,
      unit: product.unit,
      stock_qty: newQty,
      expiry_date: newExpiry,
      ...(isManager
        ? {
            cost_per_unit: newCost
          }
        : {})
    },
    cost_confirmation_required: !isManager
  };

  const results = await env.DB.batch([
    env.DB.prepare(`
      UPDATE products
      SET
        stock_qty = ?,
        cost_per_unit = ?,
        avg_cost = ?,
        last_cost = ?,
        expiry_date = ?,
        updated_at = ?
      WHERE id = ?
        AND stock_qty = ?
    `).bind(
      newQty,
      newCost,
      newAvg,
      newLastCost,
      newExpiry,
      now,
      productId,
      oldQty
    ),

    env.DB.prepare(`
      INSERT INTO stock_movements (
        product_id,
        movement_type,
        qty,
        unit_cost,
        reference_id,
        note,
        created_at,
        expiry_date,
        user_id
      )
      SELECT
        ?,
        'stock_in',
        ?,
        ?,
        NULL,
        ?,
        ?,
        ?,
        ?
      WHERE changes() = 1
    `).bind(
      productId,
      qty,
      movementCost,
      note,
      now,
      expiryDate,
      currentUser.id
    ),

    env.DB.prepare(`
      UPDATE stock_operation_requests
      SET
        status = 'completed',
        response_json = ?,
        completed_at = ?
      WHERE operation = 'stock_in'
        AND idempotency_key = ?
        AND status = 'pending'
        AND request_json = ?
        AND changes() = 1
    `).bind(
      JSON.stringify(responseBody),
      now,
      idempotencyKey,
      requestJson
    )
  ]);

  if (results[0]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  if (results[1]?.meta?.changes !== 1) {
    return errorResponse("stock_conflict", 409);
  }

  if (results[2]?.meta?.changes !== 1) {
    return errorResponse("operation_in_progress", 409);
  }

  return json(responseBody);
}

async function serveProductImage(request, env, url) {
  const pathname = url.pathname;
  const imageRouteMatch = pathname.match(/^\/img\/([^/]+)$/);

  if (imageRouteMatch) {
  let productId;

  try {
    productId = decodeURIComponent(imageRouteMatch[1]);
  } catch {
    return new Response('Not Found', { status: 404 });
  }

  const requestedRev = url.searchParams.get('v');

  if (!requestedRev) {
    return new Response('Not Found', { status: 404 });
  }

  const cache = caches.default;
  const cacheKey = new Request(request.url, {
    method: 'GET'
  });

  const cachedResponse = await cache.match(cacheKey);

  if (cachedResponse) {
    return cachedResponse;
  }

  const row = await env.DB.prepare(`
    SELECT mime, bytes, rev
    FROM product_images
    WHERE product_id = ?
    LIMIT 1
  `)
    .bind(productId)
    .first();

  if (!row || row.rev !== requestedRev) {
    return new Response('Not Found', {
      status: 404,
      headers: {
        'cache-control': 'no-store'
      }
    });
  }

  const response = new Response(
    new Uint8Array(row.bytes),
    {
      status: 200,
      headers: {
        'content-type': row.mime,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff'
      }
    }
  );

  await cache.put(cacheKey, response.clone());

  return response;
  }

  return new Response("Not Found", { status: 404 });
}

/* ── العلامة التجارية: لوجو قابل للتغيير من الإعدادات ─────────────
   صف واحد في جدول branding. لو مفيش صف، الواجهة بتستخدم اللوجو المدمج. */

const BRAND_LOGO_MAX_BYTES = 1024 * 1024;

const BRAND_LOGO_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp'
];

const BRAND_LOGO_TYPE_MESSAGE =
  'اللوجو لازم يكون PNG أو JPG أو WebP — ملفات SVG مش مدعومة.';

function brandLogoLooksValid(mime, bytes) {
  const head = bytes.slice(0, 64);
  const text = () => new TextDecoder().decode(head).trim().toLowerCase();

  if (mime === 'image/png') {
    return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  }

  if (mime === 'image/jpeg') {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }

  if (mime === 'image/webp') {
    return String.fromCharCode(head[0], head[1], head[2], head[3]) === 'RIFF' &&
      String.fromCharCode(head[8], head[9], head[10], head[11]) === 'WEBP';
  }

  return false;
}

const BRAND_TEXT_KEYS = {
  shop_name: 60,
  shop_tagline: 80,
  primary_color: 7,
  address: 160,
  phone: 40,
  commercial_register: 40,
  tax_number: 40,
  receipt_footer: 160
};

const BRAND_DEFAULT_NAME = 'مسك للعطور';

/* الحقل → عمود settings. أي حقل جديد بيتضاف هنا وبس، والحفظ والمسح بيقروا منها. */
const BRAND_COLUMNS = {
  shop_name: 'shop_name',
  shop_tagline: 'shop_tagline',
  primary_color: 'primary_color',
  address: 'shop_address',
  phone: 'shop_phone',
  commercial_register: 'commercial_register',
  tax_number: 'tax_number',
  receipt_footer: 'receipt_footer'
};

async function readBrandFields(env) {
  const keys = Object.values(BRAND_COLUMNS);

  const placeholders = keys.map(() => '?').join(',');

  const result = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN (${placeholders})`
  ).bind(...keys).all();

  const map = new Map();

  for (const row of rows(result)) {
    let value = row.value;

    try {
      value = JSON.parse(value);
    } catch {
      /* القيمة نص خام */
    }

    map.set(row.key, String(value == null ? '' : value));
  }

  return {
    shop_name: map.get('shop_name') || '',
    shop_tagline: map.get('shop_tagline') || '',
    primary_color: map.get('primary_color') || '',
    address: map.get('shop_address') || '',
    phone: map.get('shop_phone') || '',
    commercial_register: map.get('commercial_register') || '',
    tax_number: map.get('tax_number') || '',
    receipt_footer: map.get('receipt_footer') || ''
  };
}

async function getBrandingMeta(env) {
  const row = await env.DB.prepare(
    'SELECT mime, rev, updated_at FROM branding WHERE id = 1 LIMIT 1'
  ).first();

  const brand = await readBrandFields(env);

  const payload = {
    custom: Boolean(row),
    rev: row ? row.rev : null,
    mime: row ? row.mime : null,
    updated_at: row ? row.updated_at : null,
    brand
  };

  return json(payload, 200, { 'cache-control': 'no-store' });
}

/* حفظ بيانات العلامة (الاسم، السطر، اللون، بيانات الإيصال) */
async function saveBrandTheme(request, env) {
  const manager = await requireManager(request, env);

  if (!manager) {
    return errorResponse('forbidden', 403);
  }

  const body = await readJson(request);

  if (!body || typeof body !== 'object') {
    return errorResponse('invalid_request', 400);
  }

  const incoming = {};

  for (const [key, limit] of Object.entries(BRAND_TEXT_KEYS)) {
    if (!(key in body)) continue;

    const raw = body[key];
    const value = typeof raw === 'string' ? raw.trim() : '';

    if (value.length > limit) {
      return errorResponse(`قيمة ${key} أطول من المسموح.`, 400);
    }

    if (key === 'primary_color' && value && !/^#[0-9a-fA-F]{6}$/.test(value)) {
      return errorResponse('اللون لازم يكون بصيغة #RRGGBB.', 400);
    }

    incoming[key] = value;
  }

  const nowIso = new Date().toISOString();

  for (const [key, value] of Object.entries(incoming)) {
    const column = BRAND_COLUMNS[key];

    if (!value) {
      await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(column).run();
      continue;
    }

    const stored = key === 'primary_color' ? value.toLowerCase() : value;

    await env.DB.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).bind(column, stored, nowIso).run();
  }

  const brand = await readBrandFields(env);

  await writeAudit(env, manager, {
    action: 'branding.theme.save',
    entity: 'branding',
    entityId: 1,
    details: { fields: Object.keys(incoming) }
  });

  return json({ ok: true, brand });
}

async function resetBrandTheme(request, env) {
  const manager = await requireManager(request, env);

  if (!manager) {
    return errorResponse('forbidden', 403);
  }

  /* كل الأعمدة اللي التبويب بيحفظها، ما عدا الاسم (بيرجع لقيمته الافتراضية تحت) */
  const keys = Object.values(BRAND_COLUMNS).filter(column => column !== BRAND_COLUMNS.shop_name);

  const placeholders = keys.map(() => '?').join(',');

  await env.DB.prepare(
    `DELETE FROM settings WHERE key IN (${placeholders})`
  ).bind(...keys).run();

  await env.DB.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES ('shop_name', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).bind(BRAND_DEFAULT_NAME, new Date().toISOString()).run();

  const brand = await readBrandFields(env);

  await writeAudit(env, manager, {
    action: 'branding.theme.reset',
    entity: 'branding',
    entityId: 1,
    details: { cleared: keys }
  });

  return json({ ok: true, brand });
}

async function serveBrandingLogo(request, env) {
  const url = new URL(request.url);
  const requestedRev = url.searchParams.get('v');

  const row = await env.DB.prepare(
    'SELECT mime, bytes, rev FROM branding WHERE id = 1 LIMIT 1'
  ).first();

  if (!row) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'cache-control': 'no-store' }
    });
  }

  if (requestedRev && requestedRev !== row.rev) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'cache-control': 'no-store' }
    });
  }

  const etag = `"${row.rev}"`;

  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { etag, 'cache-control': 'public, max-age=31536000, immutable' }
    });
  }

  const headers = {
    'content-type': row.mime,
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
    'x-content-type-options': 'nosniff'
  };

  /* SVG ممكن يتفتح كصفحة في نفس الأصل — CSP بيقفل أي سكربت أو تحميل خارجي */
  if (row.mime === 'image/svg+xml') {
    headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
    headers['content-disposition'] = 'inline; filename="logo.svg"';
  }

  return new Response(new Uint8Array(row.bytes), { status: 200, headers });
}

async function uploadBrandingLogo(request, env) {
  const manager = await requireManager(request, env);

  if (!manager) {
    return errorResponse('forbidden', 403);
  }

  const mime = (request.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (!BRAND_LOGO_TYPES.includes(mime)) {
    return errorResponse(BRAND_LOGO_TYPE_MESSAGE, 415);
  }

  const declaredLength = Number(request.headers.get('content-length') || 0);

  if (declaredLength > BRAND_LOGO_MAX_BYTES) {
    return errorResponse('حجم اللوجو أكبر من ١ ميجا.', 413);
  }

  let bytes;

  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return errorResponse('تعذّر قراءة الملف.', 400);
  }

  if (!bytes.byteLength) {
    return errorResponse('الملف فاضي.', 400);
  }

  if (bytes.byteLength > BRAND_LOGO_MAX_BYTES) {
    return errorResponse('حجم اللوجو أكبر من ١ ميجا.', 413);
  }

  if (!brandLogoLooksValid(mime, bytes)) {
    return errorResponse('الملف مش صورة صالحة بالنوع المعلن.', 415);
  }

  const randomBytes = new Uint8Array(4);
  crypto.getRandomValues(randomBytes);

  const rev = Array.from(randomBytes)
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');

  const nowIso = new Date().toISOString();

  await env.DB.prepare(`
    INSERT INTO branding (id, mime, bytes, rev, updated_at)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      mime = excluded.mime,
      bytes = excluded.bytes,
      rev = excluded.rev,
      updated_at = excluded.updated_at
  `).bind(mime, bytes, rev, nowIso).run();

  await writeAudit(env, manager, {
    action: 'branding.logo.upload',
    entity: 'branding',
    entityId: 1,
    details: { mime, bytes: bytes.byteLength, rev }
  });

  return json({ ok: true, rev, mime, updated_at: nowIso });
}

async function deleteBrandingLogo(request, env) {
  const manager = await requireManager(request, env);

  if (!manager) {
    return errorResponse('forbidden', 403);
  }

  await env.DB.prepare('DELETE FROM branding WHERE id = 1').run();

  await writeAudit(env, manager, {
    action: 'branding.logo.delete',
    entity: 'branding',
    entityId: 1,
    details: {}
  });

  return json({ ok: true, custom: false });
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if (pathname === "/api/login" && method === "POST") {
    return login(request, env);
  }

  if (pathname === "/api/logout" && method === "POST") {
    return logout(request, env);
  }

  if (pathname === "/api/branding" && method === "GET") {
    return getBrandingMeta(env);
  }

  if (pathname === "/api/branding/logo" && method === "GET") {
    return serveBrandingLogo(request, env);
  }

  /* مسار API مش موجود = 404، مش 401. قبل كده أي مسار غلط كان بيقع في
     فحص المصادقة وبيرجع "unauthorized" وكأنه مسار سليم محتاج دخول. */
  const API_ROOTS = new Set([
    "approvals", "audit", "backup", "blends", "branding", "categories",
    "customers", "expense-categories", "expenses", "login", "logout", "me",
    "notifications", "products", "purchases", "report", "reports", "returns",
    "roles", "sales", "settings", "shifts", "shop-info", "state", "stock",
    "suppliers", "users"
  ]);

  const apiRoot = pathname.split("/")[2] || "";

  if (!API_ROOTS.has(apiRoot)) {
    return errorResponse("not_found", 404);
  }

  const currentUser = await requireSession(request, env);

  if (!currentUser) {
    return errorResponse("unauthorized", 401);
  }

  if (currentUser.must_change_password === 1) {
    const isMeRoute =
      pathname === "/api/me" &&
      method === "GET";

    const isLogoutRoute =
      pathname === "/api/logout" &&
      method === "POST";

    const passwordRoute = pathname.match(
      /^\/api\/users\/(\d+)\/password$/
    );

    const isOwnPasswordRoute =
      passwordRoute &&
      Number(passwordRoute[1]) === currentUser.id &&
      method === "POST";

    if (!isMeRoute && !isLogoutRoute && !isOwnPasswordRoute) {
      return errorResponse("must_change_password", 403);
    }
  }

// POST /api/branding/logo — رفع لوجو (مدير)
if (pathname === "/api/branding/logo" && method === "POST") {
  return uploadBrandingLogo(request, env);
}

// POST /api/branding/theme — حفظ الاسم واللون وبيانات الإيصال (مدير)
if (pathname === "/api/branding/theme" && method === "POST") {
  return saveBrandTheme(request, env);
}

// DELETE /api/branding/theme — رجوع للقيم الافتراضية (مدير)
if (pathname === "/api/branding/theme" && method === "DELETE") {
  return resetBrandTheme(request, env);
}

// DELETE /api/branding/logo — رجوع للوجو الأصلي (مدير)
if (pathname === "/api/branding/logo" && method === "DELETE") {
  return deleteBrandingLogo(request, env);
}

if (pathname === "/api/me" && method === "GET") {
    const roleRow = await env.DB.prepare(`
      SELECT r.name
      FROM user_roles ur
      JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = ?
    `).bind(currentUser.id).first();

    const permissionsResult = await env.DB.prepare(`
      SELECT g.permission
      FROM user_roles ur
      JOIN role_grants g ON g.role_id = ur.role_id
      WHERE ur.user_id = ?
        AND g.allowed = 1
    `).bind(currentUser.id).all();

    const permissions = [
      ...new Set(
        (permissionsResult.results || []).map(row => row.permission)
      )
    ];

    return json({
      user: {
        id: currentUser.id,
        username: currentUser.username,
        role: roleRow?.name ?? null,
        must_change_password: currentUser.must_change_password,
        permissions
      }
    });
  }


// GET /api/roles
if (pathname === "/api/roles" && method === "GET") {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  return listRoles(env);
}

// POST /api/roles
if (pathname === "/api/roles" && method === "POST") {
  return createRole(request, env, currentUser);
}

// PUT /api/roles/:id
const roleMatch = pathname.match(/^\/api\/roles\/(\d+)$/);

if (roleMatch && method === "PUT") {
  return updateRole(request, env, roleMatch[1], currentUser);
}

// DELETE /api/roles/:id
if (roleMatch && method === "DELETE") {
  return deleteRole(env, roleMatch[1], currentUser);
}

// GET /api/users
if (pathname === "/api/users" && method === "GET") {
  if (currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const result = await env.DB.prepare(`
    SELECT
      u.id,
      u.username,
      u.active,
      COALESCE(r.name, u.role) AS role,
      u.role AS legacy_role
    FROM users u
    LEFT JOIN user_roles ur ON ur.user_id = u.id
    LEFT JOIN roles r ON r.id = ur.role_id
    ORDER BY
      CASE WHEN COALESCE(r.name, u.role) = 'manager' THEN 0 ELSE 1 END,
      u.username COLLATE NOCASE ASC
  `).all();

  return json({ users: result.results || [] });
}

// POST /api/users
if (pathname === "/api/users" && method === "POST") {
  return createUser(request, env, currentUser);
}

// PUT /api/users/:id/role
const userRoleMatch = pathname.match(
  /^\/api\/users\/(\d+)\/role$/
);

if (userRoleMatch && method === "PUT") {
  return changeUserRole(
    request,
    env,
    userRoleMatch[1],
    currentUser
  );
}

// POST /api/users/:id/password
const userPasswordMatch = pathname.match(
  /^\/api\/users\/(\d+)\/password$/
);

if (userPasswordMatch && method === "POST") {
  return changeUserPassword(
    request,
    env,
    userPasswordMatch[1],
    currentUser
  );
}

// POST /api/users/:id/active
const userActiveMatch = pathname.match(
  /^\/api\/users\/(\d+)\/active$/
);

if (userActiveMatch && method === "POST") {
  return setUserActive(
    request,
    env,
    userActiveMatch[1],
    currentUser
  );
}

  const managerOnly =
    pathname === "/api/purchases" ||
    /^\/api\/purchases\/\d+$/.test(pathname) ||
    /^\/api\/purchases\/\d+\/(receive|cancel)$/.test(pathname) ||
    pathname === "/api/reports" ||
    pathname === "/api/report" ||
    (method !== "GET" && pathname === "/api/suppliers") ||
    (method !== "GET" && /^\/api\/suppliers\/\d+(\/pay)?$/.test(pathname)) ||
    (method !== "GET" && /^\/api\/suppliers\/\d+$/.test(pathname)) ||
    (pathname === "/api/state" && method === "POST") ||
    (method === "DELETE" && (
      /^\/api\/products\/\d+$/.test(pathname) ||
      /^\/api\/expenses\/\d+$/.test(pathname)
    )) ||
    (method === "POST" && /^\/api\/products\/\d+\/status$/.test(pathname)) ||
    (method === "POST" && pathname === "/api/products");

  if (managerOnly && currentUser.role !== "manager") {
    return errorResponse("forbidden", 403);
  }

  const productDeleteMatch = pathname.match(/^\/api\/products\/(\d+)$/);
  if (productDeleteMatch && method === "DELETE") {
    return deleteProduct(request, env, productDeleteMatch[1], currentUser);
  }

// [3] POST /api/products/:id/image و DELETE /api/products/:id/image
// يوضع داخل handleApi قبل أي راوت عام يلتقط /api/products.

const imageRouteMatch = pathname.match(
  /^\/api\/products\/([^/]+)\/image$/
);

if (
  imageRouteMatch &&
  (method === 'POST' || method === 'DELETE')
) {
  let productId;

  try {
    productId = decodeURIComponent(imageRouteMatch[1]);
  } catch {
    return errorResponse('معرّف المنتج غير صالح.', 400);
  }

  const manager = await requireManager(request, env);

  if (!manager) {
    return errorResponse("forbidden", 403);
  }

  if (method === 'POST') {
    const mime = (request.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    const allowedTypes = [
      'image/webp',
      'image/jpeg',
      'image/png'
    ];

    if (!allowedTypes.includes(mime)) {
      return errorResponse('نوع الصورة غير مدعوم.', 415);
    }

    const declaredLength = Number(
      request.headers.get('content-length') || 0
    );

    if (declaredLength > 200 * 1024) {
      return errorResponse('حجم الصورة يجب ألا يتجاوز 200 كيلوبايت.', 413);
    }

    let bytes;

    try {
      bytes = await request.arrayBuffer();
    } catch {
      return errorResponse('تعذر قراءة ملف الصورة.', 400);
    }

    if (bytes.byteLength === 0) {
      return errorResponse('ملف الصورة فارغ.', 400);
    }

    if (bytes.byteLength > 200 * 1024) {
      return errorResponse('حجم الصورة يجب ألا يتجاوز 200 كيلوبايت.', 413);
    }

    const product = await env.DB.prepare(
      'SELECT id FROM products WHERE id = ? LIMIT 1'
    )
      .bind(productId)
      .first();

    if (!product) {
      return errorResponse('المنتج غير موجود.', 404);
    }

    const randomBytes = new Uint8Array(4);
    crypto.getRandomValues(randomBytes);

    const rev = Array.from(randomBytes)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');

    await env.DB.prepare(`
      INSERT OR REPLACE INTO product_images
        (product_id, mime, bytes, rev, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
      .bind(
        productId,
        mime,
        bytes,
        rev,
        new Date().toISOString()
      )
      .run();

    return json({ rev });
  }

  if (method === 'DELETE') {
    await env.DB.prepare(
      'DELETE FROM product_images WHERE product_id = ?'
    )
      .bind(productId)
      .run();

    return json({ ok: true });
  }
}

  if (pathname === "/api/sales" && method === "GET") {
    if (!(await hasPermission(env, currentUser, "sales"))) {
      return errorResponse("forbidden", 403);
    }

    return stripResponseForRole(await listSales(url, env), currentUser.role);
  }

  if (pathname === "/api/returns" && method === "GET") {
    if (!(await hasPermission(env, currentUser, "returns"))) {
      return errorResponse("forbidden", 403);
    }

    return stripResponseForRole(await listReturns(url, env), currentUser.role);
  }

  if (pathname === "/api/returns" && method === "POST") {
    /* المرتجع بيلمس فلوس ومخزون — ممنوع يبقى مفتوح لأي مستخدم مسجل */
    if (!(await hasPermission(env, currentUser, "returns"))) {
      return errorResponse("forbidden", 403);
    }

    return createReturn(request, env, currentUser);
  }

  if (pathname === "/api/suppliers" && method === "GET") {
    return listSuppliers(request, env, currentUser);
  }

  if (pathname === "/api/suppliers" && method === "POST") {
    if (!(await canManageSuppliers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return createSupplier(request, env, currentUser);
  }

  if (/^\/api\/suppliers\/\d+$/.test(pathname) && method === "GET") {
    if (!(await canManageSuppliers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return getSupplier(env, pathname.split("/").pop(), {
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to")
    });
  }

  if (/^\/api\/suppliers\/\d+$/.test(pathname) && method === "PUT") {
    if (!(await canManageSuppliers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return updateSupplier(request, env, pathname.split("/").pop(), currentUser);
  }

  if (/^\/api\/suppliers\/\d+$/.test(pathname) && method === "DELETE") {
    if (!(await canManageSuppliers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return deleteSupplier(env, pathname.split("/").pop(), currentUser);
  }

  if (/^\/api\/suppliers\/\d+\/pay$/.test(pathname) && method === "POST") {
    if (!(await canManageSuppliers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return paySupplier(request, env, currentUser, pathname.split("/").slice(-2)[0]);
  }

  if (pathname === "/api/customers" && method === "GET") {
    return listCustomers(env, currentUser);
  }

  if (pathname === "/api/customers" && method === "POST") {
    if (!(await canManageCustomers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return createCustomer(request, env, currentUser);
  }

  const customerItemMatch = pathname.match(/^\/api\/customers\/(\d+)$/);

  if (customerItemMatch && method === "GET") {
    if (!(await canManageCustomers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return getCustomer(env, customerItemMatch[1], {
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to")
    });
  }

  if (customerItemMatch && method === "PUT") {
    if (!(await canManageCustomers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return updateCustomer(request, env, customerItemMatch[1], currentUser);
  }

  if (customerItemMatch && method === "DELETE") {
    if (!(await canManageCustomers(env, currentUser))) {
      return errorResponse("forbidden", 403);
    }

    return deleteCustomer(env, customerItemMatch[1], currentUser);
  }

  const customerBlendsMatch = pathname.match(/^\/api\/customers\/(\d+)\/blends$/);
  if (customerBlendsMatch && method === "GET") {
    const blends = await listCustomerBlends(env, Number(customerBlendsMatch[1]));
    return json({ blends });
  }

  if (pathname === "/api/blends" && method === "POST") {
    return createBlend(request, env, currentUser);
  }

  const blendMatch = pathname.match(/^\/api\/blends\/(\d+)$/);
  if (blendMatch && method === "DELETE") {
    return deleteBlend(env, Number(blendMatch[1]), currentUser);
  }

  const salePayMatch = pathname.match(/^\/api\/sales\/([A-Za-z0-9-]+)\/pay$/);

  if (salePayMatch && method === "POST") {
    return paySale(request, env, salePayMatch[1], currentUser);
  }

  if (pathname === "/api/purchases" && method === "GET") {
    return listPurchases(url, env);
  }

  if (pathname === "/api/purchases" && method === "POST") {
    return createPurchase(request, env, currentUser);
  }

  const purchaseDetailMatch = pathname.match(/^\/api\/purchases\/(\d+)$/);

  if (purchaseDetailMatch && method === "GET") {
    return getPurchase(env, purchaseDetailMatch[1]);
  }

  const supplierItemMatch = pathname.match(/^\/api\/suppliers\/(\d+)$/);

  if (supplierItemMatch && method === "PUT") {
    return updateSupplier(request, env, supplierItemMatch[1]);
  }

  if (supplierItemMatch && method === "DELETE") {
    return deleteSupplier(request, env, supplierItemMatch[1]);
  }

  const purchaseReceiveMatch = pathname.match(
    /^\/api\/purchases\/(\d+)\/receive$/
  );

  if (purchaseReceiveMatch && method === "POST") {
    return receivePurchase(request, env, purchaseReceiveMatch[1], url, currentUser);
  }

  const purchaseCancelMatch = pathname.match(
    /^\/api\/purchases\/(\d+)\/cancel$/
  );

  if (purchaseCancelMatch && method === "POST") {
    return cancelPurchase(request, env, currentUser, purchaseCancelMatch[1]);
  }

  if (pathname === "/api/shop-info" && method === "GET") {
    return shopInfoResponse(env);
  }

  if (pathname === "/api/state" && method === "GET") {
    return json(await getState(env, currentUser));
  }

  if (pathname === "/api/state" && method === "POST") {
    return saveState(request, env, currentUser);
  }

  const saleCancelMatch = pathname.match(/^\/api\/sales\/([A-Za-z0-9-]+)\/cancel$/);

  if (saleCancelMatch && method === "POST") {
    return cancelSale(request, env, currentUser, saleCancelMatch[1]);
  }

  const saleMatch = pathname.match(/^\/api\/sales\/([A-Za-z0-9-]+)$/);
  if (saleMatch && method === "GET") {
    if (!(await hasPermission(env, currentUser, "sales"))) {
      return errorResponse("forbidden", 403);
    }

    return stripResponseForRole(await getSale(request, env, saleMatch[1]), currentUser.role);
  }

  if (pathname === "/api/sales" && method === "POST") {
    if (!(await hasPermission(env, currentUser, "sales"))) {
      return errorResponse("forbidden", 403);
    }

    return createSale(request, env, currentUser);
  }

  if (pathname === "/api/reports" && method === "GET") {
    return getReports(url, env);
  }

  if (pathname === "/api/report" && method === "GET") {
    return getReport(url, env);
  }

  if (pathname === "/api/expenses" && method === "GET") {
    return listExpenses(url, env, currentUser);
  }

  if (pathname === "/api/expenses" && method === "POST") {
    return createExpense(request, env, currentUser);
  }

  const expenseMatch = pathname.match(/^\/api\/expenses\/(\d+)$/);

  if (expenseMatch && method === "DELETE") {
    if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
    return deleteExpense(expenseMatch[1], env, currentUser);
  }

  if (expenseMatch && method === "PUT") {
    return updateExpense(request, env, currentUser, expenseMatch[1]);
  }

  if (pathname === "/api/expense-categories" && method === "GET") {
    return listExpenseCategories(env);
  }

  if (pathname === "/api/expense-categories" && method === "POST") {
    return createExpenseCategory(request, env, currentUser);
  }

  const expenseCategoryMatch = pathname.match(/^\/api\/expense-categories\/(\d+)$/);

  if (expenseCategoryMatch && method === "PUT") {
    return updateExpenseCategory(request, env, currentUser, expenseCategoryMatch[1]);
  }

  if (expenseCategoryMatch && method === "DELETE") {
    return deleteExpenseCategory(env, currentUser, expenseCategoryMatch[1]);
  }

if (
  pathname === "/api/shifts/open" &&
  method === "POST"
) {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return openShift(request, env, currentUser);
}

if (
  pathname === "/api/shifts/current" &&
  method === "GET"
) {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return getCurrentShift(request, env);
}

if (
  pathname === "/api/shifts/last" &&
  method === "GET"
) {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return getLastShift(env);
}

if (pathname === "/api/backup/export" && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return exportBackup(env, currentUser);
}

if (pathname === "/api/backup/restore" && method === "POST") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return restoreBackup(request, env, currentUser);
}

if (pathname === "/api/backup/snapshots" && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return listSnapshots(env);
}

const snapshotDownloadMatch = pathname.match(/^\/api\/backup\/snapshots\/([A-Za-z0-9_-]+)$/);

if (snapshotDownloadMatch && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return downloadSnapshot(env, snapshotDownloadMatch[1]);
}

const snapshotRecoverMatch = pathname.match(/^\/api\/backup\/snapshots\/([A-Za-z0-9_-]+)\/restore$/);

if (snapshotRecoverMatch && method === "POST") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return recoverSnapshot(request, env, currentUser, snapshotRecoverMatch[1]);
}

if (pathname === "/api/audit" && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return listAudit(url, env);
}

if (pathname === "/api/notifications" && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return listNotifications(url, env, currentUser);
}

if (pathname === "/api/notifications/read" && method === "POST") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return markNotificationsRead(request, env, currentUser);
}

if (pathname === "/api/settings/notifications" && method === "GET") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  return getNotificationSettings(env);
}

if (pathname === "/api/settings/notifications" && method === "PUT") {
  if (!currentUser) return errorResponse("unauthorized", 401);
  if (currentUser.role !== "manager") return errorResponse("forbidden", 403);
  return updateNotificationSetting(request, env);
}

const shiftMovementMatch = pathname.match(
  /^\/api\/shifts\/(\d+)\/movement$/
);

if (shiftMovementMatch && method === "POST") {
  if (!currentUser) return errorResponse("unauthorized", 401);

  return createShiftMovement(
    request,
    env,
    currentUser,
    shiftMovementMatch[1]
  );
}

const shiftCloseMatch = pathname.match(
  /^\/api\/shifts\/(\d+)\/close$/
);

if (shiftCloseMatch && method === "POST") {
  if (!currentUser) return errorResponse("unauthorized", 401);

  return closeShift(
    request,
    env,
    currentUser,
    shiftCloseMatch[1]
  );
}

  const movementsMatch = pathname.match(
    /^\/api\/products\/(\d+)\/movements$/
  );

  if (movementsMatch && method === "GET") {
    return stripResponseForRole(await listProductMovements(request, env, movementsMatch[1]), currentUser.role);
  }

  const previewMatch = pathname.match(
    /^\/api\/products\/(\d+)\/delete-preview$/
  );

  if (previewMatch && method === "GET") {
    return productDeletePreview(request, env, previewMatch[1]);
  }

  const statusMatch = pathname.match(
    /^\/api\/products\/(\d+)\/status$/
  );

  if (statusMatch && method === "POST") {
    return setProductStatus(request, env, statusMatch[1], currentUser);
  }

  const adjustMatch = pathname.match(
    /^\/api\/products\/(\d+)\/adjust$/
  );

  if (pathname === "/api/approvals" && method === "POST") {
    return approveAction(request, env, currentUser);
  }

  if (adjustMatch && method === "POST") {
    return adjustStock(request, env, adjustMatch[1], currentUser);
  }

  const stockInMatch = pathname.match(
    /^\/api\/products\/(\d+)\/stock-in$/
  );

  if (stockInMatch && method === "POST") {
    return stockIn(request, stockInMatch[1], env, currentUser);
  }

  if (method === "POST" && pathname === "/api/stock/testers") {
    return createStockTester(request, env, currentUser);
  }

  // Categories management

  if (
    pathname === "/api/categories" &&
    (method === "GET" || method === "POST")
  ) {
    if (!currentUser) {
      return errorResponse("unauthorized", 401);
    }

    if (!(await requireManager(request, env))) {
      return errorResponse("forbidden", 403);
    }

    if (method === "GET") {
      return listCategories(request, env);
    }

    return createCategory(request, env);
  }

  const categoryMatch = pathname.match(
    /^\/api\/categories\/(\d+)$/
  );

  if (categoryMatch && (
    method === "PATCH" ||
    method === "DELETE"
  )) {
    if (!currentUser) {
      return errorResponse("unauthorized", 401);
    }

    if (!(await requireManager(request, env))) {
      return errorResponse("forbidden", 403);
    }

    if (method === "PATCH") {
      return renameCategory(
        request,
        env,
        categoryMatch[1]
      );
    }

    return deleteCategory(
      request,
      env,
      categoryMatch[1]
    );
  }

  return errorResponse("not_found", 404);
}

const REPORT_RANGE_DAYS = {
  today: 1,
  "7": 7,
  "30": 30,
  "90": 90
};

function reportRangeMode(value) {
  const key = String(value == null ? "" : value).trim().toLowerCase();

  return Object.prototype.hasOwnProperty.call(REPORT_RANGE_DAYS, key)
    ? key
    : "last14";
}

async function buildReport(env, selectedMonth, rangeMode) {
  const today = cairoDate();
  const month = selectedMonth || cairoMonth();

  const monthRange = dateRangeForMonth(month);
  const todayRange = dateRangeForToday();

  const rangeDays = REPORT_RANGE_DAYS[String(rangeMode)] || 0;
  const rolling = rangeDays > 0 || rangeMode === "last14";
  const span = rangeDays || 14;

  const fromDate = rolling
    ? shiftIsoDate(today, -(span - 1))
    : `${month}-01`;

  const untilDate = rolling
    ? shiftIsoDate(today, 1)
    : shiftIsoDate(`${month}-01`, monthDays(month));

  const range = rolling
    ? cairoRange(fromDate, untilDate)
    : monthRange;

  const lastDay = untilDate === shiftIsoDate(today, 1) ? today : shiftIsoDate(untilDate, -1);

  /* كل التجميع بيحصل في SQL. JS بس بيبني نوافذ الأيام/الشهور بتوقيت القاهرة
     (٢٠–٩٠ نافذة) وبيلمّ النتيجة — مفيش لف على الفواتير هنا خالص. */
  const dayList = makeDayList(fromDate, lastDay);

  const dayWindows = dayList.map(day => ({
    day,
    from: cairoMidnightUtc(day),
    to: cairoMidnightUtc(shiftIsoDate(day, 1))
  }));

  const monthKeys = [];

  for (let cursor = `${fromDate.slice(0, 7)}-01`; cursor <= `${lastDay.slice(0, 7)}-01`; cursor = `${shiftIsoDate(cursor, monthDays(cursor))}`) {
    monthKeys.push(cursor.slice(0, 7));

    if (monthKeys.length > 120) break;
  }

  const monthWindows = monthKeys.map(key => {
    const bounds = dateRangeForMonth(key);
    return { month: key, from: bounds.from, to: bounds.until };
  });

  const windowRows = (windows) => JSON.stringify(windows);

  const [
    daySalesResult,
    dayReturnsResult,
    dayExpensesResult,
    dayUnitsResult,
    monthSalesResult,
    monthReturnsResult,
    monthExpensesResult,
    categoryResult,
    itemResult,
    expenseCategoryResult,
    cancellationResult,
    stockResult,
    lowStockResult,
    todayResult,
    todayReturnResult,
    todayUnitsResult,
    todayExpenseResult,
    monthAggResult,
    monthReturnAggResult,
    monthUnitsResult,
    monthExpenseResult
  ] = await Promise.all([
    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.day') AS day,
        COALESCE(SUM(s.total), 0) AS s,
        COALESCE(SUM(s.cost), 0) AS c,
        COALESCE(SUM(s.profit), 0) AS net
      FROM json_each(?) j
      LEFT JOIN sales s INDEXED BY idx_sales_created_at
        ON s.created_at >= json_extract(j.value, '$.from')
       AND s.created_at < json_extract(j.value, '$.to')
       AND s.cancelled_at IS NULL
      GROUP BY 1
    `).bind(windowRows(dayWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.day') AS day,
        COALESCE(SUM(r.total), 0) AS total,
        COALESCE(SUM(r.cost), 0) AS cost
      FROM json_each(?) j
      LEFT JOIN returns r INDEXED BY idx_returns_created_at
        ON r.created_at >= json_extract(j.value, '$.from')
       AND r.created_at < json_extract(j.value, '$.to')
       AND r.status = 'posted'
      GROUP BY 1
    `).bind(windowRows(dayWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.day') AS day,
        COALESCE(SUM(e.amount), 0) AS amount
      FROM json_each(?) j
      LEFT JOIN expenses e INDEXED BY idx_expenses_created_at
        ON e.created_at >= json_extract(j.value, '$.from')
       AND e.created_at < json_extract(j.value, '$.to')
      GROUP BY 1
    `).bind(windowRows(dayWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.day') AS day,
        COALESCE(SUM(COALESCE(si.base_qty, si.qty)), 0) AS units
      FROM json_each(?) j
      LEFT JOIN sales s INDEXED BY idx_sales_created_at
        ON s.created_at >= json_extract(j.value, '$.from')
       AND s.created_at < json_extract(j.value, '$.to')
       AND s.cancelled_at IS NULL
      LEFT JOIN sale_items si INDEXED BY idx_sale_items_sale ON si.sale_id = s.id
      GROUP BY 1
    `).bind(windowRows(dayWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.month') AS month,
        COALESCE(SUM(s.total), 0) AS s,
        COALESCE(SUM(s.cost), 0) AS c,
        COALESCE(SUM(s.profit), 0) AS net,
        COUNT(s.id) AS sales_count
      FROM json_each(?) j
      LEFT JOIN sales s INDEXED BY idx_sales_created_at
        ON s.created_at >= json_extract(j.value, '$.from')
       AND s.created_at < json_extract(j.value, '$.to')
       AND s.cancelled_at IS NULL
      GROUP BY 1
    `).bind(windowRows(monthWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.month') AS month,
        COALESCE(SUM(r.total), 0) AS total,
        COALESCE(SUM(r.cost), 0) AS cost
      FROM json_each(?) j
      LEFT JOIN returns r INDEXED BY idx_returns_created_at
        ON r.created_at >= json_extract(j.value, '$.from')
       AND r.created_at < json_extract(j.value, '$.to')
       AND r.status = 'posted'
      GROUP BY 1
    `).bind(windowRows(monthWindows)).all(),

    env.DB.prepare(`
      SELECT
        json_extract(j.value, '$.month') AS month,
        COALESCE(SUM(e.amount), 0) AS amount
      FROM json_each(?) j
      LEFT JOIN expenses e INDEXED BY idx_expenses_created_at
        ON e.created_at >= json_extract(j.value, '$.from')
       AND e.created_at < json_extract(j.value, '$.to')
      GROUP BY 1
    `).bind(windowRows(monthWindows)).all(),

    /* الأقسام: نصيب كل بند من (إجمالي الفاتورة وتكلفتها) بنسبة صافي البند،
       عشان مجموع الأقسام = مجموع الأيام بالظبط مهما كان في خصومات أو فواتير
       من غير بنود. المرتجعات بتتخصم بنفس الطريقة.
       البنود بتتحسب مرة واحدة في f (MATERIALIZED) ونصيب البند جوه الفاتورة
       بييجي من SUM() OVER بدل ما نلف على البنود مرتين بجدول وسيط. */
    env.DB.prepare(`
      WITH f AS MATERIALIZED (
        SELECT
          s.id AS sale_id,
          s.total AS sale_total,
          s.profit AS sale_profit,
          COALESCE(p.category, CASE WHEN si.type = 'bottle' THEN 'تركيبات' ELSE 'أخرى' END) AS cat,
          COALESCE(si.net_line_total, si.line_total) AS net,
          COALESCE(si.base_qty, si.qty) AS units,
          SUM(COALESCE(si.net_line_total, si.line_total)) OVER (PARTITION BY s.id) AS sale_net
        FROM sale_items si
        JOIN sales s INDEXED BY idx_sales_created_at ON s.id = si.sale_id
        LEFT JOIN products p ON p.id = si.product_id
        WHERE s.created_at >= ? AND s.created_at < ? AND s.cancelled_at IS NULL
      ),
      by_cat AS (
        SELECT
          COALESCE(f.cat, 'غير محدد') AS category,
          SUM(f.sale_total * COALESCE(f.net / NULLIF(f.sale_net, 0), 1)) AS revenue,
          SUM(f.sale_profit * COALESCE(f.net / NULLIF(f.sale_net, 0), 1)) AS net,
          SUM(COALESCE(f.units, 0)) AS units
        FROM f
        GROUP BY 1
      ),
      orphans AS (
        SELECT s.total AS revenue, s.profit AS net
        FROM sales s INDEXED BY idx_sales_created_at
        WHERE s.created_at >= ? AND s.created_at < ? AND s.cancelled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id)
      ),
      /* مرتجع من غير بنود (مش بيحصل من الشاشة، بس ممكن يكون في البيانات)
         بيتخصم برضه عشان مجموع الأقسام يفضل = مجموع الأيام */
      return_orphans AS (
        SELECT r.total AS revenue, (r.total - r.cost) AS net
        FROM returns r INDEXED BY idx_returns_created_at
        WHERE r.created_at >= ? AND r.created_at < ? AND r.status = 'posted'
          AND NOT EXISTS (SELECT 1 FROM return_items ri WHERE ri.return_id = r.id)
      ),
      sales_side AS (
        SELECT category, revenue, net, units FROM by_cat
        UNION ALL
        SELECT 'غير محدد', SUM(revenue), SUM(net), 0 FROM orphans HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'غير محدد', -SUM(revenue), -SUM(net), 0 FROM return_orphans HAVING COUNT(*) > 0
      ),
      ri AS (
        SELECT
          ri.return_id,
          ri.qty * ri.price AS amount,
          COALESCE(p.category, CASE WHEN ri.type = 'bottle' THEN 'تركيبات' ELSE 'أخرى' END) AS cat,
          COALESCE(ri.base_qty, ri.qty) AS units
        FROM return_items ri
        JOIN returns r ON r.id = ri.return_id
        LEFT JOIN products p ON p.id = ri.product_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.status = 'posted'
      ),
      rs AS (
        SELECT return_id, SUM(amount) AS amount_sum FROM ri GROUP BY return_id
      ),
      returns_side AS (
        SELECT
          ri.cat AS category,
          -SUM(r.total * (ri.amount / NULLIF(rs.amount_sum, 0))) AS revenue,
          -SUM((r.total - r.cost) * (ri.amount / NULLIF(rs.amount_sum, 0))) AS net,
          -SUM(ri.units) AS units
        FROM ri
        JOIN returns r ON r.id = ri.return_id
        JOIN rs ON rs.return_id = ri.return_id
        GROUP BY 1
      )
      SELECT category, SUM(revenue) AS s, SUM(net) AS net, SUM(units) AS u
      FROM (SELECT * FROM sales_side UNION ALL SELECT * FROM returns_side)
      GROUP BY category
    `).bind(
      range.from, range.until,
      range.from, range.until,
      range.from, range.until,
      range.from, range.until
    ).all(),

    env.DB.prepare(`
      WITH f AS MATERIALIZED (
        SELECT
          s.id AS sale_id,
          s.total AS sale_total,
          s.cost AS sale_cost,
          si.name AS name,
          COALESCE(si.net_line_total, si.line_total) AS net,
          COALESCE(si.base_qty, si.qty) AS units,
          SUM(COALESCE(si.net_line_total, si.line_total)) OVER (PARTITION BY s.id) AS sale_net
        FROM sale_items si
        JOIN sales s INDEXED BY idx_sales_created_at ON s.id = si.sale_id
        WHERE s.created_at >= ? AND s.created_at < ? AND s.cancelled_at IS NULL
      ),
      sales_side AS (
        SELECT
          f.name AS name,
          SUM(f.units) AS qty,
          SUM(f.sale_total * f.net / NULLIF(f.sale_net, 0)) AS revenue,
          SUM(f.sale_cost * f.net / NULLIF(f.sale_net, 0)) AS cost
        FROM f
        GROUP BY f.name
      ),
      ri AS (
        SELECT
          ri.return_id,
          ri.name,
          ri.qty * ri.price AS amount,
          COALESCE(ri.base_qty, ri.qty) AS units
        FROM return_items ri
        JOIN returns r ON r.id = ri.return_id
        WHERE r.created_at >= ? AND r.created_at < ? AND r.status = 'posted'
      ),
      rs AS (
        SELECT return_id, SUM(amount) AS amount_sum FROM ri GROUP BY return_id
      ),
      returns_side AS (
        SELECT
          ri.name AS name,
          -SUM(ri.units) AS qty,
          -SUM(r.total * (ri.amount / NULLIF(rs.amount_sum, 0))) AS revenue,
          -SUM(r.cost * (ri.amount / NULLIF(rs.amount_sum, 0))) AS cost
        FROM ri
        JOIN returns r ON r.id = ri.return_id
        JOIN rs ON rs.return_id = ri.return_id
        GROUP BY ri.name
      )
      SELECT name, SUM(qty) AS qty, SUM(revenue) AS revenue, SUM(cost) AS cost
      FROM (SELECT * FROM sales_side UNION ALL SELECT * FROM returns_side)
      GROUP BY name
      ORDER BY qty DESC, revenue DESC
    `).bind(range.from, range.until, range.from, range.until).all(),
    env.DB.prepare(`
      SELECT category, COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS n
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
      GROUP BY category
      ORDER BY amount DESC
    `).bind(range.from, range.until).all(),

    env.DB.prepare(`
      SELECT c.id, c.created_at, c.sale_id, c.amount, c.sale_total, c.method,
             c.reason, s.invoice_no
      FROM sale_cancellations c
      LEFT JOIN sales s ON s.id = c.sale_id
      WHERE c.created_at >= ? AND c.created_at < ?
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT 200
    `).bind(range.from, range.until).all(),

    env.DB.prepare(`
      SELECT
        COUNT(*) AS items,
        /* نفس تعريف التكلفة المستخدم في تكلفة البضاعة المباعة: avg_cost،
           وبنسقط على cost_per_unit لو المتوسط لسه صفر */
        COALESCE(SUM(stock_qty * COALESCE(NULLIF(avg_cost, 0), cost_per_unit)), 0) AS value,
        COALESCE(SUM(CASE WHEN stock_qty <= 0 THEN 1 ELSE 0 END), 0) AS out_count,
        COALESCE(SUM(CASE WHEN stock_qty <= min_qty THEN 1 ELSE 0 END), 0) AS low_count
      FROM products
    `).first(),

    env.DB.prepare(`
      SELECT name, stock_qty, unit, min_qty
      FROM products
      WHERE stock_qty <= min_qty
      ORDER BY stock_qty ASC, name ASC
    `).all(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS s,
        COALESCE(SUM(cost), 0) AS c,
        COUNT(*) AS count
      FROM sales
      WHERE created_at >= ? AND created_at < ? AND cancelled_at IS NULL
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS total,
        COALESCE(SUM(cost), 0) AS cost
      FROM returns
      WHERE created_at >= ? AND created_at < ? AND status = 'posted'
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(COALESCE(si.base_qty, si.qty)), 0) AS u
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.created_at >= ? AND s.created_at < ? AND s.cancelled_at IS NULL
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS e
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
    `).bind(todayRange.from, todayRange.until).first(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS s,
        COALESCE(SUM(cost), 0) AS c
      FROM sales
      WHERE invoice_type = 'sale'
        AND created_at >= ? AND created_at < ?
        AND cancelled_at IS NULL
    `).bind(monthRange.from, monthRange.until).first(),

    env.DB.prepare(`
      SELECT
        COALESCE(SUM(total), 0) AS total,
        COALESCE(SUM(cost), 0) AS cost
      FROM returns
      WHERE status = 'posted' AND created_at >= ? AND created_at < ?
    `).bind(monthRange.from, monthRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(si.base_qty), 0) AS u
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.invoice_type = 'sale'
        AND s.cancelled_at IS NULL
        AND s.created_at >= ? AND s.created_at < ?
    `).bind(monthRange.from, monthRange.until).first(),

    env.DB.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS e
      FROM expenses
      WHERE created_at >= ? AND created_at < ?
    `).bind(monthRange.from, monthRange.until).first()
  ]);

  const daySales = new Map(rows(daySalesResult).map(row => [String(row.day), row]));
  const dayReturns = new Map(rows(dayReturnsResult).map(row => [String(row.day), row]));
  const dayExpenses = new Map(rows(dayExpensesResult).map(row => [String(row.day), row]));
  const dayUnits = new Map(rows(dayUnitsResult).map(row => [String(row.day), n(row.units)]));

  const byDay = dayList.map(day => {
    const sale = daySales.get(day);
    const ret = dayReturns.get(day);
    const exp = dayExpenses.get(day);

    const s = money2(n(sale?.s) - n(ret?.total));
    const c = money2(n(sale?.c) - n(ret?.cost));
    const e = money2(n(exp?.amount));

    return {
      day,
      s,
      u: Math.round(n(dayUnits.get(day)) * 1000) / 1000,
      c,
      e,
      net: money2(s - c - e)
    };
  });

  const monthSalesMap = new Map(rows(monthSalesResult).map(row => [String(row.month), row]));
  const monthReturnsMap = new Map(rows(monthReturnsResult).map(row => [String(row.month), row]));
  const monthExpensesMap = new Map(rows(monthExpensesResult).map(row => [String(row.month), row]));

  const byMonth = monthKeys
    .map(key => {
      const sale = monthSalesMap.get(key);
      const ret = monthReturnsMap.get(key);
      const exp = monthExpensesMap.get(key);

      const s = money2(n(sale?.s) - n(ret?.total));
      const c = money2(n(sale?.c) - n(ret?.cost));
      const e = money2(n(exp?.amount));

      return { month: key, s, c, e, net: money2(s - c - e) };
    })
    .sort((a, b) => b.month.localeCompare(a.month));

  const byCategory = rows(categoryResult)
    .map(row => ({
      category: row.category || 'أخرى',
      s: money2(n(row.s)),
      net: money2(n(row.net)),
      u: Math.round(n(row.u) * 1000) / 1000
    }))
    .sort((a, b) => b.s - a.s);

  const itemRows = rows(itemResult)
    .map(row => ({
      name: row.name,
      qty: Math.round(n(row.qty) * 1000) / 1000,
      revenue: money2(n(row.revenue)),
      cost: money2(n(row.cost)),
      profit: money2(n(row.revenue) - n(row.cost))
    }))
    .filter(row => row.qty > 0)
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);

  const todaySales = money2(n(todayResult?.s) - n(todayReturnResult?.total));
  const todayCost = money2(n(todayResult?.c) - n(todayReturnResult?.cost));
  const todayExpenses = money2(n(todayExpenseResult?.e));

  const monthSalesNet = money2(n(monthAggResult?.s) - n(monthReturnAggResult?.total));
  const monthCostNet = money2(n(monthAggResult?.c) - n(monthReturnAggResult?.cost));
  const monthExpensesTotal = money2(n(monthExpenseResult?.e));

  return {
    range: String(rangeMode || "last14"),
    from: fromDate,
    to: lastDay,
    today,
    days: dayList.length,
    today_totals: {
      s: todaySales,
      u: Math.round(n(todayUnitsResult?.u) * 1000) / 1000,
      c: todayCost,
      e: todayExpenses,
      net: money2(todaySales - todayCost - todayExpenses)
    },
    month_totals: {
      s: monthSalesNet,
      u: Math.round(n(monthUnitsResult?.u) * 1000) / 1000,
      c: monthCostNet,
      e: monthExpensesTotal,
      net: money2(monthSalesNet - monthCostNet - monthExpensesTotal)
    },
    by_day: byDay,
    by_month: byMonth,
    by_category: byCategory,
    top_items: itemRows.slice(0, 10),
    top_products: itemRows.slice(0, 10),
    bottom_products: itemRows.slice(-10).reverse(),
    expenses_by_category: rows(expenseCategoryResult).map(row => ({
      category: row.category,
      amount: money2(n(row.amount)),
      n: n(row.n)
    })),
    /* الإلغاءات في التقارير: المبلغ اللي رجع للعميل فعلًا وطريقته */
    cancellations: rows(cancellationResult).map(row => ({
      id: row.id,
      at: row.created_at,
      sale_id: row.sale_id,
      invoice_no: row.invoice_no == null ? null : Number(row.invoice_no),
      amount: money2(n(row.amount)),
      sale_total: money2(n(row.sale_total)),
      method: row.method,
      reason: row.reason || ''
    })),
    stock: {
      items: n(stockResult?.items),
      value: money2(n(stockResult?.value)),
      out_count: n(stockResult?.out_count),
      low_count: n(stockResult?.low_count)
    },
    low_stock: rows(lowStockResult).map(product => ({
      name: product.name,
      stock_qty: n(product.stock_qty),
      unit: product.unit,
      min_qty: n(product.min_qty)
    }))
  };
}

async function getReports(url, env) {
  const mode = reportRangeMode(url.searchParams.get("range"));

  return json(await buildReport(env, cairoMonth(), mode));
}

async function getReport(url, env) {
  const month = url.searchParams.get("month");

  if (!validMonth(month)) {
    return errorResponse("invalid_month", 400);
  }

  return json(await buildReport(env, month, "month"));
}


/* رؤوس أمان على كل رد. مفيش CSP كامل: الصفحات فيها scripts/styles inline،
   وسياسة ضيقة كانت هتكسر الشاشات. اللي هنا بيحمي من اللي مش محتاج CSP. */
/* كل هيدرز الأمان والكاش بتتحط في مكان واحد على أي رد خارج من الـworker —
   API أو ملف ثابت أو خطأ. قبل كده كانت بتتحط في فرع الـAPI بس، والملفات
   الثابتة كانت بتخرج من غيرها (أو بتخرج من كلاودفلير قبل ما الـworker يشوفها). */
function withSecurityHeaders(response, request) {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);

  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");

  /* CSP في وضع التقرير بس: مفيش منع لأي حاجة، بنقرأ التقريرات الأول
     قبل ما نفكر نمنع. 'unsafe-inline' موجود عشان السكربت المضمّن في index.html. */
  headers.set(
    "content-security-policy-report-only",
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; " +
    "font-src 'self' data:; " +
    "connect-src 'self'; " +
    "manifest-src 'self'; " +
    "frame-ancestors 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'"
  );

  /* الـAPI ما بيتكاش. الملفات اللي عليها ?v= بتتغير مع كل نشر فتنفع immutable.
     أي حاجة تانية (HTML والشل) تتحقق كل مرة عشان ASSET_VERSION الجديد يوصل. */
  if (url.pathname.startsWith("/api/")) {
    headers.set("cache-control", "no-store");
  } else if (url.searchParams.has("v")) {
    headers.set("cache-control", "public, max-age=31536000, immutable");
  } else {
    headers.set("cache-control", "no-cache");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function routeRequest(request, env) {
  const url = new URL(request.url);

  if (url.pathname.startsWith("/img/")) {
      try {
        return await serveProductImage(request, env, url);
      } catch {
        return new Response("Not Found", { status: 404 });
      }
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env);
      } catch (error) {
        /* التفاصيل بتتكتب في error_log، والرد بيرجّع رقم الخطأ بس —
           نص SQLite فيه أسماء جداول وأعمدة ومش المفروض يوصل للمستخدم */
        const errorId = await logError(env, error, {
          method: request.method,
          path: url.pathname
        });

        return json({ error: "server_error", error_id: errorId }, 500);
      }
    }

  try {
    const response = await env.ASSETS.fetch(request);

    /* مسار شكله ملف (فيه امتداد) ومش موجود: بيرجع 404 حقيقي، مش شل التطبيق.
       الـSPA fallback لسه شغال للمسارات العادية — /anything.js أو /sw.js
       لازم يبقوا 404، مش صفحة HTML بـ200. */
    const looksLikeFile = /\.[a-z0-9]{2,5}$/i.test(url.pathname);
    const isHtml = String(response.headers.get("content-type") || "").includes("text/html");

    if (looksLikeFile && isHtml && !/\.html?$/i.test(url.pathname)) {
      return new Response("Not Found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }

    return response;
  } catch {
    return new Response("Not Found", { status: 404 });
  }
}

export default {
  async fetch(request, env) {
    const response = await routeRequest(request, env);

    return withSecurityHeaders(response, request);
  }
};
