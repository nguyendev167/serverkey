import { createHash, randomBytes, randomInt } from 'node:crypto';
import { db, transaction } from './store.mjs';
import { keyLookupCandidates, MAX_KEY_LENGTH } from './public/key-format.mjs';

export const SHAREMAP_BODY_LIMIT = 115000;
const STALE_MS = 5000;
const LEASE_MS = 15000;
const SESSION_SECONDS = 3600;
const hash = value => createHash('sha256').update(value).digest('hex');
const seconds = () => Math.floor(Date.now() / 1000);
const check = (condition, message, status = 400) => {
  if (!condition) throw Object.assign(new Error(message), { status });
};

// Additive, namespaced schema; existing key records and migrations stay intact.
db.exec(`CREATE TABLE IF NOT EXISTS sharemap_sessions (
  code TEXT PRIMARY KEY, key_code TEXT NOT NULL UNIQUE REFERENCES keys(code),
  device_hash TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
  sequence INTEGER NOT NULL DEFAULT -1, updated INTEGER, frame TEXT
);
CREATE INDEX IF NOT EXISTS sharemap_expiry ON sharemap_sessions(expires);
CREATE TABLE IF NOT EXISTS sharemap_codes (code TEXT PRIMARY KEY, reserved_until INTEGER NOT NULL);
INSERT OR IGNORE INTO sharemap_codes SELECT code, expires FROM sharemap_sessions;`);
const statements = new Map();
function statement(sql) {
  if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
  return statements.get(sql);
}

function code(value) {
  check(typeof value === 'string' && /^(?!0000)\d{4}$/.test(value), 'Mã chia sẻ cần 4 chữ số, từ 0001 đến 9999.');
  return value;
}
function label(value, max = 48) {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value), 'Tên hiển thị không hợp lệ.');
  return value.trim();
}
function authorizedKey(data) {
  check(typeof data.key === 'string' && data.key.length <= MAX_KEY_LENGTH, 'Key không hợp lệ.');
  check(typeof data.device === 'string' && /^[\w-]{16,64}$/.test(data.device), 'Mã thiết bị không hợp lệ.');
  let key;
  for (const candidate of keyLookupCandidates(data.key)) {
    key = statement('SELECT k.*, u.enabled FROM keys k JOIN users u ON u.id = k.user_id WHERE k.code = ?').get(candidate);
    if (key) break;
  }
  check(key && key.enabled && !key.revoked && !key.suspended && key.activated !== null && key.expires > seconds(), 'Cần key đã kích hoạt và còn hiệu lực.', 403);
  check(key.device === hash(data.device), 'Key chưa gắn với thiết bị này.', 403);
  return key;
}
function session(shareCode) {
  const row = statement(`SELECT s.*, k.expires AS key_expires, k.device AS key_device,
    k.revoked, k.suspended, u.enabled FROM sharemap_sessions s
    JOIN keys k ON k.code = s.key_code JOIN users u ON u.id = k.user_id
    WHERE s.code = ?`).get(code(shareCode));
  check(row && row.enabled && !row.revoked && !row.suspended && row.key_device === row.device_hash &&
    row.expires > seconds() && row.key_expires > seconds(), 'Mã chia sẻ không còn hoạt động.', 404);
  if (Date.now() - (row.updated ?? row.created * 1000) > LEASE_MS) {
    statement('DELETE FROM sharemap_sessions WHERE code=?').run(row.code);
    check(false, 'Phiên đã kết thúc do thiết bị ngừng gửi dữ liệu.', 404);
  }
  return row;
}
function publisher(req, shareCode) {
  const bearer = req.headers.authorization;
  check(typeof bearer === 'string' && /^Bearer [a-f0-9]{64}$/.test(bearer), 'Thiếu token gửi dữ liệu.', 401);
  const tokenHash = hash(bearer.slice(7));
  check(statement('SELECT 1 FROM sharemap_sessions WHERE code = ? AND token_hash = ?').get(code(shareCode), tokenHash), 'Token gửi dữ liệu không hợp lệ.', 401);
  return session(shareCode);
}
function frame(data) {
  check(Number.isSafeInteger(data.sequence) && data.sequence >= 0, 'sequence phải là số nguyên không âm.');
  check(Array.isArray(data.entities) && data.entities.length <= 256, 'entities cần là danh sách tối đa 256 phần tử.');
  const ids = new Set();
  const entities = data.entities.map(item => {
    check(item && typeof item === 'object' && !Array.isArray(item), 'Điểm không hợp lệ.');
    check(typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(item.id) && !ids.has(item.id), 'ID điểm không hợp lệ hoặc bị trùng.');
    ids.add(item.id);
    check(['ally', 'opponent', 'neutral', 'self'].includes(item.team), 'Nhóm điểm không hợp lệ.');
    check(Number.isFinite(item.x) && item.x >= 0 && item.x <= 1 && Number.isFinite(item.y) && item.y >= 0 && item.y <= 1, 'Tọa độ x/y phải nằm trong [0, 1].');
    check(item.health === undefined || (Number.isFinite(item.health) && item.health >= 0 && item.health <= 1), 'health phải nằm trong [0, 1].');
    check(item.kind === undefined || ['hero', 'monster', 'tower'].includes(item.kind), 'Loại điểm không hợp lệ.');
    return { id: item.id, name: label(item.name ?? item.id, 32), team: item.team, kind: item.kind ?? 'hero',
      x: item.x, y: item.y, ...(item.health === undefined ? {} : { health: item.health }) };
  });
  return { sequence: data.sequence, entities };
}

export function sharemapApi(req, url, data) {
  const route = req.method + ' ' + url.pathname;
  if (route === 'POST /api/sharemap/sessions') {
    const key = authorizedKey(data);
    const title = label(data.title ?? 'Bản đồ chia sẻ', 64);
    const token = randomBytes(32).toString('hex');
    let shareCode;
    const time = seconds(), expires = key.expires;
    transaction(() => {
      statement('DELETE FROM sharemap_codes WHERE reserved_until <= ?').run(time);
      statement('DELETE FROM sharemap_sessions WHERE expires <= ? OR key_code = ?').run(time, key.code);
      check(statement('SELECT count(*) AS n FROM sharemap_sessions').get().n < 1000, 'Máy chủ đã đủ phiên chia sẻ. Thử lại sau.', 503);
      for (let attempt = 0; attempt < 100; attempt++) {
        const candidate = data.shareCode === undefined ? String(randomInt(1, 10000)).padStart(4, '0') : code(data.shareCode);
        if (!statement('SELECT 1 FROM sharemap_codes WHERE code=? UNION ALL SELECT 1 FROM sharemap_sessions WHERE code=?').get(candidate, candidate)) { shareCode = candidate; break; }
        check(data.shareCode === undefined, 'Mã chia sẻ đang được dùng.', 409);
      }
      check(shareCode, 'Không cấp được mã chia sẻ. Thử lại.', 503);
      statement('INSERT INTO sharemap_codes VALUES(?,?)').run(shareCode, time + SESSION_SECONDS);
      statement('INSERT INTO sharemap_sessions(code,key_code,device_hash,token_hash,title,created,expires) VALUES(?,?,?,?,?,?,?)')
        .run(shareCode, key.code, key.device, hash(token), title, time, expires);
    });
    return { code: shareCode, publishToken: token, expires, serverTime: Date.now(),
      viewerPath: '/sharemap/?code=' + shareCode, publishIntervalMs: 200, staleAfterMs: STALE_MS, leaseMs: LEASE_MS };
  }
  if (route === 'GET /api/sharemap/state') {
    const row = session(url.searchParams.get('code'));
    const serverTime = Date.now();
    return { code: row.code, title: row.title, expires: row.expires, serverTime,
      updatedAt: row.updated, staleAfterMs: STALE_MS,
      status: row.updated === null ? 'waiting' : serverTime - row.updated > STALE_MS ? 'stale' : 'live',
      frame: row.frame === null ? null : JSON.parse(row.frame) };
  }
  if (route === 'POST /api/sharemap/publish') {
    const row = publisher(req, data.code);
    const value = frame(data);
    check(value.sequence > row.sequence, 'sequence phải tăng; khung cũ đã bị bỏ qua.', 409);
    const time = Date.now();
    check(row.updated === null || time - row.updated >= 100, 'Gửi tối đa 10 khung mỗi giây.', 429);
    statement('UPDATE sharemap_sessions SET sequence = ?, updated = ?, frame = ? WHERE code = ?')
      .run(value.sequence, time, JSON.stringify({ ...value, ...(data.nativeData ? { nativeData: data.nativeData } : {}) }), row.code);
    return { accepted: true, sequence: value.sequence, serverTime: time };
  }
  if (route === 'POST /api/sharemap/close') {
    const row = publisher(req, data.code);
    statement('DELETE FROM sharemap_sessions WHERE code = ?').run(row.code);
    return { closed: true };
  }
  check(false, 'Không tìm thấy API sharemap.', 404);
}

// Used only by the native wire adapter after its token check.
export function sharemapSequence(req, shareCode) {
  return publisher(req, shareCode).sequence + 1;
}
