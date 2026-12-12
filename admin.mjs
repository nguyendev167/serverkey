import { randomBytes } from 'node:crypto';
import { createUser, db, transaction } from './store.mjs';

const username = process.argv[2]?.trim();
try {
  if (!username || username.length < 2 || username.length > 48) throw Error('Usage: node admin.mjs <admin-username>');
  const password = randomBytes(18).toString('base64url');
  transaction(() => {
    if (db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) throw Error('An admin already exists. Sign in at /admin/ to add users.');
    createUser(username, password, 'admin');
  });
  console.log('Admin created. Sign in at /admin/ and save the password.');
  console.log('Username: ' + username);
  console.log('Password: ' + password);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
