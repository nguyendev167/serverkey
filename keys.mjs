import { randomInt } from 'node:crypto';
import { db } from './store.mjs';
import { durationTag, KEY_ALPHABET, KEY_SUFFIX_LENGTH } from './public/key-format.mjs';

function randomSuffix() {
  let suffix;
  do {
    suffix = Array.from({ length: KEY_SUFFIX_LENGTH }, () => KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]).join('');
  } while (!/[A-Z]/.test(suffix) || !/[0-9]/.test(suffix));
  return suffix;
}

// The owning workflow wraps key insertion and its other writes in one transaction.
export function insertKeys(user, quantity, hours, source) {
  const prefix = user.username.toUpperCase() + '-' + durationTag(hours).toUpperCase() + '-';
  const insert = db.prepare('INSERT INTO keys(code, user_id, hours, source, created) VALUES (?, ?, ?, ?, unixepoch()) ON CONFLICT(code) DO NOTHING');
  return Array.from({ length: quantity }, () => {
    let code;
    do {
      code = prefix + randomSuffix();
    } while (!insert.run(code, user.id, hours, source).changes);
    return code;
  });
}
