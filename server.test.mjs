import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { createHash, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('admin-only provisioning, seller isolation, key lifecycle and account management', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'key-center-test-'));
  const proc = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', KEY_CENTER_DATA: dir }, windowsHide: true
  });
  const exited = once(proc, 'exit');
  t.after(async () => {
    proc.kill(); await exited;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });
  const [line] = await Promise.race([once(proc.stdout, 'data'), exited.then(() => { throw Error('Server exited before listening'); })]);
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  let cookie = '';
  async function request(path, data, status = 200) {
    // Successful logins represent independent browser contexts in this fixture.
    if (path === 'login' && status === 200) cookie = '';
    const res = await fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await res.json();
    assert.equal(res.status, status, JSON.stringify(result));
    for (const header of res.headers.getSetCookie()) {
      const replacement = header.split(';')[0], name = replacement.split('=')[0];
      cookie = [...cookie.split(';').map(value=>value.trim()).filter(value=>value && !value.startsWith(name+'=')), replacement].join('; ');
    }
    return result;
  }
  const account = { username: 'test-seller', password: 'local-test-password' };
  assert.equal((await request('state')).seller, null);
  assert.equal((await fetch(origin+'/activate/')).status,404);
  await request('keys', null, 401);
  await request('setup', account, 403);
  await request('admin/users', account, 401);
  const bootstrap = spawnSync(process.execPath, [fileURLToPath(new URL('./admin.mjs', import.meta.url)), 'test-admin'], {
    env: { ...process.env, KEY_CENTER_DATA: dir }, encoding: 'utf8', windowsHide: true
  });
  assert.equal(bootstrap.status, 0, bootstrap.stderr);
  const adminPassword = bootstrap.stdout.match(/Password: (\S+)/)[1];
  await request('login', { username:'test-admin', password:adminPassword, admin:true });
  const adminCookie = cookie;
  const firstUser = await request('admin/users', account);
  const secondUser = await request('admin/users', { username:'other-seller', password:'other-password', role:'admin' });
  await request('admin/users', { ...account, username:'TEST-SELLER' }, 409);
  await request('admin/users', { username:'x', password:'short' }, 400);
  await request('login', account);
  const sellerCookie = cookie;
  assert.equal((await request('state')).seller.role, 'seller');
  await request('admin/users', null, 403);
  await request('admin/summary', null, 403);
  await request('admin/user?id=' + firstUser.id, null, 403);
  await request('admin/update', { id:firstUser.id }, 403);
  await request('admin/users', { username:'forbidden', password:'forbidden-password' }, 403);
  await request('login', { ...account, admin:true }, 403);
  const fresh = await request('state');
  assert.deepEqual(fresh.stats, { total: 0, new: 0, active: 0, expired: 0, revoked: 0, suspended: 0, claims: 0 });
  assert.equal(fresh.seller.sharing, false);
  assert.equal(fresh.seller.brand, '');
  assert.equal(fresh.seller.logo, '');
  assert.equal(fresh.seller.sharePath, '');
  await request('claim', { id: '' }, 403);
  const customService = await request('shortener/services', { name:'Custom site',website:'https://service.example' });
  assert.equal((await request('shortener/services', { name:'Custom site',website:'https://service.example' })).id,customService.id);

  await request('create', { quantity: 0, hours: 24 }, 400);
  const { codes } = await request('create', { quantity: 22, hours: 24 });
  assert.equal(new Set(codes).size, 22);
  for (const code of codes) {
    assert.match(code, /^TEST-SELLER-day-[A-Z0-9]{10}$/);
    assert.match(code.slice(-10), /[A-Z]/);
    assert.match(code.slice(-10), /[0-9]/);
  }
  assert.equal((await request('keys?page=2')).rows.length, 2);
  assert.equal((await request('keys?q=' + codes[0])).total, 1);
  assert.equal((await request('keys?q=' + codes[0].toLowerCase())).total, 1);
  await request('keys?user=' + secondUser.id, null, 403);
  await request('create?user=' + secondUser.id, { quantity:1, hours:24 }, 403);
  await request('login', { username:'other-seller', password:'other-password' });
  const otherCookie = cookie;
  assert.equal((await request('shortener')).services.some(service=>service.id===customService.id),false);
  await request('shortener', { serviceId:customService.id,token:'other-fixture-token' },404);
  assert.equal((await request('state')).seller.role, 'seller');
  assert.equal((await request('keys')).total, 0);
  await request('revoke', { codes:[codes[0]] }, 404);
  await request('unbind', { codes:[codes[0]] }, 404);
  await request('brand', { brand:'Other seller', logo:'', color:'#aabbcc' });
  await request('create', { quantity:1, hours:6 });
  cookie = sellerCookie;
  assert.equal((await request('state')).seller.brand, '');
  assert.equal((await request('keys')).total, 22);
  let code = codes[0];
  const unactivated=(await request('keys?q='+code)).rows[0];
  assert.equal(unactivated.status,'new');
  assert.equal(unactivated.activated,null);
  assert.equal(unactivated.expires,null);
  assert.equal(unactivated.bound,0);
  const first = await request('activate', { code:code.toUpperCase(), device: 'first-local-device' });
  assert.equal((await request('activate', { code:code.toLowerCase(), device:'first-local-device' })).expires,first.expires);
  await request('activate', { code, device: 'second-local-device' }, 409);
  assert.equal((await request('keys?status=active')).total, 1);
  assert.equal((await request('reset', { code:code.toLowerCase() })).changed, true);
  assert.equal((await request('activate', { code, device: 'second-local-device' })).expires, first.expires);
  await request('unbind', { codes:[code] });
  assert.equal((await request('keys?q=' + code)).rows[0].bound, 0);
  await request('revoke', { codes:[code, 'does-not-exist'] }, 404);
  assert.equal((await request('keys?status=revoked')).total, 0);
  await request('revoke', { codes:[code] });
  await request('activate', { code, device: 'second-local-device' }, 404);
  await request('reset', { code }, 404);

  await request('sharing', { enabled: true, hours: 6 });
  const share = new URL((await request('state')).seller.sharePath, origin);
  const name = share.searchParams.get('s');
  assert.equal(name, account.username);
  assert.equal(share.pathname, '/get.php');
  const publicShare=await request('share?s=' + name);
  assert.equal(publicShare.hours,6);
  assert.equal(publicShare.pending,null);
  assert.equal(publicShare.brand,account.username);
  await request('claim', { s:name }, 403);
  await request('start', { s:name }, 409);
  const apiConfig = { endpoint:'https://api.example.invalid/shorten?api={token}&url={url}', token:'fixture-only-api-token', responsePath:'shortenedUrl' };
  await request('shortener', { ...apiConfig, endpoint:'https://127.0.0.1/api?api={token}&url={url}' });
  await request('start', { s:name }, 400);
  const saved = await request('shortener', apiConfig);
  assert.equal(saved.hasToken, true);
  assert.equal(JSON.stringify(saved).includes(apiConfig.token), false);
  const visitor = 'b'.repeat(64);
  const simulated = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const {startClaim}=await import(process.argv[1]);
    const {db}=await import(process.argv[2]);
    const user=db.prepare('SELECT * FROM users WHERE id=?').get(Number(process.argv[3]));
    let destination;
    await startClaim(user,process.argv[4],process.argv[5],async (_config,url)=>{destination=url;return 'https://1.1.1.1/test-link';});
    console.log(destination); db.close();
  `, new URL('./claim-flow.mjs',import.meta.url).href, new URL('./store.mjs',import.meta.url).href, String(firstUser.id), visitor, origin], {
    env:{...process.env,KEY_CENTER_DATA:dir},encoding:'utf8',windowsHide:true
  });
  assert.equal(simulated.status,0,simulated.stderr);
  const ticket = new URL(simulated.stdout.trim()).searchParams.get('ticket');
  cookie = cookie.split(';').map(value=>value.trim()).filter(value=>!value.startsWith('kc_visitor=')).join('; ') + '; kc_visitor=' + visitor;
  assert.equal((await request('share?s='+name+'&ticket='+ticket)).hours,6);
  code = (await request('claim', { ticket })).code;
  assert.match(code,/^TEST-SELLER-6h-[A-Z0-9]{10}$/);
  assert.equal((await request('claim',{ticket})).code,code);
  assert.equal((await request('keys?source=link')).rows[0].code, code);
  assert.equal((await request('state')).stats.claims, 1);
  const statistics = await request('statistics?days=30');
  assert.equal(statistics.daily.length,30);
  assert.equal(statistics.activity.claimed,1);
  assert.equal(statistics.activity.returned,1);
  assert.equal(statistics.activity.started,2);
  assert.equal(statistics.activity.errors,1);
  assert.equal(statistics.daily.reduce((sum,row)=>sum+row.activated,0),1);
  await request('statistics?days=100000',null,400);
  const csv = await fetch(origin+'/api/statistics.csv?days=7',{headers:{Cookie:cookie}});
  assert.match(csv.headers.get('content-type'),/text\/csv/);
  assert.equal((await csv.text()).trim().split('\r\n').length,8);
  cookie = adminCookie;
  const summary = await request('admin/summary');
  assert.equal(summary.stats.total, 24);
  assert.equal(summary.stats.revoked, 1);
  assert.equal(summary.accounts.total, 3);
  const users = await request('admin/users?q=test-seller');
  assert.equal(users.users[0].total, 23);
  assert.equal(users.users[0].new, 22);
  assert.equal(users.users[0].revoked, 1);
  assert.equal((await request('keys?user=' + firstUser.id)).total, 23);
  const detail = await request('admin/user?id=' + firstUser.id);
  const edit = { ...detail.user, enabled:false, sharing:true, password:'' };
  await request('admin/update', edit);
  cookie = sellerCookie; await request('keys', null, 401);
  await request('login', account, 401);
  await request('claim', { ticket }, 403);
  await request('activate', { code, device:'blocked-local-device' }, 403);
  cookie = otherCookie;
  assert.equal((await request('keys')).total, 1);
  cookie = adminCookie;
  await request('admin/update', { ...edit, enabled:true, username:'renamed-seller', brand:'Admin brand', hours:12, password:'admin-reset-password' });
  await request('admin/update', { ...edit, enabled:true, username:'OTHER-SELLER' }, 409);
  await request('login', { username:'renamed-seller', password:'admin-reset-password' });
  account.username = 'renamed-seller'; account.password = 'admin-reset-password';
  assert.equal((await request('state')).seller.brand, 'Admin brand');
  assert.equal((await request('state')).seller.hours, 12);
  await request('sharing', { enabled: false, hours: 6 });
  await request('claim', { ticket }, 403);
  await request('brand', { brand: 'Test seller', logo: '', color:'#11aaff' });
  assert.equal((await request('state')).seller.brand, 'Test seller');
  await request('brand', { brand: '', logo: 'javascript:void(0)', color:'#11aaff' }, 400);
  const oldCookie = cookie;
  await request('password', { current:'wrong', password:'new-password' }, 400);
  await request('password', { current:account.password, password:'new-password' });
  const newCookie = cookie;
  cookie = oldCookie; await request('keys', null, 401);
  cookie = newCookie; await request('logout', {});
  await request('login', account, 401);
  await request('login', { ...account, password:'new-password' });
  assert.equal((await request('state')).stats.total, 23);
  const foreign = await fetch(origin + '/api/logout', {
    method: 'POST', headers: { Origin: 'https://example.org', Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(foreign.status, 403);
  cookie = adminCookie;
  await request('revoke?user=' + firstUser.id, { codes:[codes[1]] });
  assert.equal((await request('admin/user?id=' + firstUser.id)).stats.revoked, 2);
  const own = (await request('state')).seller;
  await request('admin/update', { ...own, enabled:false, password:'' }, 400);
});

test('legacy database migrates with backup and preserves ownership and login', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'key-center-migrate-'));
  const file = join(dir, 'seller.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE seller (
      id INTEGER PRIMARY KEY, username TEXT, salt TEXT, password_hash TEXT,
      created INTEGER, brand TEXT, logo TEXT, color TEXT, share_id TEXT, sharing INTEGER, hours INTEGER
    );
    CREATE TABLE sessions (id TEXT PRIMARY KEY, expires INTEGER);
    CREATE TABLE keys (
      code TEXT PRIMARY KEY, source TEXT, hours INTEGER, created INTEGER,
      activated INTEGER, expires INTEGER, device TEXT, revoked INTEGER
    );
    CREATE INDEX keys_created ON keys(created DESC);
  `);
  const salt = 'legacy-salt', hash = scryptSync('legacy-password', salt, 64).toString('hex');
  old.prepare('INSERT INTO seller VALUES (1,?,?,?,?,?,?,?,?,?,?)').run('legacy-owner', salt, hash, 123, 'Saved brand', '', '#123456', 'saved-share', 1, 24);
  old.exec("INSERT INTO keys VALUES ('SAVED-KEY','manual',24,123,NULL,NULL,NULL,0)");
  old.prepare('INSERT INTO sessions VALUES (?,?)').run(createHash('sha256').update('a'.repeat(64)).digest('hex'), Math.floor(Date.now()/1000) + 3600);
  old.close();
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', 'const {db}=await import(process.argv[1]);db.close();', new URL('./store.mjs', import.meta.url).href], {
    env:{ ...process.env, KEY_CENTER_DATA:dir }, encoding:'utf8', windowsHide:true
  });
  assert.equal(result.status, 0, result.stderr);
  t.after(() => rm(dir, { recursive:true, force:true, maxRetries:5, retryDelay:80 }));
  const current = new DatabaseSync(file);
  assert.equal(current.prepare('PRAGMA user_version').get().user_version, 6);
  assert.deepEqual({ ...current.prepare('SELECT username, password_hash, role, brand, enabled FROM users').get() }, {
    username:'legacy-owner', password_hash:hash, role:'admin', brand:'Saved brand', enabled:1
  });
  assert.equal(current.prepare('SELECT user_id FROM keys').get().user_id, 1);
  assert.equal(current.prepare('SELECT user_id FROM sessions').get().user_id, 1);
  assert.equal(current.prepare("SELECT name FROM sqlite_master WHERE name='seller'").get(), undefined);
  assert.deepEqual(current.prepare('PRAGMA foreign_key_check').all(), []);
  current.close();
  const backups = (await readdir(dir)).filter(name => name.startsWith('seller.before-admin-'));
  assert.equal(backups.length, 1);
  const backup = new DatabaseSync(join(dir, backups[0]), { readOnly:true });
  assert.equal(backup.prepare('SELECT username FROM seller').get().username, 'legacy-owner');
  backup.close();
  const retry = spawnSync(process.execPath, ['--input-type=module', '-e', 'const {db}=await import(process.argv[1]);db.close();', new URL('./store.mjs', import.meta.url).href], {
    env:{ ...process.env, KEY_CENTER_DATA:dir }, encoding:'utf8', windowsHide:true
  });
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal((await readdir(dir)).filter(name => name.startsWith('seller.before-admin-')).length, 1);
});

test('deployment origin accepts public hosts, enforces browser origin and sets HTTPS cookies', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'key-center-deploy-'));
  const publicOrigin = 'https://keys.example.test:8443';
  const proc = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, PORT:'0', HOST:'0.0.0.0', APP_ORIGIN:publicOrigin, KEY_CENTER_DATA:dir }, windowsHide:true
  });
  const exited = once(proc, 'exit');
  t.after(async () => {
    proc.kill(); await exited;
    await rm(dir, { recursive:true, force:true, maxRetries:5, retryDelay:80 });
  });
  const [line] = await Promise.race([once(proc.stdout,'data'), exited.then(() => { throw Error('Server exited before listening'); })]);
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  assert.equal((await fetch(origin + '/healthz')).status, 200);
  const publicHeaders = { Host:'keys.example.test:8443', Origin:publicOrigin, 'Content-Type':'application/json' };
  function request(path, headers, body) {
    return new Promise((resolve, reject) => {
      const req = httpRequest(origin + path, { method:body ? 'POST' : 'GET', headers }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks).toString() }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const bootstrap = spawnSync(process.execPath, [fileURLToPath(new URL('./admin.mjs', import.meta.url)), 'deploy-admin'], {
    env:{ ...process.env, KEY_CENTER_DATA:dir }, encoding:'utf8', windowsHide:true
  });
  assert.equal(bootstrap.status, 0, bootstrap.stderr);
  const credentials = { username:'deploy-admin', password:bootstrap.stdout.match(/Password: (\S+)/)[1] };
  const post = headers => request('/api/login', headers, JSON.stringify(credentials));
  const rejected = await post({ ...publicHeaders, Origin:'https://untrusted.example' });
  assert.equal(rejected.status, 403);
  const foreignHost = await request('/healthz', { Host:'untrusted.example' });
  assert.equal(foreignHost.status, 403);
  const login = await post(publicHeaders);
  assert.equal(login.status, 200);
  const cookie = login.headers['set-cookie'][0];
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; HttpOnly/);
  const state = await request('/api/state', { ...publicHeaders, Cookie:cookie.split(';')[0] });
  assert.equal(JSON.parse(state.body).seller.username, credentials.username);
  const page = await request('/seller/', publicHeaders);
  assert.equal(page.status, 200);
});

test('deployed version 2 upgrades with backup, old keys and old share links still work', async t => {
  const dir=await mkdtemp(join(tmpdir(),'serverkey-upgrade-'));
  const file=join(dir,'seller.sqlite');
  const previous=new DatabaseSync(file);
  previous.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, salt TEXT, password_hash TEXT,
      created INTEGER, role TEXT, enabled INTEGER, brand TEXT, logo TEXT, color TEXT,
      share_id TEXT UNIQUE, sharing INTEGER, hours INTEGER
    );
    CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires INTEGER);
    CREATE TABLE keys(code TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),source TEXT,hours INTEGER,created INTEGER,activated INTEGER,expires INTEGER,device TEXT,revoked INTEGER);
    CREATE INDEX keys_created ON keys(user_id,created DESC);
    PRAGMA user_version=2;
  `);
  const salt='upgrade-salt',password='upgrade-fixture-password',hash=scryptSync(password,salt,64).toString('hex');
  previous.prepare('INSERT INTO users VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?)').run('existing-user',salt,hash,100,'admin',1,'Existing brand','','#123456','existing-share',1,24);
  previous.prepare('INSERT INTO keys VALUES(?,1,?,24,?,NULL,NULL,NULL,0)').run('KC-LEGACY-KEY','manual',Math.floor(Date.now()/1000));
  previous.close();
  const proc=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{
    env:{...process.env,PORT:'0',KEY_CENTER_DATA:dir},windowsHide:true
  });
  const exited=once(proc,'exit');
  t.after(async()=>{proc.kill();await exited;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:80});});
  const [line]=await Promise.race([once(proc.stdout,'data'),exited.then(()=>{throw Error('Migration failed');})]);
  const origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const login=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username:'existing-user',password})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const state=await fetch(origin+'/api/state',{headers:{Cookie:cookie}}).then(response=>response.json());
  assert.equal(state.seller.sharePath,'/get.php?s=existing-user');
  assert.equal(state.stats.total,1);
  const oldShare=await fetch(origin+'/api/share?id=existing-share').then(response=>response.json());
  assert.equal(oldShare.brand,'Existing brand');
  assert.equal((await fetch(origin+'/getkey/?id=existing-share')).status,200);
  const activated=await fetch(origin+'/api/activate',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({code:'KC-LEGACY-KEY',device:'upgrade-test-device'})});
  assert.equal(activated.status,200);
  const stats=await fetch(origin+'/api/statistics?days=7',{headers:{Cookie:cookie}}).then(response=>response.json());
  assert.equal(stats.summary.active,1);
  assert.equal(stats.activity.opened,1);
  assert.equal(stats.recentChecks,1);
  const backups=(await readdir(dir)).filter(name=>name.startsWith('seller.before-statistics-'));
  assert.equal(backups.length,1);
  const backup=new DatabaseSync(join(dir,backups[0]),{readOnly:true});
  assert.equal(backup.prepare('PRAGMA user_version').get().user_version,2);
  assert.equal(backup.prepare('SELECT code FROM keys').get().code,'KC-LEGACY-KEY');
  backup.close();
});
