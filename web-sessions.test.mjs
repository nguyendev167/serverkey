import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const digest = value => createHash('sha256').update(value).digest('hex');
const clock = () => Math.floor(Date.now()/1000);
async function start(directory, t) {
  const proc = spawn(process.execPath, ['server.mjs'], {
    cwd:import.meta.dirname, env:{...process.env, KEY_CENTER_DATA:directory, PORT:'0', HOST:'127.0.0.1', APP_ORIGIN:''}, windowsHide:true
  });
  const exited = once(proc,'exit');
  const stop = async () => { if (proc.exitCode === null) proc.kill(); await exited; };
  t.after(stop);
  const [line] = await Promise.race([once(proc.stdout,'data'),exited.then(()=>{throw Error('Session fixture failed to start');})]);
  const origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  async function request(path, body, cookie='') {
    const res=await fetch(origin+'/api/'+path,{method:body===undefined?'GET':'POST',
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:res.status,body:await res.json(),headers:res.headers,cookie:(res.headers.get('set-cookie')||'').split(';')[0]};
  }
  return {request,stop};
}
async function temporary(t) {
  const directory=await mkdtemp(join(tmpdir(),'keycenter-web-sessions-'));
  return directory;
}

test('admin and seller web sessions expire, rotate and revoke through HTTP', async t => {
  const directory=await temporary(t);
  const bootstrap=spawnSync(process.execPath,['admin.mjs','session-admin'],{
    cwd:import.meta.dirname,env:{...process.env,KEY_CENTER_DATA:directory},encoding:'utf8',windowsHide:true
  });
  assert.equal(bootstrap.status,0,bootstrap.stderr);
  const admin={username:'session-admin',password:bootstrap.stdout.match(/Password: (\S+)/)[1]};
  const seller={username:'session-seller',password:'fixture-session-password'};
  const {request}=await start(directory,t);
  const db=new DatabaseSync(join(directory,'seller.sqlite'));
  db.exec('PRAGMA busy_timeout=5000');
  t.after(async()=>{db.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  let adminCookie=(await request('login',admin)).cookie;
  assert.equal((await request('admin/users',seller,adminCookie)).status,200);
  for (const account of [admin,seller]) {
    await t.test(account.username,async()=>{
      let login=await request('login',account), cookie=login.cookie;
      assert.equal(login.status,200);
      assert.match(login.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=900/);
      assert.equal(login.headers.get('x-session-ttl'),'900');
      const id=digest(cookie.slice(11));
      const stored=db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
      assert.ok(stored);
      assert.notEqual(stored.id,cookie.slice(11));
      assert.equal(stored.expires-stored.created,900);
      assert.equal((await request('keys',undefined,cookie)).status,200);
      const rotated=await request('login',account,cookie);
      assert.notEqual(rotated.cookie,cookie);
      assert.equal((await request('keys',undefined,cookie)).status,401);
      cookie=rotated.cookie;
      const logout=await request('logout',{},cookie);
      assert.equal(logout.status,200);
      assert.match(logout.headers.get('set-cookie'),/kc_session=;.*Max-Age=0/);
      assert.equal((await request('keys',undefined,cookie)).status,401);
      assert.equal((await request('logout',{},cookie)).status,200);
      cookie=(await request('login',account)).cookie;
      const idleId=digest(cookie.slice(11));
      db.prepare('UPDATE sessions SET created=?,last_seen=?,expires=? WHERE id=?').run(clock()-1000,clock()-901,clock()+900,idleId);
      const idle=await request('session',undefined,cookie);
      assert.deepEqual(idle.body,{authenticated:false});
      assert.match(idle.headers.get('set-cookie'),/Max-Age=0/);
      assert.equal(db.prepare('SELECT 1 FROM sessions WHERE id=?').get(idleId),undefined);
      assert.equal((await request('keys',undefined,cookie)).status,401);
      cookie=(await request('login',account)).cookie;
      const absoluteId=digest(cookie.slice(11));
      db.prepare('UPDATE sessions SET created=?,last_seen=?,expires=? WHERE id=?').run(clock()-3600,clock(),clock()+900,absoluteId);
      assert.equal((await request('keys',undefined,cookie)).status,401);
      cookie=(await request('login',account)).cookie;
      const activeId=digest(cookie.slice(11)), before=clock();
      db.prepare('UPDATE sessions SET created=?,last_seen=?,expires=? WHERE id=?').run(before-600,before-500,before+400,activeId);
      const prior=db.prepare('SELECT created,last_seen,expires FROM sessions WHERE id=?').get(activeId);
      const peek=await request('session',undefined,cookie);
      assert.deepEqual(peek.body,{authenticated:true});
      assert.equal(peek.headers.has('set-cookie'),false);
      assert.deepEqual(db.prepare('SELECT created,last_seen,expires FROM sessions WHERE id=?').get(activeId),prior);
      await request('keys',undefined,cookie);
      const renewed=db.prepare('SELECT * FROM sessions WHERE id=?').get(activeId);
      assert.ok(renewed.last_seen>=before);
      assert.ok(renewed.expires>prior.expires);
      const cap=clock()-3590;
      db.prepare('UPDATE sessions SET created=?,last_seen=?,expires=? WHERE id=?').run(cap,clock(),clock()+900,activeId);
      const capped=await request('keys',undefined,cookie);
      assert.equal(capped.status,200);
      assert.equal(db.prepare('SELECT expires FROM sessions WHERE id=?').get(activeId).expires,cap+3600);
      assert.ok(Number(capped.headers.get('x-session-ttl'))<=10);
      const duplicate=cookie+'; '+cookie;
      assert.equal((await request('keys',undefined,duplicate)).status,401);
      assert.equal((await request('keys',undefined,'kc_session=not-a-session')).status,401);
    });
  }
  await t.test('password change revokes other browsers and creates one fresh session',async()=>{
    const first=(await request('login',seller)).cookie;
    const other=(await request('login',seller)).cookie;
    const result=await request('password',{current:seller.password,password:'fixture-replacement-password'},first);
    assert.equal(result.status,200);
    assert.notEqual(result.cookie,first);
    assert.equal((await request('keys',undefined,first)).status,401);
    assert.equal((await request('keys',undefined,other)).status,401);
    assert.equal((await request('keys',undefined,result.cookie)).status,200);
  });
});

test('version 4 session upgrade backs up data, expires old cookies and is idempotent',async t=>{
  const directory=await temporary(t);
  const seed=spawnSync(process.execPath,['--input-type=module','-e',`
    const {db,createUser}=await import('./store.mjs');
    const id=createUser('upgraded-admin','fixture-migration-password','admin');
    db.exec('DROP TABLE key_metadata; ALTER TABLE keys DROP COLUMN suspended; DROP INDEX sessions_expiry; ALTER TABLE sessions DROP COLUMN last_seen; ALTER TABLE sessions DROP COLUMN created; PRAGMA user_version=4');
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run('${digest('a'.repeat(64))}',id,Math.floor(Date.now()/1000)+43200);
    db.prepare('INSERT INTO keys(code,user_id,source,hours,created) VALUES(?,?,?,24,unixepoch())').run('LEGACY-day-AB12CD34EF',id,'manual');
    db.close();`],{cwd:import.meta.dirname,env:{...process.env,KEY_CENTER_DATA:directory},encoding:'utf8',windowsHide:true});
  assert.equal(seed.status,0,seed.stderr);
  let current=await start(directory,t);
  assert.deepEqual((await current.request('session',undefined,'kc_session='+'a'.repeat(64))).body,{authenticated:false});
  const login=await current.request('login',{username:'upgraded-admin',password:'fixture-migration-password'});
  assert.equal(login.status,200);
  const first=(await readdir(directory)).filter(name=>name.startsWith('seller.before-web-sessions-'));
  assert.equal(first.length,1);
  const backup=new DatabaseSync(join(directory,first[0]),{readOnly:true});
  assert.equal(backup.prepare('PRAGMA user_version').get().user_version,4);
  assert.equal(backup.prepare('SELECT count(*) AS n FROM sessions').get().n,1);
  assert.equal(backup.prepare('SELECT count(*) AS n FROM keys').get().n,1);
  backup.close();
  await current.stop();
  current=await start(directory,t);
  assert.equal((await current.request('keys',undefined,login.cookie)).body.total,1);
  assert.deepEqual((await readdir(directory)).filter(name=>name.startsWith('seller.before-web-sessions-')),first);
  const db=new DatabaseSync(join(directory,'seller.sqlite'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,6);
  db.close();
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
});
