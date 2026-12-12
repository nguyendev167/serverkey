import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { db } from './store.mjs';
import { randomUUID } from 'node:crypto';
import { VUOTLINK } from './providers.mjs';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8],
  ['169.254.0.0',16], ['172.16.0.0',12], ['192.0.0.0',24], ['192.0.2.0',24],
  ['192.168.0.0',16], ['198.18.0.0',15], ['198.51.100.0',24], ['203.0.113.0',24],
  ['224.0.0.0',4], ['240.0.0.0',4]
]) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::',128],['::1',128],['fc00::',7],['fe80::',10],['ff00::',8],['2001:db8::',32]]) {
  blocked.addSubnet(address, prefix, 'ipv6');
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::',3,'ipv6');

function failure(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function serviceFor(userId, id) {
  if (id === VUOTLINK.id) return VUOTLINK;
  const service = db.prepare('SELECT id,name,website,endpoint,response_path AS responsePath FROM shortener_services WHERE id=? AND user_id=?').get(id,userId);
  if (!service) throw failure('Không tìm thấy dịch vụ đã chọn.',404);
  return service;
}

function validateEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint.replaceAll('{token}','example').replaceAll('{url}','https%3A%2F%2Fexample.com')); }
  catch { throw failure('URL API không hợp lệ.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      !endpoint.includes('{token}') || !endpoint.includes('{url}')) {
    throw failure('URL API cần dùng HTTPS và chứa hai biến {token}, {url}.');
  }
}

export function shortenerSettings(userId) {
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id=?').get(userId);
  const custom = db.prepare('SELECT id,name,website FROM shortener_services WHERE user_id=? ORDER BY name,id').all(userId);
  const selectedService = config?.service_id || VUOTLINK.id;
  const service = serviceFor(userId,selectedService);
  return {
    selectedService,
    services:[{id:VUOTLINK.id,name:VUOTLINK.name,website:VUOTLINK.website},...custom],
    endpoint:config?.endpoint ?? service.endpoint,
    responsePath:config?.response_path ?? service.responsePath,
    hasToken:Boolean(config?.token),
    ready:Boolean(config?.endpoint && config?.token)
  };
}

export function addShortenerService(userId, data) {
  if (typeof data.name !== 'string' || data.name.trim().length < 2 || data.name.length > 64 ||
      typeof data.website !== 'string' || data.website.length > 2048 ||
      (data.endpoint !== undefined && (typeof data.endpoint !== 'string' || data.endpoint.length > 2048))) {
    throw failure('Tên hoặc địa chỉ dịch vụ không hợp lệ.');
  }
  let website;
  try { website = new URL(data.website.trim()); }
  catch { throw failure('Nhập địa chỉ website đầy đủ, ví dụ https://example.com.'); }
  if (website.protocol !== 'https:' || website.username || website.password || website.search || website.hash) {
    throw failure('Địa chỉ website cần dùng HTTPS, không chứa token hay tham số API.');
  }
  const base = website.href.endsWith('/') ? website.href : website.href+'/';
  const endpoint = data.endpoint?.trim() || new URL('api',base).href+'?api={token}&url={url}';
  validateEndpoint(endpoint);
  const id = randomUUID();
  db.prepare('INSERT INTO shortener_services(id,user_id,name,website,endpoint,response_path) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,name,website,endpoint,response_path) DO NOTHING')
    .run(id,userId,data.name.trim(),website.href,endpoint,'');
  return db.prepare('SELECT id,name,website FROM shortener_services WHERE user_id=? AND name=? AND website=? AND endpoint=? AND response_path=?')
    .get(userId,data.name.trim(),website.href,endpoint,'');
}

function legacyService(userId, endpoint, responsePath) {
  if (endpoint === VUOTLINK.endpoint && responsePath === VUOTLINK.responsePath) return VUOTLINK;
  const existing = db.prepare('SELECT id FROM shortener_services WHERE user_id=? AND endpoint=? AND response_path=?').get(userId,endpoint,responsePath);
  if (existing) return serviceFor(userId,existing.id);
  const id = randomUUID();
  let name = 'Dịch vụ đã lưu', website = '';
  if (endpoint) {
    const url = new URL(endpoint);
    name = url.hostname;
    website = url.origin;
  }
  db.prepare('INSERT INTO shortener_services(id,user_id,name,website,endpoint,response_path) VALUES(?,?,?,?,?,?)')
    .run(id,userId,name,website,endpoint,responsePath);
  return {id,name,website,endpoint,responsePath};
}

export function saveShortener(userId, data) {
  if (typeof data.token !== 'string' || data.token.length > 4096 ||
      (data.clearToken !== undefined && typeof data.clearToken !== 'boolean')) throw failure('Cấu hình API không hợp lệ.');
  const previous = db.prepare('SELECT token,service_id FROM shortener_config WHERE user_id=?').get(userId);
  let service;
  if (data.serviceId !== undefined) {
    if (typeof data.serviceId !== 'string' || data.serviceId.length > 64) throw failure('Dịch vụ không hợp lệ.');
    service = serviceFor(userId,data.serviceId);
  } else {
    if (typeof data.endpoint !== 'string' || data.endpoint.length > 2048 ||
        typeof data.responsePath !== 'string' || data.responsePath.length > 128) throw failure('Cấu hình API không hợp lệ.');
    const endpoint = data.endpoint.trim(), responsePath = data.responsePath.trim();
    if (endpoint) validateEndpoint(endpoint);
    if (!responsePath || responsePath.split('.').some(part=>!part)) throw failure('Cấu hình phản hồi API không hợp lệ.');
    service = legacyService(userId,endpoint,responsePath);
  }
  const token = data.clearToken ? '' : data.token || (previous?.service_id === service.id ? previous.token : '');
  const literal = service.endpoint.replaceAll('{token}','').replaceAll('{url}','');
  if (token && token.length >= 16 && (literal.includes(token) || literal.includes(encodeURIComponent(token)))) {
    throw failure('Đặt {token} trong URL API và nhập token ở ô riêng.');
  }
  db.prepare('INSERT INTO shortener_config(user_id,endpoint,token,response_path,service_id) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET endpoint=excluded.endpoint,token=excluded.token,response_path=excluded.response_path,service_id=excluded.service_id')
    .run(userId,service.endpoint,token,service.responsePath,service.id);
}

export function isPublicAddress(address) {
  let family = isIP(address);
  if (family === 6) {
    const canonical = new URL('http://[' + address + ']/').hostname.slice(1,-1);
    if (canonical.startsWith('::ffff:')) {
      const [high,low] = canonical.slice(7).split(':').map(value=>parseInt(value,16));
      address = [high>>8,high&255,low>>8,low&255].join('.');
      family = 4;
    } else if (!globalIPv6.check(address,'ipv6')) return false;
  }
  return Boolean(family && !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6'));
}
async function publicAddresses(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  let addresses;
  try {
    addresses = isIP(host) ? [{ address:host, family:isIP(host) }] : await lookup(host, { all:true, verbatim:true });
  } catch {
    throw failure('Không thể phân giải tên miền của dịch vụ vượt link. Kiểm tra URL API.', 502);
  }
  if (!addresses.length || addresses.some(row => !isPublicAddress(row.address))) throw failure('URL dịch vụ cần trỏ tới địa chỉ Internet công khai.');
  return addresses;
}

async function requestJson(url) {
  const addresses = await publicAddresses(url.hostname);
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers:{ Accept:'application/json', 'User-Agent':'Key-Center' },
      signal:AbortSignal.timeout(10000),
      lookup(_hostname, options, callback) {
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      }
    }, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume(); reject(failure('Dịch vụ vượt link trả về lỗi. Kiểm tra URL API và token.', 502)); return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) { res.destroy(failure('Phản hồi API quá lớn.', 502)); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch { reject(failure('Dịch vụ vượt link cần trả về JSON.', 502)); }
      });
    });
    req.on('error', () => reject(failure('Không thể kết nối dịch vụ vượt link. Kiểm tra URL API và token.', 502)));
  });
}

function responseField(response, path) {
  let value = response;
  for (const field of path.split('.')) {
    value = value && typeof value === 'object' && Object.hasOwn(value,field) ? value[field] : undefined;
  }
  return value;
}

function linkIdentity(value) {
  const url = new URL(value);
  url.searchParams.sort();
  return url.href;
}

function responseLink(response, path, destination) {
  if (path) return responseField(response,path);
  if (typeof response?.status === 'string' && ['error','fail','failed'].includes(response.status.toLowerCase())) {
    throw failure('Dịch vụ chưa tạo được link. Kiểm tra token API.',502);
  }
  const paths = ['shortenedUrl','shortened_url','short_url','shorturl','url','link',
    'data.shortenedUrl','data.shortened_url','data.short_url','data.url','data.link',
    'result.shortenedUrl','result.url','result.link'];
  const candidates = new Set();
  const target = linkIdentity(destination);
  for (const field of paths) {
    const value = responseField(response,field);
    if (typeof value !== 'string' || value.length > 8192) continue;
    try {
      const url = new URL(value);
      if (['http:','https:'].includes(url.protocol) && linkIdentity(url.href) !== target) candidates.add(url.href);
    } catch {}
  }
  if (candidates.size !== 1) {
    throw failure(candidates.size ? 'API trả về nhiều link khác nhau. Cần kiểm tra tài liệu dịch vụ.' : 'API chưa trả về link rút gọn hợp lệ.',502);
  }
  return candidates.values().next().value;
}

export async function createShortLink(config, destination, transport = requestJson) {
  const url = new URL(config.endpoint.replaceAll('{token}', encodeURIComponent(config.token)).replaceAll('{url}', encodeURIComponent(destination)));
  const response = await transport(url);
  if (config.service_id === VUOTLINK.id && response?.status !== 'success') {
    throw failure('VuotLink chưa tạo được link. Kiểm tra token API trong tài khoản VuotLink.',502);
  }
  const value = responseLink(response,config.response_path,destination);
  if (typeof value !== 'string' || value.length > 8192) throw failure('Không tìm thấy link ở trường JSON đã cấu hình.', 502);
  let result;
  try { result = new URL(value); } catch { throw failure('API trả về link không hợp lệ.', 502); }
  if (linkIdentity(result.href) === linkIdentity(destination)) throw failure('API trả lại URL đích thay vì link rút gọn.',502);
  if (!['http:', 'https:'].includes(result.protocol) || result.username || result.password) throw failure('API trả về link không hợp lệ.', 502);
  let path;
  try { path = decodeURIComponent(result.pathname); }
  catch { throw failure('API trả về link không hợp lệ.', 502); }
  const credentialValues = [...result.searchParams.values(), ...path.split('/')];
  if (credentialValues.includes(config.token) || (config.token.length >= 16 && result.href.includes(encodeURIComponent(config.token)))) {
    throw failure('Link trả về chứa token API. Kiểm tra lại trường JSON chứa link.', 502);
  }
  await publicAddresses(result.hostname);
  return result.href;
}
