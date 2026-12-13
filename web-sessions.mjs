import { createHash, randomBytes } from 'node:crypto';
import { db, transaction } from './store.mjs';

export const WEB_IDLE_SECONDS = 15 * 60;
export const WEB_MAX_SECONDS = 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
const digest = value => createHash('sha256').update(value).digest('hex');

function sessionToken(req) {
  const entries = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith('kc_session='));
  return entries.length === 1 && /^kc_session=[0-9a-f]{64}$/.test(entries[0]) ? entries[0].slice(11) : null;
}
function cookie(res, token, age, secure) {
  res.setHeader('Set-Cookie', `kc_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`);
}
function expiryHeaders(res, expires, time) {
  res.setHeader('X-Session-Expires', String(expires));
  res.setHeader('X-Session-TTL', String(Math.max(0, expires - time)));
}
export function clearWebSession(req, res, secure) {
  const token = sessionToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(digest(token));
  cookie(res, '', 0, secure);
  res.removeHeader('X-Session-Expires');
  res.removeHeader('X-Session-TTL');
}
export function createWebSession(req, res, userId, secure) {
  const time = now(), token = randomBytes(32).toString('hex'), previous = sessionToken(req);
  const expires = time + WEB_IDLE_SECONDS;
  const rotate = () => {
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(time);
    if (previous) db.prepare('DELETE FROM sessions WHERE id = ?').run(digest(previous));
    db.prepare('INSERT INTO sessions(id,user_id,created,last_seen,expires) VALUES (?,?,?,?,?)').run(digest(token), userId, time, time, expires);
  };
  if (db.isTransaction) rotate();
  else transaction(rotate);
  cookie(res, token, WEB_IDLE_SECONDS, secure);
  expiryHeaders(res, expires, time);
}
export function readWebSession(req, res, secure, touch = true) {
  const token = sessionToken(req);
  if (!token) return null;
  const time = now(), id = digest(token);
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(time);
  const row = db.prepare('SELECT u.*,s.created AS session_created,s.last_seen AS session_seen,s.expires AS session_expires FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.id=? AND u.enabled=1').get(id);
  if (!row || row.session_created <= 0 || row.session_seen <= 0 || row.session_seen > time || row.session_created > time || row.session_created + WEB_MAX_SECONDS <= time || row.session_seen + WEB_IDLE_SECONDS <= time) {
    clearWebSession(req, res, secure);
    return null;
  }
  const deadline = row.session_created + WEB_MAX_SECONDS;
  const expires = Math.min(row.session_expires, row.session_seen + WEB_IDLE_SECONDS, deadline);
  const next = touch ? Math.min(time + WEB_IDLE_SECONDS, deadline) : expires;
  if (touch) {
    db.prepare('UPDATE sessions SET last_seen=?,expires=? WHERE id=?').run(time, next, id);
    cookie(res, token, next - time, secure);
  }
  expiryHeaders(res, next, time);
  const { session_created, session_seen, session_expires, ...user } = row;
  return user;
}
export function revokeUserWebSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}
