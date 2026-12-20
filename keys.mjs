import { randomInt } from 'node:crypto';
import { db, transaction } from './store.mjs';
import { durationTag, KEY_ALPHABET, KEY_SUFFIX_LENGTH } from './public/key-format.mjs';

export const keyStatusSQL = "CASE WHEN revoked = 1 THEN 'revoked' WHEN suspended = 1 THEN 'suspended' WHEN expires <= unixepoch() THEN 'expired' WHEN activated IS NULL THEN 'new' ELSE 'active' END";
const check = (condition,message,status=400) => { if (!condition) throw Object.assign(new Error(message),{status}); };

function randomSuffix() {
  let suffix;
  do {
    suffix = Array.from({ length: KEY_SUFFIX_LENGTH }, () => KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]).join('');
  } while (!/[A-Z]/.test(suffix) || !/[0-9]/.test(suffix));
  return suffix;
}

// The owning workflow wraps key insertion and its other writes in one transaction.
export function insertKeys(user, quantity, hours, source) {
  const prefix = user.username.toUpperCase() + '-' + durationTag(hours) + '-';
  const insert = db.prepare('INSERT INTO keys(code, user_id, hours, source, created) VALUES (?, ?, ?, ?, unixepoch()) ON CONFLICT(code) DO NOTHING');
  return Array.from({ length: quantity }, () => {
    let code;
    do {
      code = prefix + randomSuffix();
    } while (!insert.run(code, user.id, hours, source).changes);
    db.prepare('INSERT INTO key_metadata(code) VALUES (?)').run(code);
    return code;
  });
}

function ownedKey(ownerId, value) {
  const id = Number(value);
  check(Number.isSafeInteger(id) && id > 0, 'ID key không hợp lệ.');
  const key = db.prepare('SELECT k.*,m.id,'+keyStatusSQL+' AS status FROM keys k JOIN key_metadata m ON m.code=k.code WHERE m.id=? AND k.user_id=?').get(id,ownerId);
  check(key,'Không tìm thấy key.',404);
  return key;
}
export function keyDetails(ownerId,id) {
  const key = ownedKey(ownerId,id);
  const { device,revoked,suspended,...result } = key;
  return { ...result,bound:Boolean(device),deviceHint:device ? device.slice(-8) : '',state:revoked ? 'revoked' : suspended ? 'suspended' : 'allowed' };
}
export function updateKeyDetails(ownerId,data) {
  check(['allowed','suspended','revoked'].includes(data.state),'Trạng thái key không hợp lệ.');
  check(typeof data.changeHours === 'boolean' && typeof data.resetDevice === 'boolean','Tùy chọn cập nhật key không hợp lệ.');
  if (data.changeHours) check(Number.isInteger(data.hours) && data.hours >= 1 && data.hours <= 8760,'Thời gian cần từ 1 đến 8760 giờ.');
  return transaction(() => {
    const key = ownedKey(ownerId,data.id);
    const hours = data.changeHours ? data.hours : key.hours;
    const expires = data.changeHours && key.activated !== null ? Math.floor(Date.now()/1000) + hours*3600 : key.expires;
    db.prepare('UPDATE keys SET revoked=?,suspended=?,hours=?,expires=?,device=CASE WHEN ? THEN NULL ELSE device END WHERE code=? AND user_id=?')
      .run(Number(data.state==='revoked'),Number(data.state==='suspended'),hours,expires,Number(data.resetDevice || data.state==='revoked'),key.code,ownerId);
    return keyDetails(ownerId,key.id);
  });
}
