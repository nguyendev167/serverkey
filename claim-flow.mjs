import { randomBytes, createHash } from 'node:crypto';
import { db, transaction } from './store.mjs';
import { insertKeys } from './keys.mjs';
import { recordActivity } from './statistics.mjs';
import { createShortLink } from './shortener.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const now = () => Math.floor(Date.now() / 1000);
const FLOW_LIFETIME = 15 * 60;
const configurationKey = (config, hours) => digest(JSON.stringify([config.service_id,config.endpoint,config.response_path,config.token,hours]));

export function flowUser(ticket, visitor) {
  if (typeof ticket !== 'string' || !/^[0-9a-f]{64}$/.test(ticket) || !visitor) return null;
  const row = db.prepare('SELECT u.*, f.hours AS selected_hours FROM users u JOIN claim_flows f ON f.user_id = u.id WHERE f.id = ? AND f.visitor = ? AND f.expires > ? AND f.created > ? AND u.enabled = 1 AND u.sharing = 1')
    .get(digest(ticket), digest(visitor), now(), now() - FLOW_LIFETIME);
  if (!row) return null;
  const { selected_hours, ...user } = row;
  return { ...user, hours:selected_hours };
}

export function pendingClaim(user, visitor) {
  if (!visitor || !user.enabled || !user.sharing) return null;
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id = ?').get(user.id);
  if (!config?.endpoint || !config.token) return null;
  const flow = db.prepare('SELECT short_url AS url, min(expires, created + ?) AS expires FROM claim_flows WHERE user_id = ? AND visitor = ? AND code IS NULL AND short_url IS NOT NULL AND expires > ? AND created > ? AND config_key = ?')
    .get(FLOW_LIFETIME, user.id, digest(visitor), now(), now() - FLOW_LIFETIME, configurationKey(config, user.hours));
  return flow ? { url:flow.url, expires:flow.expires } : null;
}

export async function startClaim(user, visitor, origin, shorten = createShortLink) {
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id = ?').get(user.id);
  if (!config?.endpoint || !config.token) throw failure('Seller chưa cấu hình dịch vụ vượt link.', 409);
  const binding = digest(visitor);
  db.prepare('DELETE FROM claim_flows WHERE expires <= ? OR created <= ?').run(now(), now() - FLOW_LIFETIME);
  const configKey = configurationKey(config, user.hours);
  const existing = db.prepare('SELECT id,short_url,config_key,min(expires, created + ?) AS expires FROM claim_flows WHERE user_id = ? AND visitor = ? AND code IS NULL').get(FLOW_LIFETIME, user.id, binding);
  if (existing?.config_key === configKey) {
    if (existing.short_url) return { url:existing.short_url, expires:existing.expires };
    throw failure('Đang tạo link. Vui lòng chờ rồi thử lại.', 409);
  }
  const ticket = randomBytes(32).toString('hex'), id = digest(ticket), created = now(), expires = created + FLOW_LIFETIME;
  transaction(() => {
    if (existing) db.prepare('DELETE FROM claim_flows WHERE id=? AND code IS NULL').run(existing.id);
    db.prepare('INSERT INTO claim_flows(id,user_id,visitor,created,expires,hours,config_key) VALUES (?,?,?,?,?,?,?)').run(id, user.id, binding, created, expires, user.hours, configKey);
    recordActivity(user.id, 'started');
  });
  const destination = new URL('/get.php', origin);
  destination.searchParams.set('s', user.username);
  destination.searchParams.set('ticket', ticket);
  try {
    const url = await shorten(config, destination.href);
    const updated = db.prepare('UPDATE claim_flows SET short_url = ? WHERE id = ? AND expires > ? AND created > ?').run(url, id, now(), now() - FLOW_LIFETIME);
    if (!updated.changes) throw failure('Yêu cầu tạo link đã hết hiệu lực. Vui lòng bắt đầu lại.', 410);
    return { url, expires };
  } catch (error) {
    transaction(() => {
      db.prepare('DELETE FROM claim_flows WHERE id = ? AND code IS NULL').run(id);
      recordActivity(user.id, 'errors');
    });
    throw error;
  }
}

export function finishClaim(ticket, visitor) {
  return transaction(() => {
    const user = flowUser(ticket, visitor);
    if (!user) throw failure('Vui lòng vượt link trước. Link có thể đã hết hạn hoặc đang mở trong trình duyệt khác.', 403);
    const flow = db.prepare('SELECT * FROM claim_flows WHERE id = ?').get(digest(ticket));
    if (!flow.short_url) throw failure('Link vượt chưa sẵn sàng.', 409);
    if (flow.code) return { code:flow.code };
    const code = insertKeys(user, 1, flow.hours, 'link')[0];
    db.prepare('UPDATE claim_flows SET code = ? WHERE id = ?').run(code, flow.id);
    recordActivity(user.id, 'returned');
    recordActivity(user.id, 'converted', 1, flow.created);
    return { code };
  });
}
