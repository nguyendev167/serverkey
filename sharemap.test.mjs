import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

test('sharemap HTTP lifecycle, publisher isolation and revocation', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sharemap-test-'));
  const proc = spawn(process.execPath, ['server.mjs'], { cwd: import.meta.dirname,
    env: { ...process.env, KEY_CENTER_DATA: directory, HOST: '127.0.0.1', PORT: '0', APP_ORIGIN: '' }, windowsHide: true });
  const exited = once(proc, 'exit');
  let db;
  t.after(async () => { db?.close(); proc.kill(); await exited; await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const [line] = await Promise.race([once(proc.stdout, 'data'), exited.then(() => { throw Error('Server failed to start'); })]);
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  db = new DatabaseSync(join(directory, 'seller.sqlite'));
  db.exec("PRAGMA busy_timeout=5000; INSERT INTO users(id,username,salt,password_hash,created,role,share_id) VALUES(1,'fixture','unused','unused',unixepoch(),'seller','fixture-share');");
  const insert = db.prepare("INSERT INTO keys(code,user_id,source,hours,created) VALUES(?,1,'test',24,unixepoch())");
  insert.run('FIXTURE-day-AB12CD34EF'); insert.run('FIXTURE-day-CD34EF56GH');
  const key = 'FIXTURE-day-AB12CD34EF', key2 = 'FIXTURE-day-CD34EF56GH', device = 'local-fixture-device-001';
  async function request(path, body, expected = 200, token, overrides = {}) {
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { Origin: origin,
      'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...overrides }, body: body ? JSON.stringify(body) : undefined });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  const create = (body = { key, device }, status = 200) => request('/api/sharemap/sessions', body, status);
  const state = (code, status = 200) => request('/api/sharemap/state?code=' + code, null, status);
  const point = { id: 'one', name: '<img src=x onerror=alert(1)>', x: .25, y: .75, team: 'ally', health: .8 };
  let session;
  await t.test('page, assets and unchanged activation contract', async () => {
    for (const path of ['/sharemap/', '/sharemap', '/sharemap/viewer.js', '/sharemap/style.css']) {
      const result = await fetch(origin + path); assert.equal(result.status, 200);
      assert.equal(result.headers.get('cache-control'), 'no-store');
    }
    const redirect = await fetch(origin + '/sharemap?code=0123', { redirect: 'manual' });
    assert.equal(redirect.headers.get('location'), '/sharemap/?code=0123');
    for (const [file, type] of [['css/style-v12.css','text/css'], ['js/app-v12.js','text/javascript'], ['minimap/map.png','image/png']]) {
      const asset = await fetch(origin + '/sharemap/' + file);
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get('content-type').split(';')[0], type);
      await asset.arrayBuffer();
    }
    await create(undefined, 403);
    await create({ key, device: 'wrong' }, 400);
    const activated = await request('/api/activate', { code: key, device });
    assert.deepEqual(Object.keys(activated), ['expires']);
    await request('/api/activate', { code: key2, device });
    await create({ key, device: 'another-local-device' }, 403);
    session = await create({ key: key.toLowerCase(), device, title: 'Local fixture' });
    assert.match(session.code, /^(?!0000)\d{4}$/); assert.match(session.publishToken, /^[a-f0-9]{64}$/);
    assert.equal(session.viewerPath, '/sharemap/?code=' + session.code);
    assert.ok(session.expires <= Date.now() / 1000 + 86400);
    assert.equal((await state(session.code)).status, 'waiting');
  });
  const publish = (body, status = 200, token = session.publishToken, headers) => request('/api/sharemap/publish', { code: session.code, ...body }, status, token, headers);
  await t.test('publisher token and strict frame validation', async () => {
    await publish({ sequence: 0, entities: [] }, 401, '');
    await publish({ sequence: 0, entities: [] }, 401, 'a'.repeat(64));
    const other = await create({ key: key2, device });
    await publish({ sequence: 0, entities: [] }, 401, other.publishToken);
    await publish({ sequence: 0, entities: [] }, 403, session.publishToken, { Origin: 'https://wrong.invalid' });
    await publish({ sequence: 0, entities: [] }, 415, session.publishToken, { 'Content-Type': 'text/plain' });
    await publish({ sequence: 0, entities: [], padding: 'a'.repeat(116000) }, 413);
    await publish({ sequence: 0, entities: [{ ...point, x: 1.2 }] }, 400);
    await publish({ sequence: 0, entities: [{ ...point, x: '0.2' }] }, 400);
    await publish({ sequence: 0, entities: [point, point] }, 400);
    await publish({ sequence: 0, entities: [{ ...point, health: -1 }] }, 400);
    await publish({ sequence: -1, entities: [] }, 400);
    await publish({ sequence: 0, entities: Array.from({ length: 257 }, (_, i) => ({ ...point, id: String(i) })) }, 400);
    await publish({ sequence: 0, entities: [point] });
    const result = await state(session.code.toLowerCase());
    assert.equal(result.status, 'live'); assert.equal(result.frame.entities[0].x, .25);
    for (const secret of [session.publishToken, key, device, 'token_hash', 'device_hash']) assert.ok(!JSON.stringify(result).includes(secret));
    await publish({ sequence: 0, entities: [] }, 409);
    await publish({ sequence: 1, entities: [] }, 429);
  });
  await t.test('staleness, empty snapshots, rotation and close', async () => {
    db.prepare('UPDATE sharemap_sessions SET updated = ? WHERE code = ?').run(Date.now() - 6000, session.code);
    assert.equal((await state(session.code)).status, 'stale');
    await publish({ sequence: 1, entities: [] });
    assert.deepEqual((await state(session.code)).frame.entities, []);
    const old = session; session = await create();
    assert.notEqual(session.code, old.code);
    assert.notEqual(session.publishToken, old.publishToken);
    await state(old.code, 404);
    await request('/api/sharemap/publish', { code: old.code, sequence: 2, entities: [] }, 401, old.publishToken);
    await request('/api/sharemap/close', { code: session.code }, 401);
    await request('/api/sharemap/close', { code: session.code }, 200, session.publishToken);
    await state(session.code, 404);
  });
  await t.test('process death expires lease; closed code and token cannot revive', async () => {
    session = await create();
    db.prepare('UPDATE sharemap_sessions SET created = ? WHERE code = ?').run(Math.floor(Date.now()/1000)-16, session.code);
    await state(session.code, 404);
    await publish({ sequence: 0, entities: [] }, 401);
    const dead = session;
    session = await create();
    assert.notEqual(session.code, dead.code); assert.notEqual(session.publishToken, dead.publishToken);
    await create({ key, device, shareCode: dead.code }, 409);
    await publish({ sequence: 0, entities: [] });
    db.prepare('UPDATE sharemap_sessions SET updated = ? WHERE code = ?').run(Date.now()-16000, session.code);
    await publish({ sequence: 1, entities: [] }, 404);
    await state(session.code, 404);
  });
  await t.test('native PHP paths, authenticated create, world projection and token envelope', async () => {
    await request('/sharemap/api/create.php', {}, 400);
    const legacy = await request('/sharemap/api/create.php', { key, device });
    const data = { heroes: [{ id: 101, instanceId: 1, x: 12000, y: 100, z: -8000, hp: 850, maxHp: 1000, role: 'myplayer', camp: 1 }], monsters: [], organs: [] };
    await request('/sharemap/api/update.php', { code: legacy.code, data }, 401);
    await request('/sharemap/api/update.php', { code: legacy.code, token: legacy.token, data });
    const raw = await request('/sharemap/api/state.php?code=' + legacy.code);
    assert.equal(raw.pending, false); assert.equal(raw.data.heroes[0].z, -8000);
    assert.ok(raw.data._serverMs > 0); assert.ok(raw.updated_at < raw.data._serverMs);
    const normalized = await state(legacy.code);
    assert.equal(normalized.frame.entities[0].x, .596); assert.equal(normalized.frame.entities[0].y, .5640000000000001);
    assert.equal(normalized.frame.entities[0].team, 'self');
    const malformed = { ...data, heroes: [{ ...data.heroes[0], x: 'bad' }] };
    await request('/sharemap/api/update.php', { code: legacy.code, token: legacy.token, data: malformed }, 400);
    await request('/sharemap/api/end.php', { code: legacy.code, token: legacy.token });
    await request('/sharemap/api/state.php?code=' + legacy.code, null, 404);
    const loading = await request('/sharemap/api/create.php', { key, device });
    await request('/sharemap/api/update.php', { code: loading.code, token: loading.token,
      data: { heroes: [{ ...data.heroes[0], hp: 0, maxHp: 0 }], monsters: [], organs: [] } });
    const loadingState = await request('/sharemap/api/state.php?code=' + loading.code);
    assert.equal(loadingState.data.heroes[0].alive, false);
    assert.deepEqual(loadingState.frame.entities, []);
    await create({ key, device, shareCode: '0000' }, 400);
    const first = await create({ key, device, shareCode: '1111' });
    await create({ key: key2, device, shareCode: first.code }, 409);
  });
  await t.test('key/account changes invalidate reads and writes immediately', async () => {
    for (const [sql, restore, args] of [
      ["UPDATE keys SET revoked=1 WHERE code=?", "UPDATE keys SET revoked=0 WHERE code=?", [key]],
      ["UPDATE keys SET suspended=1 WHERE code=?", "UPDATE keys SET suspended=0 WHERE code=?", [key]],
      ["UPDATE keys SET expires=unixepoch()-1 WHERE code=?", "UPDATE keys SET expires=unixepoch()+86400 WHERE code=?", [key]],
      ["UPDATE users SET enabled=0 WHERE id=1", "UPDATE users SET enabled=1 WHERE id=1", []],
    ]) {
      session = await create(); db.prepare(sql).run(...args);
      await state(session.code, 404); await publish({ sequence: 0, entities: [] }, 404);
      db.prepare(restore).run(...args);
    }
    session = await create();
    db.prepare('UPDATE sharemap_sessions SET expires=unixepoch()-1 WHERE code=?').run(session.code);
    await state(session.code, 404);
    session = await create();
    await request('/api/reset', { code: key });
    await state(session.code, 404); await publish({ sequence: 0, entities: [] }, 404);
    await request('/api/activate', { code: key, device: 'rebound-fixture-device' });
    await state(session.code, 404);
    await state('bad-code', 400);
    await request('/api/sharemap/not-found', null, 404);
  });
});
