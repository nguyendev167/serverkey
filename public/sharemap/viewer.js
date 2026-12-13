let pipWindow = null;
const $ = id => document.getElementById(id) ?? pipWindow?.document.getElementById(id);
const colors = { self: '#c0f38f', ally: '#61baff', opponent: '#fa8888', neutral: '#dfc780' };
let activeCode = '', generation = 0, timer, controller, lastFrame = -1, lastUpdated = 0;
let serverOffset = 0, expires = 0, failures = 0;
let currentFrame = null, reversed = false, chosenPlayer = '', rosterSignature = '';
const paused = () => document.hidden && !pipWindow;
const svgNode = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
};
function status(value, message) {
  $('connection').dataset.status = value;
  $('connection').lastElementChild.textContent = message;
}
function empty(title, description) {
  $('empty-state').hidden = false;
  $('empty-title').textContent = title;
  $('empty-description').textContent = description;
  $('entities').replaceChildren();
  $('entity-count').textContent = '0';
  lastFrame = -1;
  currentFrame = null;
}
function draw(frame) {
  currentFrame = frame;
  $('empty-state').hidden = true;
  if (lastFrame === frame.sequence) return;
  const fragment = document.createDocumentFragment();
  const roster = frame.entities.filter(point => point.kind === 'hero' && ['self', 'ally'].includes(point.team));
  const signature = roster.map(point => point.id + point.name).join('|');
  if (signature !== rosterSignature) {
    const options = [new Option('Theo thiết bị gửi', ''), ...roster.map(point => new Option(point.name, point.id))];
    $('player').replaceChildren(...options);
    if (!roster.some(point => point.id === chosenPlayer)) chosenPlayer = '';
    $('player').value = chosenPlayer;
    rosterSignature = signature;
  }
  for (const point of frame.entities) {
    const x = (reversed ? 1 - point.x : point.x) * 1000, y = (reversed ? 1 - point.y : point.y) * 1000;
    const team = chosenPlayer && ['self', 'ally'].includes(point.team) && point.kind === 'hero' ? (point.id === chosenPlayer ? 'self' : 'ally') : point.team;
    const group = svgNode('g', { class: 'entity', transform: `translate(${x} ${y})` });
    const title = svgNode('title', {});
    title.textContent = point.name;
    group.append(title, svgNode('circle', { r: 24, fill: '#07111a', opacity: .85 }));
    if (point.kind === 'tower') group.append(svgNode('path', { d: 'M-12 15V-15H-5V-8H5V-15H12V15Z', fill: colors[team], stroke: '#0c1610', 'stroke-width': 2 }));
    else if (point.kind === 'monster') group.append(svgNode('path', { d: 'M0 -15L15 0L0 15L-15 0Z', fill: '#efb868', stroke: '#0c1610', 'stroke-width': 2 }));
    else group.append(svgNode('circle', { r: 12, fill: colors[team], stroke: '#0c1610', 'stroke-width': 3 }));
    const text = svgNode('text', { x: x > 850 ? -28 : 28, y: 7, 'text-anchor': x > 850 ? 'end' : 'start' });
    text.textContent = point.name;
    group.append(text);
    if (point.health !== undefined) group.append(svgNode('circle', { r: 21, fill: 'none', stroke: '#32434c', 'stroke-width': 4 }), svgNode('circle', { r: 21, fill: 'none', stroke: colors[team], 'stroke-width': 4, pathLength: 100, 'stroke-dasharray': `${point.health * 100} 100`, transform: 'rotate(-90)' }));
    fragment.append(group);
  }
  $('entities').replaceChildren(fragment);
  $('entity-count').textContent = String(frame.entities.length);
  $('frame-number').textContent = 'KHUNG ' + frame.sequence;
  lastFrame = frame.sequence;
}
function clock() {
  const now = Date.now() + serverOffset;
  $('last-update').textContent = lastUpdated ? `${Math.max(0, Math.floor((now - lastUpdated) / 1000))} giây trước` : '—';
  const remaining = Math.max(0, Math.floor(expires - now / 1000));
  $('remaining').textContent = expires ? `${Math.floor(remaining / 60)}p ${remaining % 60}s` : '—';
}
async function poll(version) {
  if (version !== generation || !activeCode || paused()) return;
  controller = new AbortController();
  const requestController = controller;
  const timeout = setTimeout(() => requestController.abort(), 8000);
  let terminal = false;
  try {
    const response = await fetch('/sharemap/api/state.php?code=' + encodeURIComponent(activeCode), { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
    const data = await response.json();
    if (version !== generation) return;
    if (!response.ok) {
      terminal = response.status === 400 || response.status === 404;
      throw new Error(data.error || 'Không đọc được dữ liệu.');
    }
    failures = 0;
    serverOffset = data.serverTime - Date.now();
    expires = data.expires;
    lastUpdated = data.data?._serverMs ?? null;
    $('session-title').textContent = data.title;
    $('copy').disabled = false;
    clock();
    if (data.status === 'live') {
      status('live', 'Đang trực tiếp');
      $('message').textContent = 'Đã kết nối. Vị trí được cập nhật tự động.';
      draw(data.frame);
      if (!data.frame.entities.length) empty('Chưa có điểm hiển thị', 'Thiết bị đã kết nối và gửi danh sách rỗng.');
    } else if (data.status === 'waiting') {
      status('waiting', 'Chờ dữ liệu');
      $('message').textContent = 'Mã hợp lệ. Đang chờ thiết bị gửi khung đầu tiên.';
      empty('Đã kết nối phiên', 'Chờ thiết bị bắt đầu gửi vị trí.');
    } else {
      status('stale', 'Dữ liệu đã cũ');
      $('message').textContent = 'Thiết bị đã ngừng cập nhật quá 15 giây.';
      empty('Đang chờ thiết bị', 'Tọa độ cũ đã được ẩn. Bản đồ tự tiếp tục khi có dữ liệu mới.');
    }
  } catch (error) {
    if (version !== generation) return;
    failures++;
    status('error', terminal ? 'Phiên không hoạt động' : 'Đang kết nối lại');
    $('message').textContent = terminal ? error.message : 'Mất kết nối. Tự thử lại sau ít giây.';
    empty(terminal ? 'Kiểm tra lại mã chia sẻ' : 'Kết nối bị gián đoạn', terminal ? 'Phiên đã đóng, hết hạn hoặc mã không đúng.' : 'Vị trí cũ được ẩn cho đến khi kết nối trở lại.');
    if (terminal) { $('copy').disabled = true; expires = 0; lastUpdated = 0; clock(); }
  } finally {
    clearTimeout(timeout);
    if (version === generation && !terminal && !paused()) timer = setTimeout(() => poll(version), failures ? Math.min(10000, 1000 * 2 ** Math.min(failures, 4)) : 220);
  }
}
function connect(value) {
  const code = value.trim().toUpperCase();
  clearTimeout(timer); controller?.abort(); generation++;
  activeCode = ''; lastFrame = -1; lastUpdated = 0; expires = 0; failures = 0;
  $('copy').disabled = true;
  $('session-title').textContent = 'Chưa có phiên';
  $('frame-number').textContent = 'CHƯA CÓ DỮ LIỆU';
  clock();
  chosenPlayer = ''; rosterSignature = ''; $('player').replaceChildren(new Option('Theo thiết bị gửi', ''));
  if (!/^(?!0000)\d{4}$/.test(code)) {
    status('error', 'Mã không hợp lệ');
    $('message').textContent = 'Mã chia sẻ gồm 4 chữ số, từ 0001 đến 9999.';
    empty('Mã chưa hợp lệ', 'Sao chép đầy đủ mã từ thiết bị gửi.');
    return;
  }
  activeCode = code;
  $('code').value = code;
  history.replaceState(null, '', '/sharemap/?code=' + code);
  status('waiting', 'Đang kết nối');
  empty('Đang kết nối', 'Đang đọc dữ liệu của phiên chia sẻ.');
  poll(generation);
}
$('join-form').addEventListener('submit', event => { event.preventDefault(); connect($('code').value); });
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.origin + '/sharemap/?code=' + activeCode); $('message').textContent = 'Đã sao chép liên kết xem bản đồ.'; }
  catch { $('message').textContent = 'Sao chép liên kết trên thanh địa chỉ của trình duyệt.'; }
});
$('fullscreen').addEventListener('click', async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.querySelector('.viewport-panel').requestFullscreen(); }
  catch { $('message').textContent = 'Trình duyệt chưa hỗ trợ toàn màn hình.'; }
});
$('flip').addEventListener('click', () => {
  reversed = !reversed;
  $('flip').setAttribute('aria-pressed', String(reversed));
  $('flip').textContent = reversed ? 'Khôi phục hướng gốc' : 'Đảo vị trí 180°';
  if (currentFrame) { lastFrame = -1; draw(currentFrame); }
});
$('zoom').addEventListener('input', event => {
  const zoom = Number(event.target.value);
  $('zoom-layer').setAttribute('transform', `translate(500 500) scale(${zoom}) translate(-500 -500)`);
  $('zoom-value').value = zoom.toFixed(1) + '×';
});
$('player').addEventListener('change', event => {
  chosenPlayer = event.target.value;
  if (currentFrame) { lastFrame = -1; draw(currentFrame); }
});
$('pip').addEventListener('click', async () => {
  if (pipWindow) { pipWindow.close(); return; }
  if (!window.documentPictureInPicture) { $('message').textContent = 'Trình duyệt này chưa hỗ trợ bản đồ nổi. Có thể dùng nút toàn màn hình.'; return; }
  const panel = document.querySelector('.viewport-panel');
  const marker = document.createComment('map-home');
  try {
    pipWindow = await window.documentPictureInPicture.requestWindow({ width: 640, height: 740 });
    const style = pipWindow.document.createElement('link'); style.rel = 'stylesheet'; style.href = location.origin + '/sharemap/style.css';
    pipWindow.document.head.append(style);
    panel.before(marker); pipWindow.document.body.append(panel);
    $('pip').textContent = 'Đóng bản đồ nổi';
    pipWindow.addEventListener('pagehide', () => {
      marker.replaceWith(panel); pipWindow = null; $('pip').textContent = 'Bản đồ nổi';
      clearTimeout(timer); controller?.abort(); generation++; if (activeCode && !paused()) poll(generation);
    }, { once: true });
    clearTimeout(timer); controller?.abort(); generation++; if (activeCode) poll(generation);
  } catch { pipWindow = null; marker.remove(); $('message').textContent = 'Không mở được bản đồ nổi trong trình duyệt này.'; }
});
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer); controller?.abort(); generation++;
  if (!paused() && activeCode) poll(generation);
});
window.addEventListener('pagehide', () => { clearTimeout(timer); controller?.abort(); generation++; });
setInterval(clock, 1000);
const initial = new URLSearchParams(location.search).get('code');
if (initial) connect(initial);
