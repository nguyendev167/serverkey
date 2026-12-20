import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { VUOTLINK } from './providers.mjs';
import { APP_BRAND, normalizeBrand } from './public/branding.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export const directory = resolve(process.env.KEY_CENTER_DATA || join(root, 'data'));
mkdirSync(directory, { recursive: true });
export const db = new DatabaseSync(join(directory, 'seller.sqlite'));
db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const activitySchema = `
  CREATE TABLE daily_activity (
    user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL,
    event TEXT NOT NULL CHECK(event IN ('opened','started','returned','converted','errors','checks')),
    count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, day, event)
  );
  CREATE TABLE analytics_metadata (id INTEGER PRIMARY KEY CHECK(id = 1), started INTEGER NOT NULL);
  INSERT INTO analytics_metadata VALUES (1, unixepoch());
  CREATE TABLE shortener_config (
    user_id INTEGER PRIMARY KEY REFERENCES users(id), endpoint TEXT NOT NULL,
    token TEXT NOT NULL, response_path TEXT NOT NULL
  );
  CREATE TABLE claim_flows (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    visitor TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
    hours INTEGER NOT NULL, short_url TEXT, code TEXT REFERENCES keys(code)
  );
  CREATE UNIQUE INDEX one_pending_claim ON claim_flows(user_id, visitor) WHERE code IS NULL;
  CREATE INDEX claim_expiry ON claim_flows(expires);
  CREATE INDEX keys_activated ON keys(user_id, activated);
`;

const schema = `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL, created INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'seller')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    brand TEXT NOT NULL DEFAULT '', logo TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#2dd4a6', share_id TEXT NOT NULL UNIQUE,
    sharing INTEGER NOT NULL DEFAULT 0, hours INTEGER NOT NULL DEFAULT 24
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
  );
  CREATE TABLE keys (
    code TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    source TEXT NOT NULL, hours INTEGER NOT NULL, created INTEGER NOT NULL,
    activated INTEGER, expires INTEGER, device TEXT,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX keys_created ON keys(user_id, created DESC);
`;
function migrateShortenerServices() {
  db.exec(`
    CREATE TABLE shortener_services (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL, website TEXT NOT NULL, endpoint TEXT NOT NULL,
      response_path TEXT NOT NULL
    );
    CREATE INDEX shortener_service_owner ON shortener_services(user_id);
    CREATE UNIQUE INDEX shortener_service_identity ON shortener_services(user_id,name,website,endpoint,response_path);
    ALTER TABLE shortener_config ADD COLUMN service_id TEXT NOT NULL DEFAULT 'vuotlink';
    ALTER TABLE claim_flows ADD COLUMN config_key TEXT;
  `);
  const insert = db.prepare('INSERT INTO shortener_services(id,user_id,name,website,endpoint,response_path) VALUES (?,?,?,?,?,?)');
  const select = db.prepare('UPDATE shortener_config SET service_id = ? WHERE user_id = ?');
  for (const config of db.prepare('SELECT * FROM shortener_config').all()) {
    if (config.endpoint === VUOTLINK.endpoint && config.response_path === VUOTLINK.responsePath) continue;
    if (!config.endpoint && !config.token) continue;
    let name = 'Dịch vụ đã lưu', website = '';
    try {
      const url = new URL(config.endpoint);
      name = url.hostname;
      website = url.origin;
    } catch {}
    const id = randomUUID();
    insert.run(id, config.user_id, name, website, config.endpoint, config.response_path);
    select.run(id, config.user_id);
  }
}

function migrateWebSessions() {
  db.exec(`
    ALTER TABLE sessions ADD COLUMN created INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX sessions_expiry ON sessions(expires);
    UPDATE sessions SET expires = 0;
  `);
}

function migrateKeyDetails() {
  db.exec(`
    ALTER TABLE keys ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0 CHECK(suspended IN (0,1));
    CREATE TABLE key_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE REFERENCES keys(code) ON DELETE CASCADE
    );
    INSERT INTO key_metadata(code) SELECT code FROM keys ORDER BY rowid;
  `);
  const rename = db.prepare('UPDATE users SET brand=? WHERE id=?');
  for (const user of db.prepare('SELECT id,brand,username FROM users').all()) {
    const brand = normalizeBrand(user.brand) || (normalizeBrand(user.username) !== user.username ? APP_BRAND : '');
    if (brand !== user.brand) rename.run(brand,user.id);
  }
}

export function transaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

if (db.prepare('PRAGMA user_version').get().user_version === 0) {
  const legacy = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'seller'").get());
  if (legacy) {
    const backupPath = join(directory, 'seller.before-admin-' + randomUUID() + '.sqlite');
    db.exec("VACUUM INTO '" + backupPath.replaceAll("'", "''") + "'");
  }
  transaction(() => {
    if (db.prepare('PRAGMA user_version').get().user_version !== 0) return;
    if (legacy) {
      db.exec('ALTER TABLE keys RENAME TO legacy_keys; ALTER TABLE sessions RENAME TO legacy_sessions; DROP INDEX IF EXISTS keys_created;');
    }
    db.exec(schema);
    if (legacy) {
      const owner = db.prepare('SELECT id FROM seller').get();
      if (owner) {
        db.exec(`
          INSERT INTO users(id, username, salt, password_hash, created, role, brand, logo, color, share_id, sharing, hours)
          SELECT id, username, salt, password_hash, created, 'admin', brand, logo, color, share_id, sharing, hours FROM seller;
          INSERT INTO keys(code, user_id, source, hours, created, activated, expires, device, revoked)
          SELECT code, ${Number(owner.id)}, source, hours, created, activated, expires, device, revoked FROM legacy_keys;
          INSERT INTO sessions(id, user_id, expires)
          SELECT id, ${Number(owner.id)}, expires FROM legacy_sessions;
        `);
      } else if (db.prepare('SELECT count(*) AS n FROM legacy_keys').get().n) {
        throw Error('Existing keys have no seller owner. Migration stopped.');
      }
      db.exec('DROP TABLE legacy_sessions; DROP TABLE legacy_keys; DROP TABLE seller;');
    }
    db.exec(activitySchema);
    migrateShortenerServices();
    migrateWebSessions();
    migrateKeyDetails();
    db.exec('PRAGMA user_version = 6');
  });
}
const version = db.prepare('PRAGMA user_version').get().user_version;
if (version >= 1 && version <= 3) {
  const prefix = version <= 2 ? 'seller.before-statistics-' : 'seller.before-shortener-services-';
  const backupPath = join(directory, prefix + randomUUID() + '.sqlite');
  db.exec("VACUUM INTO '" + backupPath.replaceAll("'", "''") + "'");
  transaction(() => {
    if (db.prepare('PRAGMA user_version').get().user_version === 6) return;
    if (version === 1) db.exec('ALTER TABLE users ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1));');
    if (version <= 2) db.exec(activitySchema);
    migrateShortenerServices();
    migrateWebSessions();
    migrateKeyDetails();
    db.exec('PRAGMA user_version = 6;');
  });
}

if (db.prepare('PRAGMA user_version').get().user_version === 4) {
  const backupPath = join(directory, 'seller.before-web-sessions-' + randomUUID() + '.sqlite');
  db.exec("VACUUM INTO '" + backupPath.replaceAll("'", "''") + "'");
  transaction(() => {
    if (db.prepare('PRAGMA user_version').get().user_version !== 4) return;
    migrateWebSessions();
    migrateKeyDetails();
    db.exec('PRAGMA user_version = 6;');
  });
}

if (db.prepare('PRAGMA user_version').get().user_version === 5) {
  const backupPath = join(directory, 'seller.before-key-details-' + randomUUID() + '.sqlite');
  db.exec("VACUUM INTO '" + backupPath.replaceAll("'", "''") + "'");
  transaction(() => {
    if (db.prepare('PRAGMA user_version').get().user_version !== 5) return;
    migrateKeyDetails();
    db.exec('PRAGMA user_version = 6;');
  });
}

export const passwordHash = (password, salt) => scryptSync(password, salt, 64).toString('hex');
export function createUser(username, password, role = 'seller') {
  const salt = randomBytes(16).toString('hex');
  return db.prepare('INSERT INTO users(username, salt, password_hash, created, role, share_id) VALUES (?,?,?,?,?,?)')
    .run(username, salt, passwordHash(password, salt), Math.floor(Date.now() / 1000), role, randomUUID()).lastInsertRowid;
}
