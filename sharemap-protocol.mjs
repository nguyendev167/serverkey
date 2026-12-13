import { sharemapApi, sharemapSequence } from './sharemap.mjs';

const check = (condition, message, status = 400) => {
  if (!condition) throw Object.assign(new Error(message), { status });
};
const roles = { myplayer: 'self', teammate: 'ally', enemy: 'opponent', unknown: 'neutral' };

export function nativeSnapshot(input) {
  check(input && typeof input === 'object' && !Array.isArray(input), 'data phải là snapshot JSON.');
  const source = {}, entities = [];
  let count = 0;
  for (const [group, kind] of [['heroes', 'hero'], ['monsters', 'monster'], ['organs', 'tower']]) {
    const values = input[group] ?? [];
    check(Array.isArray(values) && (count += values.length) <= 256, 'Snapshot tối đa 256 đối tượng.');
    const identities = new Set();
    source[group] = values.map((item, index) => {
      check(item && typeof item === 'object' && !Array.isArray(item), 'Đối tượng không hợp lệ.');
      check(Number.isSafeInteger(item.id) && item.id > 0, 'id cần là số nguyên dương.');
      check(item.instanceId === undefined || (Number.isSafeInteger(item.instanceId) && item.instanceId > 0), 'instanceId không hợp lệ.');
      for (const axis of ['x', 'y', 'z']) check(Number.isFinite(item[axis]) && Math.abs(item[axis]) < 1e9, 'Tọa độ thế giới không hợp lệ.');
      check(Number.isFinite(item.hp) && item.hp >= 0 && Number.isFinite(item.maxHp) && item.maxHp >= 0, 'hp/maxHp không hợp lệ.');
      check(item.alive === undefined || typeof item.alive === 'boolean', 'alive không hợp lệ.');
      check(item.exists === undefined || typeof item.exists === 'boolean', 'exists không hợp lệ.');
      const role = item.role ?? 'unknown', side = item.side ?? 'unknown';
      check(Object.hasOwn(roles, role) && ['ally', 'enemy', 'unknown'].includes(side), 'role/side không hợp lệ.');
      check(item.camp === undefined || (Number.isSafeInteger(item.camp) && item.camp >= 0), 'camp không hợp lệ.');
      const id = `${group}_${item.instanceId ?? (String(item.id) + '_' + index)}`;
      check(!identities.has(id), 'instanceId bị trùng trong nhóm.'); identities.add(id);
      const value = { id: item.id, ...(item.instanceId ? { instanceId: item.instanceId } : {}), x: item.x, y: item.y, z: item.z,
        hp: item.hp, maxHp: item.maxHp, alive: item.alive !== false && item.maxHp > 0, exists: item.exists !== false, role, side, camp: item.camp ?? 0 };
      // Same X/Z projection as the public v12 viewer: 288 px / 60000 units.
      const x = .5 + item.x / 125000, y = .5 - item.z / 125000;
      if (value.alive && value.exists && item.hp >= 1 && x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        entities.push({ id, kind, name: (kind === 'hero' ? 'Hero ' : kind === 'tower' ? 'Trụ ' : 'Quái ') + item.id,
          team: kind === 'tower' ? (side === 'ally' ? 'ally' : side === 'enemy' ? 'opponent' : 'neutral') : roles[role],
          x, y, health: Math.min(1, item.hp / item.maxHp) });
      }
      return value;
    });
  }
  return { source, entities };
}

export function nativeSharemapApi(req, url, body) {
  const call = (path, data = {}, headers = req.headers, method = req.method) => sharemapApi({ ...req, method, headers }, new URL(path, url.origin), data);
  const route = req.method + ' ' + url.pathname;
  if (route === 'POST /sharemap/api/create.php') {
    const result = call('/api/sharemap/sessions', body);
    return { code: result.code, token: result.publishToken, expires: result.expires, url: result.viewerPath };
  }
  if (route === 'GET /sharemap/api/state.php') {
    const result = call('/api/sharemap/state?code=' + encodeURIComponent(url.searchParams.get('code') ?? ''));
    return { code: result.code, title: result.title, pending: result.frame === null,
      updated_at: result.updatedAt === null ? null : Math.floor(result.updatedAt / 1000),
      expires: result.expires, serverTime: result.serverTime, status: result.status,
      ...(url.searchParams.get('compact') === '1' ? {} : { frame: result.frame ? { sequence: result.frame.sequence, entities: result.frame.entities } : null }),
      data: result.frame ? { ...(result.frame.nativeData ?? {}), _serverMs: result.updatedAt } : {} };
  }
  if (route === 'POST /sharemap/api/update.php' || route === 'POST /sharemap/api/end.php') {
    check(typeof body.token === 'string' && /^[a-f0-9]{64}$/.test(body.token), 'Token không hợp lệ.', 401);
    const headers = { ...req.headers, authorization: 'Bearer ' + body.token };
    const sequence = sharemapSequence({ ...req, headers }, body.code);
    if (route.endsWith('/end.php')) return call('/api/sharemap/close', { code: body.code }, headers);
    const snapshot = nativeSnapshot(body.data);
    return call('/api/sharemap/publish', { code: body.code, sequence, entities: snapshot.entities, nativeData: snapshot.source }, headers);
  }
  check(false, 'Không tìm thấy API sharemap.', 404);
}
