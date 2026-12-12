import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fixture = await mkdtemp(join(tmpdir(), 'serverkey-flows-'));
process.env.KEY_CENTER_DATA = fixture;
const { db, createUser, transaction } = await import('./store.mjs');
const { insertKeys } = await import('./keys.mjs');
const { MAX_KEY_LENGTH } = await import('./public/key-format.mjs');
const { shortenerSettings, saveShortener, createShortLink, isPublicAddress } = await import('./shortener.mjs');
const { startClaim, finishClaim, flowUser } = await import('./claim-flow.mjs');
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
  for (const [hours, tag] of [[1,'1H'],[6,'6H'],[12,'12H'],[24,'DAY'],[72,'3DAY'],[168,'WEEK'],[720,'MON'],[744,'MON'],[8760,'365DAY']]) {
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
  assert.deepEqual(shortened,{url:'https://1.1.1.1/provider-link'});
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
  assert.match(first.code,/^FLOWSELLER-DAY-/);
  assert.equal(db.prepare('SELECT hours FROM keys WHERE code=?').get(first.code).hours,24);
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
