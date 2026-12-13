'use strict';
/* Share MiniMap, asset renderer v4. Images, coordinates and local polling only.
   Hero and Monster IDs are ActorConfig ConfigIDs; Organ IDs are LActorRoot ObjIDs.
   World origin (X=0,Z=0) and the cropped map art's center both map to (300,300). */
const mainCanvas = document.getElementById('map');
const ctx = mainCanvas.getContext('2d');
const code = document.getElementById('code');
const statusEl = document.getElementById('status');
const counter = document.getElementById('entityCount');
const floatButton = document.getElementById('float');
const zoomControl = document.getElementById('zoomControl');
const zoomValue = document.getElementById('zoomValue');
const orientationButton = document.getElementById('orientationToggle');
const heroChooser = document.getElementById('heroChooser');
const heroChooserItems = document.getElementById('heroChooserItems');
const heroChooserCount = document.getElementById('heroChooserCount');
const heroChooserHelp = document.getElementById('heroChooserHelp');
const W = 600;
const popupView = new URLSearchParams(location.search).get('popup') === '1';
document.body.classList.toggle('popup-view', popupView);
// World alignment: +/-60,000 fixed-point game units cover the cropped map
// at zoom=1. Change only when verified world landmarks are available.
const WORLD_HALF_SPAN = 60000;
const WORLD_CENTER_X = 0;
const WORLD_CENTER_Z = 0;
const MAP_SOURCE_CROP = {x:0,y:0,w:200,h:200}; // 256px source has 56px blank border
const MAP_BACKGROUND_SCALE = 0.93; // Official map image scale, centered at world (0,0,0)
const ICON_SCALE = 1.60; // All map icons 18.5% larger than V8 (Hero HP rings follow icon size)
const EDGE_PADDING = 12;
const MIN_ZOOM = 0.5, MAX_ZOOM = 12, DEFAULT_ZOOM = 1.0;
const POLL_MS = 150; // Requests are serialized; no overlapping PHP/MySQL reads.
const MIN_TWEEN_MS = 90, MAX_TWEEN_MS = 250;
const RENDER_DELAY_MS = 220, MAX_PREDICTION_MS = 80;
const HIDDEN_MONSTERS = new Set([7300,7301,7302,7303,7310,7311,7312,7313]);
const HIDDEN_ORGANS = new Set([1073807362,1073807381]);
const BUFF_UPGRADE = new Set([547010,547011]);
const BUFF_NORMAL = new Set([7010,7011]);
const SMALL_MONSTERS = new Set([7008,7013,7031,7034,7007,7006,7023,7033,41,54100]);
const BOSSES = new Set([70093,7009,7012,7024,70092,70094,7050,70504,7051,70514]);
const HERO_STYLE = {
  myplayer:{color:'#30e48a',outline:'#30e48a'},
  teammate:{color:'#40aaff',outline:'#40aaff'},
  enemy:{color:'#ff5065',outline:'#ff5065'},
  unknown:{color:'#a4b4ca',outline:'#a4b4ca'}
};
const TOWER_COLORS = {ally:'#c084fc',enemy:'#ff75b9',unknown:'#a4b4ca'};
let zoom = DEFAULT_ZOOM;
// Viewer-only 180-degree position rotation; the map artwork stays upright.
let positionsReversed = false;
let lastRevision = null;
let scene = new Map(), drawOrder = [], lastPacketAt = 0, drawId = 0, shownCount = -1;
let pollTimer = null, seq = 0, requestActive = false, activeRequest = null, pollingEnabled = false, failures = 0;
let lastRafFrameAt = 0; // rAF pauses when the mobile browser becomes hidden
let lastCaptureFrameAt = 0;
// Hero selection belongs to the viewer, not to the match/server. Never change
// the sender's roles or camp in the snapshot stored on MySQL.
let chosenHeroKey = null;
let friendlyCamp = 0;
let lastRosterSignature = '';
const allyRoster = new Map();
const sprites = new Map();
const mapArt = new Image();
let mapReady = false;
mapArt.onload = () => {mapReady = true; MAP_SOURCE_CROP.w=mapArt.naturalWidth===256?200:mapArt.naturalWidth; MAP_SOURCE_CROP.h=mapArt.naturalHeight===256?200:mapArt.naturalHeight; scheduleDraw();};
mapArt.onerror = () => {mapReady = false; scheduleDraw();};
mapArt.src = 'minimap/map.png';

function heroIdentity(hero,index){
  const instance=Number(hero.instanceId);
  const id=Number(hero.id);
  return Number.isSafeInteger(instance)&&instance>0?'instance:'+instance:
    'config:'+id+(Number.isSafeInteger(index)?':'+index:'');
}
function heroIsFriendly(hero){
  if(hero.role==='enemy')return false;
  return hero.role==='myplayer'||hero.role==='teammate'||
    (friendlyCamp>0&&Number(hero.camp)===friendlyCamp);
}
function storedHeroKey(){
  const match=code.value.trim();
  if(!validCode(match))return null;
  try{return localStorage.getItem('sharemap_me_'+match);}catch(_error){return null;}
}
function rememberHeroKey(key){
  const match=code.value.trim();
  if(!validCode(match))return;
  try{localStorage.setItem('sharemap_me_'+match,key);}catch(_error){}
}
function displayedRole(e){
  if(e.group!=='heroes')return e.role;
  if(chosenHeroKey&&allyRoster.has(chosenHeroKey)&&e.friendly)
    return e.identity===chosenHeroKey?'myplayer':'teammate';
  return e.role;
}
function sortEntities(){
  drawOrder=Array.from(scene.values()).sort((a,b)=>{
    const priority=e=>e.group==='organs'?0:e.group==='monsters'?10:
      displayedRole(e)==='myplayer'?50:displayedRole(e)==='enemy'||displayedRole(e)==='teammate'?40:30;
    return priority(a)-priority(b);
  });
}
function renderHeroChooser(){
  if(popupView)return;
  const heroes=[...allyRoster.values()];
  const signature=heroes.map(hero=>hero.key+':'+hero.id+':'+(hero.alive?'1':'0')).join('|')+
    '#'+chosenHeroKey;
  if(signature===lastRosterSignature)return;
  lastRosterSignature=signature;
  heroChooserCount.textContent=heroes.length+' Hero đồng đội';
  heroChooserItems.replaceChildren();
  if(heroes.length===0){
    heroChooserHelp.textContent='Đang đợi dữ liệu Hero và phe đồng đội từ trận đấu.';
    return;
  }
  heroChooserHelp.textContent=chosenHeroKey&&allyRoster.has(chosenHeroKey)?
    'Hero bạn chọn có vòng máu xanh lá; các đồng đội khác có vòng xanh biển.':
    'Chọn Hero bạn đang chơi. Mỗi người xem có thể chọn riêng, không đổi dữ liệu của người khác.';
  for(const hero of heroes){
    const choice=document.createElement('button');
    choice.type='button';choice.className='hero-choice';
    const selected=chosenHeroKey===hero.key;
    choice.classList.toggle('chosen',selected);
    choice.setAttribute('aria-pressed',String(selected));
    choice.setAttribute('aria-label','Chọn Hero '+hero.id+' là bạn');
    const portrait=document.createElement('img');
    portrait.src='hero/'+hero.id+'.png';portrait.alt='';portrait.loading='lazy';
    portrait.addEventListener('error',()=>{portrait.style.visibility='hidden';});
    const label=document.createElement('span');label.className='hero-choice-name';
    label.textContent='Hero '+hero.id;
    const marker=document.createElement('span');marker.className='hero-choice-marker';
    marker.textContent=selected?'BẠN':'Chọn';
    choice.append(portrait,label,marker);
    choice.addEventListener('click',()=>{
      chosenHeroKey=hero.key;rememberHeroKey(hero.key);
      lastRosterSignature='';renderHeroChooser();sortEntities();scheduleDraw();
    });
    heroChooserItems.appendChild(choice);
  }
}
function updateFriendlyRoster(data){
  const heroes=Array.isArray(data.heroes)?data.heroes:[];
  const host=heroes.find(hero=>hero&&hero.role==='myplayer'&&Number(hero.camp)>0);
  if(host)friendlyCamp=Number(host.camp);
  // Include the sender's Hero and all four allies; keep discovered team members
  // available if they temporarily disappear or die in a later snapshot.
  for(let index=0;index<heroes.length;index++){
    const hero=heroes[index];
    if(!hero||!heroIsFriendly(hero))continue;
    const id=Number(hero.id);
    if(!Number.isSafeInteger(id)||id<=0)continue;
    const key=heroIdentity(hero,index);
    allyRoster.set(key,{key,id,alive:visible(hero)});
  }
  renderHeroChooser();
}
function validCode(value){return /^(?!0000)\d{4}$/.test(value);}
function orientationStorageKey(match){
  return 'sharemap_reverse_positions_'+match;
}
function savedOrientation(match){
  if(!validCode(match))return false;
  try{return localStorage.getItem(orientationStorageKey(match))==='1';}
  catch(_error){return false;}
}
// Rotate only projected coordinates. The static map.png must NOT rotate, since
// it is the viewer's familiar blue-base-bottom-left map reference.
// Blue/red tower artwork is switched too, because their WORLD positions switch
// sides in the display. All role/HP/ObjID data stays untouched on the server.
function setOrientation(reversed,persist){
  positionsReversed=Boolean(reversed);
  if(orientationButton)orientationButton.setAttribute('aria-pressed',String(positionsReversed));
  if(orientationButton)orientationButton.textContent=positionsReversed?'↶ KHÔI PHỤC HƯỚNG GỐC':'↻ ĐẢO NGƯỢC VỊ TRÍ';
  if(orientationButton)orientationButton.title=positionsReversed?
    'Đang đảo 180°. Nhấn để trở về hướng gốc.':
    'Đảo vị trí tất cả đối tượng 180°, giữ nguyên nền bản đồ.';
  for(const e of scene.values()){
    if(e.group!=='organs')continue;
    e.spec=iconSpec(e.group,e.id,e.originalSide,positionsReversed);
    e.spec.size=Math.round(e.spec.size*ICON_SCALE);
  }
  if(persist&&validCode(code.value.trim())){
    try{localStorage.setItem(orientationStorageKey(code.value.trim()),
      positionsReversed?'1':'0');}catch(_error){}
  }
  scheduleDraw();
}
if(orientationButton)orientationButton.addEventListener('click',()=>setOrientation(!positionsReversed,true));

function clampZoom(value){
  const n=Number(value);
  return Number.isFinite(n)?Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,n)):DEFAULT_ZOOM;
}
function zoomTo(value){
  zoom=clampZoom(value);
  const label=zoom.toFixed(1)+'×';
  zoomControl.value=String(zoom);
  zoomValue.textContent=label;
  try{localStorage.setItem('sharemap_zoom',String(zoom));}catch(_error){}
  scheduleDraw();
}
zoomControl.addEventListener('input',e=>zoomTo(e.target.value));
function coord(value){
  if(value===undefined||value===null||value==='')return null;
  const n=Number(value);
  return Number.isFinite(n)&&Math.abs(n)<1e9?n:null;
}
function visible(item){
  return !!item && typeof item==='object' && item.alive!==false && item.exists!==false &&
    item.hp!==undefined && item.hp!==null && Number(item.hp)>=1;
}
function isBannedMonster(id){
  return (id>=1073807386&&id<=1073807394)||HIDDEN_MONSTERS.has(id);
}
// Higher-priority rules intentionally run first: upgraded blue/red buff IDs
// also appear in the user's normal-buff list.
function iconSpec(group,id,side,reverseView=false){
  if(group==='heroes')return {path:'hero/'+id+'.png',size:31,kind:'hero'};
  if(group==='monsters'){
    if(BUFF_UPGRADE.has(id))return {path:'monster/blue_red_plus.png',size:27,kind:'buff'};
    if(BUFF_NORMAL.has(id))return {path:'monster/blue_red.png',size:27,kind:'buff'};
    if(SMALL_MONSTERS.has(id))return {path:'monster/quaithuong.png',size:19,kind:'small'};
    if(BOSSES.has(id)){
      // The asset package does not contain 70514.png. Reuse Kingkong art
      // with a gold ring instead of requesting a broken image URL.
      return {path:'monster/'+(id===70514?'7051':id)+'.png',size:40,kind:'boss',gold:id===70514};
    }
    return {path:'monster/linh.png',size:19,kind:'minion'};
  }
  const visualSide=reverseView?
    (side==='ally'?'enemy':side==='enemy'?'ally':'unknown'):side;
  if(id===1073807360)return {
    path:reverseView?'tower/1073807361.png':'tower/1073807360.png',
    size:37,kind:'mainbase',side:visualSide
  };
  if(id===1073807361)return {
    path:reverseView?'tower/1073807360.png':'tower/1073807361.png',
    size:37,kind:'mainbase',side:visualSide
  };
  return {path:visualSide==='enemy'?'tower/Tower_Red.png':'tower/Tower_Blue.png',
    size:29,kind:'tower',side:visualSide};
}
function sprite(path){
  let value=sprites.get(path);
  if(value)return value;
  value={ready:false,failed:false,image:new Image()};
  sprites.set(path,value);
  value.image.onload=()=>{value.ready=true;scheduleDraw();};
  value.image.onerror=()=>{value.failed=true;scheduleDraw();};
  value.image.src=path;
  return value;
}
function worldScale(){return (W/2-EDGE_PADDING)*zoom/WORLD_HALF_SPAN;}
const backgroundCanvas=document.createElement('canvas');backgroundCanvas.width=W;backgroundCanvas.height=W;
const backgroundCtx=backgroundCanvas.getContext('2d');let backgroundKey='';
function drawBackground(){
  const key=zoom+':'+mapReady;
  if(key===backgroundKey){ctx.drawImage(backgroundCanvas,0,0);return;}
  backgroundKey=key;
  paintBackground(backgroundCtx);ctx.drawImage(backgroundCanvas,0,0);
}
function paintBackground(ctx){
  ctx.fillStyle='#0c2033';ctx.fillRect(0,0,W,W);
  const sc=worldScale();
  if(mapReady){
    const size=2*WORLD_HALF_SPAN*sc*MAP_BACKGROUND_SCALE;
    // Center the smaller image on the world origin; keep object positions unchanged.
    const x=W/2-WORLD_CENTER_X*sc-size/2;
    const y=W/2+WORLD_CENTER_Z*sc-size/2;
    ctx.drawImage(mapArt,MAP_SOURCE_CROP.x,MAP_SOURCE_CROP.y,
      MAP_SOURCE_CROP.w,MAP_SOURCE_CROP.h,x,y,size,size);
  }else{
    // Only used if map.png is missing or has not loaded yet.
    ctx.strokeStyle='#28475c';ctx.lineWidth=1;
    for(let i=0;i<=12;i++){
      const p=i*50;ctx.beginPath();ctx.moveTo(p,0);ctx.lineTo(p,W);
      ctx.moveTo(0,p);ctx.lineTo(W,p);ctx.stroke();
    }
  }
}
function positionAt(e,now){
  const samples=e.samples;
  if(!samples?.length)return {x:e.toX,z:e.toZ};
  const target=now-RENDER_DELAY_MS;
  if(target<=samples[0].t)return samples[0];
  for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i];
    if(target<=b.t){
      const t=Math.max(0,Math.min(1,(target-a.t)/Math.max(1,b.t-a.t)));
      return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t};
    }
  }
  const b=samples[samples.length-1],a=samples[samples.length-2];
  if(!a||b.t-a.t<=0||b.t-a.t>800)return b;
  // Bridge small delivery jitter only; never keep predicting a disconnected player.
  const ahead=Math.max(0,Math.min(MAX_PREDICTION_MS,target-b.t));
  return {x:b.x+(b.x-a.x)*ahead/(b.t-a.t),z:b.z+(b.z-a.z)*ahead/(b.t-a.t)};
}
function sampleHistory(previous,x,z,at){
  const latest=previous?.samples?.at(-1);
  if(!latest||at-latest.t>800||Math.hypot(x-latest.x,z-latest.z)>12000)return [{x,z,t:at}];
  return [...previous.samples.slice(-11),{x,z,t:Math.max(at,latest.t+1)}];
}
function drawDot(e,x,y){
  const radius=e.spec.size*0.42;
  ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);
  ctx.fillStyle=e.group==='heroes'?HERO_STYLE[displayedRole(e)].color:
    e.group==='organs'?TOWER_COLORS[e.spec.side]:'#ffa94c';
  ctx.fill();
  ctx.strokeStyle=e.group==='heroes'?'#e8f2ff':'#081421';
  ctx.lineWidth=1.3;ctx.stroke();
}
function healthFraction(e,now){
  if(!Number.isFinite(e.fromHealth)||!Number.isFinite(e.toHealth))return 1;
  if(!e.healthDuration)return e.toHealth;
  const t=Math.max(0,Math.min(1,(now-e.healthStarted)/e.healthDuration));
  return e.fromHealth+(e.toHealth-e.fromHealth)*t;
}
function drawHeroHealthRing(e,x,y,d,now){
  const radius=d/2+3.8;
  const fraction=Math.max(0,Math.min(1,healthFraction(e,now)));
  const role=displayedRole(e);
  ctx.save();
  ctx.lineWidth=4.5;
  ctx.lineCap='round';
  ctx.strokeStyle='rgba(5,14,27,0.86)';
  ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.stroke();
  if(fraction>0){
    ctx.strokeStyle=HERO_STYLE[role].color;
    ctx.beginPath();
    ctx.arc(x,y,radius,-Math.PI/2,-Math.PI/2+fraction*Math.PI*2);
    ctx.stroke();
  }
  ctx.restore();
}
function drawEntity(e,x,y,now){
  const s=sprite(e.spec.path);
  if(!s.ready){drawDot(e,x,y);if(e.group==='heroes')drawHeroHealthRing(e,x,y,e.spec.size,now);return;}
  const d=e.spec.size;
  // Hero portraits are opaque RGB images: clip to circle and outline by role.
  if(e.group==='heroes'){
    ctx.save();ctx.beginPath();ctx.arc(x,y,d/2,0,Math.PI*2);ctx.clip();
    ctx.drawImage(s.image,x-d/2,y-d/2,d,d);ctx.restore();
    ctx.beginPath();ctx.arc(x,y,d/2,0,Math.PI*2);
    ctx.strokeStyle='rgba(255,255,255,0.48)';
    ctx.lineWidth=1;ctx.stroke();
    drawHeroHealthRing(e,x,y,d,now);
  }else{
    // Do not stretch tall tower sprites or slightly rectangular buff sprites.
    const iw=s.image.naturalWidth||d, ih=s.image.naturalHeight||d;
    const ratio=iw/ih;
    const dw=ratio>=1?d:d*ratio;
    const dh=ratio>=1?d/ratio:d;
    ctx.drawImage(s.image,x-dw/2,y-dh/2,dw,dh);
    if(e.spec.gold){
      ctx.beginPath();ctx.arc(x,y,d/2+2,0,Math.PI*2);
      ctx.strokeStyle='#ffd24c';ctx.lineWidth=2.3;ctx.stroke();
    }
  }
}
function drawFrame(now){
  ctx.clearRect(0,0,W,W);drawBackground();
  const sc=worldScale();
  let count=0,moving=false;
  for(const e of drawOrder){
    const p=positionAt(e,now);
    if(now<e.motionUntil || (e.group==='heroes'&&now<e.healthStarted+e.healthDuration))moving=true;
    const direction=positionsReversed?-1:1;
    const x=W/2+(p.x-WORLD_CENTER_X)*sc*direction;
    const y=W/2-(p.z-WORLD_CENTER_Z)*sc*direction;
    const r=e.spec.size;
    if(x < -r || x>W+r || y < -r || y>W+r)continue;
    drawEntity(e,x,y,now);count++;
  }
  if(count!==shownCount){counter.textContent=count+' đối tượng';shownCount=count;}
  // Explicitly request a video frame from the canvas track when possible.
  // Some browsers do not capture every hidden-canvas redraw automatically.
  if(videoPipActive && pipCaptureTrack &&
     typeof pipCaptureTrack.requestFrame==='function' &&
     now-lastCaptureFrameAt>=70){
    try{pipCaptureTrack.requestFrame();lastCaptureFrameAt=now;}catch(_error){}
  }
  return moving;
}
function scheduleDraw(){
  if(drawId!==0)return;
  drawId=requestAnimationFrame(now=>{
    lastRafFrameAt=performance.now();
    drawId=0;
    if(drawFrame(now))scheduleDraw();
  });
}
function resetScene(){
  scene.clear();drawOrder=[];lastPacketAt=0;lastRevision=null;shownCount=-1;
  allyRoster.clear();friendlyCamp=0;lastRosterSignature='';
  scheduleDraw();
}
function receive(data,serverTime=Date.now()){
  if(!data||typeof data!=='object')data={};
  const revision=Number(data._serverMs);
  if(Number.isSafeInteger(revision)&&revision>0&&revision===lastRevision)return;
  if(Number.isSafeInteger(revision)&&revision>0)lastRevision=revision;
  const now=performance.now();
  const age=Number.isFinite(serverTime)&&Number.isSafeInteger(revision)?Math.max(0,Math.min(15000,serverTime-revision)):0;
  const sampleAt=now-age;
  const elapsed=lastPacketAt>0?now-lastPacketAt:250;
  const duration=Math.max(MIN_TWEEN_MS,Math.min(MAX_TWEEN_MS,elapsed));
  updateFriendlyRoster(data);
  const next=new Map();
  for(const group of ['organs','monsters','heroes']){
    const values=Array.isArray(data[group])?data[group]:[];
    for(let index=0;index<values.length;index++){
      const item=values[index];
      if(!visible(item))continue;
      const id=Number(item.id);
      if(!Number.isSafeInteger(id)||id<=0)continue;
      if(group==='monsters'&&isBannedMonster(id))continue;
      if(group==='organs'&&HIDDEN_ORGANS.has(id))continue;
      const x=coord(item.x),z=coord(item.z);
      if(x===null||z===null)continue;
      let role=(group==='heroes'&&Object.prototype.hasOwnProperty.call(HERO_STYLE,item.role))?item.role:'unknown';
      const friendly=group==='heroes'&&heroIsFriendly(item);
      if(group==='heroes'&&role==='unknown'&&friendly)role='teammate';
      let side=(group==='organs'&&['ally','enemy'].includes(item.side))?item.side:'unknown';
      if(id===1073807360)side='ally';
      if(id===1073807361)side='enemy';
      const spec=iconSpec(group,id,side,positionsReversed);
      spec.size=Math.round(spec.size*ICON_SCALE);
      // Two monsters with the same ConfigID must not replace one another.
      const instance=Number(item.instanceId);
      const unique=group==='organs'?String(id):
        Number.isSafeInteger(instance)&&instance>0?String(instance):String(id)+':'+index;
      const key=group+':'+unique;
      const identity=group==='heroes'?heroIdentity(item,index):null;
      const hp=Number(item.hp),maxHp=Number(item.maxHp);
      const ratio=Number.isFinite(hp)&&Number.isFinite(maxHp)&&maxHp>0?
        Math.max(0,Math.min(1,hp/maxHp)):1;
      const previous=scene.get(key);
      const samples=sampleHistory(previous,x,z,sampleAt);
      const moved=previous&&(previous.toX!==x||previous.toZ!==z)&&samples.length>1;
      const motionUntil=moved?sampleAt+RENDER_DELAY_MS+MAX_PREDICTION_MS:(previous?.motionUntil??0);
      const common={group,id,role,spec,identity,friendly,originalSide:side,samples,motionUntil};
      const hpAnimation=previous&&group==='heroes'&&previous.toHealth!==ratio?
        {fromHealth:healthFraction(previous,now),toHealth:ratio,healthStarted:now,
          healthDuration:Math.max(140,Math.min(370,duration))}:
        previous?{fromHealth:previous.fromHealth,toHealth:previous.toHealth,
          healthStarted:previous.healthStarted,healthDuration:previous.healthDuration}:
          {fromHealth:ratio,toHealth:ratio,healthStarted:now,healthDuration:0};
      if(!previous){
        next.set(key,{...common,...hpAnimation,fromX:x,fromZ:z,toX:x,toZ:z,started:now,duration:0});
      }else if(previous.toX===x&&previous.toZ===z){
        next.set(key,{...previous,...common,...hpAnimation});
      }else{
        const from=positionAt(previous,now);
        next.set(key,{...common,...hpAnimation,fromX:from.x,fromZ:from.z,
          toX:x,toZ:z,started:now,duration});
      }
    }
  }
  scene=next;
  sortEntities();
  lastPacketAt=now;
  scheduleDraw();
}
function stop(){
  if(pollTimer!==null){clearTimeout(pollTimer);pollTimer=null;}
  pollingEnabled=false;
  activeRequest?.abort();
  ++seq;
}
async function refresh(mySeq){
  if(mySeq!==seq || requestActive || !pollingEnabled || (document.hidden&&!videoPipActive))return;
  requestActive=true;
  const started=performance.now(), value=code.value.trim();
  const abort=new AbortController();activeRequest=abort;
  const timeout=setTimeout(()=>abort.abort(),4000);
  try{
    const response=await fetch('api/state.php?code='+encodeURIComponent(value)+'&compact=1',
      {cache:'no-store',signal:abort.signal,credentials:'omit'});
    if(mySeq!==seq)return;
    if(!response.ok){
      if(response.status===404||response.status===400){
        stop();resetScene();statusEl.textContent='Phiên đã kết thúc. Nhập mã mới từ menu.';return;
      }
      throw new Error('Lỗi server ('+response.status+')');
    }
    const body=await response.json();
    if(mySeq!==seq)return;
    failures=0;
    if(body.status==='stale'){
      resetScene();statusEl.textContent='Thiết bị tạm ngừng gửi dữ liệu.';return;
    }
    receive(body.data||{},body.serverTime);
    if(body.pending||!body.updated_at)statusEl.textContent='Mã '+value+' · chờ Android gửi dữ liệu.';
    else statusEl.textContent='Đang xem mã '+value+' · '+scene.size+' đối tượng · '+Math.round(performance.now()-started)+' ms';
  }catch(error){
    if(mySeq!==seq)return;
    failures++;
    statusEl.textContent=error.name==='AbortError'?'Kết nối chậm · đang thử lại':(error.message||'Lỗi kết nối');
    if(failures>=3)resetScene();
  }finally{
    clearTimeout(timeout);requestActive=false;
    if(activeRequest===abort)activeRequest=null;
    // If the code changed while aborting a request, start the current generation.
    if(pollingEnabled&&!pausedForExternalPip){
      const delay=failures?Math.min(4000,250*2**Math.min(failures,4)):Math.max(0,POLL_MS-(performance.now()-started));
      pollTimer=setTimeout(()=>refresh(seq),delay);
    }
  }
}
function startWatching(){
  const value=code.value.trim();
  if(!validCode(value)){
    statusEl.textContent='Mã hợp lệ gồm 4 chữ số từ 0001 đến 9999.';return;
  }
  stop();resetScene();pollingEnabled=true;
  setOrientation(savedOrientation(value),false);
  chosenHeroKey=storedHeroKey();
  if(!popupView){heroChooser.hidden=false;renderHeroChooser();}
  history.replaceState({},'', '?code='+encodeURIComponent(value)+(popupView?'&popup=1':''));
  refresh(seq);
}
document.getElementById('watch').addEventListener('click',startWatching);
code.addEventListener('keydown',event=>{if(event.key==='Enter')startWatching();});
document.getElementById('copy').addEventListener('click',async()=>{
  const value=code.value.trim();
  if(!validCode(value)){statusEl.textContent='Nhập mã hợp lệ trước khi sao chép.';return;}
  const link=new URL('?code='+encodeURIComponent(value),location.href).href;
  try{
    await navigator.clipboard.writeText(link);
    statusEl.textContent='Đã sao chép link chia sẻ.';
  }catch(_error){
    const tmp=document.createElement('textarea');tmp.value=link;
    document.body.appendChild(tmp);tmp.select();
    const copied=document.execCommand('copy');tmp.remove();
    statusEl.textContent=copied?'Đã sao chép link chia sẻ.':'Không thể sao chép tự động: '+link;
  }
});
// Desktop uses Document PiP. On phones, window.open() ignores the requested
// popup size, so never use it as a fake square floating window. The mobile
// outside-app route is real video PiP with the 600x600 canvas as its source.
const FLOAT_SQUARE_SIZE = 480;
const IS_MOBILE_BROWSER = (navigator.userAgentData && navigator.userAgentData.mobile === true) ||
  /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent) ||
  (window.matchMedia && matchMedia('(pointer:coarse) and (max-width: 1024px)').matches);
let externalPipWindow = null;
let videoPip = null;
let pipCaptureTrack = null;
let videoPipActive = false;
let pipRenderTimer = null;
let pausedForExternalPip = false;
let documentPipFailed = false;
function externalUrl(value){
  const target = new URL(location.pathname, location.href);
  target.searchParams.set('code', value);
  target.searchParams.set('popup', '1');
  return target.href;
}
function prepareVideoPip(){
  if(videoPip) return videoPip;
  if(typeof mainCanvas.captureStream !== 'function') return null;
  const supported = document.pictureInPictureEnabled === true ||
    typeof HTMLVideoElement.prototype.webkitSetPresentationMode === 'function';
  if(!supported) return null;
  try{
    const video=document.createElement('video');
    video.width=W;
    video.height=W;
    video.setAttribute('width',String(W));
    video.setAttribute('height',String(W));
    video.muted=true;
    video.autoplay=true;
    video.playsInline=true;
    video.setAttribute('playsinline','');
    video.setAttribute('webkit-playsinline','');
    video.disablePictureInPicture=false;
    // Important: square video metadata / stream track, not a 16:9 <video>.
    const stream=mainCanvas.captureStream(24);
    pipCaptureTrack=stream.getVideoTracks()[0]||null;
    video.srcObject=stream;
    video.style.cssText='position:fixed;top:0;left:0;width:2px;height:2px;'+
      'aspect-ratio:1 / 1;object-fit:contain;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(video);
    video.addEventListener('leavepictureinpicture',()=>{
      updateVideoPipMode(false);
    });
    video.addEventListener('webkitpresentationmodechanged',()=>{
      updateVideoPipMode(video.webkitPresentationMode==='picture-in-picture');
    });
    video.addEventListener('pause',()=>{
      if(videoPipActive)video.play().catch(()=>{});
    });
    video.play().catch(()=>{}); // warm up the stream before the user taps
    videoPip=video;
    return video;
  }catch(_error){return null;}
}
// Mobile browsers usually pause requestAnimationFrame() when the web page is
// backgrounded. A Video PiP fed by canvas.captureStream() then freezes even if
// state.php continues to serve fresh snapshots. Keep a separate timer-driven
// renderer while PiP is active. The browser may still throttle or fully suspend
// hidden pages; native Android overlay is required for guaranteed operation.
function updateVideoPipMode(active){
  videoPipActive=Boolean(active);
  floatButton.setAttribute('aria-pressed',String(videoPipActive));
  if(pipRenderTimer!==null){clearInterval(pipRenderTimer);pipRenderTimer=null;}
  if(!videoPipActive)return;
  // Runs independently of requestAnimationFrame; no overlapping HTTP polls.
  pipRenderTimer=setInterval(()=>{
    if(!videoPipActive)return;
    const now=performance.now();
    if(document.hidden || now-lastRafFrameAt>360){
      drawFrame(now);
    }
  },120);
  // Fetch immediately when PiP opens, instead of waiting for the next timer.
  wakeStateReader();
  drawFrame(performance.now());
}
function wakeStateReader(){
  if(pausedForExternalPip || !validCode(code.value.trim()))return;
  if(pollTimer!==null){clearTimeout(pollTimer);pollTimer=null;}
  if(!requestActive)refresh(seq);
}
// Returning from background or from the back/forward cache must resume both
// polling and drawing. During PiP the timer renderer remains enabled.
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'){
    wakeStateReader();
    scheduleDraw();
  }else if(videoPipActive){
    drawFrame(performance.now());
  }
});
window.addEventListener('pageshow',event=>{
  if(event.persisted){pollingEnabled=validCode(code.value.trim());wakeStateReader();scheduleDraw();}
});
function resumeMainMap(){
  if(!pausedForExternalPip)return;
  pausedForExternalPip=false;pollingEnabled=true;
  function resumeWhenReady(){
    if(pausedForExternalPip || !validCode(code.value.trim()))return;
    if(requestActive){setTimeout(resumeWhenReady,POLL_MS);return;}
    refresh(seq);
  }
  resumeWhenReady();
}
function openDocumentPip(value){
  // Keep activation inside this click handler.
  const promise=window.documentPictureInPicture.requestWindow({
    width:FLOAT_SQUARE_SIZE,height:FLOAT_SQUARE_SIZE
  });
  promise.then(pip=>{
    externalPipWindow=pip;
    const doc=pip.document;
    doc.title='Share MiniMap · '+value;
    doc.documentElement.style.cssText='margin:0;width:100%;height:100%;overflow:hidden;background:#102535';
    doc.body.style.cssText='margin:0;width:100%;height:100%;overflow:hidden';
    const frame=doc.createElement('iframe');
    frame.title='MiniMap '+value;
    frame.src=externalUrl(value);
    frame.style.cssText='display:block;border:0;width:100%;height:100%;background:#102535';
    doc.body.appendChild(frame);
    pausedForExternalPip=true;
    stop();
    floatButton.setAttribute('aria-pressed','true');
    statusEl.textContent='MiniMap đang nổi ngoài trình duyệt. Đóng cửa sổ nổi để trở lại.';
    pip.addEventListener('pagehide',()=>{
      if(externalPipWindow===pip){
        externalPipWindow=null;
        floatButton.setAttribute('aria-pressed','false');
        statusEl.textContent='Đã đóng MiniMap nổi.';
        resumeMainMap();
      }
    },{once:true});
  }).catch(error=>{
    documentPipFailed=true;
    statusEl.textContent='Document PiP bị từ chối: '+(error.message||'không hỗ trợ')+'.';
  });
}
function requestVideoPip(){
  const video=prepareVideoPip();
  if(!video){
    return false;
  }
  if(document.pictureInPictureEnabled===true &&
     typeof video.requestPictureInPicture==='function'){
    // PiP is requested from the click event, retaining user activation.
    try{
      const request=video.requestPictureInPicture();
      request.then(()=>{
        updateVideoPipMode(true);
        statusEl.textContent='Đang nổi bằng Video PiP · đã bật cập nhật dự phòng khi trang chạy nền.';
      }).catch(error=>{
        statusEl.textContent='Video PiP không mở được: '+(error.message||'trình duyệt từ chối')+
          '. Hãy bật quyền Hình trong hình của trình duyệt hoặc dùng Chrome Android.';
      });
    }catch(error){statusEl.textContent='Không thể mở Video PiP: '+(error.message||'lỗi thiết bị');}
    return true;
  }
  // Safari can provide its vendor-specific video PiP interface.
  if(typeof video.webkitSetPresentationMode==='function' &&
     typeof video.webkitSupportsPresentationMode==='function' &&
     video.webkitSupportsPresentationMode('picture-in-picture')){
    try{
      video.webkitSetPresentationMode('picture-in-picture');
      updateVideoPipMode(true);
      statusEl.textContent='Đang mở MiniMap bằng PiP · đã bật cập nhật dự phòng khi chạy nền.';
    }catch(error){statusEl.textContent='Không thể mở PiP: '+(error.message||'lỗi thiết bị');}
    return true;
  }
  return false;
}
function openExternalMap(){
  const value=code.value.trim();
  if(!validCode(value)){
    statusEl.textContent='Nhập mã chia sẻ hợp lệ trước khi mở bản đồ nổi.';
    return;
  }
  if(IS_MOBILE_BROWSER){
    // A mobile browser owns its windows. window.open(width,height) normally
    // creates a full-screen tab, never a reliably square OS overlay.
    if(!requestVideoPip()){
      statusEl.textContent='Trình duyệt này không hỗ trợ MiniMap nổi 1:1 ngoài ứng dụng. '+
        'Dùng Chrome Android có hỗ trợ Video PiP hoặc cần app Android có PiP native. '+
        'Không mở popup chữ nhật thay thế.';
    }
    return;
  }
  if(!documentPipFailed && window.documentPictureInPicture &&
     typeof window.documentPictureInPicture.requestWindow==='function'){
    if(externalPipWindow && !externalPipWindow.closed){
      statusEl.textContent='Bản đồ nổi đang được mở.';
      return;
    }
    openDocumentPip(value);
    return;
  }
  if(requestVideoPip())return;
  // Desktop only: a regular pop-up is best effort, not guaranteed always-on-top.
  const popup=window.open(externalUrl(value),'ShareMiniMapStandalone',
    'popup=yes,width='+FLOAT_SQUARE_SIZE+',height='+FLOAT_SQUARE_SIZE+',resizable=yes,scrollbars=no');
  if(popup){
    statusEl.textContent='Đã mở MiniMap ở cửa sổ riêng. Trình duyệt có thể thêm viền hoặc thanh tiêu đề.';
    try{popup.focus();}catch(_error){}
  }else{
    statusEl.textContent='Trình duyệt chặn cửa sổ ngoài. Hãy cấp quyền pop-up cho trang.';
  }
}
floatButton.addEventListener('click',openExternalMap);
// The compact viewer runs in its own document, with exactly the same canvas,
// images, zoom settings and polling as the ordinary page.
// Video capture starts only after the PiP button is pressed.
window.addEventListener('storage',event=>{
  if(event.key==='sharemap_zoom' && event.newValue!==null &&
     clampZoom(event.newValue)!==zoom)zoomTo(event.newValue);
  if(event.key==='sharemap_me_'+code.value.trim()) {
    chosenHeroKey=event.newValue;lastRosterSignature='';
    renderHeroChooser();sortEntities();scheduleDraw();
  }
  if(event.key===orientationStorageKey(code.value.trim())){
    setOrientation(event.newValue==='1',false);
  }
});
window.addEventListener('pagehide',()=>{
  // A mobile browser may use pagehide before restoring a page from BFCache.
  // Stop unused timers; pageshow above resumes the reader when restored.
  if(!videoPipActive)stop();
});
const query=new URLSearchParams(location.search).get('code');
let savedZoom=DEFAULT_ZOOM;
try{savedZoom=clampZoom(localStorage.getItem('sharemap_zoom')||DEFAULT_ZOOM);}catch(_error){}
zoomTo(savedZoom);
setOrientation(false,false);
if(query&&validCode(query)){code.value=query;startWatching();}
else scheduleDraw();

// UI build marker: if this does not change, app-v12.js was not loaded.
const v12BuildState = document.getElementById('buildStateV12');
if (v12BuildState) v12BuildState.textContent = 'HNH · LIVE MAP';
