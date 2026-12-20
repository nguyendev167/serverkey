import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fixture = await mkdtemp(join(tmpdir(), 'serverkey-flows-'));
process.env.KEY_CENTER_DATA = fixture;
const { db, createUser, transaction } = await import('./store.mjs');
const { insertKeys } = await import('./keys.mjs');
const { MAX_KEY_LENGTH } = await import('./public/key-format.mjs');
const { shortenerSettings, saveShortener, createShortLink, isPublicAddress, addShortenerService } = await import('./shortener.mjs');
const { startClaim, finishClaim, flowUser, pendingClaim } = await import('./claim-flow.mjs');
const { statistics, dayOf } = await import('./statistics.mjs');
after(async () => { db.close(); await rm(fixture, { recursive:true, force:true, maxRetries:5, retryDelay:80 }); });
const config = { endpoint:'https://shortener.example/api?api={token}&url={url}', token:'fixture-only-provider-token', responsePath:'data.url' };
function user(name) {
  const id = createUser(name, 'fixture-password');
  db.prepare('UPDATE users SET sharing=1 WHERE id=?').run(id);
  saveShortener(id,config);
  return db.prepare('SELECT * FROM users WHERE id=?').get(id);
}

test('key format covers supported durations, mixed suffixes and uppercase expansion', () => {
  const seller = user('Hnhmod');
  for (const [hours, tag] of [[1,'1h'],[6,'6h'],[12,'12h'],[24,'day'],[72,'3day'],[168,'week'],[720,'month'],[744,'month'],[8760,'365day']]) {
    const [code] = transaction(()=>insertKeys(seller,1,hours,'manual'));
    assert.match(code,new RegExp('^HNHMOD-'+tag+'-[A-Z0-9]{10}$'));
    assert.match(code.slice(-10),/[A-Z]/);
    assert.match(code.slice(-10),/[0-9]/);
  }
  const unicode = user('\uFB03'.repeat(48));
  const [longCode] = transaction(()=>insertKeys(unicode,1,8760,'manual'));
  assert.equal(longCode.length,MAX_KEY_LENGTH);
});

test('provider configuration keeps tokens private and encodes the target once', async () => {
  const seller = user('configuration');
  const settings = shortenerSettings(seller.id);
  assert.equal(settings.hasToken,true);
  assert.equal(JSON.stringify(settings).includes(config.token),false);
  saveShortener(seller.id,{...config,token:''});
  assert.equal(shortenerSettings(seller.id).ready,true);
  const target='https://keys.example/get.php?s=Hnhmod&ticket=a%20b';
  const url=await createShortLink({ ...config, response_path:'data.url' },target,async request=>{
    assert.equal(request.searchParams.get('api'),config.token);
    assert.equal(request.searchParams.get('url'),target);
    return {data:{url:'https://1.1.1.1/short'}};
  });
  assert.equal(url,'https://1.1.1.1/short');
  await assert.rejects(createShortLink({...config,response_path:'data.url'},target,async()=>({data:{url:'http://127.0.0.1/private'}})),/công khai/);
  await assert.rejects(createShortLink({...config,response_path:'data.url'},target,async()=>({data:{url:'javascript:alert(1)'}})),/không hợp lệ/);
  await assert.rejects(createShortLink({...config,response_path:'data.url'},target,async()=>({data:{url:'https://1.1.1.1/?api='+config.token}})),/token API/);
  assert.throws(()=>saveShortener(seller.id,{...config,endpoint:'http://example.com/?api={token}&url={url}'}),/HTTPS/);
  saveShortener(seller.id,{...config,token:'',clearToken:true});
  assert.equal(shortenerSettings(seller.id).hasToken,false);
  for (const address of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.1.1','::1','::ffff:127.0.0.1','fc00::1']) assert.equal(isPublicAddress(address),false);
  for (const address of ['1.1.1.1','::ffff:1.1.1.1','2606:4700:4700::1111']) assert.equal(isPublicAddress(address),true);
});

test('claim flow requires a browser-bound return, survives retries and preserves selected duration', async () => {
  const seller = user('FlowSeller');
  const visitor='c'.repeat(64);
  let destination;
  const shortened=await startClaim(seller,visitor,'https://keys.example',async(_config,url)=>{
    destination=new URL(url);
    return 'https://1.1.1.1/provider-link';
  });
  assert.equal(shortened.url,'https://1.1.1.1/provider-link');
  const initialFlow = db.prepare('SELECT created,expires FROM claim_flows WHERE user_id=?').get(seller.id);
  assert.equal(shortened.expires,initialFlow.expires);
  assert.equal(initialFlow.expires-initialFlow.created,900);
  assert.equal(destination.pathname,'/get.php');
  assert.equal(destination.searchParams.get('s'),'FlowSeller');
  const ticket=destination.searchParams.get('ticket');
  assert.equal(ticket.length,64);
  assert.throws(()=>finishClaim(ticket,'d'.repeat(64)),/vượt link/);
  assert.throws(()=>finishClaim('forged-ticket',visitor),/vượt link/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM keys WHERE user_id=?').get(seller.id).n,0);
  db.prepare('UPDATE users SET hours=168 WHERE id=?').run(seller.id);
  assert.equal(flowUser(ticket,visitor).hours,24);
  const first=finishClaim(ticket,visitor), retry=finishClaim(ticket,visitor);
  assert.deepEqual(retry,first);
  assert.match(first.code,/^FLOWSELLER-day-/);
  assert.deepEqual({...db.prepare('SELECT hours,activated,expires,device FROM keys WHERE code=?').get(first.code)}, {hours:24,activated:null,expires:null,device:null});
  assert.equal(pendingClaim(seller,visitor),null);
  assert.equal(db.prepare('SELECT count(*) AS n FROM keys WHERE user_id=?').get(seller.id).n,1);
  assert.equal(db.prepare("SELECT count FROM daily_activity WHERE user_id=? AND event='returned'").get(seller.id).count,1);
  await startClaim(seller,visitor,'https://keys.example',async(_config,url)=>{destination=new URL(url);return 'https://1.1.1.1/next';});
  db.prepare('UPDATE claim_flows SET expires=0 WHERE user_id=? AND code IS NULL').run(seller.id);
  assert.throws(()=>finishClaim(destination.searchParams.get('ticket'),visitor),/vượt link/);
  await assert.rejects(startClaim(seller,visitor,'https://keys.example',async()=>{throw Error('provider offline');}),/provider offline/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM claim_flows WHERE user_id=? AND code IS NULL').get(seller.id).n,0);
});

test('daily chart uses UTC+7 and counts the first activation of an older key', () => {
  const seller=user('chart-owner');
  const now=Math.floor(Date.now()/1000), start=Math.floor((now+7*3600)/86400)*86400-7*3600;
  const codes=transaction(()=>insertKeys(seller,2,24,'manual'));
  db.prepare('UPDATE keys SET created=?,activated=?,expires=? WHERE code=?').run(start-1,start+1,start+86400,codes[0]);
  const result=statistics(seller,7,{total:2,active:1,new:1,expired:0,revoked:0,claims:0});
  assert.equal(result.daily.at(-2).day,dayOf(start-1));
  assert.equal(result.daily.at(-2).created,1);
  assert.equal(result.daily.at(-1).created,1);
  assert.equal(result.daily.at(-1).activated,1);
  assert.equal(result.daily.reduce((sum,row)=>sum+row.activated,0),1);
  assert.equal(result.partialActivityHistory,true);
});


test('VuotLink preset needs only a token and follows its documented JSON contract', async () => {
  const id = createUser('vuotlink-preset','fixture-password');
  const initial = shortenerSettings(id);
  assert.equal(initial.selectedService,'vuotlink');
  assert.equal(initial.services[0].name,'VuotLink.pro');
  assert.equal(initial.hasToken,false);
  saveShortener(id,{serviceId:'vuotlink',token:'fixture-only-vuotlink-token'});
  const stored = db.prepare('SELECT * FROM shortener_config WHERE user_id=?').get(id);
  assert.equal(stored.endpoint,'https://vuotlink.pro/api?api={token}&url={url}');
  assert.equal(stored.response_path,'shortenedUrl');
  const result = await createShortLink(stored,'https://keys.example/get.php?ticket=example',async request=>{
    assert.equal(request.origin,'https://vuotlink.pro');
    assert.equal(request.pathname,'/api');
    assert.equal(request.searchParams.get('api'),'fixture-only-vuotlink-token');
    assert.equal(request.searchParams.get('url'),'https://keys.example/get.php?ticket=example');
    assert.deepEqual([...request.searchParams.keys()],['api','url']);
    return {status:'success',shortenedUrl:'https://1.1.1.1/short'};
  });
  assert.equal(result,'https://1.1.1.1/short');
  await assert.rejects(createShortLink(stored,'https://keys.example/',async()=>({status:'error',message:'Invalid API call',shortenedUrl:''})),/VuotLink/);
  assert.equal(JSON.stringify(shortenerSettings(id)).includes(stored.token),false);
});

test('custom services are idempotent, infer one result and isolate provider tokens', async () => {
  const id = createUser('custom-services','fixture-password');
  saveShortener(id,{serviceId:'vuotlink',token:'fixture-only-original-token'});
  const service = addShortenerService(id,{name:'Other site',website:'https://other.example'});
  assert.equal(addShortenerService(id,{name:'Other site',website:'https://other.example'}).id,service.id);
  saveShortener(id,{serviceId:service.id,token:''});
  assert.equal(shortenerSettings(id).hasToken,false);
  saveShortener(id,{serviceId:service.id,token:'fixture-only-other-token'});
  const config = db.prepare('SELECT * FROM shortener_config WHERE user_id=?').get(id);
  assert.equal(config.endpoint,'https://other.example/api?api={token}&url={url}');
  assert.equal(config.response_path,'');
  const target='https://keys.example/get.php?s=account&ticket=example';
  const result=await createShortLink(config,target,async()=>({url:target,data:{url:'https://1.1.1.1/short'}}));
  assert.equal(result,'https://1.1.1.1/short');
  await assert.rejects(createShortLink(config,target,async()=>({url:'https://1.1.1.1/a',link:'https://1.1.1.1/b'})),/nhiều link/);
  await assert.rejects(createShortLink(config,target,async()=>({shortenedUrl:target})),/link rút gọn/);
  saveShortener(id,{serviceId:'vuotlink',token:''});
  assert.equal(shortenerSettings(id).hasToken,false);
});

test('version 3 migration keeps each stored token with its endpoint', async () => {
  const builtinId=createUser('migration-vuotlink','fixture-password');
  saveShortener(builtinId,{serviceId:'vuotlink',token:'fixture-migration-vuotlink-token'});
  const customId=createUser('migration-custom','fixture-password');
  saveShortener(customId,{endpoint:'https://custom.example/api?key={token}&target={url}',token:'fixture-migration-custom-token',responsePath:'data.link'});
  const directory=join(fixture,'version3');
  await mkdir(directory);
  const filename=join(directory,'seller.sqlite');
  db.exec("VACUUM INTO '"+filename.replaceAll("'","''")+"'");
  const previous=new DatabaseSync(filename);
  const before=previous.prepare('SELECT user_id,endpoint,token,response_path FROM shortener_config ORDER BY user_id').all();
  previous.exec('DROP TABLE shortener_services; ALTER TABLE shortener_config DROP COLUMN service_id; ALTER TABLE claim_flows DROP COLUMN config_key; DROP TABLE key_metadata; ALTER TABLE keys DROP COLUMN suspended; DROP INDEX sessions_expiry; ALTER TABLE sessions DROP COLUMN last_seen; ALTER TABLE sessions DROP COLUMN created; PRAGMA user_version=3;');
  previous.close();
  const upgrade=()=>spawnSync(process.execPath,['--input-type=module','-e','const {db}=await import(process.argv[1]);db.close();',new URL('./store.mjs',import.meta.url).href],{
    env:{...process.env,KEY_CENTER_DATA:directory},encoding:'utf8',windowsHide:true
  });
  const result=upgrade();
  assert.equal(result.status,0,result.stderr);
  const migrated=new DatabaseSync(filename);
  assert.equal(migrated.prepare('PRAGMA user_version').get().user_version,6);
  assert.deepEqual(migrated.prepare('SELECT user_id,endpoint,token,response_path FROM shortener_config ORDER BY user_id').all(),before);
  assert.equal(migrated.prepare('SELECT service_id FROM shortener_config WHERE user_id=?').get(builtinId).service_id,'vuotlink');
  const custom=migrated.prepare('SELECT service_id FROM shortener_config WHERE user_id=?').get(customId).service_id;
  assert.equal(migrated.prepare('SELECT user_id FROM shortener_services WHERE id=?').get(custom).user_id,customId);
  migrated.close();
  assert.equal((await readdir(directory)).filter(name=>name.startsWith('seller.before-shortener-services-')).length,1);
  assert.equal(upgrade().status,0);
  assert.equal((await readdir(directory)).filter(name=>name.startsWith('seller.before-shortener-services-')).length,1);
});


test('provider changes supersede pending work and late replies keep the new flow intact', async () => {
  const seller=user('pending-provider');
  const visitor='e'.repeat(64);
  let completeOld;
  const old=startClaim(seller,visitor,'https://keys.example',async()=>new Promise(resolve=>{completeOld=resolve;}));
  saveShortener(seller.id,{serviceId:'vuotlink',token:'fixture-new-provider-token'});
  let calls=0;
  const shorten=async()=>{calls++;return 'https://1.1.1.1/new-provider';};
  const current=await startClaim(seller,visitor,'https://keys.example',shorten);
  assert.equal(current.url,'https://1.1.1.1/new-provider');
  assert.deepEqual(await startClaim(seller,visitor,'https://keys.example',shorten),current);
  assert.equal(calls,1);
  const rejected=assert.rejects(old,/hết hiệu lực/);
  completeOld('https://1.1.1.1/old-provider');
  await rejected;
  const flow=db.prepare('SELECT short_url FROM claim_flows WHERE user_id=? AND code IS NULL').get(seller.id);
  assert.equal(flow.short_url,current.url);
});


test('unfinished tasks resume for the same browser without extending their expiry', async () => {
  const seller=user('resume-task'), other=user('resume-other');
  const visitor='a'.repeat(64);
  let calls=0;
  const shorten=async()=>{calls++;return 'https://1.1.1.1/task-'+calls;};
  const first=await startClaim(seller,visitor,'https://keys.example',shorten);
  assert.deepEqual(pendingClaim(seller,visitor),first);
  assert.equal(pendingClaim(seller,''),null);
  assert.equal(pendingClaim(seller,'b'.repeat(64)),null);
  assert.equal(pendingClaim(other,visitor),null);
  const expires=first.expires-120;
  db.prepare('UPDATE claim_flows SET expires=? WHERE user_id=?').run(expires,seller.id);
  assert.deepEqual(await startClaim(seller,visitor,'https://keys.example',shorten),{...first,expires});
  assert.deepEqual(pendingClaim(seller,visitor),{...first,expires});
  assert.equal(calls,1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM keys WHERE user_id=?').get(seller.id).n,0);
  saveShortener(seller.id,{serviceId:'vuotlink',token:'fixture-resume-new-token'});
  assert.equal(pendingClaim(seller,visitor),null);
  const next=await startClaim(seller,visitor,'https://keys.example',shorten);
  assert.equal(calls,2);
  assert.notEqual(next.url,first.url);
  assert.deepEqual(pendingClaim(seller,visitor),next);
});

test('15-minute limit also expires old hour-long links and rejects late provider replies', async () => {
  const seller=user('expired-task'), visitor='f'.repeat(64);
  let destination;
  await startClaim(seller,visitor,'https://keys.example',async(_config,url)=>{destination=new URL(url);return 'https://1.1.1.1/legacy-task';});
  const now=Math.floor(Date.now()/1000);
  db.prepare('UPDATE claim_flows SET created=?,expires=? WHERE user_id=?').run(now-900,now+2700,seller.id);
  assert.equal(pendingClaim(seller,visitor),null);
  assert.equal(flowUser(destination.searchParams.get('ticket'),visitor),null);
  assert.throws(()=>finishClaim(destination.searchParams.get('ticket'),visitor),/vượt link/);
  let completeOld;
  const old=startClaim(seller,visitor,'https://keys.example',async()=>new Promise(resolve=>{completeOld=resolve;}));
  db.prepare('UPDATE claim_flows SET created=?,expires=? WHERE user_id=?').run(now-900,now+2700,seller.id);
  const next=await startClaim(seller,visitor,'https://keys.example',async()=> 'https://1.1.1.1/new-task');
  const rejected=assert.rejects(old,/hết hiệu lực/);
  completeOld('https://1.1.1.1/late-task');
  await rejected;
  assert.deepEqual(pendingClaim(seller,visitor),next);
  const flow=db.prepare('SELECT created,expires FROM claim_flows WHERE user_id=?').get(seller.id);
  assert.equal(flow.expires-flow.created,900);
  assert.equal(db.prepare('SELECT count(*) AS n FROM keys WHERE user_id=?').get(seller.id).n,0);
});
