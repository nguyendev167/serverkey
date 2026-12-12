import { randomBytes, createHash } from 'node:crypto';
import { db, transaction } from './store.mjs';
import { insertKeys } from './keys.mjs';
import { recordActivity } from './statistics.mjs';
import { createShortLink } from './shortener.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const now = () => Math.floor(Date.now() / 1000);
const FLOW_LIFETIME = 3600;

export function flowUser(ticket, visitor) {
  if (typeof ticket !== 'string' || !/^[0-9a-f]{64}$/.test(ticket) || !visitor) return null;
  const row = db.prepare('SELECT u.*, f.hours AS selected_hours FROM users u JOIN claim_flows f ON f.user_id = u.id WHERE f.id = ? AND f.visitor = ? AND f.expires > ? AND u.enabled = 1 AND u.sharing = 1')
    .get(digest(ticket), digest(visitor), now());
  if (!row) return null;
  const { selected_hours, ...user } = row;
  return { ...user, hours:selected_hours };
}

export async function startClaim(user, visitor, origin, shorten = createShortLink) {
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id = ?').get(user.id);
  if (!config?.endpoint || !config.token) throw failure('Seller chưa cấu hình dịch vụ vượt link.', 409);
  const binding = digest(visitor);
  db.prepare('DELETE FROM claim_flows WHERE expires <= ?').run(now());
  const configKey = digest(JSON.stringify([config.service_id,config.endpoint,config.response_path,config.token,user.hours]));
  const existing = db.prepare('SELECT id,short_url,config_key FROM claim_flows WHERE user_id = ? AND visitor = ? AND code IS NULL').get(user.id, binding);
  if (existing?.config_key === configKey) {
    if (existing.short_url) return { url:existing.short_url };
    throw failure('Đang tạo link. Vui lòng chờ rồi thử lại.', 409);
  }
  const ticket = randomBytes(32).toString('hex'), id = digest(ticket);
  transaction(() => {
    if (existing) db.prepare('DELETE FROM claim_flows WHERE id=? AND code IS NULL').run(existing.id);
    db.prepare('INSERT INTO claim_flows(id,user_id,visitor,created,expires,hours,config_key) VALUES (?,?,?,?,?,?,?)').run(id, user.id, binding, now(), now() + FLOW_LIFETIME, user.hours, configKey);
    recordActivity(user.id, 'started');
  });
  const destination = new URL('/get.php', origin);
  destination.searchParams.set('s', user.username);
  destination.searchParams.set('ticket', ticket);
  try {
    const url = await shorten(config, destination.href);
    const updated = db.prepare('UPDATE claim_flows SET short_url = ? WHERE id = ? AND expires > ?').run(url, id, now());
    if (!updated.changes) throw failure('Yêu cầu tạo link đã hết hiệu lực. Vui lòng bắt đầu lại.', 410);
    return { url };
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
