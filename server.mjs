import http from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, transaction, passwordHash, createUser } from './store.mjs';
import { MAX_KEY_LENGTH, keyLookupCandidates } from './public/key-format.mjs';
import { insertKeys, keyStatusSQL as statusSQL, keyDetails, updateKeyDetails } from './keys.mjs';
import { normalizeBrand } from './public/branding.mjs';
import { recordActivity, statistics, statisticsCsv } from './statistics.mjs';
import { shortenerSettings, saveShortener, createShortLink, addShortenerService } from './shortener.mjs';
import { flowUser, pendingClaim, startClaim, finishClaim } from './claim-flow.mjs';
import { sharemapApi, SHAREMAP_BODY_LIMIT } from './sharemap.mjs';
import { nativeSharemapApi } from './sharemap-protocol.mjs';
import { readWebSession, createWebSession, clearWebSession, revokeUserWebSessions } from './web-sessions.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const listenHost = process.env.HOST || '127.0.0.1';
const publicUrl = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN) : null;
if (publicUrl && (
  !['http:', 'https:'].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password ||
  publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash
)) throw Error('APP_ORIGIN must be an HTTP(S) origin without credentials, path, query or fragment.');
const cookieSecurity = publicUrl?.protocol === 'https:' ? '; Secure' : '';
const run = (sql, ...args) => db.prepare(sql).run(...args);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const digest = value => createHash('sha256').update(value).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
const durations = [1, 6, 12, 24, 72, 168, 720, 744];
const authenticate = (password, seller) => timingSafeEqual(Buffer.from(passwordHash(password, seller.salt), 'hex'), Buffer.from(seller.password_hash, 'hex'));

function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function string(value, max) {
  check(typeof value === 'string' && value.length <= max, 'Giá trị nhập không hợp lệ.');
  return value;
}
function password(value) {
  check(string(value, 256).length >= 8, 'Mật khẩu cần ít nhất 8 ký tự.');
  return value;
}
function visitorId(req, res, create = false) {
  const existing = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => /^kc_visitor=[0-9a-f]{64}$/.test(value));
  if (existing) return existing.slice('kc_visitor='.length);
  if (!create) return '';
  const token = randomBytes(32).toString('hex');
  res.appendHeader('Set-Cookie', 'kc_visitor=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400' + cookieSecurity);
  return token;
}
function sellerView(row) {
  const { id, username, role, enabled, created, brand, logo, color, sharing, hours } = row;
  return { id, username, role, enabled: Boolean(enabled), created, brand:normalizeBrand(brand), logo, color, sharing: Boolean(sharing), hours,
    sharePath: sharing ? '/get.php?s=' + encodeURIComponent(username) : '' };
}
function stats(userId) {
  const filter = userId === undefined ? '' : ' WHERE user_id = ?';
  const values = userId === undefined ? [] : [userId];
  const rows = db.prepare('SELECT ' + statusSQL + ' AS status, count(*) AS n FROM keys' + filter + ' GROUP BY 1').all(...values);
  const counts = { total: 0, active: 0, new: 0, expired: 0, revoked: 0, suspended: 0 };
  for (const row of rows) { counts.total += row.n; counts[row.status] = row.n; }
  counts.claims = get("SELECT count(*) AS n FROM keys" + filter + (filter ? ' AND ' : ' WHERE ') + "source = 'link' AND created >= ?", ...values, now() - 7 * 86400).n;
  return counts;
}
function lookupSharedUser(params, data = {}) {
  const username = params.has('s') ? params.get('s') : data.s;
  const row = username !== undefined && username !== null
    ? get('SELECT * FROM users WHERE username = ?', string(username, 48))
    : get('SELECT * FROM users WHERE share_id = ?', string(params.get('id') || data.id || '', 64));
  return row?.sharing && row.enabled ? row : null;
}
function listKeys(userId, params) {
  const where = ['user_id = ?'], values = [userId];
  const query = (params.get('q') || '').trim().toUpperCase();
  if (query) { where.push('instr(upper(code), ?) > 0'); values.push(query); }
  if (params.get('source')) { where.push('source = ?'); values.push(params.get('source')); }
  if (params.get('status')) { where.push(statusSQL + ' = ?'); values.push(params.get('status')); }
  const filter = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = get('SELECT count(*) AS n FROM keys' + filter, ...values).n;
  const pages = Math.max(1, Math.ceil(total / 20));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(params.get('page'))) || 1));
  const rows = db.prepare('SELECT (SELECT id FROM key_metadata WHERE key_metadata.code=keys.code) AS id, code, source, hours, created, activated, expires, (device IS NOT NULL) AS bound, ' + statusSQL + ' AS status FROM keys' + filter + ' ORDER BY created DESC, rowid DESC LIMIT 20 OFFSET ?').all(...values, (page - 1) * 20);
  return { rows, total, page, pages };
}
function userId(value) {
  const id = Number(value);
  check(Number.isSafeInteger(id) && id > 0, 'Tài khoản không hợp lệ.');
  return id;
}
function findUser(value) {
  const user = get('SELECT * FROM users WHERE id = ?', userId(value));
  check(user, 'Không tìm thấy tài khoản.', 404);
  return user;
}
function selectedUser(actor, params) {
  if (!params.has('user')) return actor;
  check(actor.role === 'admin', 'Chỉ quản trị viên mới có quyền truy cập tài khoản khác.', 403);
  return findUser(params.get('user'));
}
function validLogo(value) {
  const logo = string(value, 1400000).trim();
  if (!logo) return logo;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(logo)) {
    const [prefix, encoded] = logo.split(',');
    check(typeof encoded === 'string' && /^[A-Za-z0-9+/]+=*$/.test(encoded), 'Ảnh không hợp lệ.');
    const bytes = Buffer.from(encoded, 'base64');
    const mime = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex')) ? 'png'
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'jpeg'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : '';
    check(bytes.length <= 1024 * 1024 && mime && prefix === 'data:image/' + mime + ';base64', 'Chọn ảnh PNG, JPEG hoặc WebP tối đa 1 MB.');
    return logo;
  }
  check(logo.length <= 2048 && URL.canParse(logo) && ['http:', 'https:'].includes(new URL(logo).protocol), 'URL ảnh không hợp lệ.');
  return logo;
}

async function readBody(req, limit = 1450000) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Định dạng yêu cầu không hợp lệ.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= limit, 'Dữ liệu quá lớn.', 413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); } catch { check(false, 'JSON không hợp lệ.'); }
  check(value && typeof value === 'object' && !Array.isArray(value), 'Dữ liệu không hợp lệ.');
  return value;
}

async function api(req, res, url, data) {
  const route = req.method + ' ' + url.pathname;
  const secure = Boolean(cookieSecurity);
  const row = readWebSession(req, res, secure, route !== 'GET /api/session' && route !== 'POST /api/logout');
  if (route === 'GET /api/session') return { authenticated:Boolean(row) };
  if (route === 'POST /api/logout') { clearWebSession(req, res, secure); return {}; }
  if (route === 'GET /api/state') return { seller: row ? sellerView(row) : null, stats: row ? stats(row.id) : null };
  if (route === 'POST /api/setup') check(false, 'Chỉ quản trị viên mới có thể thêm tài khoản.', 403);
  if (route === 'POST /api/login') {
    const user = get('SELECT * FROM users WHERE username = ?', string(data.username, 48).trim());
    const submitted = string(data.password, 256);
    check(user && user.enabled && authenticate(submitted, user), 'Sai thông tin đăng nhập hoặc tài khoản đã bị khóa.', 401);
    if (data.admin === true) check(user.role === 'admin', 'Tài khoản này không có quyền quản trị.', 403);
    createWebSession(req, res, user.id, secure);
    return {};
  }
  if (route === 'POST /api/claim') return finishClaim(data.ticket, visitorId(req, res));
  if (route === 'GET /api/share' || route === 'POST /api/start') {
    const ticket = url.searchParams.get('ticket');
    const shared = ticket ? flowUser(ticket, visitorId(req, res)) : lookupSharedUser(url.searchParams, data);
    check(shared, 'Link nhận key chưa bật hoặc đã hết hiệu lực.', 404);
    if (req.method === 'GET') return { brand: normalizeBrand(shared.brand || shared.username), logo: shared.logo, hours: shared.hours, ready:shortenerSettings(shared.id).ready, pending:pendingClaim(shared, visitorId(req, res)) };
    const origin = publicUrl?.origin || url.origin;
    return startClaim(shared, visitorId(req, res, true), origin);
  }
  if (route === 'POST /api/reset' || route === 'POST /api/activate') {
    const submitted = string(data.code, MAX_KEY_LENGTH);
    let key;
    for (const candidate of keyLookupCandidates(submitted)) {
      key = get('SELECT *, ' + statusSQL + ' AS status FROM keys WHERE code = ?', candidate);
      if (key) break;
    }
    check(key && !['revoked', 'expired'].includes(key.status), 'Key không tồn tại, đã hết hạn hoặc đã bị thu hồi.', 404);
    check(key.status !== 'suspended', 'Key đang tạm ngưng.', 403);
    check(get('SELECT 1 FROM users WHERE id = ? AND enabled = 1', key.user_id), 'Tài khoản cấp key đang bị khóa.', 403);
    const code = key.code;
    if (route === 'POST /api/reset') {
      run('UPDATE keys SET device = NULL WHERE code = ?', code);
      return { changed: Boolean(key.device), expires: key.expires };
    }
    const device = string(data.device, 64);
    check(/^[\w-]{16,64}$/.test(device), 'Mã thiết bị không hợp lệ.');
    const binding = digest(device);
    check(!key.device || key.device === binding, 'Key đang gắn với thiết bị khác.', 409);
    const start = key.activated ?? now(), end = key.expires ?? start + key.hours * 3600;
    transaction(() => {
      run('UPDATE keys SET device = ?, activated = ?, expires = ? WHERE code = ?', binding, start, end, code);
      recordActivity(key.user_id, 'checks');
    });
    return { expires: end };
  }
  check(row, 'Vui lòng đăng nhập lại.', 401);
  if (url.pathname.startsWith('/api/admin/')) {
    check(row.role === 'admin', 'Chỉ quản trị viên mới có quyền thực hiện thao tác này.', 403);
    if (route === 'GET /api/admin/summary') {
      return { stats: stats(), accounts: get("SELECT count(*) AS total, count(CASE WHEN role = 'seller' THEN 1 END) AS sellers, count(CASE WHEN enabled = 0 THEN 1 END) AS locked FROM users") };
    }
    if (route === 'GET /api/admin/users') {
      const query = string(url.searchParams.get('q') || '', 100).trim().toLowerCase();
      const total = get('SELECT count(*) AS n FROM users WHERE instr(lower(username), ?) > 0', query).n;
      const pages = Math.max(1, Math.ceil(total / 20));
      const page = Math.max(1, Math.min(pages, Math.floor(Number(url.searchParams.get('page'))) || 1));
      const users = db.prepare(`SELECT u.id, u.username, u.role, u.enabled, u.created,
        coalesce(k.total, 0) AS total, coalesce(k.active, 0) AS active,
        coalesce(k.new, 0) AS new, coalesce(k.expired, 0) AS expired, coalesce(k.revoked, 0) AS revoked
        FROM users u LEFT JOIN (
          SELECT user_id, count(*) AS total, sum(status = 'active') AS active,
          sum(status = 'new') AS new, sum(status = 'expired') AS expired, sum(status = 'revoked') AS revoked
          FROM (SELECT user_id, ${statusSQL} AS status FROM keys) GROUP BY user_id
        ) k ON k.user_id = u.id WHERE instr(lower(u.username), ?) > 0
        ORDER BY u.created DESC, u.id DESC LIMIT 20 OFFSET ?`).all(query, (page - 1) * 20);
      return { users, total, page, pages };
    }
    if (route === 'GET /api/admin/user') {
      const user = findUser(url.searchParams.get('id'));
      return { user: sellerView(user), stats: stats(user.id) };
    }
    if (route === 'POST /api/admin/users') {
      const username = string(data.username, 48).trim();
      check(username.length >= 2, 'Tên đăng nhập cần ít nhất 2 ký tự.');
      const pass = password(data.password);
      return transaction(() => {
        check(!get('SELECT 1 FROM users WHERE username = ?', username), 'Tên đăng nhập đã tồn tại.', 409);
        const id = createUser(username, pass);
        return { id, username };
      });
    }
    if (route === 'POST /api/admin/update') {
      const user = findUser(data.id);
      const username = string(data.username, 48).trim();
      const brand = normalizeBrand(string(data.brand, 64).trim());
      const logo = validLogo(data.logo);
      const color = string(data.color, 7);
      check(username.length >= 2 && /^#[0-9a-f]{6}$/i.test(color), 'Tên đăng nhập hoặc màu menu không hợp lệ.');
      check(typeof data.enabled === 'boolean' && typeof data.sharing === 'boolean', 'Trạng thái không hợp lệ.');
      check(Number.isInteger(data.hours) && data.hours >= 1 && data.hours <= 8760, 'Thời hạn phải từ 1 đến 8760 giờ.');
      check(user.role !== 'admin' || data.enabled, 'Tài khoản admin cần được giữ hoạt động.');
      const newPassword = data.password ? password(data.password) : '';
      transaction(() => {
        check(!get('SELECT 1 FROM users WHERE username = ? AND id != ?', username, user.id), 'Tên đăng nhập đã tồn tại.', 409);
        run('UPDATE users SET username = ?, brand = ?, logo = ?, color = ?, enabled = ?, sharing = ?, hours = ? WHERE id = ?', username, brand, logo, color, Number(data.enabled), Number(data.sharing), data.hours, user.id);
        if (newPassword) {
          const salt = randomBytes(16).toString('hex');
          run('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?', salt, passwordHash(newPassword, salt), user.id);
        }
        if (newPassword || !data.enabled) {
          revokeUserWebSessions(user.id);
          if (user.id === row.id) createWebSession(req, res, row.id, secure);
        }
      });
      return {};
    }
    check(false, 'Không tìm thấy chức năng.', 404);
  }
  const owner = selectedUser(row, url.searchParams);
  if (route === 'GET /api/key') return { key:keyDetails(owner.id,url.searchParams.get('id')),owner:{id:owner.id,username:owner.username,brand:normalizeBrand(owner.brand)||normalizeBrand(owner.username)} };
  if (route === 'POST /api/key/update') return { key:updateKeyDetails(owner.id,data) };
  if (route === 'GET /api/statistics' || route === 'GET /api/statistics.csv') {
    const days = Number(url.searchParams.get('days') || 30);
    check([7,30,90].includes(days), 'Chọn khoảng thời gian 7, 30 hoặc 90 ngày.');
    const result = statistics(owner, days, stats(owner.id));
    return route.endsWith('.csv') ? statisticsCsv(result) : result;
  }
  if (route === 'GET /api/shortener') return shortenerSettings(owner.id);
  if (route === 'POST /api/shortener') {
    transaction(() => saveShortener(owner.id, data));
    return shortenerSettings(owner.id);
  }
  if (route === 'POST /api/shortener/services') return addShortenerService(owner.id,data);
  if (route === 'POST /api/shortener/test') {
    const config = get('SELECT * FROM shortener_config WHERE user_id = ?', owner.id);
    check(config?.endpoint && config.token, 'Lưu cấu hình URL API và token trước khi kiểm tra.');
    await createShortLink(config, new URL('/healthz', publicUrl?.origin || url.origin).href);
    return { connected:true };
  }
  if (route === 'GET /api/keys') return listKeys(owner.id, url.searchParams);
  if (route === 'POST /api/create') {
    check(Number.isInteger(data.quantity) && data.quantity >= 1 && data.quantity <= 200, 'Mỗi lần có thể tạo từ 1 đến 200 key.');
    check(durations.includes(data.hours), 'Thời hạn không hợp lệ.');
    return { codes: transaction(() => insertKeys(owner, data.quantity, data.hours, 'manual')) };
  } else if (route === 'POST /api/revoke' || route === 'POST /api/unbind') {
    check(Array.isArray(data.codes) && data.codes.length >= 1 && data.codes.length <= 200, 'Chọn ít nhất một key.');
    const codes = [...new Set(data.codes.map(code => string(code, MAX_KEY_LENGTH)))];
    transaction(() => {
      for (const code of codes) {
        const update = route === 'POST /api/revoke' ? 'revoked = 1, device = NULL' : 'device = NULL';
        check(run('UPDATE keys SET ' + update + ' WHERE code = ? AND user_id = ?', code, owner.id).changes, 'Không tìm thấy key.', 404);
      }
    });
  } else if (route === 'POST /api/sharing') {
    check(typeof data.enabled === 'boolean' && Number.isInteger(data.hours) && data.hours >= 1 && data.hours <= 8760, 'Thời hạn phải từ 1 đến 8760 giờ.');
    transaction(() => {
      if (data.shortener !== undefined) {
        check(data.shortener && typeof data.shortener === 'object' && !Array.isArray(data.shortener), 'Cấu hình API không hợp lệ.');
        saveShortener(owner.id, data.shortener);
      }
      run('UPDATE users SET sharing = ?, hours = ? WHERE id = ?', Number(data.enabled), data.hours, owner.id);
    });
  } else if (route === 'POST /api/brand') {
    const brand = normalizeBrand(string(data.brand, 64).trim()), color = string(data.color, 7);
    check(/^#[0-9a-f]{6}$/i.test(color), 'Màu không hợp lệ.');
    run('UPDATE users SET brand = ?, logo = ?, color = ? WHERE id = ?', brand, validLogo(data.logo), color, owner.id);
  } else if (route === 'POST /api/password') {
    check(authenticate(string(data.current, 256), row), 'Mật khẩu hiện tại chưa đúng.');
    const salt = randomBytes(16).toString('hex'), hash = passwordHash(password(data.password), salt);
    transaction(() => {
      run('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?', salt, hash, row.id);
      revokeUserWebSessions(row.id);
      createWebSession(req, res, row.id, secure);
    });
  } else check(false, 'Không tìm thấy chức năng.', 404);
  return {};
}

const assets = new Map([
  ['/app.js', 'text/javascript; charset=utf-8'], ['/key-format.mjs', 'text/javascript; charset=utf-8'],
  ['/branding.mjs', 'text/javascript; charset=utf-8'], ['/style.css', 'text/css; charset=utf-8'], ['/logo.gif', 'image/gif'],
  ['/sharemap/viewer.js', 'text/javascript; charset=utf-8'], ['/sharemap/style.css', 'text/css; charset=utf-8'],
  ['/sharemap/map.png', 'image/png'],
  ['/sharemap/js/app-v12.js', 'text/javascript; charset=utf-8'], ['/sharemap/css/style-v12.css', 'text/css; charset=utf-8']
]);
const staticCache = new Map();
const pages = new Set(['/', '/seller/', '/seller/index.php', '/seller/login.php', '/admin/', '/admin/index.php', '/admin/login.php', '/resetkey/', '/getkey/', '/get.php']);
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  try {
    const actualPort = server.address().port;
    const localHosts = ['localhost:' + actualPort, '127.0.0.1:' + actualPort];
    check(localHosts.includes(req.headers.host) || publicUrl?.host === req.headers.host, 'Máy chủ không hợp lệ.', 403);
    const origin = publicUrl?.host === req.headers.host ? publicUrl.origin : 'http://' + req.headers.host;
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { status: 'ok' });
    const nativeMap = url.pathname.startsWith('/sharemap/api/');
    if (url.pathname.startsWith('/api/') || nativeMap) {
      check(['GET','POST'].includes(req.method), 'Phương thức không hợp lệ.', 405);
      if (req.method === 'POST') check(req.headers.origin === origin || (nativeMap && req.headers.origin === undefined), 'Nguồn yêu cầu không hợp lệ.', 403);
      const isSharemap = nativeMap || url.pathname.startsWith('/api/sharemap/');
      const data = req.method === 'POST' ? await readBody(req, isSharemap ? SHAREMAP_BODY_LIMIT : undefined) : {};
      const result = nativeMap ? nativeSharemapApi(req, url, data)
        : isSharemap ? sharemapApi(req, url, data)
        : await api(req, res, url, data);
      if (url.pathname === '/api/statistics.csv' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="key-statistics.csv"' });
        return res.end(result);
      }
      return json(res, 200, result);
    }
    if (req.method === 'GET' && url.pathname === '/sharemap') {
      res.writeHead(308, { Location: '/sharemap/' + url.search });
      return res.end();
    }
    const mapPage = url.pathname === '/sharemap/';
    const sprite = /^\/sharemap\/(?:hero|monster|tower|minimap)\/[A-Za-z0-9_-]+\.png$/.test(url.pathname);
    check(req.method === 'GET' && (mapPage || pages.has(url.pathname) || assets.has(url.pathname) || sprite), 'Không tìm thấy trang.', 404);
    if (url.pathname === '/get.php' || url.pathname === '/getkey/') {
      const ticket = url.searchParams.get('ticket');
      const shared = ticket ? flowUser(ticket, visitorId(req, res)) : lookupSharedUser(url.searchParams);
      if (shared) recordActivity(shared.id, 'opened');
    }
    const file = mapPage ? 'sharemap/index.html' : assets.has(url.pathname) || sprite ? url.pathname.slice(1) : 'index.html';
    if (sprite && !staticCache.has(file)) check(existsSync(join(root, 'public', file)), 'Không tìm thấy asset.', 404);
    const cachedAsset = sprite || url.pathname === '/sharemap/map.png';
    if(cachedAsset && !staticCache.has(file)) staticCache.set(file, readFileSync(join(root, 'public', file)));
    const bytes = cachedAsset ? staticCache.get(file) : readFileSync(join(root, 'public', file));
    if(cachedAsset) res.setHeader('Cache-Control', 'public, max-age=3600');
    if(mapPage) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'");
    }
    res.writeHead(200, { 'Content-Type': sprite ? 'image/png' : assets.get(url.pathname) || 'text/html; charset=utf-8' });
    res.end(bytes);
  } catch (error) {
    if (!error.status) console.error(error);
    json(res, error.status || 500, { error: error.status ? error.message : 'Không thể hoàn tất thao tác.' });
  }
});
server.listen(port, listenHost, () => {
  console.log('Key Center: http://127.0.0.1:' + server.address().port);
  if (publicUrl) console.log('Public origin: ' + publicUrl.origin);
});
