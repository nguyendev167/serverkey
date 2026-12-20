import { MAX_KEY_LENGTH, KEY_SUFFIX_LENGTH } from '/key-format.mjs';
import { APP_BRAND } from '/branding.mjs';

const app = document.querySelector('#app');
const params = new URLSearchParams(location.search);
const page = location.pathname;
const adminMode = page.startsWith('/admin/');
const sellerUrl = (tab = 'overview') => '/seller/index.php?tab=' + tab;
const sections = {
  overview: ['Tổng quan', 'grid'], keys: ['Key', 'key'], getkey: ['Link nhận key', 'link'],
  branding: ['Giao diện menu', 'palette'], account: ['Tài khoản', 'user']
};
const titles = { overview: 'Tổng quan', keys: 'Quản lý key', getkey: 'Link lấy key', branding: 'Thương hiệu menu', account: 'Tài khoản', stats:'Thống kê của tôi', keydetail:'Chi tiết key' };
const statusNames = { new: 'Chưa kích hoạt', active: 'Đang dùng', expired: 'Hết hạn', revoked: 'Đã thu hồi', suspended:'Tạm ngưng' };
const durationNames = { 1: '1 giờ', 6: '6 giờ', 12: '12 giờ', 24: '1 ngày · 24 giờ', 72: '3 ngày · 72 giờ', 168: '7 ngày · 168 giờ', 720: '30 ngày · 720 giờ', 744: '31 ngày · 744 giờ' };
const tab = Object.hasOwn(titles, params.get('tab')) ? params.get('tab') : 'overview';
const icons = {
  arrow:'<path d="M5 12h14m-7-7 7 7-7 7"/>', user:'<circle cx="12" cy="7.5" r="4"/><path d="M3.5 21a8.5 8.5 0 0 1 17 0"/>',
  shield:'<path d="m12 2 8 3.5v6.2c0 4.5-3.4 8.1-8 10.3-4.6-2.2-8-5.8-8-10.3V5.5z"/>',
  eye:'<path d="M1.5 12s3.6-7 10.5-7 10.5 7 10.5 7-3.6 7-10.5 7S1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  hidden:'<path d="m3 3 18 18M10 5c7-1 12 7 12 7s-1.4 2.6-4 4.6M6.3 6.3A19 19 0 0 0 2 12s3.7 7 10 7c1.6 0 3.2-.4 4.4-1"/>',
  key:'<path d="M14.8 3.3a5.4 5.4 0 0 0-6.5 6.9L2 16.5V21h4.4v-2.8h2.8v-2.7l2-2a5.5 5.5 0 1 0 3.6-10.2Z"/><path d="M15.7 6.8h.1"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  link:'<path d="m9 15 6-6m-5 0 2.3-2.3a4.5 4.5 0 0 1 6.4 6.4L16 16m-2-1-2.3 2.3a4.5 4.5 0 0 1-6.4-6.4L8 8"/>',
  palette:'<path d="M12 3a9 9 0 1 0 0 18c2 0 2.6-1.5 1.8-2.8-.9-1.6.2-3.2 2.2-3.2h1.6c2.1 0 3.4-1.5 3.4-3.3A9 9 0 0 0 12 3Z"/><path d="M7.5 11h.1m2-4h.1m4.1-.3h.1m3.1 3h.1"/>',
  logout:'<path d="M10 4H4v16h6m-1-8h12m-4-4 4 4-4 4"/>',
  menu:'<path d="M3 6h18M3 12h18M3 18h18"/>', close:'<path d="m5 5 14 14M19 5 5 19"/>',
  copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V4H3v13h5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
};
const ico = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const maskedKey = code => '••••' + code.slice(-KEY_SUFFIX_LENGTH);
const time = seconds => seconds ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(seconds * 1000) : '—';
const number = n => Number(n).toLocaleString('vi-VN');
const feedback = '<div class="feedback" role="status" aria-live="polite"></div>';
const $ = (query, el = app) => el.querySelector(query);
let state, seller, brand;
let toastTimer, sessionTimer;
function loginLocation() { return adminMode ? '/admin/login.php' : '/seller/login.php'; }
function scheduleSession(ttl) {
  const seconds = Number(ttl);
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > 3600) return;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(checkWebSession, seconds * 1000 + 100);
}
async function checkWebSession() {
  if (!seller) return;
  try {
    const result = await api('session');
    if (!result.authenticated) location.replace(loginLocation());
  } catch { location.replace(loginLocation()); }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && seller) void checkWebSession();
});

async function api(action, data) {
  const res = await fetch('/api/' + action, data === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  scheduleSession(res.headers.get('X-Session-TTL'));
  if (action === 'logout') clearTimeout(sessionTimer);
  const result = await res.json();
  if (!res.ok) {
    if (res.status === 401 && seller && action !== 'password') location.replace(adminMode ? '/admin/login.php' : '/seller/login.php');
    throw Error(result.error || 'Không thể hoàn tất thao tác.');
  }
  return result;
}
function toast(message) {
  clearTimeout(toastTimer);
  const target = document.querySelector('#toast');
  target.textContent = message;
  toastTimer = setTimeout(() => { target.textContent = ''; }, 3200);
}
function report(el, message, good = false) {
  el.textContent = message;
  el.classList.toggle('ok', good);
}
function bindForm(selector, submit) {
  const form = $(selector);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    const message = $('.feedback', form);
    report(message, '');
    try { await submit(new FormData(form), form, message); }
    catch (error) { report(message, error.message); }
    finally { button.disabled = false; }
  });
}
function field(label, control) {
  return `<label class="field"><span class="field-label">${label}</span>${control}</label>`;
}
function secretField(label, name, placeholder, autocomplete, minimum = 1) {
  return `<div class="field"><label class="field-label" for="pw-${name}">${label}</label><div class="fieldbox">${ico('shield')}<input id="pw-${name}" name="${name}" type="password" autocomplete="${autocomplete}" placeholder="${placeholder}" required minlength="${minimum}" maxlength="256"><button type="button" class="eye" data-eye aria-label="Hiện mật khẩu" aria-pressed="false">${ico('eye')}</button></div></div>`;
}
function options(entries, selected) {
  return entries.map(([value, label]) => `<option value="${esc(value)}" ${String(selected) === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}
function copyField(url) {
  return `<div class="copy-field"><input aria-label="Link nhận key" readonly value="${esc(url)}" placeholder="Link nhận key đang tắt"><button type="button" class="secondary" data-copy="${esc(url)}" ${url ? '' : 'disabled'}>${ico('copy')} Sao chép</button></div>`;
}
function shareUrl() { return seller.sharePath ? location.origin + seller.sharePath : ''; }
function setTitle(text) { document.title = text + ' · Key Center'; }
app.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-eye')) {
    const input = button.parentElement.querySelector('input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    button.setAttribute('aria-pressed', String(show));
    button.innerHTML = ico(show ? 'hidden' : 'eye');
  }
  if (button.hasAttribute('data-copy')) {
    try { await navigator.clipboard.writeText(button.dataset.copy); toast('Đã sao chép.'); }
    catch { toast('Trình duyệt chặn sao chép. Bạn có thể chọn nội dung để sao chép thủ công.'); }
  }
});

function auth() {
  setTitle(adminMode ? 'Đăng nhập Admin' : 'Đăng nhập Seller');
  app.innerHTML = `<main class="auth-wrap"><section class="auth-card"><header class="auth-head"><img class="auth-logo" src="/logo.gif" width="84" height="84" alt="HNH MOD"><div class="eyebrow">KEY CENTER &nbsp;<b>4.8.1</b></div><h1>${adminMode ? 'ADMIN LOGIN' : 'LOGIN'}</h1><p><span class="dot"></span>${adminMode ? 'Đăng nhập trang quản trị' : 'Quản lý bản quyền của bạn'}</p></header>
  <form class="stack auth-form" id="auth">${feedback}
  ${field('Tên đăng nhập', `<span class="fieldbox">${ico('user')}<input name="username" required minlength="2" maxlength="48" placeholder="Tên tài khoản" autocomplete="username" autocapitalize="none" spellcheck="false"></span>`)}
  ${secretField('Mật khẩu', 'password', 'Nhập mật khẩu', 'current-password')}
  <button class="button" type="submit">${ico('arrow')} LOGIN</button></form>
  <a class="underlink" href="${adminMode ? '/seller/login.php' : '/resetkey/'}">${adminMode ? 'Về trang seller' : 'Đặt lại key'} ${ico('arrow')}</a><footer class="auth-footer">KEY CENTER &nbsp; · &nbsp; CỤC BỘ</footer></section></main>`;
  if (matchMedia('(pointer:fine)').matches) $('[name=username]').focus();
  bindForm('#auth', async data => {
    await api('login', { ...Object.fromEntries(data), admin: adminMode });
    location.replace(adminMode ? '/admin/' : sellerUrl());
  });
}

function shell(content) {
  const title = adminMode ? (params.has('key') ? 'Chi tiết key' : params.has('user') ? 'Chi tiết tài khoản' : 'Quản trị hệ thống') : titles[tab];
  setTitle(title);
  const nav = (seller.role === 'admin' ? `<a href="/admin/" ${adminMode ? 'class="active" aria-current="page"' : ''}>${ico('shield')}Quản trị hệ thống</a>` : '')
    + Object.entries(sections).map(([id, [label, icon]]) => `<a href="${sellerUrl(id)}" ${!adminMode && (id === tab || id === 'keys' && tab === 'keydetail') ? 'class="active" aria-current="page"' : ''}>${ico(icon)}${label}</a>`).join('');
  app.innerHTML = `<div class="shell"><button class="scrim" aria-label="Đóng menu"></button>
  <aside class="sidebar" id="sidebar"><div class="split"><a class="identity" href="${adminMode ? '/admin/' : sellerUrl()}"><span class="monogram">K</span><span><strong>${adminMode ? 'Admin Center' : 'Seller Center'}</strong><small>${esc(brand)}</small></span></a><button class="icon-button close-menu" aria-label="Đóng điều hướng">${ico('close')}</button></div><nav class="nav" aria-label="Điều hướng seller">${nav}</nav><button id="logout" class="secondary logout">${ico('logout')} Đăng xuất</button></aside>
  <main class="workspace"><header class="topbar"><div class="row"><button class="icon-button open-menu" aria-controls="sidebar" aria-expanded="false" aria-label="Mở điều hướng">${ico('menu')}</button><h1>${title}</h1></div><a class="account-pill" href="${sellerUrl('account')}"><span class="avatar">${esc(seller.username.charAt(0).toUpperCase())}</span><span>${esc(seller.username)}</span></a></header>
  <div id="content" class="stack">${content}</div><footer class="page-footer">Key Center 4.8.1 &nbsp; · &nbsp; Thời gian UTC+7 &nbsp; · &nbsp; Bản cục bộ</footer></main></div>`;
  const menu = opened => {
    $('.shell').classList.toggle('menu', opened);
    $('.open-menu').setAttribute('aria-expanded', String(opened));
    (opened ? $('.close-menu') : $('.open-menu')).focus();
  };
  $('.open-menu').onclick = () => menu(true);
  $('.scrim').onclick = $('.close-menu').onclick = () => menu(false);
  document.onkeydown = e => { if (e.key === 'Escape' && $('.shell').classList.contains('menu')) menu(false); };
  $('#logout').onclick = async () => {
    try { await api('logout', {}); location.replace(adminMode ? '/admin/login.php' : '/seller/login.php'); } catch (e) { toast(e.message); }
  };
}
function overview() {
  const metrics = [['Tổng key', 'total', ''], ['Đang sử dụng', 'active', 'green'], ['Chưa kích hoạt', 'new', 'blue'], ['Đã hết hạn', 'expired', 'amber']];
  shell(`<section class="lead split"><div><div class="eyebrow">${esc(seller.username)}</div><h1>${esc(brand)}</h1><p>Quản lý bản quyền của bạn.</p></div><a class="button" href="${sellerUrl('keys')}#create">${ico('plus')} Tạo key</a></section>
    <section class="card"><div class="section-heading"><h2>Link nhận key của bạn</h2><a href="${sellerUrl('getkey')}">Cài đặt</a></div>${copyField(shareUrl())}</section>
    <div class="caption"><span><i class="dot"></i> ${esc(brand)} · Dữ liệu tại ${time(Date.now()/1000)}</span><a href="${sellerUrl('keys')}">Quản lý key</a></div>
    <section class="stats" aria-label="Thống kê key">${metrics.map(([label,id,color]) => `<a class="stat ${color}" href="${sellerUrl('keys')}${id === 'total' ? '' : '&status=' + id}">${label}<b>${number(state.stats[id])}</b></a>`).join('')}</section>
    <section class="card task"><div><div class="eyebrow">Nhiệm vụ / 7 ngày</div><h2>${number(state.stats.claims)} key đã nhận</h2><p>Qua link nhận key của seller</p></div><a class="text-link" href="${sellerUrl('stats')}">Xem thống kê →</a></section>`);
}
async function statisticsPage() {
  const days = Number(params.get('days') || 30);
  const result = await api('statistics?days=' + days);
  const summary = result.summary, activity = result.activity;
  const metrics = [
    ['Tổng key',summary.total,'','key'], ['Đang sử dụng',summary.active,'green','shield'],
    ['Chưa kích hoạt',summary.new,'blue','clock'], ['Đã hết hạn',summary.expired,'amber','clock'],
    ['Đã thu hồi',summary.revoked,'rose','shield'], ['Kiểm tra gần đây',result.recentChecks,'green','grid']
  ];
  const activities = [
    ['Lượt mở trang',activity.opened,'link'], ['Lượt bắt đầu',activity.started,'arrow'],
    ['Lượt quay về',activity.returned,'shield'], ['Key đã nhận',activity.claimed,'key'],
    ['Lỗi tạo link',activity.errors,'shield'], ['Tỷ lệ nhận key',activity.rate + '%','grid']
  ];
  shell(`<form class="toolbar stats-filter" action="/seller/index.php"><input type="hidden" name="tab" value="stats">
    ${field('Khoảng thời gian',`<select name="days">${options([[7,'7 ngày gần nhất'],[30,'30 ngày gần nhất'],[90,'90 ngày gần nhất']],days)}</select>`)}
    <button type="submit" class="secondary">Áp dụng</button><a class="secondary" href="/api/statistics.csv?days=${days}">Xuất CSV ↗</a></form>
    <section class="stats six-stats" aria-label="Trạng thái key hiện tại">${metrics.map(([label,value,color,icon])=>`<div class="stat ${color}"><div class="split"><span>${label}</span>${ico(icon)}</div><b>${number(value)}</b></div>`).join('')}</section>
    <section class="card chart-card"><div class="section-heading"><div><div class="eyebrow">Hoạt động theo ngày</div><h2>Cấp key & kích hoạt</h2></div><div class="chart-legend" aria-label="Chọn dữ liệu biểu đồ">
      <label><input type="checkbox" data-series="created" checked><i class="legend-dot created"></i>Key tạo</label>
      <label><input type="checkbox" data-series="activated" checked><i class="legend-dot activated"></i>Kích hoạt</label>
      <label><input type="checkbox" data-series="claimed" checked><i class="legend-dot claimed"></i>Key nhiệm vụ</label>
    </div></div><div class="chart-wrap"><canvas id="activity-chart" tabindex="0" role="img" aria-label="Biểu đồ cấp key và kích hoạt theo ngày. Dùng phím mũi tên để xem từng ngày."></canvas><output id="chart-tooltip" class="chart-tooltip" hidden></output></div>
    <p class="fieldnote">Thời gian UTC+7 · Kích hoạt chỉ tính lần đầu. Kiểm tra gần đây tính trong ngày hiện tại. Các thẻ trạng thái tính toàn bộ key hiện có.</p>
    <details class="chart-data"><summary>Xem dữ liệu theo ngày</summary><div class="table-wrap"><table><thead><tr><th>Ngày</th><th>Key tạo</th><th>Kích hoạt</th><th>Key nhiệm vụ</th></tr></thead><tbody>${result.daily.map(row=>`<tr><td>${esc(row.day)}</td><td>${number(row.created)}</td><td>${number(row.activated)}</td><td>${number(row.claimed)}</td></tr>`).join('')}</tbody></table></div></details>
    </section><section class="stats six-stats" aria-label="Thống kê nhận key">${activities.map(([label,value,icon])=>`<div class="stat ${label === 'Lỗi tạo link' ? 'rose' : ''}"><div class="split"><span>${label}</span>${ico(icon)}</div><b>${typeof value === 'number' ? number(value) : esc(value)}</b></div>`).join('')}</section>
    <p class="fieldnote">Lượt quay về tính khi key được cấp thành công sau bước vượt link.${result.partialActivityHistory ? ' Bộ đếm lượt mở trang, bắt đầu, quay về, lỗi và kiểm tra được ghi từ ' + time(result.trackingSince) + '.' : ''}</p>`);
  drawStatisticsChart(result.daily);
}

function drawStatisticsChart(daily) {
  const canvas = $('#activity-chart'), tooltip = $('#chart-tooltip');
  const colors = { created:'#8bb4ff', activated:'#26d3a2', claimed:'#f3bf65' };
  const labels = { created:'Key tạo', activated:'Kích hoạt', claimed:'Key nhiệm vụ' };
  const controls = [...app.querySelectorAll('[data-series]')];
  let width, height, left, top, bottom, plotWidth, plotHeight, selectedDay = -1;
  function draw() {
    const ratio = devicePixelRatio || 1;
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (!width || !height) return;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio,0,0,ratio,0,0);
    left = 45; top = 18; bottom = height - 36; plotWidth = width - left - 12; plotHeight = bottom - top;
    const enabled = controls.filter(input=>input.checked).map(input=>input.dataset.series);
    const peak = Math.max(1, ...daily.flatMap(row=>enabled.map(key=>row[key])));
    const maximum = Math.ceil(peak / 4) * 4;
    ctx.font = '11px system-ui'; ctx.lineWidth = 1;
    for (let i=0; i<=4; i++) {
      const y = bottom - plotHeight * i / 4;
      ctx.strokeStyle = '#b9c9e077'; ctx.setLineDash([3,6]);
      ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(width-12,y); ctx.stroke();
      ctx.fillStyle = '#a9c0dc'; ctx.textAlign = 'right'; ctx.fillText(number(maximum*i/4),left-10,y+4);
    }
    ctx.setLineDash([]);
    const step = plotWidth / daily.length;
    const barWidth = Math.max(.7, Math.min(11,step*.31));
    for (const [i,row] of daily.entries()) {
      const center = left + step*(i+.5);
      for (const [key,offset] of [['created',-barWidth],['claimed',0]]) {
        if (!enabled.includes(key) || !row[key]) continue;
        const h = row[key]/maximum*plotHeight;
        ctx.fillStyle = colors[key]; ctx.fillRect(center+offset,bottom-h,barWidth*.88,h);
      }
    }
    if (enabled.includes('activated')) {
      ctx.strokeStyle = colors.activated; ctx.lineWidth = 2.5; ctx.beginPath();
      daily.forEach((row,i)=>{
        const x=left+step*(i+.5), y=bottom-row.activated/maximum*plotHeight;
        if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      }); ctx.stroke();
    }
    const every = Math.max(1,Math.ceil(daily.length / Math.max(2,Math.floor(plotWidth/95))));
    ctx.fillStyle='#a9c0dc'; ctx.textAlign='center';
    daily.forEach((row,i)=>{
      if (i%every===0 || i===daily.length-1) ctx.fillText(row.day.slice(8)+'/'+row.day.slice(5,7),left+step*(i+.5),height-10);
    });
  }
  function show(index) {
    selectedDay = Math.max(0,Math.min(daily.length-1,index));
    const row=daily[selectedDay], x=left+plotWidth/daily.length*(selectedDay+.5);
    tooltip.innerHTML = `<strong>${esc(row.day)}</strong>${Object.entries(labels).map(([key,label])=>`<span>${label} <b>${number(row[key])}</b></span>`).join('')}`;
    tooltip.hidden=false;
    tooltip.style.left=Math.max(8,Math.min(width-190,x+12))+'px';
    tooltip.style.top='24px';
  }
  canvas.addEventListener('pointermove',event=>show(Math.floor((event.offsetX-left)/plotWidth*daily.length)));
  canvas.addEventListener('pointerleave',()=>{tooltip.hidden=true;});
  canvas.addEventListener('keydown',event=>{
    if (event.key==='ArrowRight' || event.key==='ArrowLeft') {
      event.preventDefault(); show(selectedDay+(event.key==='ArrowRight'?1:-1));
    }
  });
  canvas.addEventListener('blur',()=>{tooltip.hidden=true;});
  controls.forEach(input=>input.addEventListener('change',draw));
  new ResizeObserver(draw).observe(canvas);
}

function confirmAction(title, message, action) {
  const dialog = document.createElement('dialog');
  dialog.innerHTML = `<form method="dialog" class="stack"><h2>${esc(title)}</h2><p>${esc(message)}</p><div class="row"><button class="secondary" value="cancel" autofocus>Hủy</button><button class="danger" value="ok">${esc(action)}</button></div></form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => { const ok = dialog.returnValue === 'ok'; dialog.remove(); resolve(ok); }, { once: true });
    dialog.showModal();
  });
}
function keyDetailUrl(id, ownerId) {
  const query = new URLSearchParams(params);
  query.set('key', id);
  if (adminMode) {
    query.set('user', ownerId);
    return '/admin/?' + query;
  }
  query.set('tab', 'keydetail');
  return '/seller/index.php?' + query;
}

async function keyDetail() {
  const scope = new URLSearchParams();
  if (adminMode || params.has('user')) scope.set('user', params.get('user') || seller.id);
  const lookup = new URLSearchParams(scope);
  lookup.set('id', params.get('key') || '');
  const { key, owner } = await api('key?' + lookup);
  const back = new URLSearchParams(params);
  back.delete('key');
  if (!adminMode) back.set('tab', 'keys');
  const backUrl = (adminMode ? '/admin/?' : '/seller/index.php?') + back;
  shell(`<a class="secondary key-back" href="${esc(backUrl)}">← Danh sách key</a>
    <section class="card stack key-detail-card"><div class="split"><div><div class="eyebrow">KEY #${key.id} · ${esc(owner.brand || owner.username)}</div><h2 class="key-detail-code masked-key">${esc(maskedKey(key.code))}</h2></div><span class="pill ${esc(key.status)}">${esc(statusNames[key.status])}</span></div>
    <dl class="facts key-facts"><div><dt>Kích hoạt</dt><dd>${time(key.activated)}</dd></div><div><dt>Hết hạn</dt><dd>${time(key.expires)}</dd></div><div><dt>Thiết bị</dt><dd>${key.bound ? 'Đã gắn · …' + esc(key.deviceHint) : 'Chưa gắn'}</dd></div></dl>
    <form id="key-detail-form" class="stack">${feedback}
      ${field('Trạng thái', `<select name="state">${options([['allowed','Cho phép sử dụng'],['suspended','Tạm ngưng'],['revoked','Thu hồi']],key.state)}</select>`)}
      <label class="row"><input type="checkbox" name="changeHours"> Đổi thời gian sử dụng</label>
      ${field(key.activated ? 'Thời gian còn lại tính từ lúc lưu (giờ)' : 'Thời hạn tính từ lần kích hoạt đầu (giờ)', `<input type="number" name="hours" min="1" max="8760" value="${key.hours}" disabled>`)}
      <label class="row"><input type="checkbox" name="resetDevice"> Reset thiết bị</label>
      <button type="submit" class="button">Lưu thay đổi</button>
    </form>
  </section>`);
  const form = $('#key-detail-form');
  form.elements.changeHours.onchange = () => {
    form.elements.hours.disabled = !form.elements.changeHours.checked;
    form.elements.hours.required = form.elements.changeHours.checked;
  };
  bindForm('#key-detail-form', async data => {
    await api('key/update?' + scope, {id:key.id,state:data.get('state'),changeHours:data.has('changeHours'),hours:Number(data.get('hours')),resetDevice:data.has('resetDevice')});
    await keyDetail();
    toast('Đã lưu thay đổi key.');
  });
}

function showCreatedKeys(codes) {
  const panel = $('#created-keys');
  panel.hidden = codes.length === 0;
  if (!codes.length) return;
  const text = codes.join('\n');
  $('#created-count').textContent = number(codes.length) + ' key';
  $('#created-codes').value = text;
  $('#copy-created').dataset.copy = text;
  $('#download-created').onclick = () => {
    const url = URL.createObjectURL(new Blob([text], { type:'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'keys-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}

async function keys(createdCodes = []) {
  const q = params.get('q') || '', status = params.get('status') || '', source = params.get('source') || '';
  const list = await api('keys?' + params);
  const rows = list.rows.map(r => `<tr><td><input type="checkbox" data-select value="${esc(r.code)}" aria-label="Chọn key ${esc(maskedKey(r.code))}" ${r.status === 'revoked' ? 'disabled' : ''}></td>
    <td><code class="masked-key">${esc(maskedKey(r.code))}</code><small>#${r.id} · ${esc(brand)}</small></td><td><span class="pill ${r.status}">${statusNames[r.status]}</span><small>${r.bound ? 'Đã gắn thiết bị' : 'Chưa gắn'}</small></td><td>${r.hours} giờ</td>
    <td>${time(r.activated)}<small>${time(r.expires)}</small></td><td>${r.source === 'manual' ? 'Tạo thủ công' : 'Link lấy key'}</td>
    <td><div class="row"><a class="secondary small-btn" href="${esc(keyDetailUrl(r.id))}">Chi tiết</a><button class="secondary small-btn" data-copy="${esc(r.code)}">Sao chép</button><button class="secondary small-btn" data-unbind="${esc(r.code)}" ${r.bound ? '' : 'disabled'}>Gỡ thiết bị</button><button class="danger small-btn" data-revoke="${esc(r.code)}" ${r.status === 'revoked' ? 'disabled' : ''}>Thu hồi</button></div></td></tr>`).join('');
  function pageLink(n, label) {
    const next = new URLSearchParams(params); next.set('page', n);
    return `<a class="secondary small-btn" href="?${esc(next)}">${label}</a>`;
  }
  shell(`<form class="card toolbar" id="filter" action="/seller/index.php" method="get"><input type="hidden" name="tab" value="keys">
    ${field('Tìm key', `<input name="q" value="${esc(q)}" placeholder="Nhập mã key" type="search">`)}
    ${field('Trạng thái', `<select name="status">${options([['','Tất cả trạng thái'],...Object.entries(statusNames)],status)}</select>`)}
    ${field('Nguồn', `<select name="source">${options([['','Tất cả nguồn'],['link','Link lấy key'],['manual','Tạo thủ công']],source)}</select>`)}
    <button class="secondary" type="submit">Áp dụng</button></form>
    <section class="card" id="create"><div class="section-heading"><div><h2>Tạo key mới</h2><p class="section-subtitle">1 thiết bị / key</p></div></div>
    <form id="create-form" class="stack">${feedback}<div class="toolbar">${field('Package key / nhóm dùng chung','<select><option>Key dùng chung hiện tại · cục bộ</option></select>')}
    ${field('Số lượng','<input type="number" name="quantity" value="1" min="1" max="200" required>')}
    ${field('Thời hạn',`<select name="hours">${options(Object.entries(durationNames),24)}</select>`)}<button class="button" type="submit">${ico('plus')} Tạo key</button></div></form></section>
    <section class="card stack created-keys" id="created-keys" aria-labelledby="created-title" hidden>
      <div class="section-heading"><h2 id="created-title">Key vừa tạo</h2><span class="pill active" id="created-count" role="status" aria-live="polite"></span></div>
      <textarea id="created-codes" aria-label="Danh sách key vừa tạo" readonly rows="5" wrap="off" spellcheck="false"></textarea>
      <div class="row"><button type="button" class="button" id="copy-created">${ico('copy')} Sao chép</button><button type="button" class="secondary" id="download-created">Tải TXT</button></div>
    </section>
    <section class="card"><div class="section-heading"><h2>Danh sách key <span class="pill">${number(list.total)}</span></h2><button id="batch" class="danger small-btn" disabled>Thu hồi đã chọn</button></div>
    <div class="table-wrap"><table><thead><tr><th><input id="select-all" type="checkbox" aria-label="Chọn tất cả key trên trang" ${list.rows.some(r=>r.status!=='revoked')?'':'disabled'}></th><th>Key / seller</th><th>Trạng thái</th><th>Thời hạn</th><th>Kích hoạt / hết hạn</th><th>Nguồn</th><th>Thao tác</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${list.rows.length ? '' : `<p class="empty">${q || status || source ? 'Không tìm thấy key phù hợp.' : 'Chưa có key. Tạo key đầu tiên ở biểu mẫu phía trên.'}</p>`}
    <div class="split pager"><span>Trang ${list.page} / ${list.pages}</span><div class="row">${list.page > 1 ? pageLink(list.page-1,'← Trước') : ''}${list.page < list.pages ? pageLink(list.page+1,'Sau →') : ''}</div></div></section>`);
  showCreatedKeys(createdCodes);
  bindForm('#create-form', async data => {
    const result = await api('create', { quantity:Number(data.get('quantity')), hours:Number(data.get('hours')) });
    createdCodes = result.codes;
    showCreatedKeys(createdCodes);
    try { await keys(createdCodes); }
    catch {
      toast('Đã tạo ' + createdCodes.length + ' key. Chưa tải lại được danh sách, bạn vẫn có thể sao chép hoặc tải TXT.');
      $('#created-keys').scrollIntoView({ block:'nearest' });
      return;
    }
    toast('Đã tạo ' + createdCodes.length + ' key.');
    $('#created-keys').scrollIntoView({ block:'nearest' });
  });
  const boxes = [...app.querySelectorAll('[data-select]:enabled')], batch = $('#batch'), all = $('#select-all');
  function updateSelection() {
    const selected = boxes.filter(x=>x.checked).length;
    all.checked = selected > 0 && selected === boxes.length;
    all.indeterminate = selected > 0 && selected < boxes.length;
    batch.disabled = !selected;
  }
  all.onchange = () => { boxes.forEach(x => { x.checked = all.checked; }); updateSelection(); };
  boxes.forEach(x => { x.onchange = updateSelection; });
  async function changeKeys(codes, unbind = false) {
    const action = unbind ? 'Gỡ thiết bị' : 'Thu hồi';
    if (!await confirmAction(action + ' key?', unbind ? 'Key có thể kích hoạt lại trên thiết bị mới. Thời hạn giữ nguyên.' : codes.length + ' key sẽ ngừng sử dụng ngay.', action)) return;
    try { await api(unbind ? 'unbind' : 'revoke', { codes }); await keys(createdCodes); toast('Đã ' + action.toLowerCase() + '.'); }
    catch (e) { toast(e.message); }
  }
  batch.onclick = () => changeKeys(boxes.filter(x=>x.checked).map(x=>x.value));
  app.querySelectorAll('[data-revoke]').forEach(x => { x.onclick = () => changeKeys([x.dataset.revoke]); });
  app.querySelectorAll('[data-unbind]').forEach(x => { x.onclick = () => changeKeys([x.dataset.unbind], true); });
  if (location.hash === '#create') $('#create').scrollIntoView();
}

async function sharing() {
  const config = await api('shortener');
  const url = shareUrl();
  shell(`<div class="grid"><section class="card stack"><div class="eyebrow">Link nhận key</div><h2>${esc(brand)}</h2><div><div class="section-heading"><h3>Link chia sẻ</h3><span class="pill ${seller.sharing ? 'active' : ''}">${seller.sharing ? 'Đang bật' : 'Đang tắt'}</span></div>${copyField(url)}</div>${url ? `<a class="text-link" href="${esc(seller.sharePath)}">Mở trang nhận key →</a>` : ''}<p class="fieldnote">Người dùng đi qua dịch vụ vượt link, rồi quay về trang này để nhận key. Mỗi lượt hoàn tất cấp một key.</p></section>
    <section class="card stack"><div class="section-heading"><h2>Kết nối lấy key</h2><span class="pill ${config.ready ? 'active' : ''}">${config.ready ? 'Đã cấu hình API' : 'Chưa cấu hình API'}</span></div>
    <form id="sharing" class="stack">${feedback}
    <div class="field"><label class="field-label" for="shortener-service">Dịch vụ</label><div class="service-picker"><select id="shortener-service" name="serviceId">${options(config.services.map(service=>[service.id,service.name]),config.selectedService)}</select><button type="button" id="new-service" class="secondary">+ Thêm</button></div><a id="service-website" class="text-link" target="_blank" rel="noopener noreferrer">Trang dịch vụ ↗</a></div>
    <div class="field"><label class="field-label" for="api-token">Token API</label><div class="fieldbox">${ico('shield')}<input id="api-token" name="token" type="password" maxlength="4096" autocomplete="off"><button type="button" class="eye" data-eye aria-label="Hiện token API" aria-pressed="false">${ico('eye')}</button></div></div>
    <label id="clear-token-label" class="row"><input type="checkbox" name="clearToken"> Xóa token đã lưu</label>
    ${field('Key dùng được (giờ)',`<input type="number" name="hours" min="1" max="8760" value="${seller.hours}" required>`)}
    <label class="row"><input type="checkbox" name="enabled" ${seller.sharing ? 'checked' : ''}> Bật link nhận key</label>
    <p class="fieldnote">Token được lưu ở máy chủ. Thời hạn key bắt đầu từ lần kích hoạt đầu tiên.</p>
    <button class="button" type="submit">Lưu cấu hình</button></form>
    <button type="button" id="test-shortener" class="secondary">Kiểm tra cấu hình đã lưu</button><div id="connection-result" class="feedback" role="status"></div></section></div>
    <dialog id="service-dialog"><form id="add-service" class="stack"><div class="split"><h2>Thêm dịch vụ vượt link</h2><button id="close-service" class="icon-button" type="button" aria-label="Đóng thêm dịch vụ">${ico('close')}</button></div>${feedback}
      ${field('Tên dịch vụ','<input name="name" required minlength="2" maxlength="64" placeholder="Tên website">')}
      ${field('Địa chỉ website','<input name="website" type="url" required maxlength="2048" placeholder="https://example.com">')}
      <p class="fieldnote">Hỗ trợ dịch vụ dùng API GET trả JSON. Cấu hình /api được tạo tự động từ địa chỉ website.</p>
      <details><summary>API nâng cao</summary><div class="stack service-advanced">${field('URL API tùy chỉnh','<input name="endpoint" type="url" maxlength="2048" placeholder="https://example.com/api?api={token}&url={url}"><span class="fieldnote">Để trống nếu dịch vụ dùng cấu hình /api thông thường.</span>')}</div></details>
      <button type="submit" class="button">Thêm dịch vụ</button></form></dialog>`);
  const select = $('#shortener-service'), token = $('#api-token'), testButton = $('#test-shortener');
  let selected = config.selectedService;
  function showService() {
    const service = config.services.find(item=>item.id===select.value);
    const savedToken = config.hasToken && select.value===config.selectedService;
    if (selected!==select.value) token.value='';
    selected=select.value;
    token.placeholder=savedToken ? 'Đã lưu token. Để trống để giữ token hiện tại' : 'Nhập token API của dịch vụ';
    $('#clear-token-label').hidden=!savedToken;
    $('[name=clearToken]').checked=false;
    const website=$('#service-website');
    website.hidden=!service?.website;
    if (service?.website) website.href=service.website;
    testButton.disabled=!config.ready || select.value!==config.selectedService;
    report($('#connection-result'),'');
  }
  select.onchange=showService;
  showService();
  const dialog=$('#service-dialog');
  $('#new-service').onclick=()=>dialog.showModal();
  $('#close-service').onclick=()=>dialog.close();
  bindForm('#add-service',async(data,form)=>{
    const service=await api('shortener/services',Object.fromEntries(data));
    if (!config.services.some(item=>item.id===service.id)) {
      config.services.push(service);
      const option=document.createElement('option');
      option.value=service.id;
      option.textContent=service.name;
      select.append(option);
    }
    select.value=service.id;
    showService();
    form.reset();
    dialog.close();
    select.focus();
    toast('Đã thêm dịch vụ '+service.name+'. Nhập token rồi lưu cấu hình.');
  });
  bindForm('#sharing',async data=>{
    await api('sharing',{
      enabled:data.has('enabled'),hours:Number(data.get('hours')),
      shortener:{serviceId:data.get('serviceId'),token:data.get('token'),clearToken:data.has('clearToken')}
    });
    await refresh(); await sharing(); toast('Đã lưu cấu hình.');
  });
  testButton.onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    report($('#connection-result'),'Đang kiểm tra kết nối…',true);
    try {await api('shortener/test',{});report($('#connection-result'),'API đã trả về link hợp lệ.',true);}
    catch(error){report($('#connection-result'),error.message);}
    finally{button.disabled=false;}
  };
}

function branding() {
  const remote = seller.logo.startsWith('data:') ? '' : seller.logo;
  shell(`<div class="grid"><section class="card stack"><h2>Menu của ${esc(brand)}</h2><form id="brand-form" class="stack">${feedback}
    ${field('Tên hiển thị trong menu',`<input name="brand" maxlength="64" value="${esc(seller.brand)}" placeholder="HNH MOD">`)}
    ${field('Ảnh / logo từ web',`<input name="url" type="url" value="${esc(remote)}" placeholder="https://.../logo.png">`)}
    ${field('Hoặc tải ảnh lên','<input type="file" name="image" accept="image/png,image/jpeg,image/webp"><span class="fieldnote">PNG, JPEG hoặc WebP, tối đa 1 MB.</span>')}
    ${field('Màu menu của seller',`<span class="row"><input type="color" name="color" value="${esc(seller.color)}"><output id="hex">${esc(seller.color.toUpperCase())}</output></span>`)}
    <div class="row"><button type="submit" class="button">Lưu thương hiệu</button><button type="button" class="secondary" id="brand-default">Mặc định</button></div></form></section>
    <section class="card"><div class="eyebrow">Xem trước</div><div class="brand-preview"><div class="preview-top"><img id="preview-logo" alt="Logo menu"><div><strong id="preview-name"></strong><p>Key Center</p></div></div><hr><div class="split"><span>Người chơi</span><span class="pill">Bản xem trước</span></div></div></section></div>`);
  const form = $('#brand-form'), file = form.elements.image, url = form.elements.url;
  let source = seller.logo, revision = 0, loading = Promise.resolve();
  function preview() {
    $('#preview-name').textContent = form.elements.brand.value.trim() || APP_BRAND;
    $('.brand-preview').style.setProperty('--swatch', form.elements.color.value);
    $('#hex').textContent = form.elements.color.value.toUpperCase();
    const img = $('#preview-logo');
    const src = source || '/logo.gif';
    if (img.getAttribute('src') !== src) img.src = src;
  }
  $('#preview-logo').onerror = e => { if (e.target.getAttribute('src') !== '/logo.gif') e.target.src = '/logo.gif'; };
  form.elements.brand.oninput = form.elements.color.oninput = preview;
  url.oninput = () => {
    revision++; file.value = '';
    source = /^https?:\/\//i.test(url.value.trim()) ? url.value.trim() : '';
    preview();
  };
  file.onchange = () => {
    const version = ++revision, selected = file.files[0];
    file.setCustomValidity('');
    if (!selected) return;
    if (selected.size > 1024*1024 || !['image/png','image/jpeg','image/webp'].includes(selected.type)) {
      file.setCustomValidity('Chọn ảnh PNG, JPEG hoặc WebP tối đa 1 MB.'); file.reportValidity(); return;
    }
    loading = new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => { if (revision === version) { source = reader.result; url.value = ''; preview(); } resolve(); };
      reader.onerror = () => { if (revision === version) file.setCustomValidity('Không thể đọc ảnh.'); resolve(); };
      reader.readAsDataURL(selected);
    });
  };
  $('#brand-default').onclick = () => {
    revision++; form.elements.brand.value = ''; url.value = ''; file.value = ''; file.setCustomValidity('');
    source = ''; form.elements.color.value = '#2dd4a6'; preview();
  };
  preview();
  bindForm('#brand-form', async () => {
    await loading;
    if (!form.reportValidity()) return;
    await api('brand', { brand:form.elements.brand.value, logo:url.value.trim() || source, color:form.elements.color.value });
    await refresh(); branding(); toast('Đã lưu thương hiệu.');
  });
}
function account() {
  shell(`<div class="grid"><section class="card"><div class="eyebrow">Seller Center</div><h2>${esc(brand)}</h2><dl class="facts">
    <div><dt>Tên đăng nhập</dt><dd>${esc(seller.username)}</dd></div><div><dt>Ngày tạo</dt><dd>${time(seller.created)}</dd></div><div><dt>Môi trường</dt><dd>Cục bộ</dd></div></dl></section>
    <section class="card stack"><h2>Đổi mật khẩu</h2><form id="password" class="stack">${feedback}
    ${secretField('Mật khẩu hiện tại','current','Nhập mật khẩu hiện tại','current-password')}
    ${secretField('Mật khẩu mới','password','Ít nhất 8 ký tự','new-password',8)}
    ${secretField('Nhập lại mật khẩu','confirm','Nhập lại mật khẩu mới','new-password',8)}
    <button type="submit" class="button">Lưu mật khẩu</button></form></section></div>`);
  bindForm('#password', async (data, form, message) => {
    if (data.get('password') !== data.get('confirm')) throw Error('Hai mật khẩu mới chưa khớp.');
    await api('password', { current:data.get('current'), password:data.get('password') });
    form.reset(); report(message, 'Đã đổi mật khẩu.', true);
  });
}

function claimSuccess(share, code) {
  setTitle('Lấy key thành công');
  app.innerHTML = `<main class="auth-wrap"><section class="auth-card reward-card" aria-labelledby="reward-title">
    <h1 id="reward-title">LẤY KEY THÀNH CÔNG</h1>
    <img class="reward-logo" src="${esc(share.logo || '/logo.gif')}" alt="Logo ${esc(share.brand)}" width="64" height="64">
    <h2>${esc(share.brand)}</h2>
    <div class="reward-key"><span class="eyebrow">KEY CỦA BẠN</span><code tabindex="0" aria-label="Key của bạn">${esc(code)}</code></div>
    <button type="button" class="button reward-copy" data-copy="${esc(code)}">${ico('copy')} Sao chép key</button>
    <div class="reward-details"><span>${ico('clock')} ${esc(share.hours)} giờ</span><span>${ico('shield')} 1 thiết bị</span></div>
  </section></main>`;
  $('.reward-logo').onerror = event => {
    if (event.target.getAttribute('src') !== '/logo.gif') event.target.src = '/logo.gif';
  };
}

function resetPage() {
  setTitle('Reset Key');
  app.innerHTML = `<main class="auth-wrap"><section class="auth-card public-card"><header class="split"><div class="public-brand"><img src="/logo.gif" alt=""><span>HNH MOD<b class="accent">.</b><small class="eyebrow">Key Center</small></span></div><div class="eyebrow public-mode"><i class="dot"></i> Reset Key</div></header>
    <div class="public-head"><div class="key-emblem">${ico('key')}</div><h1>Reset <span>Key</span></h1><p>Đặt lại thiết bị mới. Thời hạn giữ nguyên.</p></div>
    <form id="public-form" class="stack">${feedback}
    ${field('Key của bạn', `<span class="fieldbox">${ico('key')}<input name="code" placeholder="Nhập key đang sử dụng" required maxlength="${MAX_KEY_LENGTH}" autocomplete="off" autocapitalize="characters" spellcheck="false"></span>`)}
    <div class="note">${ico('clock')}Thời hạn sử dụng: &nbsp;<b class="accent">Giữ nguyên</b><br>&emsp;&emsp; Thiết bị cũ sẽ được gỡ.</div>
    <button type="submit" class="button">Reset Key ${ico('arrow')}</button></form>
    <footer class="auth-footer">KEY CENTER</footer><a class="underlink" href="/seller/">Về trang seller</a>
  </section></main>`;
  bindForm('#public-form', async (data, form, message) => {
    const result = await api('reset', { code:data.get('code') || '' });
    report(message, result.changed ? 'Đã gỡ thiết bị. Thời hạn key được giữ nguyên.' : 'Key hiện chưa gắn với thiết bị nào.', true);
  });
}

async function publicPage() {
  if (page === '/resetkey/') { resetPage(); return; }
  const ticket = params.get('ticket');
  const selector = params.has('s') ? { s:params.get('s') } : { id:params.get('id') || '' };
  const restartHref = '/get.php?' + new URLSearchParams(selector);
  let share;
  try { share = await api('share?' + params); }
  catch (error) {
    setTitle('Không thể nhận key');
    app.innerHTML = `<main class="auth-wrap"><section class="auth-card stack"><h1>Không thể nhận key</h1><div class="feedback" role="alert">${esc(error.message)}</div>${ticket ? `<a class="button" href="${esc(restartHref)}">Bắt đầu lại</a>` : ''}</section></main>`;
    return;
  }
  setTitle('Lấy key miễn phí');
  app.innerHTML = `<main class="auth-wrap"><section class="auth-card reward-card claim-start-card" aria-labelledby="claim-title">
    <h1 id="claim-title">${ticket ? 'ĐANG NHẬN KEY' : 'LẤY KEY MIỄN PHÍ'}</h1>
    <img class="reward-logo" src="${esc(share.logo || '/logo.gif')}" alt="Logo ${esc(share.brand)}" width="64" height="64">
    <h2>${esc(share.brand)}</h2>
    <div class="reward-details"><span>${ico('clock')} ${esc(share.hours)} giờ sử dụng</span><span>${ico('shield')} Một thiết bị / key</span></div>
    <form id="public-form" class="stack">${feedback}
      <button type="submit" class="button" ${!ticket && !share.ready ? 'disabled' : ''}>${ticket ? 'Thử nhận key lại' : 'Bắt đầu lấy key'} ${ico('arrow')}</button>
      ${!ticket ? '<button type="button" class="secondary" id="continue-claim" hidden>Tiếp tục lượt đang làm</button>' : ''}
    </form>
  </section></main>`;
  $('.reward-logo').onerror = event => {
    if (event.target.getAttribute('src') !== '/logo.gif') event.target.src = '/logo.gif';
  };
  let expiryTimer;
  function showPending(pending) {
    clearTimeout(expiryTimer);
    const button = $('#continue-claim');
    if (!button) return;
    const remaining = pending ? pending.expires * 1000 - Date.now() : 0;
    button.hidden = remaining <= 0;
    if (remaining > 0) expiryTimer = setTimeout(() => { button.hidden = true; }, remaining);
  }
  bindForm('#public-form', async (data, form, message) => {
    if (!ticket) {
      const result = await api('start', selector);
      showPending(result);
      location.assign(result.url);
    } else {
      const result = await api('claim', { ticket });
      claimSuccess(share, result.code);
    }
  });
  if (ticket) { $('#public-form').requestSubmit(); return; }
  if (!share.ready) report($('.feedback'), 'Seller chưa cấu hình dịch vụ vượt link. Vui lòng thử lại sau.');
  showPending(share.pending);
  $('#continue-claim').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      share = await api('share?' + params);
      showPending(share.pending);
      if (share.pending) location.assign(share.pending.url);
      else toast('Lượt cũ đã hết hạn. Bấm bắt đầu lấy key để tạo lượt mới.');
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  };
  window.addEventListener('pagehide', () => clearTimeout(expiryTimer));
  window.addEventListener('pageshow', async event => {
    if (!event.persisted) return;
    try { share = await api('share?' + params); showPending(share.pending); }
    catch { showPending(null); }
  });
}
async function refresh() {
  state = await api('state'); seller = state.seller; brand = seller?.brand || APP_BRAND;
}
async function admin() {
  if (seller.role !== 'admin') {
    setTitle('Quyền truy cập');
    app.innerHTML = `<main class="auth-wrap"><section class="auth-card stack"><h1>Trang quản trị</h1><p>Tài khoản này chưa có quyền quản trị.</p><a class="button" href="/seller/">Về trang seller</a></section></main>`;
    return;
  }
  if (params.has('key')) { await keyDetail(); return; }
  if (params.has('user')) { await adminUser(); return; }
  const query = params.get('q') || '';
  const [list, summary] = await Promise.all([
    api('admin/users?page=' + encodeURIComponent(params.get('page') || 1) + '&q=' + encodeURIComponent(query)),
    api('admin/summary')
  ]);
  const rows = list.users.map(user => `<tr><td><a href="/admin/?user=${user.id}"><strong>${esc(user.username)}</strong></a><small>${user.role === 'admin' ? 'Admin' : 'Seller'}</small></td><td><span class="pill ${user.enabled ? 'active' : 'revoked'}">${user.enabled ? 'Hoạt động' : 'Đã khóa'}</span></td><td>${number(user.total)}</td><td class="accent">${number(user.active)}</td><td>${number(user.new)}</td><td>${number(user.expired)}</td><td>${number(user.revoked)}</td><td><a class="secondary small-btn" href="/admin/?user=${user.id}">Xem & chỉnh sửa</a></td></tr>`).join('');
  const stats = summary.stats;
  const metrics = [['Tổng key','total',''],['Đang sử dụng','active','green'],['Chưa kích hoạt','new','blue'],['Đã hết hạn','expired','amber']];
  shell(`<section class="lead"><p>${number(summary.accounts.total)} tài khoản · ${number(summary.accounts.sellers)} seller · ${number(summary.accounts.locked)} tài khoản đang khóa · ${number(stats.revoked)} key đã thu hồi</p></section>
    <section class="stats" aria-label="Thống kê toàn hệ thống">${metrics.map(([label,id,color])=>`<div class="stat ${color}">${label}<b>${number(stats[id])}</b></div>`).join('')}</section>
    <section class="card stack"><div><h2>Thêm tài khoản người dùng</h2><p>Cấp thông tin đăng nhập cho người dùng truy cập trang seller.</p></div>
    <form id="add-user" class="stack">${feedback}<div class="grid">
      ${field('Tên đăng nhập', '<input name="username" placeholder="Tên tài khoản" autocomplete="off" autocapitalize="none" spellcheck="false" required minlength="2" maxlength="48">')}
      ${secretField('Mật khẩu', 'password', 'Ít nhất 8 ký tự', 'new-password', 8)}
    </div><div><button class="button" type="submit">${ico('plus')} Thêm tài khoản</button></div></form>
    </section><section class="card"><div class="section-heading"><h2>Thống kê theo tài khoản <span class="pill">${number(list.total)}</span></h2>
      <form class="account-search" action="/admin/"><input name="q" type="search" aria-label="Tìm tài khoản" placeholder="Tìm tài khoản" maxlength="100" value="${esc(query)}"><button class="secondary small-btn">Tìm</button></form></div>
      <div class="table-wrap"><table><thead><tr><th>Tên đăng nhập</th><th>Trạng thái</th><th>Tổng key</th><th>Đang dùng</th><th>Chưa kích hoạt</th><th>Hết hạn</th><th>Đã thu hồi</th><th>Thao tác</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${rows ? '' : '<p class="empty">Không tìm thấy tài khoản.</p>'}
      <div class="split pager"><span>Trang ${list.page} / ${list.pages}</span><div class="row">${list.page > 1 ? `<a class="secondary small-btn" href="/admin/?q=${encodeURIComponent(query)}&page=${list.page-1}">← Trước</a>` : ''}${list.page < list.pages ? `<a class="secondary small-btn" href="/admin/?q=${encodeURIComponent(query)}&page=${list.page+1}">Sau →</a>` : ''}</div></div>
    </section>`);
  bindForm('#add-user', async data => {
    const result = await api('admin/users', Object.fromEntries(data));
    await admin(); toast('Đã thêm tài khoản ' + result.username + '.');
  });
}
async function adminUser() {
  const id = params.get('user');
  const filter = new URLSearchParams({ user:id, q:params.get('q') || '', status:params.get('status') || '', page:params.get('keypage') || '1' });
  const [detail, list] = await Promise.all([api('admin/user?id=' + encodeURIComponent(id)), api('keys?' + filter)]);
  const user = detail.user, stats = detail.stats;
  const rows = list.rows.map(key => `<tr><td><code class="masked-key">${esc(maskedKey(key.code))}</code><small>#${key.id} · ${key.source === 'link' ? 'Link nhận key' : 'Tạo thủ công'}</small></td><td><span class="pill ${key.status}">${statusNames[key.status]}</span><small>${key.bound ? 'Đã gắn thiết bị' : 'Chưa gắn'}</small></td><td>${key.hours} giờ</td><td>${time(key.activated)}<small>${time(key.expires)}</small></td><td><div class="row"><a class="secondary small-btn" href="${esc(keyDetailUrl(key.id,user.id))}">Chi tiết</a><button class="secondary small-btn" data-copy="${esc(key.code)}">Sao chép</button><button class="secondary small-btn" data-admin-unbind="${esc(key.code)}" ${key.bound ? '' : 'disabled'}>Gỡ thiết bị</button><button class="danger small-btn" data-admin-revoke="${esc(key.code)}" ${key.status === 'revoked' ? 'disabled' : ''}>Thu hồi</button></div></td></tr>`).join('');
  function keyPage(n, text) {
    const next = new URLSearchParams(params); next.set('keypage', n);
    return `<a class="secondary small-btn" href="/admin/?${esc(next)}">${text}</a>`;
  }
  shell(`<div class="split"><div><h2>${esc(user.username)}</h2><p>${user.role === 'admin' ? 'Admin' : 'Seller'} · Tạo ngày ${time(user.created)}</p></div><a class="secondary" href="/admin/">← Tất cả tài khoản</a></div>
    <section class="stats" aria-label="Thống kê tài khoản">${[['Tổng key','total',''],['Đang sử dụng','active','green'],['Chưa kích hoạt','new','blue'],['Đã hết hạn','expired','amber']].map(([label,key,color])=>`<div class="stat ${color}">${label}<b>${number(stats[key])}</b></div>`).join('')}</section>
    <section class="card stack"><h2>Cài đặt tài khoản</h2><form id="edit-user" class="stack">${feedback}<div class="grid">
      ${field('Tên đăng nhập',`<input name="username" value="${esc(user.username)}" required minlength="2" maxlength="48" autocomplete="off" autocapitalize="none" spellcheck="false">`)}
      ${field('Tên hiển thị menu',`<input name="brand" value="${esc(user.brand)}" maxlength="64" placeholder="HNH MOD">`)}
      ${field('Đặt mật khẩu mới', '<input type="password" name="password" minlength="8" maxlength="256" placeholder="Để trống để giữ mật khẩu hiện tại" autocomplete="new-password">')}
      ${field('Key dùng được (giờ)',`<input type="number" name="hours" value="${user.hours}" min="1" max="8760" required>`)}
      ${field('URL logo',`<input type="url" name="logo" maxlength="2048" value="${esc(user.logo.startsWith('data:') ? '' : user.logo)}" placeholder="Để trống để giữ logo hiện tại">`)}
      ${field('Màu menu',`<input type="color" name="color" value="${esc(user.color)}">`)}
    </div><div class="row"><label class="row"><input type="checkbox" name="enabled" ${user.enabled ? 'checked' : ''} ${user.role === 'admin' ? 'disabled' : ''}> Tài khoản hoạt động</label><label class="row"><input type="checkbox" name="sharing" ${user.sharing ? 'checked' : ''}> Bật link nhận key</label><label class="row"><input type="checkbox" name="removeLogo"> Xóa logo</label></div>
    <p class="fieldnote">Khóa tài khoản sẽ ngắt phiên đăng nhập và tạm dừng cấp, kích hoạt key. Đặt mật khẩu mới sẽ yêu cầu người dùng đăng nhập lại.</p>
    <div><button class="button" type="submit">Lưu thay đổi</button></div></form></section>
    <section class="card stack"><div class="section-heading"><h2>Danh sách key <span class="pill">${number(list.total)}</span></h2><span class="muted">${number(stats.revoked)} key đã thu hồi</span></div>
    <form action="/admin/" class="toolbar"><input type="hidden" name="user" value="${user.id}">
      ${field('Tìm key',`<input name="q" type="search" value="${esc(filter.get('q'))}" placeholder="Nhập mã key">`)}
      ${field('Trạng thái',`<select name="status">${options([['','Tất cả trạng thái'],...Object.entries(statusNames)],filter.get('status'))}</select>`)}<button class="secondary">Áp dụng</button></form>
    <div class="table-wrap"><table><thead><tr><th>Key / nguồn</th><th>Trạng thái</th><th>Thời hạn</th><th>Kích hoạt / hết hạn</th><th>Thao tác</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${rows ? '' : '<p class="empty">Chưa có key phù hợp.</p>'}<div class="split pager"><span>Trang ${list.page} / ${list.pages}</span><div class="row">${list.page > 1 ? keyPage(list.page-1,'← Trước') : ''}${list.page < list.pages ? keyPage(list.page+1,'Sau →') : ''}</div></div></section>`);
  bindForm('#edit-user', async data => {
    const changed = {
      id:user.id, username:data.get('username'), brand:data.get('brand'), password:data.get('password'),
      hours:Number(data.get('hours')), color:data.get('color'), enabled:user.role === 'admin' || data.has('enabled'),
      sharing:data.has('sharing'), logo:data.has('removeLogo') ? '' : data.get('logo').trim() || user.logo
    };
    if ((!changed.enabled || changed.password) && !await confirmAction('Lưu thay đổi tài khoản?', 'Phiên đăng nhập của tài khoản này sẽ được làm mới.', 'Lưu thay đổi')) return;
    await api('admin/update', changed); await refresh(); await adminUser(); toast('Đã cập nhật tài khoản.');
  });
  async function keyAction(button, unbind) {
    const code = unbind ? button.dataset.adminUnbind : button.dataset.adminRevoke;
    const label = unbind ? 'Gỡ thiết bị' : 'Thu hồi';
    if (!await confirmAction(label + ' key?', unbind ? 'Thời hạn của key được giữ nguyên.' : 'Key sẽ ngừng sử dụng ngay.', label)) return;
    button.disabled = true;
    try { await api((unbind ? 'unbind' : 'revoke') + '?user=' + user.id, { codes:[code] }); await adminUser(); toast('Đã ' + label.toLowerCase() + ' key.'); }
    catch (error) { button.disabled = false; toast(error.message); }
  }
  app.querySelectorAll('[data-admin-unbind]').forEach(button => { button.onclick = () => keyAction(button, true); });
  app.querySelectorAll('[data-admin-revoke]').forEach(button => { button.onclick = () => keyAction(button, false); });
}
async function start() {
  if (['/resetkey/','/getkey/','/get.php'].includes(page)) { await publicPage(); return; }
  await refresh();
  if (!seller) {
    const login = adminMode ? '/admin/login.php' : '/seller/login.php';
    if (page !== login) history.replaceState(null, '', login);
    auth(); return;
  }
  if (adminMode) {
    if (page === '/admin/login.php') history.replaceState(null, '', '/admin/');
    await admin(); return;
  }
  if (page === '/seller/login.php' || page === '/' || page === '/seller/') history.replaceState(null, '', sellerUrl(tab));
  await ({ overview, keys, getkey:sharing, branding, account, keydetail:keyDetail, stats:statisticsPage })[tab]();
}
start().catch(e => {
  app.innerHTML = `<main class="auth-wrap"><section class="auth-card stack"><h1>Không thể mở trang</h1><p>${esc(e.message)}</p><a class="button" href="">Thử lại</a></section></main>`;
}).finally(() => app.setAttribute('aria-busy','false'));
