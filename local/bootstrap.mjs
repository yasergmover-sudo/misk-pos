/* First run: the app signs in against the `users` table, and a fresh database has
   none, so nothing could log in. This creates the first manager account once.

   The password is the one the project itself treats as its default
   (worker.js DEFAULT_ADMIN_PASSWORD) and the account is flagged
   must_change_password = 1, so the app blocks every screen until it is changed.
   MISK_FIRST_RUN_PASSWORD sets a different initial password. */
import crypto from 'node:crypto';

export const DEFAULT_FIRST_RUN_PASSWORD = 'admin';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function ensureFirstAdmin(db, { password = DEFAULT_FIRST_RUN_PASSWORD } = {}) {
  const raw = db.db;
  const count = raw.prepare('SELECT COUNT(*) AS total FROM users').get();
  if (Number(count.total) > 0) return null;

  const hash = hashPassword(password);
  const createdAt = new Date().toISOString();

  raw.exec('BEGIN');
  try {
    raw.prepare(`
      INSERT INTO users (username, password_hash, role, active, must_change_password, created_at)
      VALUES (?, ?, 'manager', 1, 1, ?)
    `).run('admin', hash, createdAt);

    const user = raw.prepare('SELECT id FROM users WHERE username = ?').get('admin');
    const managerRole = raw.prepare("SELECT id FROM roles WHERE name = 'manager'").get();

    if (managerRole) {
      raw.prepare('INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(user.id, managerRole.id);
    }

    raw.exec('COMMIT');
  } catch (error) {
    raw.exec('ROLLBACK');
    throw error;
  }

  return { username: 'admin', password };
}
