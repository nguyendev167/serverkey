import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { db } from './store.mjs';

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
export function shortenerSettings(userId) {
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id = ?').get(userId);
  return { endpoint:config?.endpoint || '', responsePath:config?.response_path || 'shortenedUrl',
    hasToken:Boolean(config?.token), ready:Boolean(config?.endpoint && config?.token) };
}
export function saveShortener(userId, data) {
  if (typeof data.endpoint !== 'string' || data.endpoint.length > 2048 ||
      typeof data.responsePath !== 'string' || data.responsePath.length > 128 ||
      typeof data.token !== 'string' || data.token.length > 4096 ||
      (data.clearToken !== undefined && typeof data.clearToken !== 'boolean')) throw failure('Cấu hình API không hợp lệ.');
  const previous = db.prepare('SELECT token FROM shortener_config WHERE user_id = ?').get(userId);
  const endpoint = data.endpoint.trim(), responsePath = data.responsePath.trim();
  const token = data.clearToken ? '' : data.token || previous?.token || '';
  if (endpoint) {
    let url;
    try { url = new URL(endpoint.replaceAll('{token}', 'example').replaceAll('{url}', 'https%3A%2F%2Fexample.com')); }
    catch { throw failure('URL API không hợp lệ.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
        !endpoint.includes('{token}') || !endpoint.includes('{url}')) {
      throw failure('URL API cần dùng HTTPS và chứa hai biến {token}, {url}.');
    }
    const literal = endpoint.replaceAll('{token}', '').replaceAll('{url}', '');
    if (token && (literal.includes(token) || literal.includes(encodeURIComponent(token)))) {
      throw failure('Đặt {token} trong URL API và nhập token ở ô riêng.');
    }
  }
  if (!responsePath || responsePath.split('.').some(part => !part)) throw failure('Nhập trường JSON chứa link, ví dụ shortenedUrl hoặc data.url.');
  db.prepare('INSERT INTO shortener_config(user_id, endpoint, token, response_path) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET endpoint=excluded.endpoint, token=excluded.token, response_path=excluded.response_path')
    .run(userId, endpoint, token, responsePath);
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

export async function createShortLink(config, destination, transport = requestJson) {
  const url = new URL(config.endpoint.replaceAll('{token}', encodeURIComponent(config.token)).replaceAll('{url}', encodeURIComponent(destination)));
  const response = await transport(url);
  let value = response;
  for (const field of config.response_path.split('.')) {
    value = value && typeof value === 'object' && Object.hasOwn(value, field) ? value[field] : undefined;
  }
  if (typeof value !== 'string' || value.length > 8192) throw failure('Không tìm thấy link ở trường JSON đã cấu hình.', 502);
  let result;
  try { result = new URL(value); } catch { throw failure('API trả về link không hợp lệ.', 502); }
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
