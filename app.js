{
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const DAY_OFF = 6 * 36e5; // 정산 하루 = 새벽 6시 ~ 다음날 5시 59분
const dayKey = t => { const d = new Date(t - DAY_OFF); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const today = () => dayKey(Date.now());
const dayStart = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime() + DAY_OFF; };
const hms = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h + ':' + pad(m); };
const hmsLive = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 3600) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60); };
const won = n => Math.round(n).toLocaleString('ko-KR');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tstr = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const iso = t => { const d = new Date(t), o = -d.getTimezoneOffset(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0') + (o >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(o) / 60)) + ':' + pad(Math.abs(o) % 60); };
function hav(a, b) { const R = 6371000, r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r; const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
/* 아이콘(선 한 세트, index.html 맨 위 symbol). 이모지는 쓰지 않는다 — DESIGN.md */
const IC = n => '<svg class="ic"><use href="#i-' + n + '"/></svg>';
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { } };
let curTab = 'home', mainTab = 'home', dataG = 'me'; // mainTab: 설정에서 뒤로 갈 때 돌아갈 화면 (오늘·정산·내 기록)
let toastT;
function toast(m, ms = 2600) { const e = $('#toast'); e.textContent = m; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = 'none', ms); }
/* 작은 저장 칸(localStorage, 약 5MB)에 쓴다. 꽉 차면 조용히 넘어가지 않고 한 번 알린다 */
let lsFullAt = 0;
function lsSet(k, v) {
  try { localStorage.setItem(k, v); return true; }
  catch (e) { if (Date.now() - lsFullAt > 6e5) { lsFullAt = Date.now(); toast('휴대폰 작은 저장 칸이 꽉 차서 입구 노트·날씨 기록을 더 저장하지 못했어요. 설정 → 동의와 내 자료에서 확인해 주세요.', 7000); } return false; }
}
const lsKB = () => { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch (e) { } return Math.round(n * 2 / 1024); };
function ask(title, body, yes, no, plain) {
  return new Promise(res => {
    $('#askT').textContent = title;
    $('#askB').textContent = body;
    $('#askYes').textContent = yes || '확인';
    $('#askNo').textContent = no || '취소';
    const big = !!yes;
    $('#askB').classList.toggle('plainB', !!plain);
    $('#askB').style.fontSize = big && !plain ? '22px' : '';
    $('#askB').style.fontWeight = big && !plain ? '800' : '';
    $('#askYes').style.minHeight = $('#askNo').style.minHeight = big ? '64px' : '';
    $('#askYes').style.fontSize = $('#askNo').style.fontSize = big ? '20px' : '';
    $('#askSheet').classList.add('show');
    const done = v => {
      $('#askSheet').classList.remove('show');
      $('#askYes').onclick = $('#askNo').onclick = null;
      $('#askYes').textContent = '확인';
      $('#askNo').textContent = '취소';
      $('#askB').style.fontSize = '';
      $('#askB').style.fontWeight = '';
      $('#askYes').style.minHeight = $('#askNo').style.minHeight = '';
      $('#askYes').style.fontSize = $('#askNo').style.fontSize = '';
      res(v);
    };
    $('#askYes').onclick = () => done(true);
    $('#askNo').onclick = () => done(false);
  });
}

/* ---------- 저장소 (IndexedDB, 휴대폰 안에만) ---------- */
const STORES = { trips: 'id', points: 'id', bumps: 'id', stops: 'id', income: 'id', gaps: 'id', raw: 'id' };
let dbp;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('golmok', 1);
    r.onupgradeneeded = () => { const d = r.result; for (const [n, k] of Object.entries(STORES)) { const s = d.createObjectStore(n, { keyPath: k, autoIncrement: true }); s.createIndex('t', 't'); } };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function put(store, obj) { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(store, 'readwrite'); const q = tx.objectStore(store).put(obj); q.onsuccess = () => res(q.result); tx.onerror = () => rej(tx.error); }); }
async function del(store, id) { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(store, 'readwrite'); tx.objectStore(store).delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
/* 여러 줄을 한 번에 바꾼다: 지우기와 넣기가 함께 되거나 함께 안 된다 */
async function swapRows(store, ids, rows) { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(store, 'readwrite'), s = tx.objectStore(store); for (const id of ids) s.delete(id); for (const r of rows) s.put(r); tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error || new Error('저장 취소됨')); }); }
async function range(store, from = 0, to = 9e15) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).index('t').getAll(IDBKeyRange.bound(from, to)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function clearAll() { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(Object.keys(STORES), 'readwrite'); for (const n of Object.keys(STORES)) tx.objectStore(n).clear(); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
const dayRange = (store, k) => range(store, dayStart(k), dayStart(k) + 864e5 - 1);
async function countIn(store, from, to) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).index('t').count(IDBKeyRange.bound(from, to)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
/* 오늘 위치는 한 번 읽어 두고, 다음부터는 새로 쌓인 것만 더 읽는다 (9시간 달린 날 지도를 열 때마다 3만 줄을 다시 읽던 것).
   읽어 둔 구간의 줄 수가 저장된 줄 수와 다르면(지웠거나 늦게 들어온 기록) 처음부터 다시 읽는다 */
let ptsDay = { k: '', pts: [] };
async function dayPoints(k) {
  if (k !== today()) return dayRange('points', k);
  const from = dayStart(k), to = from + 864e5 - 1, had = ptsDay.k === k ? ptsDay.pts : [];
  let pts = null;
  if (had.length) {
    const last = had[had.length - 1].t, [n, more] = await Promise.all([countIn('points', from, last), range('points', last + 1, to)]);
    if (n === had.length) pts = more.length ? had.concat(more) : had;
  }
  ptsDay = { k, pts: pts || await range('points', from, to) };
  return ptsDay.pts.slice();
}
// 점 저장은 모아서 한 번에 (배터리·속도)
let buf = [];
async function flush() {
  if (!buf.length) return;
  const items = buf; buf = [];
  try {
    const d = await db();
    await new Promise((res, rej) => { const tx = d.transaction('points', 'readwrite'); const s = tx.objectStore('points'); for (const p of items) s.put(p); tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error || new Error('저장 취소됨')); });
  } catch (e) { buf = items.concat(buf); throw e; } // 저장에 실패하면 버리지 않고 다음 번(5초 뒤)에 다시 저장한다
}
setInterval(() => flush().catch(e => toast('저장 오류: ' + e.message)), 5000);

/* ---------- 기록 상태 ---------- */
const S = { gpsOk: false, tot: 0, paused: false, pausedMs: 0, pauseAt: 0, pauses: [], rec: false, trip: null, watch: null, last: null, lastGood: null, dist: 0, bumps: 0, stops: 0, fix: null, wake: null, timer: null, hiddenAt: 0 };
const M = { n: 0, sq: 0, max: 0, gx: 0, gy: 0, gz: 0, lastBump: 0, bump: { last: 0, holdUntil: 0, prev: null } };
const HZ = { prev: null, lastBrake: 0, lastSwerve: 0, last: 0, bears: [] };
let bbSkewMem = 0, bbSkewSet = false;
let bbAutoSkew = null, bbBusy = false, bbLast = ''; // bbAutoSkew: 블랙박스 시계를 직접 읽어 잰 차이(ms, 블랙박스 − 휴대폰). 못 읽었으면 null
const APP_VER = 68, APP_BUILD = 0;
const APP_VER_TXT = 'v' + APP_VER + (APP_BUILD ? ' (빌드 ' + APP_BUILD + ')' : '');
let sens = Number(localStorage.getItem('sens2') || 22); if (![12, 18, 22, 24].includes(sens)) sens = 22; // 22m/s²≈2.2g (12/12 실시간 시험: 1.83g는 19분에 59건, 2.2g는 21건. 12/10: 12는 2시간에 82건으로 과다)
let rawOn = localStorage.getItem('rawOn') !== '0';
// 기록 꼬리표: 운행마다 '어떤 설정으로 찍었는지'를 같이 저장한다 (나중에 설정이 다른 날을 골라낼 수 있게).
// 개인정보는 넣지 않는다: 앱 버전, 충격 감도, 진동 원본 저장 여부, 폰 기종, 거치 위치, 오토바이(선택).
const MOUNTS = ['handle', 'chest', 'bag', 'other'];
function phoneModel() {
  try { if (typeof Android !== 'undefined' && typeof Android.model === 'function') { const m = String(Android.model() || '').trim(); if (m) return m.slice(0, 40); } } catch (e) { }
  const u = navigator.userAgent || '';
  if (/iPhone/.test(u)) return 'iPhone';
  const m = u.match(/Android [\d.]+; ([^;)]+)/);
  return m && m[1].trim().length > 1 ? m[1].trim().slice(0, 40) : '';
}
function recTag() {
  const mt = localStorage.getItem('mount') || '';
  return { appVer: APP_VER, sens, rawOn: rawOn ? 1 : 0, bumpKmh: GolmokHazard.BUMP_MIN_KMH, passKmh: GolmokHazard.PASS_MIN_KMH, accMax: GolmokHazard.GPS_ACC_MAX, model: phoneModel(), mount: MOUNTS.includes(mt) ? mt : '', bike: (localStorage.getItem('bike') || '').trim().slice(0, 30) };
}
const NATIVE = !!window.Android; // 안드로이드 앱 안에서 열렸는지
if (NATIVE) document.documentElement.classList.add('native');
const R = { k: 0, t: 0, x: [], y: [], z: [], gx: [], gy: [], gz: [] };
function rawPush(a, g) {
  if (!S.rec || S.paused || !rawOn) return;
  if (R.k++ % 3) return; // 아이폰 60회/초 → 20회/초
  const now = Date.now(); if (!R.t) R.t = now;
  R.x.push(+a.x.toFixed(3)); R.y.push(+a.y.toFixed(3)); R.z.push(+a.z.toFixed(3));
  R.gx.push(g ? +g.x.toFixed(2) : null); R.gy.push(g ? +g.y.toFixed(2) : null); R.gz.push(g ? +g.z.toFixed(2) : null);
  if (now - R.t >= 1000) rawFlush(now);
}
function rawFlush(now = Date.now()) { if (!R.x.length) return; const c = { t: R.t, end: now, trip: S.trip, x: R.x, y: R.y, z: R.z, gx: R.gx, gy: R.gy, gz: R.gz }; R.t = 0; R.x = []; R.y = []; R.z = []; R.gx = []; R.gy = []; R.gz = []; put('raw', c).catch(() => { }); }

function onMotion(e) {
  const a = e.acceleration, g = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  const m = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  M.n++; M.sq += m * m; if (m > M.max) M.max = m;
  if (g && g.x != null) { M.gx += g.x; M.gy += g.y; M.gz += g.z; }
  rawPush(a, g && g.x != null ? g : null);
  const now = Date.now();
  if (!NATIVE && S.rec && !S.paused) {
    const f = S.fix;
    const bump = GolmokHazard.noteBump(M.bump, { t: now, ms2: m, gx: g && g.x != null ? g.x : null, gy: g && g.y != null ? g.y : null, gz: g && g.z != null ? g.z : null, speedMps: f && typeof f.spd === 'number' ? f.spd : null }, sens);
    if (bump) {
      S.bumps++;
      const rec = { t: now, trip: S.trip, kind: 'bump', g: bump.g, ms2: +m.toFixed(2), lat: f?.lat ?? null, lon: f?.lon ?? null, acc: f?.acc ?? null, spd: f?.spd ?? null };
      put('bumps', rec);
      showLiveHz(rec);
    }
  }
  if (!NATIVE && S.rec && !S.paused && e.rotationRate) {
    const rr = e.rotationRate;
    const dps = GolmokHazard.rotationDps(rr.alpha, rr.beta, rr.gamma);
    const f = S.fix;
    const sw = dps == null ? null : GolmokHazard.noteSwerve(HZ, { t: now, dps: dps, speedMps: f && typeof f.spd === 'number' ? f.spd : null }, HZ.bears);
    if (sw) {
      const rec = { t: now, trip: S.trip, kind: 'swerve', dps: +dps.toFixed(1), net: sw.net, rra: +rr.alpha.toFixed(1), rrb: +rr.beta.toFixed(1), rrg: +rr.gamma.toFixed(1), ms2: +m.toFixed(2), lat: f?.lat ?? null, lon: f?.lon ?? null, acc: f?.acc ?? null, spd: f?.spd ?? null };
      put('bumps', rec);
      showLiveHz(rec);
    }
  }
}
function takeMotion() { const n = M.n; const r = n ? { vib: +Math.sqrt(M.sq / n).toFixed(3), vmax: +M.max.toFixed(2), gx: +(M.gx / n).toFixed(2), gy: +(M.gy / n).toFixed(2), gz: +(M.gz / n).toFixed(2), ns: n } : { vib: null, vmax: null, gx: null, gy: null, gz: null, ns: 0 }; M.n = M.sq = M.max = M.gx = M.gy = M.gz = 0; return r; }

function onPos(p) {
  const c = p.coords, t = p.timestamp || Date.now();
  const f = { lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy), alt: c.altitude, spd: c.speed, hdg: c.heading };
  S.fix = { ...f, t }; meSet(S.fix);
  gpsOk(f.acc <= 50);
  if (!S.rec) return;
  if (S.paused) { S.lastGood = null; S.last = null; return; } // 일시정지 중에는 점을 남기지 않는다
  // 화면이 꺼졌다 돌아온 경우: 빠진 구간 기록
  if (S.last && t - S.last.t > 20000) addGap(S.last.t, t);
  let fallback = null;
  const gpsSpd = f.spd;
  if (S.lastGood && f.acc <= 35) {
    const d = hav(S.lastGood, f), dt = (t - S.lastGood.t) / 1000;
    if ((gpsSpd == null || gpsSpd < 0 || !isFinite(gpsSpd)) && dt >= 1) fallback = d / dt;
    if (d > Math.max(3, f.acc * 0.5) && d / dt < 45 && !(gpsSpd != null && gpsSpd >= 0 && gpsSpd < 0.5)) { S.dist += d; S.lastGood = { ...f, t }; }
  } else if (f.acc <= 35) S.lastGood = { ...f, t };
  const tracked = GolmokHazard.trackSpeed(gpsSpd, fallback);
  const pt = { t, trip: S.trip, lat: +f.lat.toFixed(7), lon: +f.lon.toFixed(7), acc: f.acc, alt: f.alt == null ? null : +f.alt.toFixed(1), spd: tracked.spd == null ? null : +tracked.spd.toFixed(2), hdg: f.hdg == null || isNaN(f.hdg) ? null : Math.round(f.hdg), ...(tracked.gps ? {} : { gps: false }), ...takeMotion() };
  buf.push(pt); S.last = pt; S.any = true; noteFix(pt);
  if (pt.hdg != null) { HZ.bears.push({ t: pt.t, hdg: pt.hdg, acc: pt.acc }); if (HZ.bears.length > 8) HZ.bears.shift(); }
  $('#nDist').textContent = (S.dist / 1000).toFixed(1);
  kgCheck(); S.tot = kgBase + S.dist; paintRecSay();
  if (live) live.addPoint(pt);
}
function onPosErr(e) {
  if (e.code === 1) { S.gpsNo = true; if (S.rec && !S.any) dropRec().catch(() => { }); toast('위치를 허용해야 기록할 수 있어요. 설정 → 도움말에 허용하는 방법이 있어요.', 6000); }
  else gpsOk(false);
}
function startGps() { if (S.watch != null) return; if (!navigator.geolocation) { toast('이 브라우저는 위치를 지원하지 않아요.'); return; } S.gpsNo = false; S.watch = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }); }
function stopGps() { if (S.watch != null) navigator.geolocation.clearWatch(S.watch); S.watch = null; }

async function motionPermission() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') { toast('흔들림 센서를 허용하지 않아 경로만 기록해요.', 4000); return; }
    }
    window.addEventListener('devicemotion', onMotion);
  } catch (e) { }
}
async function wakeOn() {
  try { if ('wakeLock' in navigator) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } } catch (e) { }
}
function wakeOff() { try { S.wake?.release(); } catch (e) { } S.wake = null; }

async function addGap(from, to) { await put('gaps', { t: from, to, trip: S.trip, min: +((to - from) / 60000).toFixed(1) }); showGap(to - from); }
function showGap(ms) { const e = $('#gapWarn'); e.hidden = false; e.innerHTML = '<b>약 ' + Math.max(1, Math.round(ms / 60000)) + '분 동안 기록이 빠졌어요.</b><p>화면이 꺼졌거나 다른 앱을 쓰는 동안 아이폰이 위치를 멈췄어요. 빠진 구간은 자료에 표시돼요. 자동 잠금을 ‘안 함’으로 바꾸면 줄일 수 있어요.</p>'; setTimeout(() => e.hidden = true, 15000); }

/* ---------- 안드로이드 앱: 기록은 앱의 백그라운드 서비스가 맡음 ---------- */
let syncT = null;
const nstat = () => { try { return JSON.parse(Android.status()); } catch (e) { return {}; } };
let drainNewest = 0; // 이번에 넘어온 위치 중 가장 새것 (폰 시계와 GPS 시계가 달라도 비교되게 같은 묶음 안에서 잰다)
async function syncNative() {
  let arr = [];
  try { arr = JSON.parse(Android.drain()); } catch (e) { return; }
  drainNewest = 0; for (const x of arr) if (x.k === 'p' && x.t > drainNewest) drainNewest = x.t;
  let lost = 0;
  const keep = x => put('bumps', x).catch(() => { lost++; }); // 한 줄이 저장 안 돼도 뒤에 있는 위치 기록은 계속 저장한다
  for (const x of arr) {
    const k = x.k; delete x.k;
    if (k === 'p') { buf.push(x); S.last = x; S.fix = { lat: x.lat, lon: x.lon, acc: x.acc, t: x.t }; meSet(S.fix); if (live) live.addPoint(x); noteFix(x); }
    else if (k === 'b') await keep(x);
    else if (k === 'h') {
      if (x.kind === 'swerve' && !GolmokHazard.quietOpen(x.t, HZ.last, GolmokHazard.SWERVE_COOLDOWN_MS)) continue;
      if (x.kind === 'swerve') { HZ.last = x.t; HZ.lastSwerve = x.t; }
      await keep(x);
      showLiveHz(x);
    }
  }
  if (lost) toast('충격 기록 ' + lost + '개를 저장하지 못했어요. 휴대폰 저장 공간을 확인해 주세요.', 6000);
  if (arr.length) await flush();
  const st = nstat();
  if (st.rec) {
    S.dist = st.dist || 0;
    $('#nDist').textContent = (S.dist / 1000).toFixed(1); S.tot = kgBase + S.dist; paintRecSay();
    gpsOk(st.acc >= 0 && st.acc <= 50 && st.fixAge >= 0 && st.fixAge < 15000);
  }
  battWarn(st);
}
function battWarn(st) {
  const e = $('#battWarn'); if (!e) return;
  e.hidden = st.battOk !== false;
}
const activeMs = () => { const n = Date.now(); return n - S.t0 - S.pausedMs - (S.paused ? n - S.pauseAt : 0); };
/* 운행 하나의 시간. 일시정지한 시간은 뺀다 (시간당 수입이 낮게 나오지 않게) */
const rideMs = t => S.rec && t.id === S.trip && S.t0 ? Math.max(0, activeMs()) : Math.max(0, (t.end || Date.now()) - t.t - (t.pauses || []).reduce((s, [a, b]) => s + (b - a), 0));
/* 공 아래 두 줄: 지금 할 일과 지금 상태. 위치·센서 표시, 목표 막대, 안내 문장을 모두 여기로 모았다 */
const gpsOk = v => { if (S.gpsOk !== v) { S.gpsOk = v; paintRecSay(); } };
function paintRecSay() {
  const again = !S.rec && !$('#nowDay').hidden, g = KG().km * 1000, left = g - S.tot;
  let a = '누르면 달린 길을 기록해요', b = NATIVE ? '' : '화면을 켜 둔 채로 다니세요';
  if (S.rec && S.paused) { a = '일시정지했어요'; b = '멈춘 동안은 길도 시간도 재지 않아요'; }
  else if (S.rec) {
    a = '끝낼 때는 공을 길게 누르세요';
    b = !S.gpsOk ? '위치를 찾는 중이에요' : g > 0 ? (left > 0 ? '오늘 목표까지 ' + kmS(left) + 'km' : '오늘 목표 ' + kmS(g) + 'km를 채웠어요')
      : NATIVE ? '화면을 꺼도 계속 기록해요' : '화면이 꺼지면 기록이 멈춰요';
  } else if (again) { a = '다시 시작'; b = g > 0 && left > 0 ? '저장했어요. 오늘 목표까지 ' + kmS(left) + 'km' : '저장했어요. 더 달리면 이어서 기록해요'; }
  $('.recStage').classList.toggle('again', again);
  for (const [q, t] of [['#recHint', a], ['#recSub', b]]) if ($(q).textContent !== t) $(q).textContent = t;
}
/* 일시정지: 기록 중에만 공 아래에 보인다. 쉬는 동안은 위치도 시간도 재지 않고, 다시 누르면 같은 기록으로 이어진다 */
function paintPause() {
  const pb = $('#pauseBtn'), on = !!(S.rec && S.paused);
  document.body.classList.toggle('is-paused', on);
  pb.hidden = !S.rec; pb.classList.toggle('on', on);
  pb.innerHTML = IC(on ? 'play' : 'pause') + '<span>' + (on ? '이어서 기록하기' : '일시정지') + '</span>';
  const say = on ? '일시정지' : S.rec ? '기록 중' : '오늘'; // 다른 화면에서도 멈춰 둔 것이 보이게
  $('#navRecLbl').textContent = say; $('#recBadge span').textContent = on ? say : '기록 중';
  paintRecSay();
}
function resetPause() { Object.assign(S, { paused: false, pausedMs: 0, pauseAt: 0, pauses: [] }); }
function endPause() { if (S.paused) { const n = Date.now(); S.pausedMs += n - S.pauseAt; S.pauses.push([S.pauseAt, n]); S.paused = false; } }
function togglePause() {
  if (!S.rec) return;
  const n = Date.now();
  if (!S.paused) { S.paused = true; S.pauseAt = n; S.lastGood = null; S.last = null; HZ.prev = null; }
  else endPause();
  if (NATIVE) { try { Android.pause && Android.pause(S.paused); } catch (e) { } }
  buzz(40); $('#nTime').textContent = hmsLive(activeMs()); paintPause();
}
function setRecFace(on) {
  const b = $('#recBtn');
  b.classList.toggle('on', !!on);
  b.classList.remove('holding');
  b.style.setProperty('--p', '0');
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.setAttribute('aria-label', on ? '기록 중. 길게 누르면 끝나요' : '기록 시작');
  document.body.classList.toggle('is-rec', !!on); S.ending = false;
  if (on) { bbOffer = null; bbSay(''); $('#nowDay').hidden = true; mapClose(); }
  paintHead();
  paintPause();
  paintAd();
}
function nativeUiOn(t0, st) {
  S.rec = true; S.t0 = t0; resetPause();
  if (st) Object.assign(S, { paused: !!st.paused, pauseAt: st.paused ? st.pauseAt || Date.now() : 0, pausedMs: st.pausedMs || 0, pauses: Array.isArray(st.pauses) ? st.pauses : [] });
  widgetPush();
  setRecFace(true);
  $('#nTime').textContent = hmsLive(activeMs());
  clearInterval(S.timer); S.timer = setInterval(() => { $('#nTime').textContent = hmsLive(activeMs()); }, 1000);
  clearInterval(syncT); syncT = setInterval(() => syncNative().catch(() => { }), 3000);
}
window.nativeMsg = m => toast(m, 7000);
/* '기록 켤까요?' 알림을 눌러 열면 오늘 화면으로 (시작은 공을 눌러서) */
window.nativeOpenRec = () => { if (S.rec && !S.paused) return; show('home'); toast(S.rec ? '일시정지한 채 움직이고 있어요. ‘이어서 기록하기’를 눌러 주세요.' : '움직이고 있어요. 공을 누르면 기록이 시작돼요.', 5000); };
window.nativeStarted = () => { nativeUiOn(Date.now()); };
window.nativeResume = () => { if (curTab === 'all') paintSet().catch(() => { }); if (S.rec) syncNative().catch(() => { }); else if (!S.ending) { const st = nstat(); if (st.rec) restoreNative(st); else bbAuto('open').catch(() => { }); } battWarn(nstat()); };
async function restoreNative(st) {
  S.trip = Number(st.trip); nativeUiOn(st.t0 || Date.now(), st); await syncNative(); kgArm().catch(() => { });
}
async function startNativeRec() {
  const t = Date.now();
  S.trip = await put('trips', { t, end: null, dist: 0, src: 'android', ...recTag() });
  Object.assign(S, { last: null, lastGood: null, dist: 0, bumps: 0 });
  HZ.prev = null; HZ.lastBrake = 0; HZ.lastSwerve = 0;
  localStorage.setItem('openTrip', S.trip);
  $('#nDist').textContent = '0.0'; S.gpsOk = false;
  await kgArm().catch(() => { });
  const r = Android.start(String(S.trip), sens, rawOn);
  if (r === 'ok') nativeUiOn(t); // 공과 그 아래 글이 바뀌므로 따로 알리지 않는다
  else toast('위치 권한을 허용하면 바로 기록이 시작돼요.', 5000);
}
async function stopNativeRec() {
  const st = nstat();
  endPause(); if (NATIVE) { try { Android.pause && Android.pause(false); } catch (e) { } }
  Android.stop(); clearInterval(syncT); clearInterval(S.timer); S.rec = false; S.ending = true; // 저장이 끝날 때까지 새 기록을 시작하지 않는다 (두 운행이 섞이지 않게)
  await new Promise(r => setTimeout(r, 600)); widgetPush();
  await syncNative(); await flush();
  const tr = (await range('trips')).find(x => x.id === S.trip);
  const skew = bbSkewSet ? { bbSkewMs: bbSkewMem } : {};
  if (Date.now() - (tr?.t || S.t0 || 0) < 10000 && !(st.dist || S.dist)) { await del('trips', S.trip).catch(() => { }); localStorage.removeItem('openTrip'); setRecFace(false); toast('10초도 안 돼서 저장하지 않았어요.'); refresh(); return; }
  await put('trips', { ...(tr || { t: S.t0 }), id: S.trip, end: Date.now(), dist: Math.round(st.dist || S.dist || 0), src: 'android', ...skew, ...(S.pauses.length ? { pauses: S.pauses } : {}) });
  localStorage.removeItem('openTrip');
  setRecFace(false);
  setTimeout(() => autoBackup('ride').catch(() => { }), 3000);
  doorScanRecent(16 * 3600000).then(paintDoorCard).catch(() => { });
  const bb = bbAfterRide().catch(() => null); // 시동을 끄기 전이 가장 좋은 때라 화면보다 먼저
  show('home');
  if (!bbKnown()) await maybeOfferBlackbox(null, await bb);
  await askSpots().catch(() => { });
}

async function startRec() {
  if (!consentOk()) { onbOpen('gate'); return; } // 위치 동의 없이는 기록을 못 켠다
  if (S.ending) { toast('방금 운행을 저장하고 있어요. 잠시 뒤에 다시 눌러 주세요.'); return; }
  if (NATIVE) return startNativeRec();
  await motionPermission();
  startGps();
  const t = Date.now();
  S.trip = await put('trips', { t, end: null, dist: 0, ...recTag() });
  Object.assign(S, { rec: true, last: null, lastGood: null, dist: 0, bumps: 0, any: false }); // any: 이 운행에 위치가 하나라도 남았는지
  resetPause(); S.gpsOk = false;
  await kgArm().catch(() => { });
  HZ.prev = null; HZ.lastBrake = 0; HZ.lastSwerve = 0;
  takeMotion();
  localStorage.setItem('openTrip', S.trip);
  await wakeOn();
  try { navigator.storage?.persist?.(); } catch (e) { }
  if (S.gpsNo) { S.gpsNo = false; await dropRec(); return; } // 준비하는 사이에 위치를 거절했다
  setRecFace(true);
  $('#nDist').textContent = '0.0'; $('#nTime').textContent = hmsLive(0);
  S.timer = setInterval(() => { $('#nTime').textContent = hmsLive(activeMs()); }, 1000);
  S.t0 = t;
  toast('기록을 시작했어요. 화면을 켜 둔 채로 다니세요.');
}
/* 인터넷 창에서 위치를 거절했을 때: 점이 하나도 없는 운행을 남기지 않고 시작을 되돌린다 */
async function dropRec() {
  clearInterval(S.timer); S.rec = false; resetPause(); stopGps(); wakeOff(); setRecFace(false);
  localStorage.removeItem('openTrip'); await del('trips', S.trip); refresh();
}
async function stopRec() {
  try { await (NATIVE ? stopNativeRec() : stopWebRec()); }
  catch (e) { if (!S.ending) throw e; setRecFace(false); toast('운행을 끝내다 저장하지 못했어요. 휴대폰 저장 공간을 확인하고 앱을 다시 열어 주세요: ' + e.message, 7000); }
}
async function stopWebRec() {
  endPause(); S.rec = false; S.ending = true; clearInterval(S.timer); rawFlush(); await flush();
  const skew = bbSkewSet ? { bbSkewMs: bbSkewMem } : {};
  const pz = S.pauses.length ? { pauses: S.pauses } : {};
  const tr0 = (await range('trips')).find(x => x.id === S.trip) || {};
  await put('trips', { ...tr0, id: S.trip, t: S.t0, end: Date.now(), dist: Math.round(S.dist), ...skew, ...pz });
  localStorage.removeItem('openTrip'); wakeOff();
  setRecFace(false);
  doorScanRecent(16 * 3600000).then(paintDoorCard).catch(() => { });
  show('home');
  await askSpots().catch(() => { });
}
const HOLD_MS = 700;
let holdRaf = 0, blockClick = 0, pressSeq = 0, fromKey = false, holdPointer = null;
function armClickBlock() {
  const mine = blockClick;
  if (!mine) return;
  setTimeout(() => { if (blockClick === mine) blockClick = 0; }, 450);
}
function endHold(pointerId, toastIfEarly) {
  if (pointerId != null && holdPointer != null && pointerId !== holdPointer) return;
  const b = $('#recBtn');
  const p = parseFloat(b.style.getPropertyValue('--p')) || 0;
  const active = holdPointer != null || holdRaf;
  if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
  holdPointer = null;
  b.classList.remove('holding');
  b.style.setProperty('--p', '0');
  if (toastIfEarly && active && S.rec && p < 1) toast('조금만 더 길게 누르면 끝나요');
  armClickBlock();
}
$('#recBtn').addEventListener('pointerdown', e => {
  if (e.button != null && e.button !== 0) return;
  if (!S.rec) return;
  if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
  blockClick = ++pressSeq;
  holdPointer = e.pointerId;
  e.preventDefault();
  try { $('#recBtn').setPointerCapture(e.pointerId); } catch (err) { }
  const b = $('#recBtn');
  b.classList.add('holding');
  b.style.setProperty('--p', '0');
  const t0 = performance.now();
  const seq = pressSeq;
  const pointerId = e.pointerId;
  const tick = (now) => {
    if (seq !== pressSeq || holdPointer !== pointerId) return;
    const p = Math.min(1, (now - t0) / HOLD_MS);
    b.style.setProperty('--p', p.toFixed(3));
    if (p >= 1) {
      holdRaf = 0;
      holdPointer = null;
      b.classList.remove('holding');
      b.style.setProperty('--p', '0');
      armClickBlock(); buzz(60);
      stopRec();
      return;
    }
    holdRaf = requestAnimationFrame(tick);
  };
  holdRaf = requestAnimationFrame(tick);
});
$('#recBtn').addEventListener('pointerup', e => endHold(e.pointerId, true));
$('#recBtn').addEventListener('pointercancel', e => endHold(e.pointerId, true));
$('#recBtn').addEventListener('pointerleave', e => endHold(e.pointerId, true));
$('#recBtn').addEventListener('contextmenu', e => e.preventDefault());
$('#recBtn').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') fromKey = true; });
$('#recBtn').onclick = async () => {
  if (blockClick) return;
  const key = fromKey; fromKey = false;
  if (S.rec) {
    if (key) { if (await ask('운행을 끝낼까요?', '지금까지의 경로가 저장돼요.', '끝내기', '계속 운행', true)) stopRec(); }
    else toast('끝내려면 공을 길게 누르세요');
    return;
  }
  kgUnlock();
  startRec().catch(e => toast('시작 실패: ' + e.message));
};

$('#pauseBtn').onclick = () => togglePause();

document.addEventListener('visibilitychange', async () => {
  if (NATIVE) { if (!document.hidden && S.rec) syncNative().catch(() => { }); return; }
  if (document.hidden) { S.hiddenAt = Date.now(); flush(); }
  else if (S.rec) {
    if (!S.wake) wakeOn();
    stopGps(); startGps(); // 돌아오면 GPS 다시 연결
    if (S.hiddenAt && Date.now() - S.hiddenAt > 20000 && S.last) { /* 다음 GPS 점에서 빠진 구간 기록 */ }
  }
});
window.addEventListener('pagehide', () => flush());

function hzKind(b) { return b.kind === 'brake' || b.kind === 'swerve' || b.kind === 'crash' ? b.kind : 'bump'; }
function hzColor(k) { return k === 'crash' ? '#E5002B' : k === 'brake' ? '#FF5D63' : k === 'swerve' ? '#E6D48A' : '#ff7a00'; }
function hzText(b) {
  const k = hzKind(b);
  const clip = b.clips && b.clips.length ? ' · 영상 ' + b.clips.map(c => c.name).join(', ') : '';
  if (k === 'brake') return '급제동 ' + (b.speedKmh != null ? b.speedKmh + 'km/h에서 ' : '') + (b.decel != null ? b.decel + 'm/s² · ' : '') + tstr(b.t) + clip;
  if (k === 'crash') return '사고 의심 ' + (b.g != null ? b.g + 'g 충격 · ' : '') + (b.lean != null ? '폰 ' + b.lean + '° 기울어 멈춤 · ' : '') + (b.spdKmh ? b.spdKmh + 'km/h에서 · ' : '') + tstr(b.t) + clip;
  if (k === 'swerve') return '급핸들 ' + (b.dps != null ? Math.round(b.dps) + '°/초 · ' : '') + tstr(b.t) + clip;
  return '충격 ' + (b.g != null ? b.g + 'g · ' : '') + (b.ms2 != null ? b.ms2 + 'm/s² · ' : '') + tstr(b.t) + clip;
}
function showLiveHz(b) {
  if (!layer || b.lat == null) return;
  if (mapDay !== dayKey(b.t)) return;
  L.circleMarker([b.lat, b.lon], { radius: hzKind(b) === 'crash' ? 13 : 8, color: '#fff', weight: 2, fillColor: hzColor(hzKind(b)), fillOpacity: 1 }).bindPopup(esc(hzText(b))).addTo(layer);
}
function noteFix(pt) {
  if (!pt || typeof pt.t !== 'number') return;
  try { doorCheck(pt); } catch (e) { }
  try { wxNote(pt); } catch (e) { }
  if (S.rec && Date.now() - doorUpd > 90000) { doorUpd = Date.now(); doorScanRecent(40 * 60000).catch(() => { }); }
  if (pt.gps === false) return;
  const prev = HZ.prev;
  if (typeof pt.spd !== 'number' || !isFinite(pt.spd) || pt.spd < 0) { HZ.prev = null; return; }
  const cur = { t: pt.t, spd: pt.spd, acc: pt.acc, lat: pt.lat, lon: pt.lon, trip: pt.trip, gps: true };
  HZ.prev = cur;
  if (!prev || prev.trip !== pt.trip) return;
  const ev = GolmokHazard.brakeFromFixes(prev, cur);
  if (!ev || !GolmokHazard.quietOpen(ev.t, HZ.lastBrake, GolmokHazard.EVENT_QUIET_MS)) return;
  HZ.lastBrake = ev.t;
  const rec = { t: ev.t, trip: pt.trip, kind: 'brake', lat: ev.lat, lon: ev.lon, acc: ev.acc, spd: ev.spd, decel: ev.decel, speedKmh: ev.speedKmh, ms2: ev.decel };
  put('bumps', rec);
  showLiveHz(rec);
}
function seoulClock(ms) {
  const d = new Date(ms + 9 * 3600000);
  return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
}
async function loadSkew() {
  const trips = await range('trips');
  let best = null;
  for (const t of trips) if (typeof t.bbSkewMs === 'number' && (!best || t.t >= best.t)) best = t;
  if (best) { bbSkewMem = best.bbSkewMs; bbSkewSet = true; }
}
async function persistSkew() {
  bbSkewSet = true;
  const trips = await range('trips');
  if (!trips.length) return;
  const tr = trips.reduce((a, b) => a.t >= b.t ? a : b);
  await put('trips', { ...tr, bbSkewMs: bbSkewMem });
}
// 시차를 사람 말로: 67 → '1분 7초 빨라요'
function skewText(sec) {
  const a = Math.abs(sec), d = Math.floor(a / 86400), h = Math.floor(a / 3600) % 24, m = Math.floor(a / 60) % 60, x = a % 60;
  const t = d ? d + '일' + (h ? ' ' + h + '시간' : '') : h ? h + '시간' + (m ? ' ' + m + '분' : '') : m ? m + '분' + (x ? ' ' + x + '초' : '') : x + '초';
  return t + (sec > 0 ? ' 빨라요' : ' 느려요');
}
function bbSkew() { return bbAutoSkew != null ? bbAutoSkew : bbSkewMem; }
/* '블랙박스에 없음'이라고 못 박아도 되는 순간인지. 블랙박스 시계를 못 읽으면 시계가 몇 시간 틀려도 모르므로, 하루가 지나기 전에는 포기하지 않는다 */
function bbSure(ev) { return bbAutoSkew != null || bbSkewSet || Date.now() - ev.t > 864e5; }
function paintSkew() {
  const el = $('#bbSkewTxt');
  if (!el) return;
  for (const b of ['#bbFast', '#bbSlow']) if ($(b)) $(b).hidden = bbAutoSkew != null; // 직접 읽었으면 손으로 맞출 일이 없다
  if (bbAutoSkew != null) {
    const sec = Math.round(bbAutoSkew / 1000);
    el.textContent = Math.abs(sec) <= 2 ? '블랙박스 시계를 읽었어요. 휴대폰과 같아요.' : '블랙박스 시계를 읽어 맞췄어요. 휴대폰보다 ' + skewText(sec) + '.';
    return;
  }
  const min = Math.round(bbSkewMem / 60000);
  el.textContent = min === 0 ? '두 시계를 같은 시각으로 봐요.' : min > 0 ? '블랙박스 시계가 휴대폰보다 ' + min + '분 빨라요.' : '블랙박스 시계가 휴대폰보다 ' + Math.abs(min) + '분 느려요.';
}
async function patchTrip(extra) {
  const trips = await range('trips');
  let tr = trips.find(t => t.id === S.trip);
  if (!tr && trips.length) tr = trips.reduce((a, b) => a.t >= b.t ? a : b);
  if (!tr) return;
  const next = { ...extra };
  if (typeof next.bbAsked === 'string') next.bbAsked = GolmokHazard.markAsked(tr.bbAsked, next.bbAsked);
  await put('trips', { ...tr, ...next });
}
async function linkClips(events, saved, catalog) {
  for (const ev of events) {
    if (ev.id == null) continue;
    // 잘라 받은 영상은 어느 위험 순간 것인지(ev) 알고 있다
    let clips = saved.filter(x => x.ev === ev.id).map(s => ({ name: s.name, folder: s.folder || 'Normal', path: s.path || '', bytes: s.bytes || 0, from: s.from, to: s.to }));
    if (!clips.length) {
      const hit = GolmokHazard.clipsForEvents(catalog && catalog.length ? catalog : saved, [ev], bbSkew());
      for (const h of hit) {
        const s = saved.find(x => x.name === h.name && (x.folder || 'Normal') === h.folder);
        if (s) clips.push({ name: h.name, folder: h.folder, path: s.path || '', bytes: s.bytes || 0 });
      }
    }
    if (clips.length) await put('bumps', { ...ev, clips });
  }
  clipKey = '';
}
function showBbSteps(p) {
  const box = $('#bbSteps');
  if (!box) return;
  const steps = [...(p.steps || [])];
  const files = p.files || [];
  const listed = steps.some(s => s.id === 'list' && s.ok) || !!p.raw;
  if (listed) {
    const parsed = GolmokHazard.clipRanges(files);
    steps.push({ id: 'parse', title: '해석', ok: parsed.length > 0 || (p.ok && !files.length), detail: parsed.length ? '시각을 읽은 영상 ' + parsed.length + '개' : (p.ok && !files.length ? '블랙박스에 영상이 없어요' : '영상 이름에서 시각을 못 읽었어요') });
    steps.push({ id: 'sample', title: '파일 이름 예시', ok: parsed.length > 0, detail: parsed.slice(0, 5).map(f => f.folder + '/' + f.name).join('\n') || '없음' });
    if (typeof p.camNow === 'number' && typeof p.camSkewMs === 'number') {
      const sec = Math.round(p.camSkewMs / 1000);
      steps.push({ id: 'clock', title: '시계', ok: true, detail: '휴대폰 ' + seoulClock(p.phone) + '\n블랙박스 ' + seoulClock(p.camNow) + '\n' + (Math.abs(sec) <= 2 ? '두 시계가 같아요' : '블랙박스가 ' + skewText(sec) + '. 영상을 고를 때 알아서 맞춰요') });
    } else {
      // 목록의 시각은 파일이 시작한 때라 시계로 쓰지 않는다 (12/23: 방금 시작한 파일을 '67초 차이'로 잘못 보여 줌)
      const newest = parsed.reduce((a, f) => !a || f.start > a.start ? f : a, null);
      steps.push({ id: 'clock', title: '시계', ok: true, detail: '블랙박스 시계는 못 읽었어요. 휴대폰과 같다고 봐요.' + (newest ? '\n가장 최근 영상 시작 ' + seoulClock(newest.start) : '') + (p.clockLog ? '\n' + p.clockLog : '') });
    }
  }
  const bad = steps.find(s => !s.ok);
  const head = bad ? '<p class="bbStep"><span class="bad">여기서 멈췄어요</span> ' + esc(bad.title) + '</p>' : '';
  box.innerHTML = head + steps.map(s => '<div class="bbStep"><span class="' + (s.ok ? 'ok' : 'bad') + '">' + (s.ok ? '됨' : '실패') + '</span> ' + esc(s.title) + '<div class="mut">' + esc(s.detail || '').replace(/\n/g, '<br>') + '</div></div>').join('')
    + (p.raw ? '<pre class="bbRaw">' + esc(p.raw) + '</pre>' : '')
    + '<p class="mut">블랙박스 칩 회사별 연결 방식을 차례로 시도해 맞는 것을 써요. 블랙박스 안의 영상은 지우지 않아요.</p>';
}
/* 연결·받기를 뒤에서 돌리고 끝날 때까지 물어본다 (받는 몇 분 동안 화면이 멈추지 않게). 옛 앱이면 예전처럼 그 자리에서 */
async function bbJob(kind, arg, onStep) {
  if (!Android.blackboxJob) return JSON.parse(kind === 'pull' ? Android.blackboxPull(arg) : Android.blackboxBeginP ? Android.blackboxBeginP(arg) : Android.blackboxBegin());
  if (!Android.blackboxJob(kind, arg)) throw new Error('busy');
  for (let miss = 0; miss < 5;) {
    await new Promise(r => setTimeout(r, 400));
    const t = Android.blackboxJobState();
    if (!t) { miss++; continue; }
    const j = JSON.parse(t);
    if (!j.run) return j;
    if (onStep) onStep(j);
  }
  throw new Error('no result');
}
/* ---------- 블랙박스 영상: 알아서 가져오기 ----------
   아직 영상이 없는 위험 순간은 '실패' 표시를 적어 두는 대신 기록 자체에서 센다. 그래서 실패·취소·앱 종료 어느 쪽이어도 잊지 않는다.
   블랙박스가 켜져 있어 묻는 창 없이 붙을 수 있을 때만 조용히 붙는다: 기록을 끝낸 순간, 앱을 열었을 때, 폰이 블랙박스 와이파이에 붙었을 때.
   새 창이나 단추는 띄우지 않고 오늘 화면과 블랙박스 화면의 한 줄(bbSay)로만 알린다. */
const BB_MAX_EVENTS = 3; // 하루에 영상을 가져올 위험 순간 (사고 의심 → 급제동 → 급핸들, 센 것부터)
const BB_DAYS = 7; // 이보다 오래된 것은 블랙박스가 덮어썼다고 보고 찾지 않는다
let bbScanAt = 0, bbFailAt = 0;
async function bbPending() { return GolmokHazard.pendingClips(await range('bumps', dayStart(today()) - (BB_DAYS - 1) * 864e5), dayKey, BB_MAX_EVENTS); }
let bbLook = false; // 기록을 막 끝내고 블랙박스를 찾는 동안. 아직 해 보지도 않고 '못 가져왔어요'라고 하지 않게
let bbMsg = '', bbOffer = null; // bbOffer: 아직 연결한 적 없는 블랙박스가 옆에 보일 때 { k, n, joined }
function bbSay(t) { bbMsg = t || ''; const el = $('#bbProg'); el.textContent = bbMsg; el.hidden = !t; paintBbLine().catch(() => { }); if (outOn === 'vid') paintVid().catch(() => { }); }
/* 오늘 화면의 블랙박스 한 줄. 할 말이 있을 때만 보이고, 누르면 블랙박스 화면으로 간다 */
async function paintBbLine() {
  let t = bbMsg;
  if (!t && bbOffer && !bbKnown()) t = GolmokHazard.offerLine(bbOffer.k, bbOffer.n, today()) + ' 눌러서 한 번만 연결해 주세요.';
  if (!t && !S.rec && bbKnown()) { const n = (await bbPending()).length; if (n) t = '위험했던 순간 영상 ' + n + (bbLook ? '개를 가져오려고 블랙박스를 찾고 있어요.' : '개를 아직 못 가져왔어요. 시동이 켜져 있을 때 앱을 열면 알아서 가져와요. 지금 켜져 있으면 여기를 누르세요.'); }
  if (S.rec) t = '';
  $('#nowBb').hidden = !t; $('#nowBb span').textContent = t;
}
$('#nowBb').onclick = () => vidGet();
/* 지금 블랙박스가 켜져 있는지 앱(자바)에 물어본다. scan: 둘레 와이파이를 새로 훑음 (최대 5초). 붙지는 않는다 */
async function bbNear(scan) {
  if (!NATIVE || !window.Android || !Android.blackboxJob || bbBusy) return null;
  bbBusy = true;
  try { return await bbJob('near', scan ? 'scan' : ''); } catch (e) { return null; } finally { bbBusy = false; }
}
/* why: 'end' 기록을 끝낸 순간 · 'open' 앱을 열었을 때 · 'wifi' 폰이 와이파이에 붙었을 때 */
async function bbAuto(why) {
  if (!NATIVE || !window.Android || !Android.blackboxJob || !bbKnown()) return;
  const end = why === 'end';
  // 기록을 막 끝냈을 때는 놓치면 안 된다: 기록 서비스가 멎거나 앞의 훑기가 끝날 때까지 잠깐 기다린다 (느린 폰에서 그냥 지나치던 것)
  for (let i = 0; end && i < 20 && !S.rec && (bbBusy || nstat().rec); i++) await new Promise(r => setTimeout(r, 500));
  if (bbBusy || S.rec || nstat().rec) return;
  const now = Date.now();
  if (!end && now - bbFailAt < (why === 'wifi' ? 60000 : 600000)) return; // 조금 전에 실패했으면 쉬었다가 (와이파이에 새로 붙은 것은 좋은 신호라 조금만)
  if (why === 'open' && now - bbScanAt < 180000) return; // 와이파이 훑기는 자주 하면 안드로이드가 막는다
  const list = await bbPending();
  if (!list.length || bbBusy) return;
  if (why !== 'wifi') bbScanAt = now;
  const near = await bbNear(why !== 'wifi');
  if (!near || S.rec || nstat().rec) return;
  if (near.quiet || (end && near.can)) { await withBlackbox(true, list, true); return; }
  if (end) bbSay(near.off ? '폰 와이파이가 꺼져 있어 위험했던 순간 영상 ' + list.length + '개를 못 가져왔어요. 시동이 켜져 있을 때 와이파이를 켜면 알아서 가져와요.' : near.seen ? '폰 와이파이를 ' + bbKnown() + '에 붙이면 위험했던 순간 영상 ' + list.length + '개를 알아서 가져와요.' : bbOffLine(list.length));
}
function bbOffLine(n) { return '블랙박스가 꺼져 있어 위험했던 순간 영상 ' + n + '개는 다음에 가져와요. 시동이 켜져 있을 때 앱을 열면 알아서 받고, 시동을 끄기 전에 기록을 끝내면 바로 받아요.'; }
/* 폰이 와이파이에 막 붙었다고 앱(자바)이 알려 줌. 주소가 잡힐 틈을 조금 둔다 */
let bbWifiT = 0;
window.bbWifi = () => { clearTimeout(bbWifiT); bbWifiT = setTimeout(() => bbAuto('wifi').catch(() => { }), 2500); };
/* 기록을 끝내자마자 (시동을 끄기 전에) 시작한다. 아직 기억한 블랙박스가 없으면 둘레에 있는지만 봐 둔다 */
async function bbAfterRide() {
  bbLook = !!bbKnown();
  bbSay('');
  if (bbKnown()) { bbAuto('end').catch(() => { }).then(() => { bbLook = false; return paintBbLine(); }).catch(() => { }); return null; }
  return (await bbPending()).length ? bbNear(true) : null;
}
// download: 위험 순간 영상까지 받기. quiet: 앱이 알아서 하는 것 (화면을 옮기지 않음). test: true = 가상 폰 시험, 'try' = '30초만 받아 보기'
async function withBlackbox(download, events, quiet, test) {
  if (bbBusy) { if (!quiet) toast('블랙박스 일을 하고 있어요. 끝나면 다시 눌러 주세요.', 4000); return null; }
  bbBusy = true;
  try { return await withBlackbox1(download, events, quiet, test); } finally { bbBusy = false; if (bbKnown()) bbOffer = null; paintBbExtra(); if (curTab === 'home' || curTab === 'inc') refresh(); }
}
async function withBlackbox1(download, events, quiet, test) {
  const recNow = () => S.rec || nstat().rec;
  if (recNow()) { if (!quiet) toast('기록 중에는 블랙박스에 연결하지 않아요.', 5000); return null; }
  if (!quiet) {
    if (test) show('data', 'bb');
    const box = $('#bbSteps');
    if (box) box.textContent = '';
    bbSay('블랙박스를 찾는 중이에요. 시동이나 블랙박스 전원이 켜져 있어야 해요. 휴대폰 안내가 뜨면 허용해 주세요.');
  } else bbSay('블랙박스에서 위험했던 순간 영상 ' + events.length + '개를 가져오는 중이에요.');
  await new Promise(r => setTimeout(r, 40));
  let begun;
  try { const bp = ($('#bbPass') && $('#bbPass').value || '').trim(); begun = await bbJob(quiet ? 'beginQuiet' : 'begin', bp); }
  catch (e) { begun = { ok: false, steps: [{ id: 'connect', title: '연결', ok: false, detail: '연결을 시작하지 못했어요.' }], files: [], raw: '' }; }
  if (!quiet || !begun.ok || !download) bbSay(''); // 알아서 받는 중이면 '가져오는 중' 줄을 지우지 않고 받은 양으로 이어 간다
  if (begun.ok) bbAutoSkew = typeof begun.camSkewMs === 'number' ? begun.camSkewMs : null;
  bbLast = begun.ok ? 'ok' : 'bad';
  showBbSteps(begun);
  try {
    if (!begun.ok) {
      bbFailAt = Date.now();
      if (!test) bbSay(download ? '블랙박스에 붙지 못했어요. 시동이나 블랙박스 전원이 켜져 있는지 봐 주세요. 못 가져온 영상 ' + events.length + '개는 다음에 알아서 가져와요.' : '블랙박스에 붙지 못했어요. 시동이나 블랙박스 전원이 켜져 있는지 봐 주세요.');
      return begun;
    }
    if (!download || recNow()) { bbSay(''); return begun; }
    const files = begun.files || [];
    if (test) {
      // 가상 폰 시험: 목록의 첫 영상 시작 20초 뒤를 위험 순간으로 친다 (기록은 건드리지 않음)
      const r = GolmokHazard.clipRanges(files)[0];
      events = r ? [{ id: null, t: r.start + 20000 - (bbSkew() || 0) }] : [];
    } else {
      // 블랙박스가 이미 덮어쓴 순간은 '없음'으로 적어 두고 다시 찾지 않는다
      for (const ev of GolmokHazard.goneClips(files, events, bbSkew()).filter(bbSure)) { await put('bumps', { ...ev, noClip: true }); events = events.filter(e => e !== ev); }
    }
    // 위험 순간 앞뒤 15초가 걸치는 파일만 (경계면 앞뒤 두 파일), 자르기는 폰에서. 순간마다 따로 받아 저장해서, 끊겨도 받은 것은 남는다
    const lots = GolmokHazard.clipLots(GolmokHazard.clipCutsForEvents(files, events, bbSkew(), 15000));
    const done = new Set(), sum = { bytes: 0, ms: 0, part: true, log: [] };
    let bad = 0;
    for (let i = 0; i < lots.length && bad < 2 && !recNow(); i++) {
      let p;
      try { p = await bbJob('pull', JSON.stringify(lots[i].map(f => ({ name: f.name, folder: f.folder, src: f.src || '', ev: f.ev, from: f.from, to: f.to }))), j => bbProgress(j, i, lots.length)); }
      catch (e) { p = { ok: false, saved: [], error: '받기 실패' }; }
      const mine = events.filter(e => lots[i].some(c => c.ev === e.id));
      if (p.saved && p.saved.length) {
        for (const s of p.saved) { done.add(s.ev == null ? 't' + i : s.ev); sum.ms += s.ms || 0; if (!s.part) sum.part = false; }
        if (!test) await linkClips(mine, p.saved, files);
      } else if ((p.past || []).length) {
        // 그 시각 전에 끝난 파일뿐이고 그 뒤 파일도 있으면 블랙박스가 꺼져 있던 때다
        for (const ev of mine) if (p.past.includes(ev.id) && bbSure(ev) && GolmokHazard.clipRanges(files).some(c => c.start > ev.t + bbSkew())) await put('bumps', { ...ev, noClip: true });
      } else { bad++; sum.log.push(p.error || '받기 실패'); }
      sum.bytes += p.gotBytes || 0;
      sum.log.push(...(p.log || []));
    }
    const left = test ? 0 : (await bbPending()).length;
    if (left) bbFailAt = Date.now(); // 남았으면 10분은 스스로 다시 붙지 않는다 (같은 것을 되풀이하지 않게)
    bbSay((done.size ? '위험했던 순간 영상 ' + done.size + '개를 가져왔어요.' : bad ? '영상을 받지 못했어요.' : left ? '' : '블랙박스에 그때 영상이 남아 있지 않아요.')
      + (left ? ' 남은 ' + left + '개는 다음에 알아서 가져와요.' : ''));
    if (quiet && done.size && curTab !== 'home') toast('블랙박스에서 위험했던 순간 영상 ' + done.size + '개를 가져왔어요.', 4000);
    if (done.size || bad) bbLine(done.size > 0, '영상 ' + done.size + '개', bbMb(sum.bytes) + ' 받음 · ' + Math.round(sum.ms / 1000) + '초 걸림' + (sum.ms > 0 ? ' (1초에 ' + bbMb(sum.bytes / sum.ms * 1000) + ')' : '') + (done.size ? '\n' + (sum.part ? '필요한 부분만 받았어요' : '파일을 통째로 받았어요') : '') + (sum.log.length ? '\n' + sum.log.slice(0, 8).join('\n') : ''));
    return begun;
  } finally {
    // 블랙박스 녹화를 멈췄으면 여기서 다시 켠다 (실패·중단 때도). 못 켰으면 크게 알린다.
    let ended = null;
    try { ended = JSON.parse(Android.blackboxEnd() || '{}'); } catch (e) { }
    if ($('#bbPass') && bbKnown()) $('#bbPass').value = '';
    if (ended && ended.resumed === false) {
      await ask('블랙박스 녹화 확인', (ended.resumeError || '블랙박스 녹화를 다시 켜지 못했을 수 있어요.') + '\n블랙박스 화면이나 불빛으로 녹화 중인지 꼭 확인해 주세요.', '확인했어요', '닫기');
    }
  }
}
function bbProgress(j, i, n) { bbSay('영상 받는 중' + (n > 1 ? ' ' + (i + 1) + '/' + n : '') + ' · ' + Math.round((j.bytes || 0) / 1e6) + 'MB. 끝날 때까지 블랙박스를 켜 두세요.'); }
const bbMb = n => Math.round((n || 0) / 1e5) / 10 + 'MB';
function bbLine(ok, title, detail) {
  const box = $('#bbSteps');
  if (box) box.insertAdjacentHTML('afterbegin', '<div class="bbStep"><span class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? '됨' : '실패') + '</span> ' + esc(title) + '<div class="mut">' + esc(detail).replace(/\n/g, '<br>') + '</div>' + '</div>');
}
/* 처음 한 번: 둘레에 블랙박스가 보일 때만 오늘 화면에 한 줄로 알린다(창은 안 띄움). 동의는 그 줄을 눌러 간 블랙박스 화면에서 받는다.
   한 번 붙은 블랙박스는 여기서 묻지 않고 bbAuto 가 알아서 한다 */
async function maybeOfferBlackbox(day, near) {
  if (!NATIVE || !window.Android || !Android.blackboxBegin || S.rec || bbKnown()) return;
  const k = day || today();
  const [bumps, trips] = await Promise.all([dayRange('bumps', k), range('trips')]);
  const top = GolmokHazard.pendingClips(bumps, () => k, BB_MAX_EVENTS);
  if (!GolmokHazard.shouldOfferClips(true, S.rec, top.length, GolmokHazard.askedOnDay(trips, k))) return;
  near = near || await bbNear(true);
  if (!near || !near.dash || S.rec) return;
  await patchTrip({ bbAsked: k });
  bbOffer = { k, n: top.length, joined: !!near.joined };
  paintBbLine().catch(() => { });
}
function bbKnown() { try { return NATIVE && Android.blackboxKnown ? (Android.blackboxKnown() || '') : ''; } catch (e) { return ''; } }
async function paintBbExtra() {
  paintClipCard();
  try {
    const kn = bbKnown(), left = await bbPending();
    if ($('#bbKnownTxt')) $('#bbKnownTxt').textContent = kn
      ? '기억한 블랙박스: ' + kn + '\n' + (left.length ? '아직 못 가져온 영상 ' + left.length + '개 (' + [...new Set(left.map(e => dayKey(e.t).slice(5).replace('-', '/')))].join(', ') + '). 시동이 켜져 있을 때 앱을 열면 알아서 가져와요.' : '위험했던 순간이 생기면 알아서 가져와요.')
      : '시동을 켜 둔 채로 한 번만 연결하면, 다음부터는 묻지 않고 알아서 가져와요. 얼굴과 번호판은 가리고, 원본은 이 폰에만 남아요. 받는 동안 블랙박스 녹화가 잠깐 멈출 수 있어요. (개인정보 처리방침 9번)';
    if ($('#bbTestTxt')) $('#bbTestTxt').textContent = !kn ? '동의하고 연결하기' : left.length ? '지금 가져오기' : '연결 확인하기';
    if ($('#bbPassBox')) $('#bbPassBox').hidden = (!!kn || !!(bbOffer && bbOffer.joined)) && bbLast !== 'bad';
    if ($('#bbClock')) $('#bbClock').hidden = !(bbSkewMem || (bbLast === 'ok' && bbAutoSkew == null)); // 블랙박스 시계를 못 읽었을 때만 손으로 맞춘다
    if ($('#bbForget')) $('#bbForget').hidden = !kn;
    paintSkew();
  } catch (e) { }
}
async function nudgeSkew(sign) {
  bbSkewMem += sign * 60000;
  bbSkewSet = true;
  try { await persistSkew(); } catch (e) { toast('시차를 저장하지 못했어요.'); }
  paintSkew();
}

/* ---------- 돈 ----------
   번 돈과 쓴 돈은 저장소 income 에 앱·항목마다 한 줄씩 있다(kind 'cost' 가 쓴 돈). 화면에서는 하루를 앱마다 한 줄로 합쳐 보여 주고,
   그 줄을 누르면 그 자리에서 적는다. 따로 여는 창도 저장 단추도 없이 적는 대로 저장하고, 방금 것은 되돌릴 수 있다.
   돈 정보는 이 폰 안에만 둔다. */
const PLATS = ['배민', '쿠팡이츠', '요기요', '땡겨요', '기타'];
const COSTS = ['기름값', '식비', '수리·정비', '통신비', '오토바이 렌트·리스', '보험(유상운송 등)', '기타'], COST_MAIN = 3;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const kOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const kDate = k => new Date(k + 'T00:00:00');
const kAdd = (k, n) => { const d = kDate(k); d.setDate(d.getDate() + n); return kOf(d); };
const mdTxt = k => (+k.slice(5, 7)) + '월 ' + (+k.slice(8, 10)) + '일';
const dayTxt = k => mdTxt(k) + ' ' + DOW[kDate(k).getDay()] + '요일';
const weekOf = k => kAdd(k, -((kDate(k).getDay() + 6) % 7)); // 그 주 월요일
const D = () => ({ tax: num(localStorage.getItem('dTax'), 3.3), ins: num(localStorage.getItem('dIns'), 1), fee: num(localStorage.getItem('dFee'), 0), goal: num(localStorage.getItem('gMon'), 0), week: num(localStorage.getItem('gWeek'), 0) });
function num(v, d) { const n = parseFloat(v); return isNaN(n) ? d : n; }
for (const [id, d] of [['dTax', 3.3], ['dIns', 1], ['dFee', 0]]) { const el = $('#' + id); el.value = localStorage.getItem(id) ?? d; el.onchange = () => { localStorage.setItem(id, el.value); refresh(); }; }
const tOf = k => k === today() ? Date.now() : dayStart(k) + 12 * 36e5;
const dayOf = r => r.day || dayKey(r.t), isCost = r => r.kind === 'cost', rowAmt = r => (r.amt || 0) + (r.promo || 0);
let INC = {}; // 날짜 → 그날 적은 줄들 (바뀔 때마다 다시 읽는다)
async function loadMoney() { const m = {}; for (const r of await range('income')) (m[dayOf(r)] ||= []).push(r); INC = m; }
/* 그날 줄들. key: 'i:배민' 그 앱만 · 'cost' 쓴 돈만 · 없으면 전부 */
const rowsOn = (k, key) => (INC[k] || []).filter(r => !key || (key === 'cost' ? isCost(r) : !isCost(r) && r.plat === key.slice(2)));
const rowsIn = (a, b) => Object.keys(INC).filter(k => k >= a && k <= b).flatMap(k => INC[k]);
function stlDed(g) { const d = D(), tax = Math.floor(g * d.tax / 100 / 10) * 10, ins = Math.round(g * d.ins / 100), fee = Math.round(g * d.fee / 100); return { tax, ins, fee, sum: tax + ins + fee, pay: g - tax - ins - fee }; }
/* a 배달료 · p 미션 · c 건수 · g 번 돈 · cost 쓴 돈 · net 남은 돈(번 돈 − 세금·보험 − 쓴 돈) */
function sumUp(rows) {
  const o = { a: 0, p: 0, c: 0, cost: 0, byP: {}, byC: {} };
  for (const r of rows) {
    if (isCost(r)) { o.cost += r.amt || 0; o.byC[r.plat] = (o.byC[r.plat] || 0) + (r.amt || 0); continue; }
    o.a += r.amt || 0; o.p += r.promo || 0; o.c += r.cnt || 0;
    const q = o.byP[r.plat] ||= { g: 0, c: 0 }; q.g += rowAmt(r); q.c += r.cnt || 0;
  }
  o.g = o.a + o.p; o.ded = stlDed(o.g); o.net = o.ded.pay - o.cost;
  return o;
}
const netTxt = o => [o.g ? '번 돈 ' + won(o.g) : '', o.ded.sum ? '세금·보험 ' + won(o.ded.sum) : '', o.cost ? '쓴 돈 ' + won(o.cost) : ''].filter(Boolean).join(' − ');
/* 내가 쓰는 앱. 설정에서 고르지 않았으면 배민·쿠팡이츠와 지난 30일에 돈을 적은 앱. 그날 적은 다른 앱이 있으면 그것도 보여 준다 */
const usedApps = () => { const from = kAdd(today(), -30), u = new Set(['배민', '쿠팡이츠']); for (const k in INC) if (k > from) for (const r of INC[k]) if (!isCost(r)) u.add(r.plat); return PLATS.filter(p => u.has(p)); };
const myApps = () => { try { const a = JSON.parse(localStorage.getItem('apps')); if (Array.isArray(a) && a.length) return PLATS.filter(p => a.includes(p)); } catch (e) { } return usedApps(); };
const appsOn = k => [...new Set([...myApps(), ...rowsOn(k).filter(r => !isCost(r)).map(r => r.plat)])];
/* 그날 그 앱(또는 쓴 돈 항목)을 한 줄로 바꿔 적는다. 여러 번 나눠 적었던 것은 합친 줄의 parts 에 그대로 남긴다. 모두 0 이면 지운다 */
async function putMoney(k, kind, plat, v) {
  const old = rowsOn(k).filter(r => isCost(r) === (kind === 'cost') && r.plat === plat), one = old.length === 1 ? old[0] : null;
  const row = { ...(one || { t: old.length ? old[0].t : tOf(k), memo: '' }), ...(old.length > 1 ? { memo: [...new Set(old.map(r => (r.memo || '').trim()).filter(Boolean))].join(' / ') } : {}), day: k, kind, plat, cnt: v.cnt || 0, amt: v.amt || 0, promo: v.promo || 0 };
  if (old.length > 1) row.parts = old.flatMap(r => r.parts || [{ t: r.t, cnt: r.cnt || 0, amt: r.amt || 0, promo: r.promo || 0, memo: r.memo || '' }]);
  await swapRows('income', old.map(r => r.id), row.amt || row.promo || row.cnt ? [row] : []);
  await loadMoney();
}
/* 되돌리기: 그때 줄들(snap)로 바꾼다 */
async function moneyBack(snaps) { for (const s of snaps) { await swapRows('income', rowsOn(s.k, s.key).map(r => r.id), s.rows); await loadMoney(); } }
const memoOf = (k, key) => [...new Set(rowsOn(k, key).map(r => (r.memo || '').trim()).filter(Boolean))].join(' / ');
/* 메모는 그 줄의 첫 기록에 둔다 (돈을 적은 줄에만 붙는다) */
async function putMemo(k, key, t) { const old = rowsOn(k, key); if (!old.length) return; await swapRows('income', old.map(r => r.id), old.map((r, i) => ({ ...r, memo: i ? '' : t }))); await loadMoney(); }
const snapOf = (k, key) => ({ k, key, rows: rowsOn(k, key).map(r => ({ ...r })) });
/* 돈 저장은 앞의 것이 끝난 뒤 차례로 (빠르게 고칠 때 섞이지 않게) */
let mQ = Promise.resolve();
const moneyJob = fn => mQ = mQ.then(fn).then(moneyChanged).catch(e => toast('저장하지 못했어요: ' + e.message, 5000));
async function moneyChanged() { await loadMoney(); await paintTab(); widgetPush(); kgCalcPer().catch(() => { }); }

/* 그날 돈: 큰 숫자 하나 + 앱마다 한 줄 + 쓴 돈 한 줄. 줄을 누르면 바로 아래에 적는 칸이 열린다 */
let mOpen = null, mT = 0; // mOpen: 지금 열린 칸 { k, key, snap, more, say, chg }
const mDraft = {}; // 말한 것을 짐작해서 읽었을 때: 확인하기 전에는 저장하지 않고 칸에만 넣어 둔다. 'k|key' → { v, say }
const openMoney = (k, key) => { mOpen = { k, key, snap: snapOf(k, key), more: false, memo: !!memoOf(k, key), say: '', chg: false }; };
const costCats = (k, more) => COSTS.filter((c, i) => more || i < COST_MAIN || rowsOn(k, 'cost').some(r => r.plat === c)).concat([...new Set(rowsOn(k, 'cost').map(r => r.plat))].filter(c => !COSTS.includes(c)));
function edHtml(k, key, more, memo) {
  const box = (f, l) => '<label>' + esc(l) + '<input type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done" data-f="' + esc(f) + '" placeholder="0"></label>';
  const end = '<p class="edSay" role="status"></p>' + (memo ? '<label class="mm">메모<input type="text" autocomplete="off" enterkeyhint="done" data-memo maxlength="80"></label>' : '<button type="button" class="lnk" data-ma="memo">메모</button>') + '</div>';
  if (key !== 'cost') return '<div class="ed">' + box('amt', '배달료(원)') + box('cnt', '건수') + box('promo', '미션(원)') + end;
  const cats = costCats(k, more);
  return '<div class="ed c">' + cats.map(c => box('c:' + c, c)).join('') + (cats.length < COSTS.length ? '<button type="button" class="lnk" data-ma="more">다른 항목</button>' : '') + end;
}
function renderMoney(el, k) {
  const op = mOpen && mOpen.k === k ? mOpen : null, apps = appsOn(k);
  const key = JSON.stringify([k, apps, op && op.key, op && op.memo, op && op.key === 'cost' && costCats(k, op.more)]);
  el._k = k;
  if (el._key !== key) {
    el._key = key;
    el.innerHTML = '<div class="mHero"><span></span><b></b><em></em></div>' + [...apps.map(p => ['i:' + p, p]), ['cost', '쓴 돈']].map(([m, l]) => {
      const on = !!op && op.key === m;
      return '<button type="button" class="mRow' + (on ? ' on' : '') + '" data-m="' + esc(m) + '" aria-expanded="' + on + '"><span><b>' + esc(l) + '</b><small></small></span><i></i></button>' + (on ? edHtml(k, m, op.more, op.memo) : '');
    }).join('');
  }
  // 숫자만 채운다 (적는 중인 칸은 건드리지 않는다)
  const o = sumUp(rowsOn(k)), h = el.querySelector('.mHero').children;
  h[0].textContent = k === today() ? '오늘 남은 돈' : '이날 남은 돈';
  h[1].innerHTML = won(o.net) + '<small>원</small>';
  h[2].textContent = netTxt(o) || '앱을 눌러 번 돈을 적어 보세요';
  el.querySelectorAll('.mRow').forEach(b => {
    const m = b.dataset.m, s = sumUp(rowsOn(k, m)), has = m === 'cost' ? s.cost : s.g || s.c, dr = mDraft[k + '|' + m];
    b.querySelector('small').textContent = dr ? '맞는지 확인해 주세요' : [m === 'cost' ? Object.keys(s.byC).join(' · ') : s.c ? s.c + '건 · 건당 ' + won(s.g / s.c) + '원' : '', memoOf(k, m)].filter(Boolean).join(' · ');
    const v = b.querySelector('i'); v.textContent = !has ? '적기' : m === 'cost' ? '−' + won(s.cost) + '원' : won(s.g) + '원'; v.className = has ? '' : 'w';
  });
  if (!op) return;
  const dr = mDraft[k + '|' + op.key], s = sumUp(rowsOn(k, op.key)), now = { amt: s.a, cnt: s.c, promo: s.p };
  el.querySelectorAll('.ed input[data-f]').forEach(i => { if (i === document.activeElement && !dr) return; const f = i.dataset.f, n = dr && f in dr.v ? dr.v[f] : f.startsWith('c:') ? s.byC[f.slice(2)] : now[f]; i.value = n ? won(n) : ''; });
  const p = el.querySelector('.edSay'), n = rowsOn(k, op.key).length, mi = el.querySelector('[data-memo]'), ml = el.querySelector('[data-ma=memo]');
  if (mi && mi !== document.activeElement) mi.value = memoOf(k, op.key);
  if (ml) ml.hidden = !n || !!dr; // 메모는 돈을 적은 줄에 붙는다
  p.innerHTML = dr ? esc(dr.say) + ' <button type="button" class="lnk" data-ma="ok">맞아요</button>'
    : op.say ? esc(op.say) + (op.chg ? ' <button type="button" class="lnk" data-ma="undo">되돌리기</button>' : '')
      : op.key !== 'cost' && n > 1 ? n + '번에 나눠 적은 것을 더한 금액이에요' : '';
}
const moneyEl = () => $(curTab === 'inc' ? '#logMoney' : curTab === 'stl' ? '#stlMoney' : '#nowMoney');
/* 적는 칸의 숫자를 저장한다 */
function saveEd() {
  clearTimeout(mT); mT = 0;
  const op = mOpen, ed = moneyEl().querySelector('.ed'); if (!op || !ed) return;
  const mi = ed.querySelector('[data-memo]'), memo = mi && mi.value.trim();
  const v = {}; ed.querySelectorAll('input[data-f]').forEach(i => { v[i.dataset.f] = Number(i.value.replace(/\D/g, '')) || 0; });
  delete mDraft[op.k + '|' + op.key];
  moneyJob(async () => {
    const s = sumUp(rowsOn(op.k, op.key)); let did = false;
    if (op.key === 'cost') { for (const f in v) if (v[f] !== (s.byC[f.slice(2)] || 0)) { await putMoney(op.k, 'cost', f.slice(2), { amt: v[f] }); did = true; } }
    else if (v.amt !== s.a || v.promo !== s.p || v.cnt !== s.c) { await putMoney(op.k, 'inc', op.key.slice(2), v); did = true; }
    if (mi && memo !== memoOf(op.k, op.key) && rowsOn(op.k, op.key).length) { await putMemo(op.k, op.key, memo); did = true; }
    if (did) { op.say = '저장됐어요'; op.chg = true; }
  });
}
function closeEd() { if (mT) saveEd(); mOpen = null; }
/* 숫자를 치는 대로 쉼표를 넣는다. 가운데를 고칠 때 글자 자리가 튀지 않게 오른쪽 숫자 개수로 맞춘다 */
function commaIn(i) {
  const right = i.value.slice(i.selectionEnd).replace(/\D/g, '').length, d = i.value.replace(/\D/g, '').slice(0, 9);
  i.value = d ? won(+d) : '';
  let p = i.value.length, n = 0; while (p > 0 && n < right) if (/\d/.test(i.value[--p])) n++;
  try { i.setSelectionRange(p, p); } catch (e) { }
}
for (const el of [$('#nowMoney'), $('#logMoney'), $('#stlMoney')]) {
  el.addEventListener('input', e => { if (e.target.dataset.f) commaIn(e.target); else if (!('memo' in e.target.dataset)) return; clearTimeout(mT); mT = setTimeout(saveEd, 600); });
  el.addEventListener('change', () => { if (mT) saveEd(); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const op = mOpen;
    if (b.dataset.m) {
      const same = op && op.key === b.dataset.m && op.k === el._k; closeEd();
      if (!same) openMoney(el._k, b.dataset.m);
      renderMoney(el, el._k);
      if (!same) { const i = el.querySelector('.ed input'); i.focus({ preventScroll: true }); i.closest('.ed').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    }
    else if (b.dataset.ma === 'memo') { if (mT) saveEd(); op.memo = true; renderMoney(el, el._k); el.querySelector('[data-memo]').focus(); }
    else if (b.dataset.ma === 'more') { if (mT) saveEd(); op.more = true; renderMoney(el, el._k); }
    else if (b.dataset.ma === 'ok') { vSay(''); saveEd(); }
    else if (b.dataset.ma === 'undo') moneyJob(async () => { await moneyBack([op.snap]); op.chg = false; op.say = '되돌렸어요'; });
  });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (mT) saveEd(); if (stlEdit) { stlGoalEnd(); if (curTab === 'stl') renderStl().catch(() => { }); } } });
/* 자판이 올라와 있는 동안 아래 메뉴와 광고가 적는 칸을 가리지 않게 */
document.addEventListener('focusin', e => { if (e.target.matches('input:not([type=checkbox]),textarea')) document.body.classList.add('typing'); });
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || !document.activeElement.matches('input:not([type=checkbox]),textarea')) { document.body.classList.remove('typing'); navDotMove(); } }, 50));

/* ===== 말로 적기 · 캡처로 적기: 읽은 것을 바로 그날 줄에 적고, 무엇을 했는지 한 줄로 알려 준다(되돌리기 있음) =====
   앱 안 음성 인식(Android.voiceHold → VoiceEngine.java) → 글 → GolmokRules.parseVoice */
let vHolding = false, vWait = false, vDay = '', vPart = '', vLevel = 0, vLevelS = 0, vLevelT = 0;
const V_EX = '예) 배민 13건 45000원';
function vSay(t, acts) {
  const e = $('#vMsg'); e.textContent = ''; e.hidden = !t;
  if (!t) return;
  const s = document.createElement('span'); s.textContent = t; e.append(s);
  for (const [l, f] of acts || []) { const b = document.createElement('button'); b.type = 'button'; b.className = 'lnk'; b.textContent = l; b.onclick = f; e.append(b); }
}
const shownDay = () => curTab === 'inc' ? logSel : curTab === 'stl' && stlP === 'day' ? stlK : today();
function toolsTo(q) { vSay(''); $(q).append($('#mTools')); }
const eul = w => w + ((w.charCodeAt(w.length - 1) - 0xAC00) % 28 ? '을' : '를');
const undoAct = snaps => ['되돌리기', () => { vSay('되돌렸어요.'); for (const s of snaps) delete mDraft[s.k + '|' + s.key]; moneyJob(() => moneyBack(snaps)); }];
window.onVoiceLevel = v => { vLevel = Math.max(0, Math.min(1, (Number(v) + 2) / 12)); };
function vLevelRun() { if (!vLevelT) vLevelT = setInterval(() => { vLevelS += ((vHolding ? vLevel : 0) - vLevelS) * .35; if (!vHolding && vLevelS < .01) { vLevelS = 0; clearInterval(vLevelT); vLevelT = 0; } }, 40); } // 말하는 동안에만 돈다
window.onVoicePartial = txt => { if (vHolding) { vPart = txt; vSay(txt.length > 40 ? '…' + txt.slice(-40) : txt); } };
function vOff() { vHolding = false; $('#vHold').classList.remove('on'); $('#mTools').classList.remove('hear'); $('#mTools').style.paddingTop = ''; $('#vHold span').textContent = '꾹 눌러 말하기'; }
window.onVoiceState = st => {
  if (st === 'perm') { vWait = false; vOff(); vSay('마이크를 허용한 뒤, 단추를 다시 꾹 누르고 말하세요.'); }
  else if (st === 'cancel' && (vHolding || vWait)) { vWait = false; vOff(); vSay(''); }
}; // 'perm' = 마이크 권한을 방금 물었음, 'cancel' = 화면이 가려져 듣기 취소
window.onVoice = txt => { // 안드로이드가 인식 결과를 넘겨 준다 (null=취소, ''=못 들음, '!…'=오류)
  if (!vWait) return; vWait = false; vOff(); // 누르고 있는 중에 끝났어도(오류 등) 듣기 표시를 끈다
  if (txt && txt.startsWith('!')) { vSay(txt.slice(1) + ' 위에서 앱을 눌러 직접 적을 수도 있어요.'); return; }
  if (!txt || !txt.trim()) txt = vPart; // 최종이 비어 와도 화면에 나온 글자는 살린다
  if (!txt.trim()) { vSay('못 들었어요. 단추를 누른 채로 다시 말해 주세요.\n' + V_EX); return; }
  const list = GolmokRules.parseVoice(txt, today()) || [];
  if (!list.length) { vSay('“' + txt + '”에서 금액을 찾지 못했어요. 다시 말해 주세요.\n' + V_EX); return; }
  // 지난날을 보면서 말했고 날짜를 따로 말하지 않았으면 그날에 적는다
  takeVoice(list.map(r => ({ ...r, day: r.day === today() && !/오늘/.test(txt) ? vDay : r.day || vDay })));
};
/* 말한 것 하나를 적는다. 이미 적은 돈이 있으면 앱에 보이는 '오늘 합계'를 다시 말한 것인지(그 돈보다 크거나 같다) 추가분인지(작다) 가려서 하고, 반대로 바꿀 수 있게 한다 */
async function putVoice(r, snaps) {
  const cost = r.type === 'cost', key = cost ? 'cost' : 'i:' + r.cat, k = r.day, at = (k === today() ? '' : mdTxt(k) + ' ') + r.cat;
  snaps.push(snapOf(k, key));
  const s = sumUp(rowsOn(k, key)), n = r.cnt ? r.cnt + '건 ' : '', w = won((r.amt || 0) + (r.promo || 0)) + '원';
  if (r.guess || r.unclear || !(r.amt || r.promo)) {
    snaps.pop(); // 아직 저장하지 않고 확인만 기다린다
    mDraft[k + '|' + key] = { v: cost ? { ['c:' + r.cat]: r.amt } : { amt: r.amt || s.a, cnt: r.cnt || s.c, promo: r.promo || s.p }, say: r.guess ? won(r.amt) + '원은 짐작해서 읽었어요. 맞나요?' : '금액을 정확히 못 들었어요. 맞게 고쳐 주세요.' };
    if (k === shownDay()) { closeEd(); openMoney(k, key); return {}; } // 그 줄이 열리고 거기서 물어본다
    const go = ['보러 가기', () => {
      if (curTab === 'stl') { stlP = 'day'; stlK = k; show('stl'); }
      else { logYear = 0; logSel = k; logMon = k.slice(0, 7); show('inc'); }
      openMoney(k, key); refresh();
    }];
    return { say: at + ': 맞는지 확인해 주세요.', go };
  }
  if (cost) { await putMoney(k, 'cost', r.cat, { amt: (s.byC[r.cat] || 0) + r.amt }); return { say: at + ' ' + w + '을 적었어요.' }; }
  const put = v => putMoney(k, 'inc', r.cat, v), was = r.amt ? s.a : s.p;
  const swap = { amt: r.amt || s.a, promo: r.promo || s.p, cnt: r.cnt || s.c }, add = { amt: s.a + (r.amt || 0), promo: s.p + (r.promo || 0), cnt: s.c + (r.cnt || 0) };
  const say = v => v === add ? at + '에 ' + n + w + '을 더했어요. 모두 ' + won(add.amt + add.promo) + '원이에요.' : was ? eul(at) + ' ' + won(swap.amt + swap.promo) + '원으로 바꿨어요. 전에는 ' + won(s.g) + '원이었어요.' : at + ' ' + n + w + '을 적었어요.';
  const few = r.cnt && r.amt && r.amt < r.cnt * 1000 ? ' 건수에 비해 적은 금액이에요. 맞는지 봐 주세요.' : '';
  const v = was && (r.amt || r.promo) < was ? add : swap; await put(v);
  const flip = v2 => [v2 === add ? '더하기' : '바꾸기', () => { moneyJob(() => put(v2)); vSay(say(v2), [flip(v2 === add ? swap : add), undoAct(snaps)]); }];
  return { say: say(v) + few, flip: was ? flip(v === add ? swap : add) : null };
}
function takeVoice(list) {
  const later = list.filter(r => r.day > today()).length; list = list.filter(r => r.day <= today());
  const go = () => moneyJob(async () => {
    const snaps = [], out = []; for (const r of list) out.push(await putVoice(r, snaps));
    if (later) out.push({ say: '앞으로 올 날짜에는 적을 수 없어요.' });
    const goAct = out.find(o => o.go);
    vSay(out.map(o => o.say).filter(Boolean).join('\n'), [...(out.length === 1 && out[0].flip ? [out[0].flip] : []), ...(goAct ? [goAct.go] : []), ...(snaps.length ? [undoAct(snaps)] : [])]);
  });
  const ask = () => { // 어느 앱인지 못 알아들은 것은 그 자리에서 고른다
    const r = list.find(x => !x.cat); if (!r) return go();
    vSay((r.amt || r.promo ? won((r.amt || 0) + (r.promo || 0)) + '원' : r.cnt + '건') + '은 어디에 적을까요?', [...[...new Set([...myApps(), ...PLATS])].map(p => [p, () => { r.cat = p; r.type = 'inc'; ask(); }]), ['기름값', () => { r.cat = '기름값'; r.type = 'cost'; ask(); }], ['다른 쓴 돈', () => { r.cat = '기타'; r.type = 'cost'; ask(); }]]);
  };
  ask();
}
{ const b = $('#vHold'); let tm = 0, long = false; // 누르고 있으면 바로 듣고, 손을 떼면 끝
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); long = false; clearTimeout(tm); try { b.setPointerCapture(e.pointerId); } catch (x) { }
    tm = setTimeout(() => {
      if (typeof Android.voiceHold !== 'function') { vSay('이 폰은 음성 인식을 못 불러와요. 위에서 앱을 눌러 직접 적어 주세요.'); return; }
      long = vHolding = vWait = true; vDay = shownDay(); vPart = ''; buzz(30); vLevelRun();
      $('#mTools').style.paddingTop = 14 + $('#vMsg').offsetHeight + 'px'; // 앞에서 한 말의 자리를 비워 두어 단추가 손가락 밑에서 밀리지 않게
      b.classList.add('on'); $('#mTools').classList.add('hear'); b.querySelector('span').textContent = '듣고 있어요'; vSay('말을 다 하면 손을 떼세요.\n' + V_EX);
      try { Android.voiceHold(true); } catch (x) { }
    }, 200);
  });
  const up = e => {
    clearTimeout(tm);
    if (!long) { if (e.type === 'pointerup') vSay('누른 채로 말하고, 다 하면 손을 떼세요.\n' + V_EX); return; }
    long = false; vOff(); if (vWait) vSay('잠깐만요…');
    try { Android.voiceHold(false); } catch (x) { }
  };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('contextmenu', e => e.preventDefault()); }
/* 캡처로 적기: 읽기는 shot.js. 읽은 날의 그 앱 금액을 바꿔 적는다 (같은 캡처를 또 넣어도 두 번 세지 않게) */
$('#shotBtn').onclick = () => { vDay = shownDay(); $('#shotFile').click(); };
$('#shotFile').onchange = async () => {
  const files = [...$('#shotFile').files]; $('#shotFile').value = ''; if (!files.length) return;
  const results = [], at = i => '읽는 중이에요 (' + (i + 1) + '/' + files.length + ')';
  try {
    for (let i = 0; i < files.length; i++) {
      vSay(at(i) + '\n처음에는 1분쯤 걸려요.');
      results.push(await GolmokShot.readParse(files[i], m => { if (m.status === 'recognizing text') vSay(at(i) + ' ' + Math.round(m.progress * 100) + '%'); }));
    }
  } catch (err) { vSay('글자를 읽지 못했어요. 인터넷 연결을 확인하고 다시 해 보세요.'); return; }
  const b = GolmokShot.build(results), rows = b.rows.map(r => r.dayKnown === false ? { ...r, day: vDay || shownDay() } : r).filter(r => (r.amt || r.promo) && r.day <= today());
  if (!rows.length) { vSay('배민·쿠팡 수입 화면을 찾지 못했어요. 화면 전체가 나오게 다시 캡처하거나, 위에서 앱을 눌러 직접 적어 주세요.'); return; }
  moneyJob(async () => {
    const snaps = [];
    for (const r of rows) {
      const key = 'i:' + r.plat, s = sumUp(rowsOn(r.day, key)); snaps.push(snapOf(r.day, key)); delete mDraft[r.day + '|' + key];
      await putMoney(r.day, 'inc', r.plat, { amt: r.amt || s.a, promo: r.promo || s.p, cnt: r.cnt || s.c });
    }
    if (curTab === 'inc' && rows.every(r => r.day === rows[0].day)) { logSel = rows[0].day; logMon = logSel.slice(0, 7); }
    if (curTab === 'stl' && rows.every(r => r.day === rows[0].day)) stlK = rows[0].day;
    vSay((b.ok ? '적었어요. 숫자가 맞는지 봐 주세요.' : '적었지만 틀릴 수 있어요. 숫자를 꼭 확인해 주세요.') + '\n' + rows.map(r => mdTxt(r.day) + ' ' + r.plat + ' ' + won((r.amt || 0) + (r.promo || 0)) + '원').join('\n') + (b.notes.length ? '\n' + b.notes.join('\n') : ''), [undoAct(snaps)]);
  });
};

/* ---------- 오늘 ---------- */
async function renderNow() {
  const k = today(), trips = await dayRange('trips', k), done = trips.filter(t => !(S.rec && t.id === S.trip));
  S.tot = done.reduce((a, t) => a + (t.dist || 0), 0) + (S.rec ? S.dist : 0);
  $('#nowDay').hidden = S.rec || !done.length;
  if (!$('#nowDay').hidden) paintDay($('#nowDay'), k).catch(() => { });
  renderMoney($('#nowMoney'), k);
  const w = weekOf(k), o = sumUp(rowsIn(w, kAdd(w, 6))), due = payList();
  $('#wkNet').textContent = '이번 주 남은 돈 ' + won(o.net) + '원';
  $('#wkDue').textContent = [D().week > 0 ? '주간 목표 ' + Math.floor(o.g / D().week * 100) + '%' : '', due.length ? dueTxt(due[0].k) + ' ' + won(due[0].sum) + '원이 들어와요' : ''].filter(Boolean).join(' · ') || '일·주·월 정산 보기';
  paintRecSay(); paintBbLine().catch(() => { });
}
$('#nowWeek').onclick = () => stlGo('week', today());
$('.recSay').onclick = () => { if (!S.rec && $('.recStage').classList.contains('again')) $('#recBtn').click(); };
/* 하루 카드: 달린 길 그림(누르면 그 자리에서 큰 지도) · 거리·시간·시간당 · 궁금한 자리 한 줄. 오늘과 내 기록이 같은 것을 쓴다 */
async function paintDay(el, k) {
  if (!el.firstChild) el.innerHTML = '<div class="dTop"></div><div class="dBig"></div><div class="dRest"></div><div class="dVid"></div>';
  const seq = el._seq = (el._seq || 0) + 1, trips = await dayRange('trips', k), top = el.querySelector('.dTop'), rest = el.querySelector('.dRest');
  if (el._seq !== seq) return;
  el._k = k; el.classList.toggle('none', !trips.length);
  paintClips(el.querySelector('.dVid'), c => dayKey(c.at) === k, true).catch(() => { });
  if (!trips.length) { el._key = ''; top.innerHTML = ''; rest.innerHTML = '<p class="mut">이 날은 기록한 길이 없어요.</p>'; return; }
  let ms = 0, dist = 0; for (const t of trips) { ms += rideMs(t); dist += S.rec && t.id === S.trip ? S.dist : t.dist || 0; }
  const o = sumUp(rowsOn(k)), h = ms / 36e5, q = spotQ && spotQ.k === k ? spotQ.list[spotQ.i] : null;
  rest.innerHTML = '<div class="dFig"><span><b>' + (dist / 1000).toFixed(1) + '</b>km</span><span><b>' + hms(ms) + '</b>시간</span>' + (o.g && h > .05 ? '<span>시간당 <b>' + won(o.net / h) + '</b>원</span>' : '') + '</div>'
    + (q ? '<div class="dAsk"><p><i></i>빨간 점 자리, 덜컹거리는 길이 맞나요?</p><button type="button" data-q="y">네</button><button type="button" data-q="n">아니요</button></div>' : '');
  const key = [k, trips.map(t => t.id + ':' + (t.dist || 0)).join(), q ? q.key : '', mapTone].join('|');
  if (el._key === key) return;
  const pts = await dayPoints(k); if (el._seq !== seq) return;
  el._key = key;
  top.innerHTML = '<button type="button" class="dMap" aria-label="지나온 길 크게 보기"><svg class="rMap" viewBox="0 0 320 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true"></svg></button><button type="button" class="dShare" aria-label="이날 기록을 이미지로 공유">' + IC('share') + '</button>';
  paintRoute(top.querySelector('svg'), pts, q);
}
for (const el of [$('#nowDay'), $('#logDay')]) el.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.classList.contains('dMap')) mapOpen(el.querySelector('.dBig'), el._k);
  else if (b.classList.contains('dShare')) openBrag(el._k);
  else if (b.dataset.q && spotQ) { const s = spotQ.list[spotQ.i]; hzLabelSave(s.key, b.dataset.q, s); if (++spotQ.i >= spotQ.list.length) { spotQ = null; toast('확인해 줘서 고마워요.'); } paintDay(el, el._k).catch(() => { }); }
});
/* 들어올 돈: 앱마다 정해진 지급 날짜(GolmokRules.payDate, 쉬는 날이면 다음 영업일)로 모은다 */
function payList() {
  const tk = today(), by = {};
  for (const k in INC) { if (k < kAdd(tk, -40)) continue; for (const r of INC[k]) { const p = !isCost(r) && GolmokRules.payDate(r.plat, k); if (p && p >= tk) { const o = by[p] ||= {}; o[r.plat] = (o[r.plat] || 0) + rowAmt(r); } } }
  return Object.keys(by).sort().map(k => ({ k, by: by[k], sum: Object.values(by[k]).reduce((s, g) => s + stlDed(g).pay, 0) }));
}
const dueTxt = k => { const n = Math.round((kDate(k) - kDate(today())) / 864e5); return n === 0 ? '오늘' : n === 1 ? '내일' : n < 7 ? DOW[kDate(k).getDay()] + '요일에' : mdTxt(k) + '에'; };

let logMon = today().slice(0, 7), logSel = today(), logYear = 0, logUnit = 'amt', wxAt = 0;
const manTxt = v => { if (!v) return ''; const s = Math.abs(v) >= 1e6 ? String(Math.round(Math.abs(v) / 1e4)) : (Math.abs(v) / 1e4).toFixed(1).replace(/\.0$/, ''); return v < 0 && s !== '0' ? '−' + s : s; };
const monAdd = (m, n) => { const [y, x] = m.split('-').map(Number); return kOf(new Date(y, x - 1 + n, 1)).slice(0, 7); };
/* 달력과 1년 보기의 숫자: 번 돈(만 원) · 건수 · 건당 */
const UNITS = { amt: ['번 돈이에요 (만 원)', o => manTxt(o.g), 'cnt'], cnt: ['배달 건수예요', o => o.c ? String(o.c) : '', 'unit'], unit: ['건당 금액이에요 (천 원)', o => o.c ? (o.g / o.c / 1000).toFixed(1) : '', 'amt'] };
const unitTxt = o => UNITS[logUnit][1](o);
const unitBtn = () => '<button type="button" class="unit" data-l="unit">숫자는 ' + UNITS[logUnit][0] + ' <u>바꾸기</u></button>';
const daysIn = (a, z) => Object.keys(INC).filter(k => k >= a && k <= z && sumUp(INC[k]).g > 0).length;
const tripsIn = (a, z) => range('trips', dayStart(a), dayStart(z) + 864e5 - 1);
const li = (l, v, c = '') => '<div class="li ' + c + '"><span>' + l + '</span><b>' + v + '</b></div>';
const rideSum = trips => trips.reduce((s, t) => ({ ms: s.ms + rideMs(t), dist: s.dist + (S.rec && t.id === S.trip ? S.dist : t.dist || 0) }), { ms: 0, dist: 0 });
/* 앞뒤로 넘기는 머리글 (정산·내 기록이 같은 모양) */
const lgHead = (t, prev, next, end, act, lbl) => '<div class="lgHead"><button type="button" data-l="' + prev + '" aria-label="앞으로 가기">' + IC('chev-l') + '</button><h2>' + t + '</h2><button type="button" data-l="' + next + '" aria-label="다음으로 가기"' + (end ? ' disabled' : '') + '>' + IC('chev-r') + '</button>' + (act ? '<button type="button" class="lnk" data-l="' + act + '">' + lbl + '</button>' : '') + '</div>';

/* ---------- 정산: 오늘·이번 주·이번 달·올해 남은 돈을 한 줄에 늘 보여 주고, 누른 것을 아래에 자세히 ----------
   처음에는 이번 주(주간 목표). 막대는 한 단계 아래(주 → 날, 달 → 주, 해 → 달)이고 누르면 그리로 내려간다 */
const STL = { day: ['오늘', '이날', '이 주 보기', 'week'], week: ['이번 주', '이 주에', '이 달 보기', 'month'], month: ['이번 달', '이 달에', '이 해 보기', 'year'], year: ['올해', '이 해에'] };
let stlP = 'week', stlK = today(), stlPay = false, stlEdit = false; // stlP 기간, stlK 그 기간 안의 하루
const lastOf = m => m + '-' + pad(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate());
const stlSpan = (p, k) => p === 'day' ? [k, k] : p === 'week' ? [weekOf(k), kAdd(weekOf(k), 6)] : p === 'month' ? [k.slice(0, 7) + '-01', lastOf(k.slice(0, 7))] : [k.slice(0, 4) + '-01-01', k.slice(0, 4) + '-12-31'];
/* 한 칸 앞뒤의 하루. 달·해는 날짜 수가 달라 그달 마지막 날을 넘지 않게 */
function stlStep(p, k, n) {
  if (p === 'day' || p === 'week') return kAdd(k, p === 'day' ? n : n * 7);
  const z = lastOf(monAdd(k.slice(0, 7), p === 'month' ? n : n * 12)), d = z.slice(0, 8) + k.slice(8);
  return d < z ? d : z;
}
function stlTitle(p, a, z) {
  const y = a.slice(0, 4) === today().slice(0, 4) ? '' : a.slice(0, 4) + '년 ';
  return p === 'day' ? y + dayTxt(a) : p === 'week' ? y + mdTxt(a) + ' ~ ' + (a.slice(0, 7) === z.slice(0, 7) ? +z.slice(8) + '일' : mdTxt(z)) : p === 'month' ? y + +a.slice(5, 7) + '월' : a.slice(0, 4) + '년';
}
function stlGo(p, k) {
  closeEd(); stlGoalEnd(); vSay(''); stlP = p; stlK = k > today() ? today() : k; stlPay = false;
  if (curTab === 'stl') { window.scrollTo(0, 0); renderStl().catch(() => { }); } else show('stl');
}
/* 막대 하나씩: 이름 · 날짜 범위 · 눌렀을 때 갈 곳 */
function stlParts(p, a, z) {
  if (p === 'week') return [...Array(7)].map((_, i) => { const k = kAdd(a, i); return { l: DOW[kDate(k).getDay()], s: +k.slice(8), a: k, z: k, p: 'day' }; });
  if (p === 'month') { const out = []; for (let k = a; k <= z; k = kAdd(weekOf(k), 7)) { const e = kAdd(weekOf(k), 6), b = e < z ? e : z; out.push({ l: (+k.slice(8)) + (k === b ? '' : '~' + +b.slice(8)) + '일', a: k, z: b, p: 'week' }); } return out; }
  return [...Array(12)].map((_, i) => { const m = a.slice(0, 5) + pad(i + 1); return { l: (i + 1) + '월', a: m + '-01', z: lastOf(m), p: 'month' }; });
}
async function renderStl() {
  const p = stlP, tk = today(), [a, z] = stlSpan(p, stlK), now = tk >= a && tk <= z, day = p === 'day', trips = await tripsIn(a, z);
  if (stlP !== p || stlSpan(p, stlK)[0] !== a) return; // 기다리는 사이에 다른 기간으로 넘어갔다
  const o = sumUp(rowsIn(a, z)), [nowL, wasL, upL] = STL[p];
  $('#stlTop').innerHTML = '<div class="tiles">' + Object.keys(STL).map(q => { const [f, t] = stlSpan(q, tk), v = manTxt(sumUp(rowsIn(f, t)).net); return '<button type="button" data-p="' + q + '" aria-pressed="' + (q === p) + '" class="' + (q !== p ? '' : now ? 'sel' : 'was') + '"><span>' + STL[q][0] + '</span><b>' + (v && v !== '0' ? v + '<small>만</small>' : '0') + '</b></button>'; }).join('') + '</div>'
    + lgHead(stlTitle(p, a, z), 'prev', 'next', z >= tk, now || !upL ? '' : 'up', upL)
    + (day ? '' : '<div class="mHero"><span>' + (now ? nowL : wasL) + ' 남은 돈</span><b>' + won(o.net) + '<small>원</small></b><em>' + (netTxt(o) || '아직 적은 돈이 없어요') + '</em></div>');
  $('#stlMoney').hidden = $('#stlTools').hidden = !day; if (day) renderMoney($('#stlMoney'), stlK);
  paintGoal(p, a, z, now, o);
  $('#stlBars').innerHTML = day ? '' : stlBars(p, a, z, tk);
  // 들어올 돈 · 견주기 · 내역
  const due = now && p !== 'year' && !day ? payList() : [];
  let h = '';
  if (due.length) h += '<button type="button" class="mRow last" data-l="pay" aria-expanded="' + stlPay + '"><span><b>들어올 돈</b><small>' + dueTxt(due[0].k) + ' ' + won(due[0].sum) + '원</small></span><i>' + won(due.reduce((s, x) => s + x.sum, 0)) + '원</i></button>'
    + (stlPay ? '<div class="lis">' + due.map(x => li(dayTxt(x.k) + ' <small>' + Object.keys(x.by).map(esc).join(' · ') + '</small>', won(x.sum) + '원')).join('') + '</div>' : '');
  $('#stlList').innerHTML = h + (day ? '' : stlThan(p, a, z, now, o)) + lisOf(o, trips, day ? 0 : daysIn(a, z));
}
/* 날마다·주마다·달마다 번 돈 막대. 달력과 같은 기준(번 돈) */
function stlBars(p, a, z, tk) {
  let l = stlParts(p, a, z).map(x => ({ ...x, g: sumUp(rowsIn(x.a, x.z)).g })); const mx = Math.max(...l.map(x => x.g)); if (!mx) return '';
  if (p === 'year') l = l.filter((x, i) => l.slice(i < 6 ? 0 : 6, i < 6 ? 6 : 12).some(y => y.g)); // 번 돈이 없는 반년은 줄째 뺀다
  return '<p class="mut">' + { week: '날마다', month: '한 주마다', year: '달마다' }[p] + ' 번 돈 (만 원)</p><div class="bars" style="--n:' + (p === 'year' ? 6 : l.length) + '">' + l.map(x => '<button type="button" data-p="' + x.p + '" data-k="' + x.a + '"' + (x.a > tk ? ' disabled' : '') + (tk >= x.a && tk <= x.z ? ' class="now"' : '') + ' aria-label="' + (x.p === 'day' ? dayTxt(x.a) : x.l) + ' ' + won(x.g) + '원"><span><b>' + manTxt(x.g) + '</b><i style="height:' + (x.g ? Math.max(3, x.g / mx * 100).toFixed(1) : 0) + '%"></i></span><em>' + x.l + (x.s ? '<small>' + x.s + '</small>' : '') + '</em></button>').join('') + '</div>';
}
/* 지난주·지난달·지난해의 같은 때까지와 견준다 */
function stlThan(p, a, z, now, o) {
  const k = now ? today() : z, was = sumUp(rowsIn(stlSpan(p, stlStep(p, a, -1))[0], now ? stlStep(p, k, -1) : stlSpan(p, stlStep(p, a, -1))[1])).g; if (!was || !o.g) return '';
  const d = Math.round((o.g - was) / was * 100), n = now ? { week: '지난주 이맘때', month: '지난달 이맘때', year: '지난해 이맘때' }[p] : { week: '그 전주', month: '그 전달', year: '그 전해' }[p];
  return '<p class="mut">번 돈이 ' + n + (d ? '보다 ' + Math.abs(d) + '% ' + (d > 0 ? '많아요' : '적어요') : '와 비슷해요') + '</p>';
}
/* 목표: 번 돈으로 센다(세금 빼기 전). 주·달은 여기서 정하고 고치고, 하루는 주간 목표를 남은 날로 나눈 몫 */
function paintGoal(p, a, z, now, o) {
  const d = D(), tk = today(), day = p === 'day', box = $('#stlGoal'), w = weekOf(tk);
  let goal = p === 'month' ? d.goal : d.week, g = o.g, left = 0;
  box.hidden = p === 'year' || day && (!now || !goal); if (box.hidden) return;
  if (day) { left = Math.round((kDate(kAdd(w, 6)) - kDate(tk)) / 864e5) + 1; goal = Math.ceil(Math.max(0, goal - (sumUp(rowsIn(w, kAdd(w, 6))).g - g)) / left / 100) * 100; }
  else if (now) left = Math.round((kDate(z) - kDate(tk)) / 864e5) + (sumUp(rowsOn(tk)).g ? 0 : 1); // 앞으로 벌 수 있는 날
  const up = v => won(Math.ceil(v / 100) * 100) + '원', name = p === 'month' ? '월 목표' : '주간 목표', has = goal > 0 || day, more = goal - g;
  box.querySelector('.gb').hidden = !has; box.querySelector('.gb i').style.width = (goal > 0 ? Math.min(100, g / goal * 100) : 100).toFixed(1) + '%';
  $('#gTit').innerHTML = !has ? name : day ? '오늘 몫 ' + up(goal) : name + ' ' + won(goal) + '원 <em>' + Math.floor(g / goal * 100) + '%</em>';
  $('#gTxt').textContent = !has ? '정해 두면 얼마나 더 벌면 되는지 알려 드려요' : more <= 0 ? (day && !goal ? '이번 주 목표를 이미 채웠어요' : '다 채웠어요' + (more < 0 ? '. ' + won(-more) + '원 더 벌었어요' : '')) : !now ? won(more) + '원 모자랐어요'
    : day ? '주간 목표까지 남은 돈을 ' + left + '일로 나눈 금액이에요' + (g ? ' · ' + up(more) + ' 더 벌면 돼요' : '') : '번 돈 ' + won(g) + '원, ' + up(more) + ' 더 벌면 돼요' + (left > 1 ? '\n남은 ' + left + '일 동안 하루 ' + up(more / left) + '씩' : ''); // 위의 큰 숫자(남은 돈)와 헷갈리지 않게 번 돈이라고 적는다
  $('#gEdit').hidden = day || stlEdit; $('#gEdit').textContent = has ? '바꾸기' : '정하기';
  $('#gBox').hidden = !stlEdit; $('#gLbl').textContent = (p === 'month' ? '한 달' : '한 주') + ' 동안 벌고 싶은 돈 (세금 빼기 전, 원)';
}
const goalKey = () => stlP === 'month' ? 'gMon' : 'gWeek';
function stlGoalEnd() { // 적던 목표를 저장하고 칸을 닫는다. 비우면 목표를 지운다
  if (!stlEdit) return; stlEdit = false;
  const v = Number($('#gIn').value.replace(/\D/g, '')) || 0; if (v !== (stlP === 'month' ? D().goal : D().week)) lsSet(goalKey(), v ? String(v) : '');
}
$('#gEdit').onclick = async () => { stlEdit = true; const v = stlP === 'month' ? D().goal : D().week; $('#gIn').value = v ? won(v) : ''; await renderStl(); $('#gIn').focus({ preventScroll: true }); $('#gIn').select(); $('#gBox').scrollIntoView({ block: 'center', behavior: 'smooth' }); };
$('#gIn').oninput = () => commaIn($('#gIn'));
$('#gIn').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
$('#gIn').onblur = () => { stlGoalEnd(); setTimeout(() => { if (curTab === 'stl') renderStl().catch(() => { }); }, 250); }; // 적다가 바로 다른 칸을 눌러도 그 누름이 사라지지 않게 조금 뒤에 그린다
$('#stlL').addEventListener('click', stlTap); $('#stlR').addEventListener('click', stlTap);
function stlTap(e) {
  const b = e.target.closest('[data-l],[data-p]'); if (!b) return;
  const { l, k } = b.dataset;
  if (l === 'pay') { stlPay = !stlPay; renderStl().catch(() => { }); }
  else if (l === 'up') stlGo(STL[stlP][3], stlK);
  else if (l) stlGo(stlP, stlStep(stlP, stlK, l === 'prev' ? -1 : 1));
  else stlGo(b.dataset.p, k || today()); // 위 네 칸은 늘 지금으로
}
/* 한 기간의 내역. days 가 0 이면 하루(앱마다 적은 줄과 쓴 돈이 바로 위에 있으므로 뺀다) */
function lisOf(o, trips, days) {
  const d = D(), { ms, dist } = rideSum(trips), n = Object.keys(o.byP).length, h = ms / 36e5, km = dist / 1000;
  return '<div class="lis">' + (days ? Object.entries(o.byP).sort((p, q) => q[1].g - p[1].g).map(([p, v]) => li(esc(p) + (v.c ? ' <small>' + v.c + '건 · 건당 ' + won(v.g / v.c) + '원</small>' : ''), won(v.g) + '원')).join('') : '')
    + (n > 1 && o.c ? li('모두 ' + o.c + '건', '건당 ' + won(o.g / o.c) + '원', 'mut') : '') + (o.p ? li('그중 미션', won(o.p) + '원', 'mut') : '')
    + (o.ded.tax ? li('원천세 ' + d.tax + '%', '−' + won(o.ded.tax) + '원') : '') + (o.ded.ins ? li('고용·산재보험 ' + d.ins + '%', '−' + won(o.ded.ins) + '원') : '') + (o.ded.fee ? li('수수료 ' + d.fee + '%', '−' + won(o.ded.fee) + '원') : '')
    + (days ? Object.entries(o.byC).map(([c, v]) => li(esc(c), '−' + won(v) + '원')).join('') : '')
    + (trips.length ? li('달린 거리와 시간', km.toFixed(0) + 'km · ' + hms(ms)) : '') + (o.g && h > .5 ? li('시간당', won(o.net / h) + '원') : '') + (o.g && km > 5 ? li('1km당', won(o.net / km) + '원') : '') + (days > 1 ? li('하루 평균 번 돈 <small>' + days + '일</small>', won(o.g / days) + '원') : '') + '</div>';
}

/* ---------- 내 기록: 달력 하나와 고른 날 하나 (돈을 모아 보는 것은 정산) ---------- */
/* 그 달·그 해를 한 줄로: 달력 숫자를 더한 번 돈과 달린 것. 누르면 정산의 같은 달·해 */
const logSum = (o, trips, l, t) => { const { ms, dist } = rideSum(trips), n = new Set(trips.map(x => dayKey(x.t))).size; return '<button type="button" class="mRow last" data-l="stl"><span><b>' + t + ' 번 돈 ' + won(o.g) + '원</b><small>' + (n ? n + '일 달림 · ' + (dist / 1000).toFixed(0) + 'km · ' + hms(ms) : l) + '</small></span>' + IC('chev-r') + '</button>'; };
async function renderLog() {
  const box = $('#logTop'), cal = $('#logCal'), tk = today(), cur = tk.slice(0, 7);
  $('#logSel').hidden = !!logYear;
  if (logYear) {
    const y = String(logYear), ms = [...Array(12)].map((_, i) => y + '-' + pad(i + 1)), ya = y + '-01-01', yz = y + '-12-31', trips = await tripsIn(ya, yz);
    if (String(logYear) !== y) return; // 기다리는 사이에 다른 해로 넘어갔다
    box.innerHTML = lgHead(y + '년', 'yprev', 'ynext', y >= cur.slice(0, 4), 'mon', '달력 보기') + logSum(sumUp(rowsIn(ya, yz)), trips, '달린 기록이 없어요', y + '년에');
    cal.innerHTML = '<div class="yr">' + ms.map(m => { const v = unitTxt(sumUp(rowsIn(m + '-01', m + '-31'))); return '<button type="button" data-mon="' + m + '"' + (m > cur ? ' disabled' : '') + (m === cur ? ' class="now"' : '') + '>' + (+m.slice(5)) + '월<b>' + (v ? v + { amt: '만', cnt: '건', unit: '천' }[logUnit] : '–') + '</b></button>'; }).join('') + '</div>' + unitBtn();
    paintOut();
    return;
  }
  const mon = logMon, [y, m] = mon.split('-').map(Number), z = lastOf(mon), n = +z.slice(8), a = mon + '-01', first = (kDate(a).getDay() + 6) % 7;
  const trips = await tripsIn(a, z), rode = new Set(trips.map(t => dayKey(t.t)));
  if (logMon !== mon || logYear) return;
  box.innerHTML = lgHead((y === +cur.slice(0, 4) ? '' : y + '년 ') + m + '월', 'prev', 'next', mon >= cur, 'year', '1년 보기') + logSum(sumUp(rowsIn(a, z)), trips, '달린 기록이 없어요', mon === cur ? '이번 달' : m + '월에');
  let h = '<div class="cal">' + ['월', '화', '수', '목', '금', '토', '일', '합계'].map(w => '<em>' + w + '</em>').join('') + '<span></span>'.repeat(first), wk = [];
  for (let i = 1; i <= n; i++) {
    const k = mon + '-' + pad(i), o1 = sumUp(rowsOn(k)), v = o1.g, wx = wxOfDay(k), dw = (first + i - 1) % 7; wk.push(...rowsOn(k));
    h += '<button type="button" data-k="' + k + '" class="' + (k === logSel ? 'sel ' : '') + (k === tk ? 'now ' : '') + (rode.has(k) ? 'rode' : '') + '"' + (k > tk ? ' disabled' : '') + ' aria-label="' + mdTxt(k) + (v ? ' ' + won(v) + '원' : '') + '"><span>' + i + (wx && wx.code > 0 ? wxIcon(wx) : '') + '</span><b>' + unitTxt(o1) + '</b></button>';
    if (dw === 6 || i === n) { const w = weekOf(k), t = unitTxt(sumUp(wk)); h += '<span></span>'.repeat(6 - dw) + '<button type="button" class="wkT" data-w="' + w + '" aria-label="' + mdTxt(w) + '부터 한 주 정산 보기"' + (w > tk ? ' disabled' : '') + '>' + (t || (w > tk ? '' : '–')) + '</button>'; wk = []; }
  }
  cal.innerHTML = h + '</div>' + unitBtn();
  paintOut();
  $('#logDate').textContent = dayTxt(logSel); $('#logWx').innerHTML = wxLine(logSel);
  renderMoney($('#logMoney'), logSel);
  paintDay($('#logDay'), logSel).catch(() => { });
  if (Date.now() - wxAt > 6e5) { wxAt = Date.now(); wxSweep().then(c => { if (c && curTab === 'inc') renderLog(); }).catch(() => { }); }
}
/* ---------- 내보내기: 자료 파일과 블랙박스 영상 ----------
   둘 다 내 기록 위쪽에 늘 보인다. 창을 띄우지 않고 단추 바로 아래에서 펼친다. 그날 영상은 하루 칸(오늘·고른 날)의 길 그림 아래에도 바로 나온다. */
let outOn = ''; // 펼친 것: 'file' 자료 · 'vid' 영상
function paintOut(tap) {
  for (const [id, k] of [['#outFile', 'file'], ['#outVid', 'vid']]) $(id).setAttribute('aria-expanded', String(outOn === k));
  $('#exBox').hidden = outOn !== 'file'; $('#vidBox').hidden = outOn !== 'vid';
  if (tap) exSay('');
  if (outOn === 'file') { const R = exRanges(); if (!R[exSel]) exSel = 'mon'; $('#exChips').innerHTML = Object.entries(R).map(([k, v]) => '<button type="button" class="chip' + (k === exSel ? ' sel' : '') + '" aria-pressed="' + (k === exSel) + '" data-x="' + k + '">' + v.lbl + '</button>').join(''); paintBkLast(); }
  loadClips().then(() => { $('#vidN').textContent = CLIPS.length || ''; if (outOn === 'vid') return paintVid(); }).catch(() => { });
}
$('#exChips').onclick = e => { const b = e.target.closest('[data-x]'); if (!b || exBusy) return; exSel = b.dataset.x; $('#exShare').hidden = true; paintOut(true); };
/* 블랙박스에서 가져와 앱 안에 둔 영상. 파일 목록은 앱(자바)이, 언제 무슨 일이었는지는 위험 순간 기록(bumps.clips)이 안다.
   d 날짜 폴더 · n 파일 이름 · b 크기 · t 받은 때 · x 가린 사본(1 있음, 0 만드는 중, -1 못 만듦) · s 갤러리에 있음(1 원본, 2 가린 것, 3 둘 다) */
let CLIPS = [], clipKey = '', clipEv = {}, vidAll = false;
const clipId = c => c.d + '/' + c.n, clipMask = () => localStorage.getItem('clipMask') === '1';
const clipUrl = (c, v) => '/clip/' + encodeURIComponent(c.d) + '/' + encodeURIComponent(c.n) + '/' + v;
async function loadClips() {
  let l = []; try { l = NATIVE && Android.clipList ? JSON.parse(Android.clipList()) : []; } catch (e) { }
  const key = l.map(clipId).join();
  if (key !== clipKey) {
    const by = {};
    if (l.length) for (const b of await range('bumps', Math.min(...l.map(c => c.t)) - (BB_DAYS + 1) * 864e5, 9e15)) for (const c of b.clips || []) if (c.path) by[c.path.split('/').slice(-2).join('/')] = b;
    clipEv = by; clipKey = key;
  }
  for (const c of l) { c.ev = clipEv[clipId(c)]; c.at = c.ev ? c.ev.t : c.t; }
  CLIPS = l.sort((a, b) => b.at - a.at || (a.n < b.n ? -1 : 1));
  // 그 순간이 두 파일에 걸쳐 있으면 영상도 둘이다: 앞부분·뒷부분
  CLIPS.forEach((c, i) => { const same = o => o && c.ev && o.ev === c.ev; c.half = same(CLIPS[i + 1]) ? ' 앞부분' : same(CLIPS[i - 1]) ? ' 뒷부분' : ''; });
}
const clipName = c => c.ev ? { crash: '사고 의심', brake: '급제동', swerve: '급핸들', bump: '충격' }[hzKind(c.ev)] : '블랙박스 영상';
const clipHas = c => (c.s & (clipMask() ? 2 : 1)) > 0;
const clipRow = (c, day) => '<div class="clip" data-d="' + esc(c.d) + '" data-n="' + esc(c.n) + '"><button type="button" class="cvw" data-c="play" aria-label="' + clipName(c) + ' 영상 보기"><img alt="" src="' + esc(clipUrl(c, 'shot')) + '" onerror="this.remove()">' + IC('play') + '</button><span><b>' + clipName(c) + '</b><small>' + (day ? '' : mdTxt(dayKey(c.at)) + ' ') + tstr(c.at) + c.half + '</small></span><button type="button" class="lnk' + (clipHas(c) ? ' did' : '') + '" data-c="save">' + (clipHas(c) ? '저장됨' : '저장') + '</button><button type="button" class="lnk" data-c="share">보내기</button></div>';
/* 상자 안의 영상 줄을 다시 그린다. 보고 있는 영상이 끊기지 않게, 같은 영상들이면 '저장됨' 표시만 바꾼다 */
async function paintClips(box, pick, day) {
  if (!NATIVE) return;
  await loadClips();
  const l = CLIPS.filter(pick), key = l.map(c => clipId(c) + c.at + c.half).join();
  if (box._k !== key) { box._k = key; box.innerHTML = l.map(c => clipRow(c, day)).join(''); return; }
  box.querySelectorAll('.clip').forEach((e, i) => { const b = e.querySelector('[data-c=save]'), on = clipHas(l[i]); b.classList.toggle('did', on); b.textContent = on ? '저장됨' : '저장'; });
}
async function paintVid() {
  const box = $('#vidBox'); if (!box.firstChild) box.innerHTML = '<p class="vSt"></p><button type="button" class="pri full" data-c="get"></button><label class="ckrow"><input type="checkbox" id="clipMask"><span>얼굴·번호판 가리고 내보내기<small>가린 영상은 소리가 없어요. 끄면 찍힌 그대로 나가요</small></span></label><div class="vLs"></div><button type="button" class="lnk" data-c="all"></button>';
  const kn = bbKnown(), left = kn ? await bbPending() : [], n = left.length, st = box.querySelector('.vSt'), get = box.querySelector('[data-c=get]'), all = box.querySelector('[data-c=all]');
  st.textContent = bbMsg || (!kn ? '블랙박스를 한 번만 연결하면, 위험했던 순간의 앞뒤 15초를 알아서 가져와요.' : n ? '아직 못 가져온 영상이 ' + n + '개 있어요 (' + [...new Set(left.map(e => mdTxt(dayKey(e.t))))].join(', ') + '). ' + (S.rec ? '기록을 끝내면 알아서 가져와요.' : '시동이 켜져 있을 때 눌러 주세요.') : CLIPS.length ? '위험했던 순간이 생기면 알아서 가져와요.' : '아직 가져온 영상이 없어요. 급제동이나 급핸들 같은 순간이 생기면 알아서 가져와요.');
  get.textContent = kn ? '지금 가져오기' : '블랙박스 연결하기'; get.hidden = !!kn && (!n || S.rec); get.disabled = bbBusy;
  box.querySelector('.ckrow').hidden = !CLIPS.length; $('#clipMask').checked = clipMask();
  const few = vidAll ? CLIPS : CLIPS.slice(0, 6); all.hidden = CLIPS.length <= few.length; all.textContent = '영상 ' + CLIPS.length + '개 모두 보기';
  await paintClips(box.querySelector('.vLs'), c => few.some(f => clipId(f) === clipId(c)));
}
/* 못 가져온 영상을 지금 가져온다 (화면은 옮기지 않음). 아직 연결한 적이 없으면 연결하는 화면으로 */
async function vidGet() {
  if (!bbKnown()) { show('data', 'bb'); return; }
  const left = await bbPending();
  if (left.length && !bbBusy && !S.rec) return withBlackbox(true, left);
  if (curTab === 'inc') return;
  outOn = 'vid'; show('inc');
}
async function clipPlay(row, c) {
  const old = $('.clipV'), same = old && old.previousElementSibling === row;
  if (old) { const v = old.querySelector('video'); if (v) { v.pause(); if (v._u) URL.revokeObjectURL(v._u); } old.remove(); }
  if (same) return;
  const mask = clipMask() && c.x === 1, box = document.createElement('div');
  if (c.b > 12e7) { Android.clipAct('open', c.d, c.n, mask); return; } // 통째로 받은 큰 파일은 폰의 영상 앱으로
  box.className = 'clipV'; box.innerHTML = '<video controls playsinline controlslist="nodownload nofullscreen noremoteplayback" disablepictureinpicture></video><p><button type="button" class="lnk" data-c="open">크게 보기</button><button type="button" class="lnk" data-c="del">지우기</button></p>';
  row.after(box);
  const v = box.querySelector('video'), out = () => { if (box.isConnected) { box.remove(); Android.clipAct('open', c.d, c.n, mask); } }; // 이 화면이 못 트는 모양이면 폰의 영상 앱으로
  try { const b = await (await fetch(clipUrl(c, mask ? 'mask' : 'src'))).blob(); if (!box.isConnected) return; v.onerror = out; v.src = v._u = URL.createObjectURL(b); v.play().catch(() => { }); box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { out(); }
}
/* 저장·보내기는 앱(자바)이 뒤에서 하고 window.clipDone 으로 알려 준다 */
function clipOut(act, c) {
  const mask = clipMask();
  if (mask && c.x !== 1) { toast(c.x < 0 ? '이 영상은 얼굴과 번호판을 가리지 못했어요. 블랙박스 영상에서 ‘가리고 내보내기’를 끄면 찍힌 그대로 내보낼 수 있어요.' : '얼굴과 번호판을 가리는 중이에요. 조금 뒤에 다시 눌러 주세요.', 5000); return; }
  if (act === 'save' && clipHas(c)) { toast('이미 갤러리에 있어요. 갤러리 → 동영상 → 라이더월렛에서 볼 수 있어요.', 4000); return; }
  Android.clipAct(act, c.d, c.n, mask);
}
window.clipDone = t => {
  let r = {}; try { r = JSON.parse(t); } catch (e) { }
  if (r.act === 'save') toast(r.ok ? '갤러리에 저장했어요. 라이더월렛 앨범에 있어요.' : '갤러리에 저장하지 못했어요: ' + (r.err || ''), 4000);
  else if (!r.ok) toast(r.act === 'open' ? '이 영상을 열 앱이 없어요.' : '보내지 못했어요: ' + (r.err || ''), 4000);
  if (curTab === 'home' || curTab === 'inc') paintTab().catch(() => { });
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-c]'); if (!b) return;
  const a = b.dataset.c;
  if (a === 'get') { vidGet().catch(() => { }); return; }
  if (a === 'all') { vidAll = true; paintVid().catch(() => { }); return; }
  let row = b.closest('.clip'); if (!row) row = b.closest('.clipV').previousElementSibling;
  const c = CLIPS.find(x => x.d === row.dataset.d && x.n === row.dataset.n); if (!c) return;
  if (a === 'play') clipPlay(row, c);
  else if (a === 'open') Android.clipAct('open', c.d, c.n, clipMask() && c.x === 1);
  else if (a === 'del') { if (!await ask('이 영상을 지울까요?', '앱 안에 있는 영상만 지워요. 갤러리에 저장한 영상은 그대로 있어요.', '지우기', '취소')) return; Android.clipDelete(c.d, c.n); clipKey = ''; await paintTab(); }
  else clipOut(a, c);
});
document.addEventListener('change', e => { if (e.target.id === 'clipMask') { lsSet('clipMask', e.target.checked ? '1' : '0'); paintTab().catch(() => { }); } });
function logGo(mon) { // 달을 바꾸면 그달에서 돈이나 기록이 있는 마지막 날을 고른다
  if (mon > today().slice(0, 7)) return;
  logYear = 0; logMon = mon; closeEd(); mapClose(); vSay('');
  logSel = mon === today().slice(0, 7) ? today() : Object.keys(INC).filter(k => k.startsWith(mon) && INC[k].length).sort().pop() || mon + '-01';
  renderLog();
}
$('#logL').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const { l, k, mon, w, o } = b.dataset;
  if (o) { outOn = outOn === o ? '' : o; paintOut(true); return; }
  if (mon) logGo(mon);
  else if (w) stlGo('week', w);
  else if (l === 'stl') stlGo(logYear ? 'year' : 'month', logYear ? lastOf(logYear + '-12') : lastOf(logMon));
  else if (l === 'unit') { logUnit = UNITS[logUnit][2]; renderLog(); }
  else if (k) { closeEd(); mapClose(); vSay(''); logSel = k; renderLog(); if ($('#logSel').getBoundingClientRect().top > innerHeight * .75) $('#logSel').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  else if (l === 'prev' || l === 'next') logGo(monAdd(logMon, l === 'prev' ? -1 : 1));
  else if (l === 'year') { closeEd(); mapClose(); logYear = +logMon.slice(0, 4); renderLog(); }
  else if (l === 'mon') logGo(logMon);
  else if (l === 'yprev' || l === 'ynext') { logYear += l === 'yprev' ? -1 : 1; renderLog(); }
};
{ let x0 = 0, y0 = 0; // 달력을 옆으로 밀면 앞뒤 달
  $('#logL').addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  $('#logL').addEventListener('touchend', e => { const t = e.changedTouches[0], dx = t.clientX - x0; if (!e.target.closest('.cal') || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(t.clientY - y0) * 1.6) return; logGo(monAdd(logMon, dx < 0 ? 1 : -1)); }, { passive: true }); }

/* 지금 보는 화면을 다시 그린다. 자료가 바뀌면 refresh */
async function paintTab() {
  if (curTab === 'home') await renderNow(); else if (curTab === 'stl') await renderStl(); else if (curTab === 'inc') await renderLog(); else if (curTab === 'all') await paintSet(); else if (curTab === 'data' && dataG === 'fin') await kgEstUI();
}
async function refresh() {
  try { await loadMoney(); await paintTab(); } catch (e) { toast('화면을 그리지 못했어요: ' + e.message, 5000); }
  widgetPush(); kgCalcPer().then(() => { if (curTab === 'data') return kgEstUI(); }).catch(() => { });
}
/* 새벽 6시가 지나면 하루가 바뀐다. 앱을 켜 둔 채여도 오늘 화면이 새 날이 되게 */
{ let k0 = today(); setInterval(() => { const k = today(); if (k === k0) return; if (logSel === k0) { logSel = k; logMon = k.slice(0, 7); } if (stlK === k0) stlK = k; k0 = k; closeEd(); spotQ = null; paintHead(); refresh(); }, 30000); }

/* ---------- 설정 첫 화면 ---------- */
async function paintSet() {
  const a = myApps(), g = KG(), d = D();
  $('#appsTxt').textContent = a.join(' · ');
  $('#appChips').innerHTML = PLATS.map(p => '<button type="button" class="chip' + (a.includes(p) ? ' sel' : '') + '" aria-pressed="' + a.includes(p) + '">' + p + '</button>').join('');
  $('#finTxt').textContent = [g.km > 0 ? '하루 ' + kmS(g.km * 1000) + 'km' : '', '세금 ' + d.tax + '%', d.ins ? '보험 ' + d.ins + '%' : ''].filter(Boolean).join(' · ');
  let mv = false; try { mv = NATIVE && typeof Android.askMove === 'function' && !JSON.parse(Android.permState()).act; } catch (e) { }
  $('#moveRow').hidden = !mv;
  ovPaint();
  if (NATIVE) { const kn = bbKnown(), n = kn ? (await bbPending()).length : 0; $('#bbRowTxt').textContent = !kn ? '한 번만 연결하면 위험했던 순간 영상을 알아서 가져와요' : n ? '아직 못 가져온 영상 ' + n + '개' : '알아서 가져오는 중이에요'; }
}
$('#appChips').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const a = myApps(), p = b.textContent, n = a.includes(p) ? a.filter(x => x !== p) : [...a, p];
  if (!n.length) { toast('앱 하나는 남겨 주세요.'); return; }
  lsSet('apps', JSON.stringify(n)); paintSet();
};
$('#moveRow').onclick = () => { try { Android.askMove(); } catch (e) { } };
$('#t-all').onclick = e => { const b = e.target.closest('[data-go]'); if (b) show(b.dataset.go, b.dataset.g); };

function perRange(p) {
  const s = dayStart(today()), d = new Date(s);
  if (p === 'day') return [s, s + 864e5 - 1];
  if (p === 'week') { const w = (d.getDay() + 6) % 7, f = s - w * 864e5; return [f, f + 7 * 864e5 - 1]; }
  const f = new Date(d.getFullYear(), d.getMonth(), 1).getTime() + DAY_OFF, t = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() + DAY_OFF - 1; return [f, t];
}
// 홈 화면 위젯: 오늘 요약을 폰 안(네이티브 저장소)에만 넘긴다. 수입은 서버로 가지 않는다.
let widgetT = 0;
function widgetPush() {
  if (!NATIVE || typeof Android.widgetData !== 'function') return;
  clearTimeout(widgetT); widgetT = setTimeout(widgetPushNow, 400);
}
async function widgetPushNow() {
  try {
    const k = today(), [df, dt] = perRange('day'), [wf] = perRange('week'), d = D(), now = new Date(Date.now() - DAY_OFF);
    const [dRows, dTrips, wRows] = await Promise.all([range('income', df, dt), range('trips', df, dt), range('income', wf, wf + 7 * 864e5 - 1)]);
    const inc = dRows.filter(r => r.kind !== 'cost');
    let ms = 0, distM = 0;
    for (const t of dTrips) { if (S.rec && t.id === S.trip) continue; ms += rideMs(t); distM += t.dist || 0; }
    const week = [0, 0, 0, 0, 0, 0, 0];
    for (const r of wRows) { if (r.kind === 'cost') continue; const i = Math.round((dayStart(r.day || dayKey(r.t)) - wf) / 864e5); if (i >= 0 && i < 7) week[i] += (r.amt || 0) + (r.promo || 0); }
    const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const list = inc.slice().sort((a, b) => b.t - a.t).slice(0, 5).map(r => ({ p: r.plat, c: r.cnt || 0, a: (r.amt || 0) + (r.promo || 0) }));
    Android.widgetData(JSON.stringify({ day: k, gross: grossOf(dRows), cnt: inc.reduce((a, r) => a + (r.cnt || 0), 0), distM, ms, goalKm: KG().km || 0, goalWon: d.goal > 0 ? Math.round(d.goal / dim) : 0, week, list }));
  } catch (e) { }
}
window.nativeWidgetAct = act => {
  show('home');
  if (act === 'start') { if (!S.rec) startRec().catch(e => toast('시작 실패: ' + e.message)); }
  else if (act === 'add') { openMoney(today(), 'i:' + myApps()[0]); refresh().then(() => $('#nowMoney').scrollIntoView({ block: 'start' })); }
};
if (NATIVE) setInterval(widgetPush, 60000);
function grossOf(rows) { return rows.filter(r => r.kind !== 'cost').reduce((a, r) => a + (r.amt || 0) + (r.promo || 0), 0); }

/* ---------- 하루 km 목표 + 중간 알림 ---------- */
// 알림 계산은 GoalAlert.java 와 같은 규칙. 안드로이드 앱에서는 앱 서비스가 울리고(화면 꺼져도), 웹앱에서는 여기서 울림(화면 켜져 있을 때).
const KG = () => ({ km: num(localStorage.getItem('gKm'), 0), mode: localStorage.getItem('gStep') || 'p', voice: localStorage.getItem('gVoice') !== '0', inc: localStorage.getItem('gInc') === '1' });
const kgStepM = g => !(g.km > 0) || g.mode === '0' ? 0 : g.mode === 'p' ? g.km * 250 : Number(g.mode) * 1000;
const kmS = m => { const k = Math.round(m / 100) / 10; return Number.isInteger(k) ? String(k) : k.toFixed(1); };
const manwon = w => { w = Math.round(w / 1000) * 1000; if (w < 10000) return won(w) + '원'; const man = Math.floor(w / 10000), chun = Math.floor(w % 10000 / 1000); return man + '만' + (chun ? ' ' + chun + '천' : '') + ' 원'; };
let kgBase = 0, kgNext = 0, kgPer = { net: 0, gross: 0, km: 0 }, kgAC = null, kgPopT = null;
function kgText(r, g, perKm) {
  const G = g.km * 1000, pct = Math.round(r / G * 100); let show, say;
  if (Math.abs(r - G) < 1) { show = '오늘 목표 ' + kmS(G) + 'km 달성!'; say = '오늘 목표 ' + kmS(G) + '킬로미터 달성했어요. 수고하셨어요.'; }
  else if (r > G) { show = '목표 초과 · 오늘 ' + kmS(r) + 'km (+' + kmS(r - G) + 'km)'; say = '목표보다 ' + kmS(r - G) + '킬로미터 더 달렸어요. 오늘 ' + kmS(r) + '킬로미터.'; }
  else if (g.mode === 'p') { show = '목표의 ' + pct + '% · ' + kmS(r) + ' / ' + kmS(G) + 'km'; say = '오늘 목표의 ' + pct + '퍼센트, ' + kmS(r) + '킬로미터 달렸어요. ' + kmS(G - r) + '킬로미터 남았어요.'; }
  else { show = '오늘 ' + kmS(r) + 'km · 목표까지 ' + kmS(G - r) + 'km'; say = '오늘 ' + kmS(r) + '킬로미터 달렸어요. 목표까지 ' + kmS(G - r) + '킬로미터 남았어요.'; }
  if (perKm > 0) { const m = manwon(r / 1000 * perKm); show += ' · 약 ' + m; say += ' 지금까지 약 ' + m + ' 벌었어요.'; }
  return [show, say];
}
// 아이폰은 버튼을 누를 때 소리·음성을 한 번 깨워 둬야 나중에 울릴 수 있음
function kgUnlock() {
  if (NATIVE) return;
  try { kgAC = kgAC || new (window.AudioContext || window.webkitAudioContext)(); kgAC.resume(); } catch (e) { }
  try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch (e) { }
}
function kgBeep() {
  if (!kgAC) return; const t = kgAC.currentTime;
  [[880, 0], [880, .25], [1320, .5]].forEach(([f, d]) => { const o = kgAC.createOscillator(), v = kgAC.createGain(); o.frequency.value = f; o.connect(v); v.connect(kgAC.destination); v.gain.setValueAtTime(.0001, t + d); v.gain.exponentialRampToValueAtTime(.6, t + d + .02); v.gain.exponentialRampToValueAtTime(.0001, t + d + .2); o.start(t + d); o.stop(t + d + .22); });
}
function kgPop(show) { const e = $('#kgPop'); e.innerHTML = esc(show) + '<small>하루 km 목표 알림</small>'; e.hidden = false; clearTimeout(kgPopT); kgPopT = setTimeout(() => e.hidden = true, 8000); }
function kgFire(show, say, voice) {
  kgPop(show);
  if (NATIVE) { try { Android.goalTest(show, say, voice); } catch (e) { } return; }
  kgBeep(); try { navigator.vibrate?.([400, 200, 400, 200, 700]); } catch (e) { }
  if (voice && window.speechSynthesis) setTimeout(() => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(say); u.lang = 'ko-KR'; u.rate = 1.05; speechSynthesis.speak(u); } catch (e) { } }, 900);
}
// 기록 시작할 때·설정 바꿀 때: 오늘 앞선 기록 거리를 더하고, 이미 지난 단계는 다시 울리지 않게
async function kgArm() {
  const g = KG(), trips = await dayRange('trips', today());
  kgBase = trips.filter(t => t.id !== S.trip).reduce((a, t) => a + (t.dist || 0), 0);
  const st = kgStepM(g); kgNext = st ? (Math.floor((kgBase + S.dist) / st) + 1) * st : 0;
  if (NATIVE && Android.setGoal) { try { Android.setGoal(g.km, g.mode, kgBase / 1000, g.inc ? kgPer.net : 0, g.voice); } catch (e) { } }
  S.tot = kgBase + (S.rec ? S.dist : 0); paintRecSay();
}
function kgCheck() {
  if (NATIVE || !kgNext) return;
  const g = KG(), st = kgStepM(g), tot = kgBase + S.dist; if (!st || tot < kgNext) return;
  const r = Math.floor(tot / st) * st; kgNext = r + st;
  const [show, say] = kgText(r, g, g.inc ? kgPer.net : 0); kgFire(show, say, g.voice);
}
// 지난 30일 기록으로 1km당 얼마 벌었는지
async function kgCalcPer() {
  const to = Date.now(), from = dayStart(today()) - 29 * 864e5, d = D();
  const [rows, trips] = await Promise.all([range('income', from, to), range('trips', from, to)]);
  const gross = rows.filter(r => r.kind !== 'cost').reduce((a, r) => a + r.amt + (r.promo || 0), 0), costs = rows.filter(r => r.kind === 'cost').reduce((a, r) => a + r.amt, 0);
  const km = trips.reduce((a, t) => a + (t.dist || 0), 0) / 1000;
  const net = gross - Math.floor(gross * d.tax / 100 / 10) * 10 - Math.round(gross * d.ins / 100) - Math.round(gross * d.fee / 100) - costs;
  kgPer = km >= 5 && gross > 0 ? { net: Math.max(0, net / km), gross: gross / km, km } : { net: 0, gross: 0, km };
}
async function kgEstUI() {
  const g = KG(), d = D(); let t = '';
  if (kgPer.net > 0) {
    t = '지난 30일 기록(' + kmS(kgPer.km * 1000) + 'km)으로 보면 1km 달릴 때 실수령 약 ' + won(kgPer.net) + '원을 벌었어요.';
    if (g.km > 0) t += ' 하루 ' + kmS(g.km * 1000) + 'km면 약 ' + manwon(g.km * kgPer.net) + '이에요.';
    if (d.goal > 0) {
      const [mf, mt] = perRange('month'), mrows = await range('income', mf, mt), mg = mrows.filter(r => r.kind !== 'cost').reduce((a, r) => a + r.amt + (r.promo || 0), 0);
      const left = d.goal - mg, days = Math.round((mt + 1 - dayStart(today())) / 864e5);
      if (left > 0 && days > 0) t += ' 이번 달 목표 ' + manwon(d.goal) + '을 채우려면 남은 ' + days + '일 동안 하루 약 ' + Math.ceil(left / kgPer.gross / days) + 'km를 달리면 돼요.';
    }
  } else t = '수입을 적고 GPS 기록이 5km 넘게 쌓이면, 1km당 얼마 버는지와 목표를 채우면 얼마가 되는지 보여 드려요.';
  $('#kgEst').textContent = t;
  $('#kgNote').textContent = NATIVE ? '안드로이드 앱은 화면을 꺼도, 배달앱을 쓰는 중에도 알림·진동·목소리로 알려 줘요.' : '아이폰 웹앱은 화면이 켜져 있을 때만 소리로 알려 줄 수 있어요(아이폰은 진동 불가). 무음 스위치를 켜 두면 소리가 안 나요.';
}
$('#gKm').value = localStorage.getItem('gKm') || ''; $('#gStep').value = localStorage.getItem('gStep') || 'p'; $('#gVoice').checked = localStorage.getItem('gVoice') !== '0'; $('#gInc').checked = localStorage.getItem('gInc') === '1';
$('#gKm').onchange = $('#gStep').onchange = $('#gVoice').onchange = $('#gInc').onchange = () => {
  localStorage.setItem('gInc', $('#gInc').checked ? '1' : '0');
  localStorage.setItem('gKm', $('#gKm').value); localStorage.setItem('gStep', $('#gStep').value); localStorage.setItem('gVoice', $('#gVoice').checked ? '1' : '0');
  kgArm().catch(() => { }); refresh();
};
$('#kgTest').onclick = () => {
  kgUnlock(); const g = KG(); const gg = g.km > 0 ? g : { ...g, km: 40, mode: 'p' };
  const [show, say] = kgText(gg.km * 500, { ...gg, mode: 'p' }, g.inc ? kgPer.net : 0); kgFire(show, say, g.voice);
};
$('#kgPop').onclick = () => $('#kgPop').hidden = true;

/* ---------- 자랑용 기록 이미지 ---------- */
const FF = 'Pretendard,sans-serif';
let bragK = null, bragD = null, bragFile = null, bragB64 = '';
async function bragData(k) {
  const [pts, trips, inc, gaps] = await Promise.all([dayRange('points', k), dayRange('trips', k), dayRange('income', k), dayRange('gaps', k)]);
  if (k === today()) pts.push(...buf);
  const good = pts.filter(p => p.acc <= 35 && p.lat != null);
  let dist = 0, last = null; for (const p of good) { if (last && p.trip === last.trip) { const d = hav(last, p); if (d < 500 && !(p.spd != null && p.spd >= 0 && p.spd < 0.5)) dist += d; } last = p; }
  let ms = 0; for (const t of trips) ms += rideMs(t);
  const ins = inc.filter(x => x.kind !== 'cost');
  const typed = ins.reduce((a, b) => a + (b.cnt || 0), 0);
  const d0 = new Date(dayStart(k)), mf = new Date(d0.getFullYear(), d0.getMonth(), 1).getTime() + DAY_OFF;
  const mt = await range('trips', mf, dayStart(k) + 864e5 - 1);
  const segs = {}; for (const p of good) (segs[p.trip] ||= []).push(p);
  const tdist = trips.reduce((a, t) => a + (t.dist || 0), 0);
  return { k, stairM: NATIVE && Android.stairsM ? (+Android.stairsM(k) || 0) : 0, dist: tdist || dist, ms, vmax: analyze(pts).vmax, cnt: typed, gross: ins.reduce((a, b) => a + (b.amt || 0) + (b.promo || 0), 0), month: mt.reduce((a, t) => a + (t.dist || 0), 0), segs: Object.values(segs), mon: d0.getMonth() + 1 };
}
function pathCum(seg) {
  const c = [0];
  for (let i = 1; i < seg.length; i++) c.push(c[i - 1] + Math.min(500, hav(seg[i - 1], seg[i])));
  return c;
}
function trimEnds(seg, m) {
  if (!m) return seg;
  const c = pathCum(seg), tot = c[c.length - 1];
  return seg.filter((p, i) => c[i] >= m && tot - c[i] >= m);
}
// 기록 카드 지도. 본지도와 같은 어두운 타일 필터를 캔버스에 그리고, 출발·도착 200m는 흐리게.
const BRAG_MAP = { top: 156, bot: 708, fitTop: 170, fitBot: 680, op: 0.3 };
const TILE_FILTER = 'invert(1) hue-rotate(180deg) brightness(0.88) contrast(1.08)';
const tileMemo = new Map();
function mercPx(lat, lon, z) {
  const n = 2 ** z * 256;
  const x = (lon + 180) / 360 * n;
  const s = Math.min(0.9999, Math.max(-0.9999, Math.sin(lat * Math.PI / 180)));
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}
function framePts(segs, hide) {
  const out = [];
  for (const s of segs) {
    const core = hide ? trimEnds(s, 200) : s;
    if (core.length >= 2) out.push(...core);
    else if (s.length) out.push(s[Math.floor(s.length / 2)]);
  }
  return out.length ? out : segs.flat();
}
function fitRoute(pts) {
  const W = 1080, bw = W - 200, bh = BRAG_MAP.fitBot - BRAG_MAP.fitTop - 40;
  let z = 14, minX = 0, minY = 0, dx = 1, dy = 1;
  for (let tryZ = 16; tryZ >= 13; tryZ--) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      const [x, y] = mercPx(p.lat, p.lon, tryZ);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    z = tryZ; minX = x0; minY = y0; dx = Math.max(x1 - x0, 48); dy = Math.max(y1 - y0, 48);
    if (x1 - x0 <= bw && y1 - y0 <= bh) break;
  }
  const sc = Math.min(bw / dx, bh / dy);
  const view = {
    z, sc,
    ox: (W - dx * sc) / 2 - minX * sc,
    oy: BRAG_MAP.fitTop + 20 + (bh - dy * sc) / 2 - minY * sc
  };
  view.project = p => {
    const [x, y] = mercPx(p.lat, p.lon, view.z);
    return [view.ox + x * view.sc, view.oy + y * view.sc];
  };
  return view;
}
// 지도 중심이 출발점(또는 도착점)과 겹치지 않게 화면을 민다.
function shiftOffEnds(view, anchors) {
  const cx = 540, cy = (BRAG_MAP.fitTop + BRAG_MAP.fitBot) / 2;
  for (const p of anchors) {
    if (!p || p.lat == null) continue;
    const [x, y] = view.project(p);
    const dx = x - cx, dy = y - cy, dist = Math.hypot(dx, dy);
    if (dist >= 120) continue;
    const ux = dist > 16 ? dx / dist : 0.78, uy = dist > 16 ? dy / dist : -0.63;
    const need = 130 - dist;
    view.ox += ux * need; view.oy += uy * need;
  }
}
/* 지도 바탕: 브이월드(WMTS). 키는 저장소에 넣지 않는다. 앱을 만들 때 GitHub 비밀값 VW_KEY 로 VW_KEY_BUILTIN 을 채운다(apk.yml).
   설정에서 붙여 넣은 키(vwKey)가 있으면 그게 먼저. 키가 없거나 막히면 OpenStreetMap 으로 대신한다. */
const VW_KEY_BUILTIN = '';
const vwKey = () => (localStorage.getItem('vwKey') || VW_KEY_BUILTIN || '').trim();
const vwOk = () => !!vwKey() && sessionStorage.getItem('vwBad') !== vwKey();
const tileUrl = (z, x, y) => vwOk()
  ? 'https://api.vworld.kr/req/wmts/1.0.0/' + encodeURIComponent(vwKey()) + '/Base/' + z + '/' + y + '/' + x + '.png'
  : 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png';
function loadTile(z, x, y) {
  const key = z + '/' + x + '/' + y;
  if (tileMemo.has(key)) return tileMemo.get(key);
  const p = new Promise(res => {
    const img = new Image();
    let done = false;
    const finish = im => { if (done) return; done = true; clearTimeout(timer); if (!im) tileMemo.delete(key); res(im); };
    const timer = setTimeout(() => finish(null), 7000);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img.naturalWidth ? img : null);
    img.onerror = () => finish(null);
    img.src = tileUrl(z, x, y);
  });
  tileMemo.set(key, p);
  return p;
}
function cssHue(r, g, b) {
  const c = Math.cos(Math.PI), s = Math.sin(Math.PI);
  const m = [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072
  ];
  return [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
}
function darkenMap(og, w, h) {
  let img;
  try { img = og.getImageData(0, 0, w, h); } catch (e) { return false; }
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    let r = 255 - d[i], g = 255 - d[i + 1], b = 255 - d[i + 2];
    [r, g, b] = cssHue(r, g, b);
    d[i] = Math.max(0, Math.min(255, ((r / 255) * 0.88 - 0.5) * 1.08 * 255 + 128));
    d[i + 1] = Math.max(0, Math.min(255, ((g / 255) * 0.88 - 0.5) * 1.08 * 255 + 128));
    d[i + 2] = Math.max(0, Math.min(255, ((b / 255) * 0.88 - 0.5) * 1.08 * 255 + 128));
  }
  og.putImageData(img, 0, 0);
  return true;
}
async function paintTiles(g, view) {
  const x0 = (0 - view.ox) / view.sc, x1 = (1080 - view.ox) / view.sc;
  const y0 = (BRAG_MAP.top - view.oy) / view.sc, y1 = (BRAG_MAP.bot - view.oy) / view.sc;
  const tx0 = Math.floor(Math.min(x0, x1) / 256), tx1 = Math.floor(Math.max(x0, x1) / 256);
  const ty0 = Math.floor(Math.min(y0, y1) / 256), ty1 = Math.floor(Math.max(y0, y1) / 256);
  const n = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
  if (n < 1 || n > 24 || !Number.isFinite(n)) return false;
  const imgs = await Promise.all([].concat(...Array.from({ length: tx1 - tx0 + 1 }, (_, ix) => Array.from({ length: ty1 - ty0 + 1 }, (_, iy) => loadTile(view.z, tx0 + ix, ty0 + iy)))));
  if (imgs.some(im => !im)) return false;
  const w = 1080, h = BRAG_MAP.bot - BRAG_MAP.top;
  const off = document.createElement('canvas'); off.width = w; off.height = h;
  const og = off.getContext('2d', { willReadFrequently: true });
  let i = 0;
  for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
    const im = imgs[i++];
    og.drawImage(im, view.ox + tx * 256 * view.sc, view.oy + ty * 256 * view.sc - BRAG_MAP.top, 256 * view.sc, 256 * view.sc);
  }
  let filtered = false;
  try { og.filter = TILE_FILTER; filtered = !!(og.filter && og.filter !== 'none'); } catch (e) { filtered = false; }
  if (filtered) {
    og.clearRect(0, 0, w, h); i = 0;
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      const im = imgs[i++];
      og.drawImage(im, view.ox + tx * 256 * view.sc, view.oy + ty * 256 * view.sc - BRAG_MAP.top, 256 * view.sc, 256 * view.sc);
    }
    og.filter = 'none';
    try {
      let bright = -1;
      for (const [sx, sy] of [[0.5, 0.5], [0.33, 0.45], [0.66, 0.55], [0.5, 0.3]]) {
        const px = og.getImageData(Math.min(w - 1, sx * w | 0), Math.min(h - 1, sy * h | 0), 1, 1).data;
        if (px[3]) bright = Math.max(bright, px[0] + px[1] + px[2]);
      }
      if (bright < 0 || bright > 420) filtered = false;
    } catch (e) { return false; }
  }
  if (!filtered) {
    og.filter = 'none'; og.clearRect(0, 0, w, h); i = 0;
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      const im = imgs[i++];
      og.drawImage(im, view.ox + tx * 256 * view.sc, view.oy + ty * 256 * view.sc - BRAG_MAP.top, 256 * view.sc, 256 * view.sc);
    }
    if (!darkenMap(og, w, h)) return false;
  } else {
    try { og.getImageData(0, 0, 1, 1); } catch (e) { return false; }
  }
  g.save(); g.globalAlpha = BRAG_MAP.op; g.drawImage(off, 0, BRAG_MAP.top); g.restore();
  return true;
}
function tidyDong(raw) {
  const s = String(raw || '').replace(/\s/g, '');
  const m = s.match(/^(.+[가-힣])\d+동$/);
  if (m) return m[1] + '동';
  if (/^[가-힣]{1,6}[동읍면]$/.test(s)) return s;
  return '';
}
function readDongs() {
  try { const a = JSON.parse(localStorage.getItem('golmokDong') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function dongNear(lat, lon) {
  let best = '', bd = 220;
  for (const it of readDongs()) {
    if (!it || !it.name) continue;
    const d = hav(it, { lat, lon });
    if (d < bd) { bd = d; best = it.name; }
  }
  return best;
}
function rememberDong(lat, lon, name) {
  const a = readDongs().filter(it => hav(it, { lat, lon }) > 40);
  a.push({ lat, lon, name });
  lsSet('golmokDong', JSON.stringify(a.slice(-80)));
}
let dongChain = Promise.resolve();
function lookupDong(lat, lon) {
  const hit = dongNear(lat, lon);
  if (hit) return Promise.resolve(hit);
  const once = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=ko&addressdetails=1&lat=' + lat.toFixed(3) + '&lon=' + lon.toFixed(3); // 동 이름만 필요해서 약 100m 단위로만 보낸다
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'Accept-Language': 'ko' } });
      if (!res.ok) return '';
      const data = await res.json();
      const a = data.address || {};
      return tidyDong(a.suburb) || tidyDong(a.quarter) || tidyDong(a.village) || tidyDong(a.town) || '';
    } catch (e) { return ''; }
    finally { clearTimeout(timer); }
  };
  const run = async () => {
    await new Promise(r => setTimeout(r, 1100));
    let name = await once();
    if (!name) { await new Promise(r => setTimeout(r, 1100)); name = await once(); }
    if (name) rememberDong(lat, lon, name);
    return name || '';
  };
  const job = dongChain.then(run, run);
  dongChain = job.then(() => { }, () => { });
  return job;
}
function placeSpots(segs) {
  const pts = [];
  for (const s of segs) {
    const core = trimEnds(s, 200);
    pts.push(...(core.length >= 2 ? core : s));
  }
  if (pts.length < 2) return [];
  const picks = [];
  const take = best => { if (best && !picks.some(q => hav(q, best) < 250)) picks.push(best); };
  take(pts.reduce((a, p) => p.lat > a.lat ? p : a));
  take(pts.reduce((a, p) => p.lat < a.lat ? p : a));
  take(pts.reduce((a, p) => p.lon > a.lon ? p : a));
  take(pts.reduce((a, p) => p.lon < a.lon ? p : a));
  return picks;
}
async function routePlaces(segs) {
  const pts = placeSpots(segs).slice(0, 4);
  let budget = 4;
  const rows = await Promise.all(pts.map(p => {
    const cached = dongNear(p.lat, p.lon);
    if (cached) return { name: cached, lat: p.lat, lon: p.lon };
    if (budget-- <= 0) return { name: '', lat: p.lat, lon: p.lon };
    return lookupDong(p.lat, p.lon).then(name => ({ name, lat: p.lat, lon: p.lon }));
  }));
  const names = []; const seen = new Set();
  for (const r of rows) {
    if (!r.name || seen.has(r.name)) continue;
    seen.add(r.name); names.push(r);
  }
  return names;
}
function strokeRoute(g, segs, project, hide) {
  g.save();
  g.beginPath(); g.rect(0, BRAG_MAP.top - 8, 1080, BRAG_MAP.bot - BRAG_MAP.top + 16); g.clip();
  g.lineCap = g.lineJoin = 'round';
  const passes = [[12, 0.12], [4, 0.8]]; // 가는 선: 여러 번 지난 길은 겹쳐서 더 진하게 보인다
  for (const s of segs) {
    const cum = pathCum(s), tot = cum[cum.length - 1];
    for (const [width, base] of passes) {
      g.lineWidth = width;
      if (!hide) {
        g.strokeStyle = 'rgba(198,255,61,' + base + ')';
        g.beginPath();
        s.forEach((p, i) => { const [x, y] = project(p); i ? g.lineTo(x, y) : g.moveTo(x, y); });
        g.stroke();
        continue;
      }
      for (let i = 1; i < s.length; i++) {
        const edge = Math.min(cum[i - 1], tot - cum[i - 1], cum[i], tot - cum[i]);
        const a = Math.max(0, Math.min(1, edge / 200)) * base;
        if (a < 0.03) continue;
        g.strokeStyle = 'rgba(198,255,61,' + a.toFixed(3) + ')';
        const [x0, y0] = project(s[i - 1]), [x1, y1] = project(s[i]);
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      }
    }
  }
  g.restore();
}
function drawPlaces(g, places, project) {
  const put = [];
  g.save();
  g.font = '700 22px ' + FF; g.textAlign = 'center'; g.textBaseline = 'bottom';
  for (const p of places) {
    const [x, y0] = project(p);
    let y = y0 - 14;
    if (y < BRAG_MAP.top + 36) y = y0 + 28;
    if (y > BRAG_MAP.bot - 28 || x < 70 || x > 1010) continue;
    if (put.some(([px, py]) => Math.hypot(px - x, py - y) < 110)) continue;
    put.push([x, y]);
    g.lineWidth = 5; g.strokeStyle = 'rgba(14,15,18,.75)'; g.strokeText(p.name, x, y);
    g.fillStyle = 'rgba(244,245,247,.9)'; g.fillText(p.name, x, y);
  }
  g.restore();
}
function drawAttrib(g) {
  const txt = '© OpenStreetMap';
  g.save();
  g.font = '600 15px ' + FF; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
  g.lineWidth = 4; g.strokeStyle = 'rgba(14,15,18,.82)'; g.strokeText(txt, 1052, BRAG_MAP.bot - 14);
  g.fillStyle = '#C8CDD4'; g.fillText(txt, 1052, BRAG_MAP.bot - 14);
  g.restore();
}
async function drawBrag(d, o) {
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  g.fillStyle = '#090B13'; g.fillRect(0, 0, W, H);
  const T = (txt, x, y, size, col, w = 700, al = 'left') => { g.font = w + ' ' + size + 'px ' + FF; g.fillStyle = col; g.textAlign = al; g.fillText(txt, x, y); return g.measureText(txt).width; };
  const dt = new Date(dayStart(d.k)), wd = '일월화수목금토'[dt.getDay()];
  T((dt.getMonth() + 1) + '월 ' + dt.getDate() + '일 ' + wd + '요일', 72, 118, 44, '#F4F5F7', 700);
  const segs = o.route ? d.segs.filter(s => s && s.length > 1) : [];
  const up = segs.length ? 0 : -360;
  if (segs.length) {
    const view = fitRoute(framePts(segs, o.hide));
    shiftOffEnds(view, [segs[0][0], segs[segs.length - 1][segs[segs.length - 1].length - 1]]);
    let mapOn = false;
    if (!o.plain) { try { mapOn = await paintTiles(g, view); } catch (e) { mapOn = false; } }
    strokeRoute(g, segs, view.project, !!o.hide);
    let places = [];
    if (!o.quick) try { places = await routePlaces(segs); } catch (e) { places = []; }
    if (places.length) drawPlaces(g, places, view.project);
    if (mapOn) drawAttrib(g);
  }
  T(d.k === today() ? '오늘 달린 거리' : '이날 달린 거리', 72, 750 + up, 34, '#9AA0A8', 600);
  const km = (d.dist / 1000).toFixed(d.dist < 100000 ? 1 : 0), big = segs.length ? 200 : 280;
  const w = T(km, 64, 940 + up + (segs.length ? 0 : 50), big, '#F4F5F7', 800); T('km', 64 + w + 16, 940 + up + (segs.length ? 0 : 50), 72, '#C6FF3D', 800);
  const sti = GolmokRules.stairInfo(d.stairM, d.k);
  if (o.money && d.gross) { if (sti) T('수입 ' + won(d.gross) + '원', W - 72, 750 + up, 40, '#F4F5F7', 800, 'right'); else T('수입 ' + won(d.gross) + '원', 72, segs.length ? 1030 : 780, 52, '#F4F5F7', 800); }
  // 박스 없이 가는 선과 여백으로 나눈다 (DESIGN.md 2). 값이 없는 칸은 숨긴다.
  const stats = [];
  if (d.ms > 0) stats.push([hms(d.ms), '운행 시간']);
  if (d.cnt) stats.push([d.cnt + '건', '배달']);
  if (d.vmax) stats.push([Math.round(d.vmax) + 'km/h', '최고 속도']);
  const hr = y => { g.fillStyle = '#2A2F3C'; g.fillRect(72, y, W - 144, 2); };
  let ly = 1088;
  if (sti) {
    hr(956);
    T('계단 ' + sti.steps.toLocaleString('ko-KR') + '칸', 72, 1020, 56, '#F4F5F7', 800);
    T('오른 높이 ' + sti.rise, W - 72, 1020, 30, '#A0A8B8', 600, 'right');
    const cmpTxt = sti.cmp + (sti.name ? ' 꼭대기까지 올랐어요!' : '만큼 올랐어요!');
    let cs = 34; g.font = '800 ' + cs + 'px ' + FF; while (cs > 22 && g.measureText(cmpTxt).width > W - 144) { cs--; g.font = '800 ' + cs + 'px ' + FF; }
    T(cmpTxt, 72, 1076, cs, '#C6FF3D', 800);
    ly = 1106;
  }
  if (stats.length) {
    hr(ly);
    const cw = (W - 144) / stats.length;
    stats.forEach(([v, l], i) => {
      const x = 72 + cw * i + (i ? 28 : 0);
      if (i) { g.fillStyle = '#2A2F3C'; g.fillRect(72 + cw * i, ly + 28, 2, 112); }
      T(v, x, ly + 90, 56, '#F4F5F7', 800);
      T(l, x, ly + 130, 24, '#A0A8B8', 600);
    });
  }
  T(d.month >= 1000 ? d.mon + '월 누적 ' + (d.month / 1000).toFixed(1) + 'km' : d.mon + '월 첫 기록', 72, H - 48, 26, '#8E949C', 600);
  T('라이더월렛', W - 72, H - 48, 26, '#8E949C', 700, 'right');
  return cv;
}
let bragSeq = 0;
async function renderBrag() {
  if (!bragD) return;
  const seq = ++bragSeq;
  try { await document.fonts.load('800 64px Pretendard'); } catch (e) { }
  const opt = { route: $('#bgRoute').checked, hide: $('#bgHide').checked, money: $('#bgMoney').checked };
  if (!$('#bragImg').getAttribute('src')) { // 동 이름·지도를 받는 동안 빈 창으로 두지 않고, 받지 않아도 되는 그림을 먼저 보여 준다
    const first = await drawBrag(bragD, { ...opt, plain: true, quick: true });
    if (seq !== bragSeq) return;
    await setBrag(first, seq);
    if (seq !== bragSeq) return;
  }
  let cv = await drawBrag(bragD, opt);
  if (seq !== bragSeq) return;
  let url;
  try { url = cv.toDataURL('image/png'); }
  catch (e) {
    cv = await drawBrag(bragD, { ...opt, plain: true });
    if (seq !== bragSeq) return;
    url = cv.toDataURL('image/png');
  }
  await setBrag(cv, seq, url);
}
async function setBrag(cv, seq, url = cv.toDataURL('image/png')) {
  $('#bragWait').hidden = true; $('#bragImg').src = url; bragB64 = url.split(',')[1];
  const file = await new Promise(r => cv.toBlob(b => r(new File([b], 'golmok_' + bragK + '.png', { type: 'image/png' })), 'image/png'));
  if (seq === bragSeq) bragFile = file;
}
async function openBrag(k) {
  bragK = k; bragD = null; bragB64 = ''; bragFile = null; bragSeq++; // 앞서 만든 그림이 남아 공유되지 않게 비운다
  $('#bragImg').removeAttribute('src'); $('#bragWait').hidden = false; $('#bragSheet').classList.add('show');
  try { bragD = await bragData(k); if (!bragD.dist && !bragD.ms) toast('이날은 경로 기록이 없어요. 숫자만 넣어 만들었어요.'); await renderBrag(); } catch (e) { $('#bragWait').hidden = true; toast('이미지를 만들지 못했어요: ' + e.message); }
}
for (const id of ['bgRoute', 'bgHide', 'bgMoney']) $('#' + id).onchange = () => renderBrag();
let bragDone = false;
$('#bgClose').onclick = () => { $('#bragSheet').classList.remove('show'); if (bragDone) { bragDone = false; maybeInter(); } };
$('#bgSave').onclick = () => { if (!NATIVE || !bragB64) return; const r = Android.shareImage('golmok_' + bragK + '_' + Date.now() % 100000 + '.png', bragB64, false); if (r === 'ok') bragDone = true; toast(r === 'ok' ? '사진첩 ‘라이더월렛’ 앨범에 저장했어요.' : '저장 실패: ' + r); };
$('#bgShare').onclick = async () => {
  if (NATIVE) { if (!bragB64) return; const r = Android.shareImage('golmok_' + bragK + '_' + Date.now() % 100000 + '.png', bragB64, true); if (r !== 'ok') toast('공유 실패: ' + r); else bragDone = true; return; }
  if (!bragFile) return;
  try { if (navigator.canShare && navigator.canShare({ files: [bragFile] })) { await navigator.share({ files: [bragFile] }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  toast('위 사진을 길게 눌러 ‘사진 앱에 저장’을 고르세요.', 4000);
};

/* ---------- 정차·급감속 분석 (위치 점에서 계산) ---------- */
function analyze(pts) {
  const halts = [], decels = []; let vmax = 0, run = null, lastDec = 0;
  const end = () => { if (run && run.end - run.t >= 8000) halts.push({ t: run.t, end: run.end, sec: Math.round((run.end - run.t) / 1000), lat: run.la / run.n, lon: run.lo / run.n, trip: run.trip }); run = null; };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[i - 1];
    if (p.spd != null && p.acc <= 30 && p.spd < 42 && p.spd > vmax) vmax = p.spd; // 150km/h 넘는 값은 GPS 튐으로 보고 제외
    if (q && (p.trip !== q.trip || p.t - q.t > 20000)) end();
    if (p.spd != null && p.spd < 0.5) { if (!run) run = { t: p.t, end: p.t, la: 0, lo: 0, n: 0, trip: p.trip }; run.end = p.t; run.la += p.lat; run.lo += p.lon; run.n++; } else end();
    // 3초 안에서 속도가 초당 3m/s 이상 줄면 급감속
    for (let j = i - 1; j >= 0 && p.t - pts[j].t <= 3000; j--) {
      const o = pts[j]; if (o.trip !== p.trip || o.spd == null || p.spd == null) continue;
      const dt = (p.t - o.t) / 1000; if (dt < 0.8) continue;
      const r = (o.spd - p.spd) / dt;
      if (o.spd >= 4.2 && r >= 3 && p.t - lastDec > 5000) { decels.push({ t: p.t, lat: p.lat, lon: p.lon, from: +(o.spd * 3.6).toFixed(1), to: +(p.spd * 3.6).toFixed(1), rate: +r.toFixed(2), trip: p.trip }); lastDec = p.t; break; }
    }
  }
  end();
  return { halts, decels, vmax: +(vmax * 3.6).toFixed(1) };
}

/* ---------- 배달 방문 자동 추정 (주차 위치·입구) ---------- */
// 달리다가 멈춘 뒤 12m 이상 걸어 나간 곳만 방문. 4분 이상이면 픽업, 나머지는 배달.
/* 방문 감지 v2: 걸어 나간 방문 + 걷지 않고 오래 기다린 곳을 합쳐 픽업·배달·기어감(신호)으로 가른다. 식당 장부·입구 노트가 있으면 점수에 반영 */
const PLACE_KEY = 'placeBook';
let placeBookMem = null;
function placeLoad() { if (placeBookMem) return placeBookMem; try { placeBookMem = JSON.parse(localStorage.getItem(PLACE_KEY)) || null; } catch (e) { placeBookMem = null; } if (!placeBookMem || !placeBookMem.places) placeBookMem = { v: 1, seen: {}, places: [] }; return placeBookMem; }
function placeSave() { lsSet(PLACE_KEY, JSON.stringify(placeBookMem)); }
/* 방문 찾기는 계산만 한다(지도·내보내기에서 불러도 장부가 바뀌지 않음). 식당 장부에 적는 일은 placeLearn이 따로 한다 */
function findVisits(pts, gaps = []) {
  const V = GolmokHazard.findVisits(pts, gaps), W = GolmokHazard.findWaits(pts, V);
  return GolmokHazard.classifyStops(V, W, { places: placeLoad(), doors: doorOn() ? doorLoad() : null });
}
function placeLearn(R) {
  /* 기록 중 지금 진행 중인 정차(운행 끝으로 잡힌 것)는 식당 장부에 넣지 않는다 */
  const done = R.filter(v => !(S.rec && Date.now() - v.end < 10 * 60000));
  if (GolmokHazard.placeBook(placeLoad(), done).added) placeSave();
}
const visitKindText = v => v.kind === 'pickup' ? '식당 픽업 추정' : v.kind === 'delivery' ? '배달 추정' : v.kind === 'creep' ? '걸은 흔적 없음(신호 앞 기어감·폰 두고 간 픽업)' : '픽업인지 배달인지 모름';

/* ---------- 지도 ---------- */
let map, layer, hexLayer, meLayer, meDot = null, meRing = null, meWatchId = null, meWant = false, live = null, mapBounds = null;
const HEX_RES = 11; // H3 해상도 11 = 한 변 약 25m
const hexOn = false; // 격자(헥사) 층은 라이더 화면에서 뺐다. 저장 이름 'hexOn'은 예전 설정이라 남겨 둔다
/* 달린 곳을 25m 육각형 칸으로 센다: 점 사이가 벌어져 있으면 10m마다 채워서 지나간 칸을 빠뜨리지 않는다 */
function hexCover(pts) {
  const cells = new Map();
  if (typeof h3 === 'undefined') return cells;
  let prev = null;
  const add = (lat, lon) => { const c = h3.latLngToCell(lat, lon, HEX_RES); cells.set(c, (cells.get(c) || 0) + 1); };
  for (const p of pts) {
    if (p.acc > 35) continue;
    if (prev && prev.trip === p.trip && p.t - prev.t <= 60000) {
      const d = hav(prev, p);
      if (d > 10 && d < 500) { const n = Math.floor(d / 10); for (let i = 1; i < n; i++) { const f = i / n; add(prev.lat + (p.lat - prev.lat) * f, prev.lon + (p.lon - prev.lon) * f); } }
    }
    add(p.lat, p.lon); prev = p;
  }
  return cells;
}
function drawHex(cells) {
  hexLayer.clearLayers();
  if (!hexOn) return;
  for (const [c, n] of cells) {
    const b = h3.cellToBoundary(c);
    L.polygon(b, { color: '#C6FF3D', weight: 1, opacity: .5, fillColor: '#C6FF3D', fillOpacity: Math.min(.4, .12 + n * .01), interactive: false }).addTo(hexLayer);
  }
}
let baseLayer = null, tileFail = false, vwSeen = false; // vwSeen: 이번 실행에서 브이월드 타일이 한 번이라도 받아졌는지
/* 지도 밝기: 자동(낮엔 밝게, 해 진 뒤엔 어둡게) / 밝게 / 어둡게. 낮밤은 서울 기준 일출·일몰 계산 */
let mapTone = localStorage.getItem('mapTone') === 'light' ? 'light' : 'dark'; // 기본은 앱 배경에 맞는 어두운 지도. 밝게는 눌러서 바꿔요
function isNight(d) {
  d = d || new Date();
  const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
  const decl = 23.44 * Math.PI / 180 * Math.sin(2 * Math.PI * (284 + doy) / 365), lat = 37.5 * Math.PI / 180;
  const half = Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(decl)))) * 12 / Math.PI;
  const noon = 12 + (135 - 127) / 15, h = d.getHours() + d.getMinutes() / 60;
  return h < noon - half || h > noon + half;
}
const mapDark = () => mapTone === 'dark' || (mapTone === 'auto' && isNight());
function setBase() {
  if (!map) return;
  if (baseLayer) map.removeLayer(baseLayer);
  const vw = vwOk(), dark = mapDark();
  $('#map').classList.toggle('vwdk', vw && dark); $('#map').classList.toggle('inv', !vw && dark); // 기본 지도(OSM)는 어둡게 할 때만 색을 뒤집는다. 브이월드는 어두운 전용 지도(midnight)를 쓴다
  baseLayer = L.tileLayer(vw ? 'https://api.vworld.kr/req/wmts/1.0.0/' + encodeURIComponent(vwKey()) + '/' + (dark ? 'midnight' : 'Base') + '/{z}/{y}/{x}.png' : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: vw && dark ? 18 : 19, minZoom: vw ? 6 : 0,
    crossOrigin: 'anonymous',
    attribution: vw ? '지도 © <a href="https://www.vworld.kr">브이월드</a> (국토교통부)' : '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자'
  });
  baseLayer._dark = dark;
  let bad = 0;
  baseLayer.on('tileload', () => { if (vw) { vwSeen = true; bad = 0; } });
  baseLayer.on('tileerror', e => {
    if (vw) { // 브이월드 키가 틀렸거나 막혔을 때만(한 번도 못 받았을 때) 이번 실행 동안 OpenStreetMap 으로 바꾼다. 잠깐 끊긴 건 그냥 둔다
      if (e && e.tile && e.coords && !e.tile._fb) { // 이 타일만 기본 지도로 채운다 (바탕이 비는 것 방지)
        e.tile._fb = 1; if (dark) e.tile.style.filter = TILE_FILTER;
        e.tile.removeAttribute('crossorigin'); e.tile.src = 'https://tile.openstreetmap.org/' + e.coords.z + '/' + e.coords.x + '/' + e.coords.y + '.png';
      }
      if (vwSeen) return;
      if (++bad >= 6) { sessionStorage.setItem('vwBad', vwKey()); toast('브이월드 지도를 못 불러와 기본 지도로 바꿨어요.', 5000); setBase(); }
      return;
    }
    if (tileFail) return; tileFail = true; toast('지도를 불러오지 못했어요. 인터넷을 확인해 주세요.', 5000);
  });
  baseLayer.addTo(map); baseLayer.bringToBack();
}
const TONE_LABEL = { light: '밝게', dark: '어둡게' };
function toneBtn() { const b = $('#toneBtn'); if (!b) return; b.dataset.tone = mapTone; $('#toneTxt').textContent = TONE_LABEL[mapTone]; b.setAttribute('aria-label', '지도 밝기: ' + TONE_LABEL[mapTone] + ' (누르면 바뀜)'); }
$('#toneBtn').onclick = () => { mapTone = mapTone === 'dark' ? 'light' : 'dark'; lsSet('mapTone', mapTone); toneBtn(); setBase(); };
toneBtn();
setInterval(() => { if (baseLayer && mapTone === 'auto' && baseLayer._dark !== mapDark()) setBase(); }, 300000);
function ensureMap() {
  if (map) return;
  map = L.map('map', { zoomControl: false, attributionControl: false }).setView([37.5663, 126.9019], 14); // 마포구청 근처
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.attribution({ prefix: false, position: 'bottomleft' }).addTo(map); // 지도 출처는 맨 아래 왼쪽
  setBase();
  hexLayer = L.layerGroup().addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('zoomend', () => { if (layer && doorLayer) drawDoors(layer, []); doorPullView(); });
  map.on('moveend', () => doorPullView());
  meLayer = L.layerGroup().addTo(map);
}
/* 큰 지도는 하나뿐이고, 누른 자리(하루 카드나 입구 노트 아래)로 옮겨 와 펼쳐진다. 지도 화면을 따로 두지 않는다 */
let mapDay = '', mapHost = null;
function mapOpen(host, k) {
  mapDay = k; mapHost = host; const d = host.closest('.day'); if (d) d.classList.add('big');
  host.append($('#mapBox'));
  renderMap().catch(e => toast('지도를 열지 못했어요: ' + e.message, 5000));
  if (k === today()) { meStart(); if (S.fix && Date.now() - S.fix.t < 120000) meSet(S.fix); }
  setTimeout(() => { navSync(); if (mapHost === host) host.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 0);
}
function mapClose() {
  if (!mapHost) return;
  const d = mapHost.closest('.day'); if (d) d.classList.remove('big');
  $('#src').append($('#mapBox')); mapHost = null; live = null; meStop(); setTimeout(navSync, 0);
}
$('#mapSm').onclick = mapClose;
addEventListener('resize', () => { if (mapHost && map) setTimeout(() => map.invalidateSize(), 60); }); // 접고 펴거나 화면을 나눠도 지도가 칸에 맞게
async function renderMap() {
  ensureMap(); setTimeout(() => map.invalidateSize(), 50);
  const k = mapDay;
  if (ptsDay.k !== k) $('#mapSum').textContent = '기록을 불러오는 중이에요…';
  const [pts, bumps, stops, gaps, trips] = await Promise.all([dayPoints(k), dayRange('bumps', k), dayRange('stops', k), dayRange('gaps', k), dayRange('trips', k)]);
  if (k !== mapDay) return;
  if (k === today()) pts.push(...buf);
  layer.clearLayers(); const ll = [];
  let seg = [], prev = null;
  const push = () => {
    if (seg.length < 2) return;
    L.polyline(seg, { color: '#10180a', weight: 6, opacity: .4, lineCap: 'round', lineJoin: 'round' }).addTo(layer); // 밝은 지도에서도 길이 보이게 어두운 테두리
    L.polyline(seg, { color: '#C6FF3D', weight: 9, opacity: .16, lineCap: 'round', lineJoin: 'round' }).addTo(layer);
    L.polyline(seg, { color: '#C6FF3D', weight: 3, opacity: .85, lineCap: 'round', lineJoin: 'round' }).addTo(layer);
  };
  for (const p of pts) {
    if (p.acc > 50) continue;
    const here = [p.lat, p.lon]; ll.push(here);
    if (prev && (p.trip !== prev.trip || p.t - prev.t > 60000)) { push(); seg = []; }
    const l = seg[seg.length - 1]; prev = p;
    if (l && Math.abs(l[0] - p.lat) < 2.5e-5 && Math.abs(l[1] - p.lon) < 3e-5) continue; // 3m 도 안 움직인 점은 선에 더하지 않는다 (서 있는 동안 쌓인 점)
    seg.push(here);
  }
  push();
  live = k === today() ? { addPoint(p) { if (p.acc <= 50) L.circleMarker([p.lat, p.lon], { radius: 4, color: '#C6FF3D', weight: 6, fillColor: '#C6FF3D', fillOpacity: .95, opacity: .35 }).addTo(layer); } } : null;
  for (const b of bumps) if (b.lat != null) { ll.push([b.lat, b.lon]); L.circleMarker([b.lat, b.lon], { radius: hzKind(b) === 'crash' ? 13 : 7, color: '#fff', weight: 2, fillColor: hzColor(hzKind(b)), fillOpacity: 1 }).bindPopup(esc(hzText(b))).addTo(layer); }
  for (const s of stops) if (s.lat != null) {
    ll.push([s.lat, s.lon]);
    const m = L.circleMarker([s.lat, s.lon], { radius: 10, color: '#fff', weight: 3, fillColor: '#C6FF3D', fillOpacity: 1 }).addTo(layer);
    m.bindPopup(() => { const d = document.createElement('div'); d.innerHTML = '<b>' + tstr(s.t) + '</b> ' + esc(s.tags.join(', ')) + (s.memo ? '<br>' + esc(s.memo) : ''); if (s.photo) { const i = document.createElement('img'); i.className = 'popimg'; i.src = URL.createObjectURL(s.photo); d.appendChild(i); } return d; });
  }
  const A = analyze(pts);
  for (const h of A.halts) L.circleMarker([h.lat, h.lon], { radius: 6 + Math.min(8, h.sec / 15), color: '#fff', weight: 2, fillColor: '#7b2cbf', fillOpacity: .85 }).bindPopup('정차 ' + h.sec + '초 · ' + tstr(h.t) + '~' + tstr(h.end)).addTo(layer);
  for (const d of A.decels) L.circleMarker([d.lat, d.lon], { radius: 7, color: '#111', weight: 3, fillColor: '#fff', fillOpacity: 1 }).bindPopup('급감속 ' + d.from + '→' + d.to + 'km/h · ' + tstr(d.t)).addTo(layer);
  const V = findVisits(pts, gaps);
  for (const v of V) {
    ll.push([v.plat, v.plon]);
    if (v.kind === 'creep') continue;
    const pop = visitKindText(v) + ' · ' + tstr(v.t) + ' (' + Math.round(v.sec / 6) / 10 + '분)<br>근거: ' + esc(v.why) + (v.kwhy ? ' · ' + esc(v.kwhy) : '') + ' · 확실도 ' + v.conf;
    if (v.walk) { L.polyline([[v.plat, v.plon], [v.elat, v.elon]], { color: '#C6FF3D', weight: 2, opacity: .75, dashArray: '2 7' }).addTo(layer); L.marker([v.elat, v.elon], { icon: L.divIcon({ className: 'vIco', html: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#C6FF3D" d="M7 3h8a2 2 0 0 1 2 2v16H7V3zm6.2 9.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z"/></svg>', iconSize: [22, 22] }) }).bindPopup('입구 추정<br>' + pop).addTo(layer); }
    L.marker([v.plat, v.plon], { icon: L.divIcon({ className: 'vIco vP', html: 'P', iconSize: [24, 24] }) }).bindPopup('오토바이 세운 곳 추정<br>' + pop).addTo(layer);
  }
  doorFeed(V);
  { const lg = [], dt = (c, x = '') => '<i class="dot" style="background:' + c + ';' + x + '"></i>'; if (pts.length) lg.push('<span><i class="dot route"></i>경로</span>');
    const nb = { bump: 0, brake: 0, swerve: 0, crash: 0 }; for (const b of bumps) if (b.lat != null && nb[hzKind(b)] != null) nb[hzKind(b)]++;
    if (nb.bump) lg.push('<span>' + dt(hzColor('bump')) + '충격(턱)</span>'); if (nb.brake) lg.push('<span>' + dt(hzColor('brake')) + '급제동</span>'); if (nb.swerve) lg.push('<span>' + dt(hzColor('swerve')) + '급핸들</span>'); if (nb.crash) lg.push('<span>' + dt(hzColor('crash')) + '사고 의심</span>');
    if (stops.some(x => x.lat != null)) lg.push('<span>' + dt('#C6FF3D') + '도착 기록</span>'); if (A.halts.length) lg.push('<span>' + dt('#7b2cbf') + '정차</span>'); if (A.decels.length) lg.push('<span>' + dt('#fff') + '급감속</span>');
    if (V.some(v => v.kind !== 'creep')) lg.push('<span><b class="pMark">P</b>세운 곳(자동)</span>'); if (V.some(v => v.kind !== 'creep' && v.walk)) lg.push('<span>' + dt('#C6FF3D') + '입구 추정(자동)</span>');
    $('#mapLegend').innerHTML = lg.join(''); }
  const fl = []; const nDoor = drawDoors(layer, fl);
  mapBounds = ll.length ? L.latLngBounds(ll) : null;
  if (fl.length) { map.fitBounds(L.latLngBounds(fl), { padding: [60, 60], maxZoom: 19 }); doorFocus = null; }
  else if (mapBounds) map.fitBounds(mapBounds, { padding: [30, 30], maxZoom: 17 }); else if (S.fix) map.setView([S.fix.lat, S.fix.lon], 16);
  const gm = gaps.reduce((a, g) => a + g.min, 0);

  const nBump = bumps.filter(b => hzKind(b) === 'bump').length, nBrake = bumps.filter(b => hzKind(b) === 'brake').length, nSw = bumps.filter(b => hzKind(b) === 'swerve').length, nCr = bumps.filter(b => hzKind(b) === 'crash').length;
  // 거리는 바로 아래 카드에 있다. 한 번도 없었던 것은 적지 않는다
  const tMs = trips.reduce((x, t) => x + rideMs(t), 0), tM = trips.reduce((x, t) => x + (S.rec && t.id === S.trip ? S.dist : t.dist || 0), 0), tEnd = trips.map(t => t.end || Date.now());
  $('#mapSum').textContent = pts.length ? [
    ...(trips.length ? [tstr(trips[0].t) + '~' + tstr(Math.max(...tEnd)) + (trips.length > 1 ? ' (' + trips.length + '번)' : '')] : []),
    ...[['평균', tMs > 6e4 && tM > 50 ? Math.round(tM / 1000 / (tMs / 36e5)) : 0, 'km/h'], ['최고', A.vmax, 'km/h'], ['정차', A.halts.length, '번(' + Math.round(A.halts.reduce((a, h) => a + h.sec, 0) / 60) + '분)'], ['급감속', A.decels.length, '번'], ['충격', nBump, '번'], ['급제동', nBrake, '번'], ['급핸들', nSw, '번'], ['사고 의심', nCr, '번'], ['배달 방문 추정', V.length, '곳'], ['도착 기록', stops.length, '곳']].filter(x => x[1]).map(x => x[0] + ' ' + x[1] + x[2]),
    ...(gm ? ['빠진 시간 약 ' + Math.round(gm) + '분'] : [])].join(' · ') : '이 날은 경로 기록이 없어요.';
  if (nDoor) $('#mapSum').textContent += ' · 입구 노트 ' + nDoor + '곳(전체 날짜)';
  $('#stopList').innerHTML = stops.length ? stops.map(s => '<li>' + (s.photo ? '<img class="thumb" data-sid="' + s.id + '" alt="">' : '<span class="thumb"></span>') + '<div><b>' + tstr(s.t) + '</b> ' + esc(s.tags.join(', ')) + (s.memo ? '<br><span class="mut">' + esc(s.memo) + '</span>' : '') + '</div><button class="x" data-sdel="' + s.id + '">지우기</button></li>').join('') : '';
  for (const s of stops) if (s.photo) { const i = $('[data-sid="' + s.id + '"]'); if (i) i.src = URL.createObjectURL(s.photo); }
}
/* ---------- 내 위치: 파란 점 + 오차 원 (기록 중이 아니어도 오늘 지도를 펼쳐 둔 동안 켜진다) ---------- */
function meSet(f) {
  if (!map || !meLayer || !f) return;
  const ll = [f.lat, f.lon];
  if (!meDot) {
    meRing = L.circle(ll, { radius: f.acc || 20, color: '#C6FF3D', weight: 1, opacity: .6, fillColor: '#C6FF3D', fillOpacity: .12, interactive: false }).addTo(meLayer);
    meDot = L.marker(ll, { icon: L.divIcon({ className: 'meIco', html: '<i></i>', iconSize: [22, 22] }), zIndexOffset: 2000, interactive: false, keyboard: false }).addTo(meLayer);
  } else { meDot.setLatLng(ll); meRing.setLatLng(ll); meRing.setRadius(f.acc || 20); }
  if (meWant) { meWant = false; map.setView(ll, Math.max(map.getZoom(), 17)); }
}
function meStart() {
  if (meWatchId != null || S.watch != null || S.rec || !navigator.geolocation) return;
  meWatchId = navigator.geolocation.watchPosition(p => { const c = p.coords; meSet({ lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy), t: p.timestamp || Date.now() }); S.fix = { lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy), t: p.timestamp || Date.now() }; },
    e => { if (e.code === 1) toast('위치 허용이 필요해요. 폰 설정에서 위치를 허용해 주세요.', 5000); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function meStop() { if (meWatchId != null) { navigator.geolocation.clearWatch(meWatchId); meWatchId = null; } }
$('#meBtn').onclick = () => {
  ensureMap(); meStart();
  if (S.fix && Date.now() - S.fix.t < 120000) { meSet(S.fix); map.setView([S.fix.lat, S.fix.lon], Math.max(map.getZoom(), 17)); }
  else { meWant = true; toast('내 위치를 찾는 중이에요…', 3000); }
};
let lastHex = new Map();
$('#doorBtn').onclick = () => { localStorage.setItem('doorMap', doorMapOn() ? '0' : '1'); if (layer) drawDoors(layer, []); toast(doorMapOn() ? '문 입구 표시를 켰어요.' : '문 입구 표시를 껐어요.'); };
$('#mapFit').onclick = () => { if (mapBounds) map.fitBounds(mapBounds, { padding: [30, 30] }); };
$('#stopList').onclick = async e => { const b = e.target.closest('[data-sdel]'); if (!b) return; if (await ask('이 도착 기록을 지울까요?', '사진과 메모가 지워져요.')) { await del('stops', Number(b.dataset.sdel)); renderMap(); } };

/* ---------- 입구 노트: 한 번 헤맨 집은 두 번 헤매지 않게 (휴대폰 안에만 저장) ---------- */
const DOOR_KEY = 'doorBook';
let doorBookMem = null, doorUpd = 0, doorFocus = null;
const doorOn = () => localStorage.getItem('doorOff') !== '1';
const doorVoice = () => localStorage.getItem('doorVoice') !== '0';
function doorLoad() { if (doorBookMem) return doorBookMem; try { doorBookMem = JSON.parse(localStorage.getItem(DOOR_KEY)) || null; } catch (e) { doorBookMem = null; } if (!doorBookMem || !doorBookMem.doors) doorBookMem = { v: 1, seen: {}, doors: [] }; return doorBookMem; }
/* 입구 노트 저장소 자리: 지금은 이 폰 안에만. 서버가 생기면 doorStore.push/pull 만 채우면 된다 (공유용 한 줄은 GolmokHazard.doorShare) */
let doorOthers = [], doorPullKey = '', doorPushOff = 0, doorPullOff = 0;
const doorStore = {
  shared: () => doorLoad().doors.map(GolmokHazard.doorShare).filter(Boolean),
  // 내 입구 노트(위치·방향·걸은 m·헤맴·횟수·달 — 비밀번호 칸 없음)를 서버에 통째로 바꿔 넣는다. 내용이 그대로면 보내지 않는다
  push: async () => {
    if (!srvOn() || Date.now() < doorPushOff) return false;
    const doors = doorStore.shared(), sig = JSON.stringify(doors);
    if (sig === localStorage.getItem('doorSig')) return true;
    try {
      const r = await fetch(SRV + '/v1/doors/' + devId(), { method: 'PUT', headers: { Authorization: 'Bearer ' + srvKey(), 'Content-Type': 'application/json' }, body: JSON.stringify({ doors }) });
      if (!r.ok) { doorPushOff = Date.now() + 3600000; return false; } // 아직 등록 전(첫 기록 조각이 가기 전)이면 한 시간 뒤 다시
      lsSet('doorSig', sig); return true;
    } catch (e) { doorPushOff = Date.now() + 600000; return false; }
  },
  // 지도 화면 안의 '다른 라이더' 입구 노트 (서버가 가까운 것끼리 합쳐 줌)
  pull: async (s, w, n, e) => {
    if (!srvOn() || Date.now() < doorPullOff) return [];
    try {
      const r = await fetch(SRV + '/v1/doors/' + devId() + '?bbox=' + [s, w, n, e].map(x => x.toFixed(4)).join(','), { headers: { Authorization: 'Bearer ' + srvKey() } });
      if (!r.ok) { doorPullOff = Date.now() + 1800000; return []; }
      return ((await r.json()).doors || []).filter(d => typeof d.lat === 'number' && typeof d.lon === 'number');
    } catch (e) { doorPullOff = Date.now() + 300000; return []; }
  }
};
async function doorPullView() {
  if (!map || !doorMapOn() || !srvOn() || map.getZoom() < 16) { if (doorOthers.length && map && map.getZoom() < 16) { doorOthers = []; doorPullKey = ''; if (layer) drawDoors(layer, []); } return; }
  const c = map.getCenter(), key = c.lat.toFixed(2) + ',' + c.lng.toFixed(2);
  if (key === doorPullKey) return;
  doorPullKey = key;
  const la = Math.round(c.lat * 100) / 100, lo = Math.round(c.lng * 100) / 100; // 0.02도 칸(약 2km)
  doorOthers = await doorStore.pull(la - 0.02, lo - 0.02, la + 0.02, lo + 0.02);
  if (layer) drawDoors(layer, []);
}
function doorSave() { lsSet(DOOR_KEY, JSON.stringify(doorBookMem)); }
/* 끝난 방문만 넣는다. 기록 중이면 지금 진행 중인 방문(운행 끝으로 잡힌 것)은 빼고 */
function doorFeed(V) {
  if (!doorOn()) return 0;
  const ok = V.filter(v => !(S.rec && /운행 끝/.test(v.why || '') && Date.now() - v.end < 10 * 60000));
  const b = GolmokHazard.doorBook(doorLoad(), ok);
  if (b.added) doorSave();
  return b.added;
}
async function doorScanRecent(ms) {
  if (!doorOn()) return;
  const now = Date.now();
  const [pts, gaps] = await Promise.all([range('points', now - ms, now), range('gaps', now - ms, now)]);
  pts.push(...buf.filter(p => p.t >= now - ms));
  pts.sort((a, b) => a.t - b.t);
  const V = findVisits(pts, gaps); placeLearn(V); doorFeed(V);
}
/* 처음 한 번: 지난 60일 기록에서 입구 노트를 채운다 */
async function doorBackfill() {
  if (!doorOn() || localStorage.getItem('doorFill1')) return;
  for (let i = 60; i >= 0; i--) {
    const k = dayKey(Date.now() - i * 864e5);
    try { const [pts, gaps] = await Promise.all([dayRange('points', k), dayRange('gaps', k)]); if (pts.length) { const V = findVisits(pts, gaps); placeLearn(V); doorFeed(V); } } catch (e) { }
  }
  localStorage.setItem('doorFill1', '1');
  paintDoorCard();
}
function doorText(d, here) {
  const dist = Math.round(GolmokHazard.hav({ lat: d.plat, lon: d.plon }, d));
  const dir = GolmokHazard.bearingWord({ lat: d.plat, lon: d.plon }, d);
  const walk = d.path && d.path.length > 1 ? Math.round(d.path.reduce((a, q, i) => i ? a + GolmokHazard.hav({ lat: d.path[i - 1][0], lon: d.path[i - 1][1] }, { lat: q[0], lon: q[1] }) : 0, 0)) : dist;
  const onlyLost = d.ratio >= 2.2; // 아직 헤맨 길밖에 없다: 돈 길이 아니라 문 방향만 알려 준다
  const turns = !onlyLost && walk > dist * 1.4 && walk - dist > 15;
  const title = (d.lost ? '찾기 어려운 집 · ' : '') + d.n + '번 와 본 곳이에요';
  const body = onlyLost
    ? '문은 오토바이 세운 곳에서 ' + dir + ' 약 ' + dist + 'm예요. 지난번엔 ' + walk + 'm를 돌아서 찾았어요. 지도에서 걸어간 길을 확인하세요.'
    : '지난번엔 오토바이를 세우고 ' + dir + '으로 ' + (turns ? '돌아서 약 ' + walk + 'm' : '약 ' + dist + 'm') + ' 걸어갔어요.' + (d.lost ? ' 처음엔 ' + d.lost + '번 헤맸어요.' : '');
  const say = (d.lost ? '찾기 어려운 집이에요. ' : '와 본 곳이에요. ') + '문은 ' + dir + ' 약 ' + dist + '미터' + (turns ? ', 돌아서 ' + walk + '미터' : '') + '.';
  return { title, body, say };
}
const doorGate = {};
function doorCheck(pt) {
  if (!S.rec || !doorOn() || !pt) return;
  const d = GolmokHazard.doorAlert(doorGate, doorLoad(), pt, { now: Date.now(), batchNewest: drainNewest });
  if (!d) return;
  const tx = doorText(d);
  const e = $('#doorHint'); if (!e) return;
  e.hidden = false; e.classList.toggle('lost', !!d.lost);
  e.innerHTML = '<b>' + esc(tx.title) + '</b><p>' + esc(tx.body) + '</p><button type="button" class="doorGo" data-door="' + d.id + '">' + IC('map') + '지도에서 걸어간 길 보기</button>';
  clearTimeout(e._t); e._t = setTimeout(() => { e.hidden = true; }, 120000);
  if (NATIVE) { try { Android.goalTest(tx.title, tx.say, doorVoice()); } catch (err) { } }
  else if (doorVoice() && 'speechSynthesis' in window) { try { const u = new SpeechSynthesisUtterance(tx.say); u.lang = 'ko-KR'; speechSynthesis.speak(u); } catch (err) { } }
}
/* 지도 위 문 입구 표시. 크게 볼 때(줌 17 이상)는 집마다 문 모양, 멀리 볼 때는 가까운 집끼리 묶어 횟수를 보여 준다. 오른쪽 버튼으로 켜고 끈다 */
let doorLayer = null, doorLL = [];
const doorMapOn = () => doorOn() && localStorage.getItem('doorMap') !== '0';
const DOOR_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="#i-door"/></svg>';
function paintDoorBtn() { const b = $('#doorBtn'); if (!b) return; const on = doorMapOn(); b.classList.toggle('off', !on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.setAttribute('aria-label', '문 입구 표시 ' + (on ? '끄기' : '켜기')); }
function drawDoors(layer, ll) {
  if (doorLayer) { try { doorLayer.clearLayers(); } catch (e) { } }
  doorLayer = L.layerGroup().addTo(layer);
  paintDoorBtn();
  if (!doorMapOn()) return 0;
  const b = doorLoad();
  const near = map && map.getZoom() >= 17;
  const groups = [];
  for (const d of b.doors) {
    const g = near ? null : groups.find(g => Math.abs(g.lat - d.lat) < 0.0014 && Math.abs(g.lon - d.lon) < 0.0017);
    if (g) { g.list.push(d); g.lat = g.list.reduce((s, x) => s + x.lat, 0) / g.list.length; g.lon = g.list.reduce((s, x) => s + x.lon, 0) / g.list.length; } else groups.push({ lat: d.lat, lon: d.lon, list: [d] });
  }
  for (const g of groups) {
    const d = g.list[0], one = g.list.length === 1, tot = g.list.reduce((s, x) => s + (x.n || 1), 0), lostAny = g.list.some(x => x.lost);
    if (one && d.path && d.path.length > 1 && near) L.polyline(d.path, { color: lostAny ? '#FF8A3D' : '#3DD9FF', weight: 3, opacity: .9, dashArray: '1 6', lineCap: 'round' }).addTo(doorLayer);
    let pop;
    if (one) { const dist = Math.round(GolmokHazard.hav({ lat: d.plat, lon: d.plon }, d)), dir = GolmokHazard.bearingWord({ lat: d.plat, lon: d.plon }, d); pop = '<b>문 입구</b><br>' + (d.lost ? '헤맨 시간 약 ' + Math.max(1, Math.round(d.sec / 60)) + '분' : '헤매지 않았어요') + ' · ' + d.n + '번 와 봄<br><span class="mut">세운 곳에서 ' + dir + ' 약 ' + dist + 'm</span>'; }
    else pop = '<b>가까운 집 ' + g.list.length + '곳</b><br>모두 ' + tot + '번 와 본 곳이에요.<br><span class="mut">지도를 키우면 집마다 문 모양으로 나뉘어 보여요 (자료는 그대로)</span>';
    const html = one ? DOOR_SVG : DOOR_SVG + '<em>' + (tot > 99 ? '99+' : tot) + '</em>';
    L.marker([g.lat, g.lon], { icon: L.divIcon({ className: 'dIco' + (lostAny ? ' lost' : '') + (one ? '' : ' grp'), html, iconSize: [30, 30] }) }).bindPopup(pop).addTo(doorLayer);
    if (g.list.some(x => doorFocus === x.id)) { const f = g.list.find(x => doorFocus === x.id); if (f.plat != null) ll.push([f.plat, f.plon]); ll.push([g.lat, g.lon]); }
  }
  if (near || (map && map.getZoom() >= 16)) {
    for (const d of doorOthers) {
      const pop = '<b>다른 라이더가 알려 준 입구</b><br>' + (d.riders > 1 ? d.riders + '명이 ' : '') + d.n + '번 다녀간 곳' + (d.lost ? ' · 헤매기 쉬워요' + (d.lostMin ? ' (약 ' + d.lostMin + '분)' : '') : '') + (d.walkM != null && d.dir ? '<br><span class="mut">세운 곳에서 ' + esc(d.dir) + ' 약 ' + Math.round(d.walkM) + 'm</span>' : '') + (d.month ? '<br><span class="mut">' + esc(d.month) + '</span>' : '');
      L.marker([d.lat, d.lon], { icon: L.divIcon({ className: 'dIco oth', html: DOOR_SVG, iconSize: [30, 30] }) }).bindPopup(pop).addTo(doorLayer);
    }
  }
  return b.doors.length;
}
function paintDoorCard() {
  const e = $('#doorSum'); if (!e) return;
  const b = doorLoad(), n = b.doors.length, lost = b.doors.filter(d => d.lost).length, rep = b.doors.filter(d => d.n > 1).length;
  e.textContent = !doorOn() ? '꺼져 있어요. 새로 모으지 않아요.' : n ? '모은 집 ' + n + '곳 · 두 번 이상 간 집 ' + rep + '곳 · 헤맨 집 ' + lost + '곳' : '아직 모은 집이 없어요. 기록을 켜고 배달하면 저절로 쌓여요.';
  $('#doorOnSel').value = doorOn() ? '1' : '0';
  $('#doorVoiceSel').value = doorVoice() ? '1' : '0';
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-door]'); if (!b) return;
  doorFocus = Number(b.dataset.door); localStorage.setItem('doorMap', '1'); $('#doorHint').hidden = true;
  const h = $('#nowDay').hidden ? $('#nowMap') : $('#nowDay .dBig'); mapOpen(h, today()); h.scrollIntoView({ block: 'center', behavior: 'smooth' });
});

/* ---------- 날씨 자동 기록 (화면 없음, 기상청 공공데이터 — 인증키 필요) ----------
   수입·비용 같은 돈 정보는 절대 넣지 않는다. 날짜별 요약(wxDay)과 운행 중 표본(wxLog)만 휴대폰에 쌓고 내보내기에 별도 파일로 넣는다.
   운행 중 표본: 초단기실황(5km 격자, 1시간 단위 관측). 날짜별 요약: 종관기상관측(ASOS) 가까운 관측소 일자료(다음 날 낮부터).
   인증키는 저장소에 넣지 않는다. 앱을 만들 때 GitHub 비밀값 WX_KEY 로 WX_KEY_BUILTIN 을 채운다(apk.yml). 설정에서 붙여 넣은 키(wxKey)가 있으면 그게 먼저. */
const WX_KEY_BUILTIN = '';
const WX = { grid: {}, last: 0, trip: null, wet: false, sweepAt: 0 };
const wxJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const wxLoc = () => wxJ('wxLoc', { lat: 37.57, lon: 126.98 });
const wxKey = () => (localStorage.getItem('wxKey') || WX_KEY_BUILTIN || '').trim();
const WX_API = 'https://apis.data.go.kr/1360000/';
// 위경도 -> 기상청 5km 격자 (공식 변환식)
function wxGrid(lat, lon) {
  const D = Math.PI / 180, RE = 6371.00877 / 5, s1 = 30 * D, s2 = 60 * D, ol = 126 * D, oa = 38 * D;
  let sn = Math.tan(Math.PI * .25 + s2 * .5) / Math.tan(Math.PI * .25 + s1 * .5); sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * .25 + s1 * .5); sf = Math.pow(sf, sn) * Math.cos(s1) / sn;
  let ro = Math.tan(Math.PI * .25 + oa * .5); ro = RE * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * .25 + lat * D * .5); ra = RE * sf / Math.pow(ra, sn);
  let th = lon * D - ol; if (th > Math.PI) th -= 2 * Math.PI; if (th < -Math.PI) th += 2 * Math.PI; th *= sn;
  return { nx: Math.floor(ra * Math.sin(th) + 43 + .5), ny: Math.floor(ro - ra * Math.cos(th) + 136 + .5) };
}
// 관측소: 가장 가까운 큰 도시 관측소 (ASOS 지점번호)
const WX_STN = [[108, 37.57, 126.97], [112, 37.48, 126.62], [119, 37.27, 126.99], [101, 37.90, 127.74], [114, 37.34, 127.95], [105, 37.75, 128.89], [129, 36.78, 126.49], [131, 36.64, 127.44], [133, 36.37, 127.37], [146, 35.82, 127.15], [156, 35.17, 126.89], [165, 34.82, 126.38], [168, 34.74, 127.74], [136, 36.57, 128.71], [143, 35.88, 128.62], [138, 36.03, 129.38], [152, 35.56, 129.32], [159, 35.10, 129.03], [155, 35.17, 128.57], [184, 33.51, 126.53]];
const wxStn = (lat, lon) => WX_STN.reduce((b, s) => { const d = (s[1] - lat) ** 2 + ((s[2] - lon) * .8) ** 2; return d < b[0] ? [d, s[0]] : b; }, [1e9, 108])[1];
const wxItems = j => { const it = j && j.response && j.response.body && j.response.body.items && j.response.body.items.item; return Array.isArray(it) ? it : it ? [it] : []; };
// 초단기실황 -> 우리 표본 모양 (code 는 WMO 풍으로: 61 비, 68 진눈깨비, 71 눈, 51 이슬비, -1 강수 없음)
function wxFromNcst(items) {
  const g = {}; for (const x of items) g[x.category] = parseFloat(x.obsrValue);
  if (!('T1H' in g) && !('PTY' in g)) return null;
  const pty = g.PTY || 0, rn = g.RN1 > 0 && g.RN1 < 500 ? g.RN1 : 0;
  const snow = pty === 3 || pty === 7 ? rn : pty === 2 || pty === 6 ? rn / 2 : 0;
  const code = pty === 1 ? 61 : pty === 5 ? 51 : pty === 2 || pty === 6 ? 68 : pty === 3 || pty === 7 ? 71 : -1;
  return { temp: g.T1H ?? null, prec: pty ? rn : 0, rain: pty === 1 || pty === 5 ? rn : pty === 2 || pty === 6 ? rn / 2 : 0, snow, code, wind: g.WSD ?? null };
}
async function wxHourly(lat, lon, t) {
  const key = wxKey(); if (!key) return null;
  const gr = wxGrid(lat, lon), b = new Date(t - 45 * 60000); // 실황은 매시 40분쯤 올라온다
  const ymd = b.getFullYear() + pad(b.getMonth() + 1) + pad(b.getDate()), hh = pad(b.getHours()) + '00', ck = gr.nx + ',' + gr.ny + ',' + ymd + hh;
  if (WX.grid[ck]) return WX.grid[ck];
  const u = WX_API + 'VilageFcstInfoService_2.0/getUltraSrtNcst?serviceKey=' + encodeURIComponent(key) + '&pageNo=1&numOfRows=20&dataType=JSON&base_date=' + ymd + '&base_time=' + hh + '&nx=' + gr.nx + '&ny=' + gr.ny;
  const r = await fetch(u); if (!r.ok) throw new Error('wx ' + r.status);
  const w = wxFromNcst(wxItems(await r.json())); if (!w) throw new Error('wx empty');
  WX.grid[ck] = w; return w; // 밖으로는 5km 격자 번호만 간다
}
// 운행 중: 마른 날 15분마다, 눈·비 오는 날 2분마다 현재 위치의 날씨를 한 줄씩 남긴다 (관측은 1시간 단위라 같은 시각 값은 재사용)
function wxNote(pt) {
  if (!wxKey() || !S.rec || S.paused || !pt || pt.gps === false || typeof pt.lat !== 'number' || !(pt.acc <= 100)) return;
  if (WX.trip !== S.trip) { WX.trip = S.trip; WX.last = 0; WX.wet = false; }
  if (pt.t - WX.last < (WX.wet ? 120000 : 900000)) return;
  WX.last = pt.t;
  lsSet('wxLoc', JSON.stringify({ lat: +pt.lat.toFixed(2), lon: +pt.lon.toFixed(2) }));
  const trip = S.trip;
  wxHourly(pt.lat, pt.lon, pt.t).then(w => {
    if (!w) return;
    const wet = (w.prec || 0) > 0;
    WX.wet = wet;
    const log = wxJ('wxLog', []);
    log.push({ t: pt.t, trip, lat: +pt.lat.toFixed(5), lon: +pt.lon.toFixed(5), ...w, wet: wet ? 1 : 0 });
    lsSet('wxLog', JSON.stringify(log.slice(-4000)));
  }).catch(() => { WX.last = pt.t - (WX.wet ? 60000 : 600000); }); // 실패하면 곧 다시
}
// 정산·운행이 있는 날마다 그날 날씨를 자동으로 채운다. 어제까지만(오늘 자료는 내일 낮에 올라옴)
async function wxDayFetch(days, loc) {
  const key = wxKey(), lo = days[0].replace(/-/g, ''), hi = days[days.length - 1].replace(/-/g, '');
  const u = WX_API + 'AsosDalyInfoService/getWthrDataList?serviceKey=' + encodeURIComponent(key) + '&pageNo=1&numOfRows=100&dataType=JSON&dataCd=ASOS&dateCd=DAY&startDt=' + lo + '&endDt=' + hi + '&stnIds=' + wxStn(loc.lat, loc.lon);
  const r = await fetch(u); if (!r.ok) throw new Error('wxd ' + r.status);
  const out = {};
  for (const x of wxItems(await r.json())) {
    if (!x.tm) continue;
    const num = v => v === '' || v == null ? null : parseFloat(v);
    const rn = num(x.sumRn) || 0, sn = num(x.ddMes) || 0;
    out[x.tm] = { code: sn > 0 ? 71 : rn > 0 ? 61 : -1, tmax: num(x.maxTa), tmin: num(x.minTa), prec: rn, snow: sn, lat: +loc.lat.toFixed(2), lon: +loc.lon.toFixed(2), p: 0 };
  }
  return out;
}
async function wxSweep() {
  if (!wxKey() || Date.now() - WX.sweepAt < 600000) return; WX.sweepAt = Date.now();
  const [inc, trips] = await Promise.all([range('income'), range('trips')]);
  const have = wxJ('wxDay', {});
  const set = new Set(); for (const i of inc) if (i.day) set.add(i.day); for (const t of trips) if (t.t) set.add(dayKey(t.t));
  const need = [...set].filter(k => !have[k] && k < today()).sort();
  if (!need.length) return 0;
  let got = {}; try { got = await wxDayFetch(need, wxLoc()); } catch (e) { }
  let n = 0; for (const k of need) if (got[k]) { have[k] = got[k]; n++; }
  if (n) lsSet('wxDay', JSON.stringify(have));
  return n;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) wxSweep().catch(() => { }); });
const WX_NAME = c => c == null ? '' : c === -1 ? '강수 없음' : c === 0 ? '맑음' : c <= 3 ? '구름' : c <= 48 ? '안개' : c <= 57 ? '이슬비' : c <= 67 ? '비' : c <= 77 ? '눈' : c <= 82 ? '소나기' : c <= 86 ? '눈보라' : '뇌우';
// 내 기록용: 그날 날씨 한 줄. 하루 요약(wxDay)이 있으면 그것, 없으면 운행 중 표본(wxLog)으로 대신한다.
function wxOfDay(k) {
  const d = wxJ('wxDay', {})[k]; if (d) return d;
  const s = dayStart(k), log = wxJ('wxLog', []).filter(x => x.t >= s && x.t < s + 864e5);
  if (!log.length) return null;
  const ts = log.map(x => x.temp).filter(v => typeof v === 'number');
  const snow = log.some(x => x.code >= 68 && x.code <= 77), wet = log.some(x => x.wet);
  return { code: snow ? 71 : wet ? 61 : -1, tmax: ts.length ? Math.max(...ts) : null, tmin: ts.length ? Math.min(...ts) : null, prec: null, part: 1 };
}
const wxIcon = w => !w ? '' : w.code >= 68 && w.code <= 77 ? IC('snow') : w.code > 0 ? IC('rain') : IC('sun');
function wxLine(k) {
  const w = wxOfDay(k);
  if (!w) return '';
  const t = w.tmin != null && w.tmax != null ? (Math.round(w.tmin) === Math.round(w.tmax) ? Math.round(w.tmax) + '℃' : Math.round(w.tmin) + '~' + Math.round(w.tmax) + '℃') : '';
  const mm = w.prec > 0 ? ' ' + (Math.round(w.prec * 10) / 10) + 'mm' : '', cm = w.snow > 0 ? ' 눈 ' + w.snow + 'cm' : '';
  return wxIcon(w) + ' ' + WX_NAME(w.code) + mm + cm + (t ? ' · ' + t : '') + (w.part ? ' (운행 중 관측)' : '');
}

/* ---------- 내보내기 ---------- */
let exFile = null, exDriveMode = false, exBusy = false;
/* 안드로이드: zip을 조각(3MB)으로 넘겨 바로 파일에 쓴다. 한 번에 넘기면 큰 내보내기에서 메모리가 모자라 앱이 꺼질 수 있다.
   돌려주는 값: '저장 위치|원시 파일 수' 또는 'ERR …' */
const b64of = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
async function nativeSaveZip(name, z, drive) {
  if (!Android.fileBegin) { // 예전 앱(안전장치)
    const b64 = await z.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    if (drive) { const r = Android.shareZip(name, b64); return r === 'ok' ? '다운로드/라이더월렛/' + name + '|0' : 'ERR ' + r; }
    const w = Android.saveFile(name, b64, 'application/zip'); return w.startsWith('ERR') ? w : w + '|' + (Number(Android.copyRaw()) || 0);
  }
  const u8 = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const id = Android.fileBegin(name, 'application/zip');
  if (id.startsWith('ERR')) return id;
  const CH = 3 << 20; // 3의 배수라 조각마다 base64가 따로 끝난다
  for (let i = 0; i < u8.length; i += CH) { const r = Android.fileChunk(id, b64of(u8.subarray(i, i + CH))); if (r !== 'ok') return 'ERR ' + r; }
  return Android.fileEnd(id, !!drive);
}
/* 내보낼 범위. 지금 보고 있는 달(또는 해)과 고른 날이 그대로 단추가 된다 */
let exSel = 'mon';
function exRanges() {
  const last = m => new Date(+m.slice(0, 4), +m.slice(5), 0).getDate(), y = String(logYear || logMon.slice(0, 4));
  const span = (lbl, a, z, tag) => ({ lbl, from: dayStart(a), to: dayStart(z) + 864e5 - 1, tag });
  const all = { lbl: '전체', from: 0, to: 9e15, tag: 'all_' + today() };
  if (logYear) return { mon: span(y + '년', y + '-01-01', y + '-12-31', y), all };
  return { day: span(mdTxt(logSel), logSel, logSel, logSel), mon: span((+logMon.slice(5)) + '월', logMon + '-01', logMon + '-' + last(logMon), logMon), all };
}
const exSay = t => { const e = $('#exMsg'); e.textContent = t; e.hidden = !t; };
const makeExport = async drive => {
  if (exBusy) return;
  exBusy = true; exSay('묶는 중이에요…'); $('#exShare').hidden = true;
  try {
    await flush();
    const R = exRanges(), { from, to, tag } = R[exSel] || R.mon;
    rawFlush();
    const [trips, pts, bumps, stops, inc, gaps, raw] = await Promise.all(['trips', 'points', 'bumps', 'stops', 'income', 'gaps', 'raw'].map(s => range(s, from, to)));
    if (!trips.length && !pts.length && !stops.length && (drive || !inc.length)) { exSay(drive && inc.length ? '이 기간에는 보낼 운행 기록이 없어요. 번 돈은 폰에 저장할 때만 들어가요.' : '이 기간에는 기록이 없어요.'); return; }
    const A = analyze(pts), V = findVisits(pts, gaps);
    const z = new JSZip();
    const dRows = wxJ('wxDay', {}), wd = {};
    for (const k of Object.keys(dRows)) if (dayStart(k) >= from - 864e5 && dayStart(k) <= to) wd[k] = dRows[k];
    const files = GolmokRules.exportFiles({ labels: hzLabels(), pts, bumps, gaps, halts: A.halts, decels: A.decels, vmax: A.vmax, visits: V, doors: doorOn() ? doorLoad().doors : null, raw, trips,
      wl: wxJ('wxLog', []).filter(x => x.t >= from && x.t <= to), wd, inc, stops, drive, now: Date.now() }, { iso, hzKind, wxName: WX_NAME });
    for (const [n, c] of files) z.file(n, c);
    for (const s of stops) if (s.photo) z.file('photos/stop_' + s.id + '.jpg', s.photo);
    const name = 'golmok_' + tag + '.zip';
    if (NATIVE) {
      const r = await nativeSaveZip(name, z, drive);
      if (r.startsWith('ERR')) { exSay((drive ? '보내지 못했어요: ' : '저장하지 못했어요: ') + r.slice(4)); return; }
      const [where, nr] = r.split('|'), rawTxt = Number(nr) ? ' 흔들림 원본 ' + nr + '개도 같이 들어 있어요.' : '';
      if (drive) { localStorage.setItem('lastDrive', Date.now()); exSay('보낼 앱을 골라 주세요. 번 돈은 빼고 묶었어요.' + rawTxt); paintBkLast(); }
      else { exSay('저장했어요. 내 파일 앱 → 다운로드 → 라이더월렛 폴더에 있어요.' + rawTxt + '\n' + where.split('/').pop()); setTimeout(maybeInter, 1500); }
      return;
    }
    const blob = await z.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    exFile = new File([blob], name, { type: 'application/zip' });
    exDriveMode = !!drive;
    exSay(name + ' · ' + (blob.size / 1048576).toFixed(1) + 'MB · 위치 ' + pts.length + '개, 사진 ' + stops.filter(s => s.photo).length + '장. ' + (drive ? '번 돈은 뺐어요. ' : '') + '아래 단추를 눌러 저장하거나 보내세요.');
    $('#exShare').hidden = false;
  } catch (e) { exSay('만들지 못했어요: ' + e.message); }
  finally { exBusy = false; }
};
/* 옛 앱 기록 불러오기: 옛 라이더월렛(옛 서명 키)에서 '전체'로 내보낸 zip 을 새 앱에 넣는다.
   운행·위치·위험 순간·끊김·도착 기록(사진 포함)·수입·비용을 옮긴다. 이미 있는 것(같은 시각·같은 줄)은 건너뛰어서 두 번 불러와도 겹치지 않는다.
   입구 노트(doors.csv)도 옮긴다. 진동 원본(sensor_raw)·설정은 옮기지 않는다 (zip 파일 안에는 그대로 남아 있음). */
async function putMany(store, arr) {
  const d = await db(), CH = 4000;
  for (let i = 0; i < arr.length; i += CH) {
    await new Promise((res, rej) => { const tx = d.transaction(store, 'readwrite'), s = tx.objectStore(store); for (const o of arr.slice(i, i + CH)) s.put(o); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  }
}
/* 옛 입구 노트(doors.csv)를 새 입구 노트에 합친다. 같은 번호는 건너뛰고(두 번 불러와도 안 겹침), 25m 안 가까운 집은 합쳐요 */
function doorImport(list) {
  const bk = doorLoad(); bk.imp = bk.imp || {}; const SAME = GolmokHazard.DOOR_SAME_M, hav = GolmokHazard.hav; let add = 0, mg = 0;
  for (const d of list) {
    if (bk.imp[d.id] || bk.doors.some(x => x.id === d.id)) continue;
    bk.imp[d.id] = 1;
    let best = null, bd = 1e9;
    for (const x of bk.doors) { const m = hav({ lat: d.lat, lon: d.lon }, x); if (m < bd) { bd = m; best = x; } }
    if (!best || bd > SAME) { bk.doors.push({ id: d.id, lat: d.lat, lon: d.lon, plat: d.plat, plon: d.plon, n: d.n, lost: d.lost, first: d.first, last: d.last, sec: d.sec, path: d.path, ratio: d.ratio }); add++; continue; }
    const n = best.n, w = n + d.n, av = (a, b) => +((a * n + b * d.n) / w).toFixed(7);
    best.lat = av(best.lat, d.lat); best.lon = av(best.lon, d.lon); best.plat = av(best.plat, d.plat); best.plon = av(best.plon, d.plon);
    best.sec = Math.round((best.sec * n + d.sec * d.n) / w); best.n = w; best.lost = (best.lost || 0) + d.lost;
    best.first = Math.min(best.first, d.first); best.last = Math.max(best.last, d.last);
    if (d.path.length > 1 && (!best.path || !best.path.length || d.ratio < best.ratio)) { best.path = d.path; best.ratio = d.ratio; }
    mg++;
  }
  if (add || mg) doorSave();
  return add + mg;
}
async function importOld(file) {
  const msg = m => { $('#imMsg').textContent = m; };
  if (S.rec) return toast('기록을 끝낸 뒤에 불러와 주세요.');
  msg('파일 여는 중…');
  try {
    const z = await JSZip.loadAsync(file);
    const files = {};
    for (const n of ['trips.csv', 'points.csv', 'bumps.csv', 'gaps.csv', 'stops.csv', 'income.csv', 'doors.csv']) {
      const f = z.file(new RegExp('(^|/)' + n.replace('.', '\\.') + '$'))[0];
      if (f) files[n] = await f.async('string');
    }
    if (!files['points.csv'] && !files['income.csv']) { msg('라이더월렛에서 내보낸 zip 이 아닌 것 같아요. 들어 있는 파일: ' + Object.keys(z.files).filter(n => !z.files[n].dir).slice(0, 12).join(', ')); return; }
    const r = GolmokRules.importRows(files);
    // 점검용: 파일별 줄 수와 읽힌 수 (0이어야 할 이유가 없는데 0이면 형식이 안 맞는 것)
    const lines = n => (files[n] ? Math.max(0, files[n].split('\n').length - 2) : null);
    const diag = [['운행', 'trips.csv', r.trips.length], ['위치', 'points.csv', r.pts.length], ['수입·비용', 'income.csv', r.inc.length], ['도착', 'stops.csv', r.stops.length]].map(([k, n, got]) => k + ' ' + (files[n] == null ? '파일 없음' : lines(n) + '줄 중 ' + got + '개')).join(', ');
    const hd = n => (files[n] ? String(files[n]).replace(/^\ufeff/, '').split('\n')[0].slice(0, 90) : '');
    const diagTxt = (r.pts.length + r.inc.length + r.trips.length === 0) ? '\n\n[점검] ' + diag + '\n머리줄: ' + (hd('points.csv') || hd('income.csv')) : '';
    const noInc = !files['income.csv'];
    const ok = await ask('옛 앱 기록을 불러올까요?', '운행 ' + r.trips.length + '번, 위치 ' + r.pts.length.toLocaleString() + '개, 도착 기록 ' + r.stops.length + '개, 입구 노트 ' + r.doors.length + '곳, 수입·비용 ' + r.inc.length + '줄. 이미 있는 것은 건너뛰어요.' + (noInc ? '\n\n※ 이 zip 에는 수입·비용 파일이 없어요. (드라이브용으로 내보낸 파일은 수입이 빠져 있어요.) 수입도 옮기려면 옛 앱에서 범위 "전체"로 "파일에 저장"을 눌러 다시 내보내세요.' : '') + diagTxt, '불러오기', '취소', true);
    if (!ok) { msg(''); return; }
    msg('넣는 중…');
    await flush();
    const res = {}, errs = [];
    const step = async (name, fn) => { try { res[name] = await fn(); } catch (e) { res[name] = 0; errs.push(name + ': ' + (e && e.message || e)); } };
    // 수입·비용을 가장 먼저 (작고 가장 중요해서, 위치 기록이 크더라도 먼저 안전하게 넣는다)
    await step('수입·비용', async () => {
      const key = i => [i.day, i.kind, i.plat, i.cnt, i.amt, i.promo, i.memo].join('|');
      const haveI = new Set((await range('income')).flatMap(i => [i, ...(i.parts || []).map(p => ({ ...i, ...p }))]).map(key)); // 한 줄로 합쳐 적은 것(parts)도 이미 있는 것으로 본다
      let ni = 0;
      for (const i of r.inc) { if (haveI.has(key(i))) continue; haveI.add(key(i)); await put('income', { t: dayStart(i.day) + 12 * 36e5, ...i }); ni++; }
      return ni;
    });
    if (r.doors.length) await step('입구 노트', async () => doorImport(r.doors));
    const tSet = async s => new Set((await range(s)).map(o => o.t));
    // 운행: 같은 시각에 시작한 운행이 있으면 그것을 쓰고, 없으면 새 번호를 받는다 (새 앱 운행 번호와 겹치지 않게)
    const map = new Map();
    await step('운행', async () => {
      const have = await range('trips'), byT = new Map(have.map(o => [o.t, o.id])); let nt = 0;
      for (const tr of r.trips) {
        if (byT.has(tr.t)) { map.set(tr.old, byT.get(tr.t)); continue; }
        const { old, ...o } = tr; map.set(old, await put('trips', o)); nt++;
      }
      return nt;
    });
    const mt = v => (v == null ? null : map.has(v) ? map.get(v) : v);
    for (const [name, st, arr] of [['위치', 'points', r.pts], ['위험 순간', 'bumps', r.bumps], ['끊김', 'gaps', r.gaps]]) {
      await step(name, async () => { const seen = await tSet(st); const add = arr.filter(o => !seen.has(o.t)).map(o => ({ ...o, trip: mt(o.trip) })); await putMany(st, add); return add.length; });
    }
    await step('도착 기록', async () => {
      const seenS = await tSet('stops'); let ns = 0;
      for (const st of r.stops) {
        if (seenS.has(st.t)) continue;
        const { old, photo_file, ...o } = st; o.trip = mt(o.trip);
        if (photo_file) { const f = z.file(photo_file); if (f) o.photo = new Blob([await f.async('uint8array')], { type: 'image/jpeg' }); }
        await put('stops', o); ns++;
      }
      return ns;
    });
    // 입구 노트 파일이 없던 zip(옛 앱에서 입구 노트를 껐거나 아주 옛 버전): 불러온 위치 기록에서 다시 만든다
    if (!r.doors.length && doorOn() && r.pts.length) await step('입구 노트', async () => {
      let before = doorLoad().doors.length; const days = [...new Set(r.pts.map(p => dayKey(p.t)))].sort();
      for (const k of days) { const [pts, gaps] = await Promise.all([dayRange('points', k), dayRange('gaps', k)]); if (pts.length) { const V = findVisits(pts, gaps); placeLearn(V); doorFeed(V); } }
      return doorLoad().doors.length - before;
    });
    if (r.doors.length || res['입구 노트']) localStorage.setItem('doorFill1', '1');
    msg((errs.length ? '일부만 불러왔어요 (' + errs.join(' / ') + '). ' : '불러왔어요: ') + '수입·비용 ' + (res['수입·비용'] || 0) + '줄, 입구 노트 ' + (res['입구 노트'] || 0) + '곳, 운행 ' + (res['운행'] || 0) + ', 위치 ' + (res['위치'] || 0).toLocaleString() + ', 위험 순간 ' + (res['위험 순간'] || 0) + ', 도착 기록 ' + (res['도착 기록'] || 0) + '.' + (errs.length ? ' 다시 불러오면 빠진 것만 채워요.' : ' 화면을 새로 그려요…'));
    toast(errs.length ? '일부만 불러왔어요. 다시 불러오면 빠진 것만 채워요.' : '옛 앱 기록을 불러왔어요.', 4000);
    if (!errs.length) setTimeout(() => location.reload(), 1800);
  } catch (e) { msg('불러오지 못했어요: ' + (e.message || e) + (/memory|allocation|Array buffer/i.test(String(e)) ? ' (파일이 너무 커요. 옛 앱에서 범위 "전체"로 다시 내보내 보세요)' : '')); }
}
$('#imOld').onclick = () => { if (S.rec) return toast('기록을 끝낸 뒤에 불러와 주세요.'); $('#imFile').value = ''; $('#imFile').click(); };
$('#imFile').onchange = e => { const f = e.target.files && e.target.files[0]; if (f) importOld(f); };
$('#exMake').onclick = () => makeExport(false);
$('#exDrive').onclick = () => makeExport(true);
$('#exShare').onclick = async () => {
  if (!exFile) return;
  try { if (navigator.canShare && navigator.canShare({ files: [exFile] })) { await navigator.share({ files: [exFile], title: exFile.name }); if (exDriveMode) localStorage.setItem('lastDrive', Date.now()); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(exFile); a.download = exFile.name; document.body.appendChild(a); a.click(); a.remove();
};

/* ---------- 자동 백업 (앱) ----------
   운행이 끝날 때마다 휴대폰 '다운로드/라이더월렛' 폴더에 자료 zip 을 새 파일로 하나씩 남긴다.
   이름에 날짜·시각이 들어가 예전 파일을 덮어쓰지 않고, 앱 안의 기록은 지우지 않는다.
   첫 백업은 처음부터 전부(폰에 남은 예전 원본 포함), 그 뒤로는 지난 백업 하루 전부터 겹치게 담는다.
   이 폴더는 앱을 지워도 남는다. 서버로는 아무것도 보내지 않는다. */
let autoBkBusy = false;
const bkStamp = t => { const d = new Date(t), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '_' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()); };
function paintBkLast() {
  const e = $('#bkLast'); if (!e) return;
  const t = Number(localStorage.getItem('autoBk')) || 0;
  const ld = Number(localStorage.getItem('lastDrive')) || 0, n = Math.round((dayStart(today()) - dayStart(dayKey(ld || Date.now()))) / 864e5);
  e.textContent = (t ? '운행을 끝낼 때마다 자동으로도 저장해요. 마지막은 ' + new Date(t).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '이에요.' : '운행을 끝내면 자동으로도 저장해요.') + (ld ? ' 다른 곳에는 ' + (n ? n + '일 전에' : '오늘') + ' 보냈어요.' : '');
}
async function autoBackup(why) {
  if (!NATIVE || !Android.fileBegin || autoBkBusy || S.rec) return;
  autoBkBusy = true;
  try {
    await flush(); rawFlush();
    const now = Date.now(), last = Number(localStorage.getItem('autoBk')) || 0;
    const from = last ? last - 864e5 : 0, to = now + 6e4;
    const [trips, pts, bumps, stops, inc, gaps, raw] = await Promise.all(['trips', 'points', 'bumps', 'stops', 'income', 'gaps', 'raw'].map(s => range(s, from, to)));
    if (last && !trips.length && !pts.length && !inc.length && !stops.length) return;
    const A = analyze(pts), V = findVisits(pts, gaps);
    const z = new JSZip();
    const dRows = wxJ('wxDay', {}), wd = {};
    for (const k of Object.keys(dRows)) if (dayStart(k) >= from - 864e5) wd[k] = dRows[k];
    const files = GolmokRules.exportFiles({ labels: hzLabels(), pts, bumps, gaps, halts: A.halts, decels: A.decels, vmax: A.vmax, visits: V, doors: doorOn() ? doorLoad().doors : null, raw, trips,
      wl: wxJ('wxLog', []).filter(x => x.t >= from && x.t <= to), wd, inc, stops, drive: false, now }, { iso, hzKind, wxName: WX_NAME });
    for (const [n, c] of files) z.file(n, c);
    for (const s of stops) if (s.photo) z.file('photos/stop_' + s.id + '.jpg', s.photo);
    const name = 'rw_backup_' + (last ? '' : 'all_') + bkStamp(now) + '.zip';
    const r = await nativeSaveZip(name, z, false);
    if (r.startsWith('ERR')) { if (why === 'ride') toast('자동 백업을 못 했어요: ' + r.slice(4) + '. 내 기록 → 자료 내보내기에서 직접 저장해 주세요.', 6000); return; }
    localStorage.setItem('autoBk', String(now));
    paintBkLast();
    // 백업은 조용히 한다(창을 가려서). 마지막 시각은 내 기록의 ‘자료 내보내기’에 보인다. 실패만 알린다
  } catch (e) { if (why === 'ride') toast('자동 백업을 못 했어요: ' + e.message, 6000); }
  finally { autoBkBusy = false; }
}

async function renderStorage() {
  try { const e = await navigator.storage.estimate(); const p = navigator.storage.persisted ? await navigator.storage.persisted() : false; $('#stoMsg').textContent = '사용 중 ' + (e.usage / 1048576).toFixed(1) + 'MB' + (e.quota ? ' / 쓸 수 있는 공간 약 ' + (e.quota / 1073741824).toFixed(1) + 'GB' : '') + (p ? ' · 자동 삭제 방지 켜짐' : ' · 홈 화면에 추가해 쓰면 더 안전해요') + ' · 작은 칸(입구 노트·날씨) ' + lsKB() + 'KB / 약 5000KB'; }
  catch (e) { $('#stoMsg').textContent = '저장 공간 정보를 볼 수 없어요.'; }
}
$('#sens').value = String(sens);
$('#rawOn').checked = rawOn;
$('#rawOn').onchange = e => { rawOn = e.target.checked; localStorage.setItem('rawOn', rawOn ? '1' : '0'); };
{ const sw = $('#rawSw'), sync = () => { sw.classList.toggle('on', rawOn); sw.setAttribute('aria-checked', rawOn ? 'true' : 'false'); $('#rawOn').checked = rawOn; };
  sw.sync = sync; sync();
  sw.onclick = async () => {
    if (rawOn) { rawOn = false; localStorage.setItem('rawOn', '0'); sync(); return; }
    if (await ask('흔들림 원시값을 저장할까요?', '한 시간에 수 MB를 써요. 공간이 부족하면 끄세요.', '알겠어요', '취소', true)) { rawOn = true; localStorage.setItem('rawOn', '1'); }
    sync();
  }; }
$('#sens').onchange = e => { sens = Number(e.target.value); localStorage.setItem('sens2', sens); };
$('#mountSel').value = MOUNTS.includes(localStorage.getItem('mount')) ? localStorage.getItem('mount') : '';
$('#hzAskSel').value = localStorage.getItem('hzAsk') === '0' ? '0' : '1';
$('#hzAskSel').onchange = e => localStorage.setItem('hzAsk', e.target.value);
$('#mountSel').onchange = e => localStorage.setItem('mount', e.target.value);
$('#bikeIn').value = localStorage.getItem('bike') || '';
$('#bikeIn').onchange = e => localStorage.setItem('bike', e.target.value.trim().slice(0, 30));
/* 모든 자료 지우기: 큰 저장소(경로·사진·수입)와 작은 칸에 따로 있는 위치 자료(입구 노트·식당 장부·날씨·동 이름), 안드로이드 앱 안의 원시 파일까지. 설정은 남긴다 */
const WIPE_KEYS = ['hzLabels', 'doorBook', 'placeBook', 'wxLog', 'wxLoc', 'wxDay', 'golmokDong', 'lastDrive', 'autoBk'];
$('#wipe').onclick = async () => {
  if (S.rec) { toast('운행 기록을 끝낸 뒤에 지울 수 있어요.'); return; }
  if (!(await ask('모든 자료를 지울까요?', '경로, 사진, 수입, 입구 노트(배달한 집 위치), 식당 장부, 날씨 기록이 전부 지워지고 되돌릴 수 없어요. 목표·세율 같은 설정은 남아요. 서버에 올린 기록은 안 지워져요(‘서버에 보낸 기록 지우기’로 따로 지워요).' + (NATIVE ? ' 폰의 다운로드/라이더월렛 폴더에 있는 백업 파일도 남으니, 필요 없으면 파일 앱에서 지워 주세요.' : '') + ' 먼저 내보내기를 해 두세요.'))) return;
  buf = []; await clearAll();
  for (const k of WIPE_KEYS) localStorage.removeItem(k);
  localStorage.setItem('doorFill1', '1');
  doorBookMem = null; placeBookMem = null; WX.grid = {};
  if (NATIVE && Android.wipe) { try { Android.wipe(); } catch (e) { } }
  toast('모두 지웠어요.'); mOpen = null; for (const x in mDraft) delete mDraft[x]; ptsDay = { k: '', pts: [] }; $('#nowDay')._key = $('#logDay')._key = ''; refresh(); paintDoorCard();
};
// 비밀번호는 처음 연결에 성공하면 앱 안쪽(Android)에 기억한다. 예전에 화면 저장소에 남긴 값은 지운다.
try { localStorage.removeItem('bbPass'); } catch (e) { }
// 가상 폰 시험용 (앱이 시험 신호를 받으면 부름): '블랙박스 연결 테스트'를 누른 것과 같다
window.zipPickTestFromIntent = () => { show('data', 'me'); const b = $('#imOld'); if (!b) return ''; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2); };
window.bbTestFromIntent = () => { show('data', 'bb'); const b = $('#bbTest'); if (b && !b.disabled) b.click(); };
// 가상 폰 시험용: 목록을 읽고 첫 영상의 한 순간 앞뒤 15초를 실제로 받아 자르기까지 (기록은 건드리지 않음)
window.bbPullTestFromIntent = async () => { if ($('#bbTest')) $('#bbTest').disabled = true; try { await withBlackbox(true, [], null, true); } finally { if ($('#bbTest')) $('#bbTest').disabled = false; } };
if ($('#bbTest')) $('#bbTest').onclick = async () => {
  $('#bbTest').disabled = true;
  try { const left = await bbPending(); await withBlackbox(left.length > 0, left); } finally { $('#bbTest').disabled = false; }
};
if ($('#bbFast')) $('#bbFast').onclick = () => nudgeSkew(1);
if ($('#bbSlow')) $('#bbSlow').onclick = () => nudgeSkew(-1);

/* ---------- 광고 ----------
   안드로이드 앱: 화면 맨 아래 배너는 앱(자바)이 직접 붙여요(구글 애드몹).
   전면 광고는 '내보내기 저장'이나 '기록 이미지 저장·공유'를 끝낸 뒤에만, 3분에 한 번까지.
   기록 중(운전 중)에는 절대 띄우지 않아요.
   아이폰 웹앱: 애드몹을 쓸 수 없어서, 광고 자리에 용품 게시판 안내를 보여 줘요. */
const INTER_GAP = 3 * 60 * 1000;
function maybeInter() {
  if (!NATIVE || S.rec || !Android.showInterstitial) return;
  const last = Number(localStorage.getItem('interT')) || 0;
  if (Date.now() - last < INTER_GAP) return;
  try { if (Android.showInterstitial() === 'ok') localStorage.setItem('interT', Date.now()); } catch (e) { }
}
const ICO = (p) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const HOUSE_ADS = [
  { ico: ICO('<path d="M4 14c2-6 4-8 8-8s6 2 8 8"/><path d="M4 14h16v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3z"/>'), t: '겨울 라이더 용품', d: '핸들 토시 · 방한 장갑 · 넥워머', go: 'shop' },
  { ico: ICO('<path d="M12 3 5 7v5c0 5 3.2 7.6 7 9 3.8-1.4 7-4 7-9V7l-7-4z"/>'), t: '헬멧 · 안전 용품', d: '몸을 지키는 기본 장비', go: 'shop' },
  { ico: ICO('<rect x="7" y="7" width="10" height="14" rx="2"/><path d="M10 7V5a2 2 0 0 1 4 0v2"/><path d="M12 11v4"/>'), t: '거치대 · 보조배터리', d: '하루 종일 기록해도 든든하게', go: 'shop' }
];
function fillAdSlots() {
  $$('.adslot').forEach((el, i) => {
    const a = HOUSE_ADS[(i + new Date().getDate()) % HOUSE_ADS.length];
    el.innerHTML = '<span class="adtag">추천</span><a href="#" data-go="' + a.go + '"><span class="ico">' + a.ico + '</span><span><b>' + esc(a.t) + '</b><span>' + esc(a.d) + '</span></span></a>';
    el.querySelector('a').onclick = e => { e.preventDefault(); show(a.go); };
    el.hidden = true; // 용품에 링크가 있을 때만 보인다 (아래 loadShop 뒤에서 켬)
  });
}
fillAdSlots();

/* ---------- 용품 게시판 (쿠팡 파트너스) ----------
   상품 목록은 저장소의 shop.json 한 파일. 고치면 앱을 새로 깔지 않아도 바로 바뀌어요. */
const SHOP_URL = NATIVE ? 'https://tlsaud741-byte.github.io/rider-log/shop.json' : 'shop.json';
let shop = null, shopCat = '전체';
async function loadShop() {
  if (shop) return shop;
  for (const u of [SHOP_URL + '?t=' + Math.floor(Date.now() / 600000), 'shop.json']) {
    try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) { shop = await r.json(); break; } } catch (e) { }
  }
  return shop || { items: [] };
}
function safeUrl(u) { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; } }
async function renderShop() {
  const d = await loadShop();
  const items = (d.items || []).filter(x => x && x.title && !x.hide && safeUrl(x.url));
  if (d.note) $('#shopNote').textContent = d.note;
  const cats = ['전체', ...new Set(items.map(x => x.cat).filter(Boolean))];
  if (!cats.includes(shopCat)) shopCat = '전체';
  $('#shopCats').innerHTML = cats.map(c => '<button class="chip' + (c === shopCat ? ' sel' : '') + '" data-c="' + esc(c) + '">' + esc(c) + '</button>').join('');
  const list = items.filter(x => shopCat === '전체' || x.cat === shopCat);
  $('#shopList').innerHTML = list.length ? list.map(x => {
    const url = safeUrl(x.url), img = safeUrl(x.img);
    const pic = '<div class="pic">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : IC('bag')) + '</div>';
    const tx = '<div class="tx"><b>' + esc(x.title) + '</b>' + (x.desc ? '<span>' + esc(x.desc) + '</span>' : '') + (x.price ? '<div class="pr">' + esc(x.price) + '</div>' : '') + '<div class="ptag">쿠팡 파트너스 · 광고</div></div>';
    return url ? '<a class="good" href="' + esc(url) + '" target="_blank" rel="sponsored nofollow noopener">' + pic + tx + '<span class="go">쿠팡에서 보기</span></a>'
      : '<div class="good">' + pic + tx + '<span class="go off">링크 준비 중</span></div>';
  }).join('') : '<p class="mut">아직 올린 상품이 없어요.</p>';
}
$('#shopCats').onclick = e => { const b = e.target.closest('button'); if (!b) return; shopCat = b.dataset.c; renderShop(); };

/* ---------- 길 그림 ---------- */
/* 그림 속 타일이 안 받아지면 한 번 더 받고, 브이월드면 기본 지도 타일로 그 칸만 바꾼다 (절반만 뜨는 것 방지) */
function svgTileFix(el) {
  el.querySelectorAll('image[data-z]').forEach(im => {
    im.addEventListener('error', () => {
      const z = im.dataset.z, i = im.dataset.i, j = im.dataset.j;
      if (!im.dataset.r1) { im.dataset.r1 = '1'; setTimeout(() => im.setAttribute('href', im.getAttribute('href') + (im.getAttribute('href').includes('?') ? '&' : '?') + 'r=1'), 1200); return; }
      if (!im.dataset.fb) { im.dataset.fb = '1'; if (mapDark()) im.style.filter = TILE_FILTER; im.setAttribute('href', 'https://tile.openstreetmap.org/' + z + '/' + i + '/' + j + '.png'); }
    });
  });
}
function routeSvg(pts, mark, zoom) {
  const g = pts.filter(p => p.acc == null || p.acc <= 35);
  if (g.length < 2) return '<text x="160" y="90" text-anchor="middle" fill="#6E747C" font-size="13">경로가 짧아서 그림이 없어요</text>';
  // 지도 위에 경로를 그린다. 타일은 SVG 안에 같이 넣어서 지도와 같은 브이월드·밝기 설정을 따른다
  const VW = 320, VH = 170, PAD = 16;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of g) { const [x, y] = mercPx(p.lat, p.lon, 0); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const dx = Math.max(x1 - x0, 1e-7), dy = Math.max(y1 - y0, 1e-7);
  const zf = typeof zoom === 'number' && mark ? zoom : Math.max(6, Math.min(17.5, Math.log2(Math.min((VW - 2 * PAD) / dx, (VH - 2 * PAD) / dy)))); // 화면 폭에 경로가 꽉 차는 확대 수준 (zoom 을 주면 표시한 곳을 가운데 두고 그 확대로)
  const vw = vwOk(), dark = mapDark(), z = Math.min(Math.floor(zf), vw && dark ? 18 : 19), sc = 2 ** (zf - z);
  const w0 = 2 ** zf; // 줌 0 좌표 → 화면 배율
  let cx = (x0 + x1) / 2 * w0, cy = (y0 + y1) / 2 * w0;
  if (typeof zoom === 'number' && mark) { const [mx0, my0] = mercPx(mark.lat, mark.lon, 0); cx = mx0 * w0; cy = my0 * w0; }
  const pj = p => { const [x, y] = mercPx(p.lat, p.lon, 0); return [VW / 2 + x * w0 - cx, VH / 2 + y * w0 - cy]; };
  const n = 2 ** z, ts = 256 * sc, ox = VW / 2 - cx, oy = VH / 2 - cy; // 줌 z 타일 (i,j)의 화면 위치 = o + i*ts
  const tx0 = Math.max(0, Math.floor(-ox / ts)), tx1 = Math.min(n - 1, Math.floor((VW - ox) / ts));
  const ty0 = Math.max(0, Math.floor(-oy / ts)), ty1 = Math.min(n - 1, Math.floor((VH - oy) / ts));
  let tiles = '';
  if (tx1 - tx0 < 6 && ty1 - ty0 < 6) for (let i = tx0; i <= tx1; i++) for (let j = ty0; j <= ty1; j++) {
    const u = vw ? 'https://api.vworld.kr/req/wmts/1.0.0/' + encodeURIComponent(vwKey()) + '/' + (dark ? 'midnight' : 'Base') + '/' + z + '/' + j + '/' + i + '.png' : 'https://tile.openstreetmap.org/' + z + '/' + i + '/' + j + '.png';
    tiles += '<image data-z="' + z + '" data-i="' + i + '" data-j="' + j + '" href="' + u + '" x="' + (ox + i * ts - 0.3).toFixed(2) + '" y="' + (oy + j * ts - 0.3).toFixed(2) + '" width="' + (ts + 0.6).toFixed(2) + '" height="' + (ts + 0.6).toFixed(2) + '" preserveAspectRatio="none"/>';
  }
  // 기록을 끊었다 다시 켰거나 1분 넘게 비면 선을 잇지 않는다 (안 달린 길이 그려지지 않게)
  const step = Math.max(1, Math.floor(g.length / 600)), parts = [[]];
  g.forEach((p, i) => { const q = g[i - 1], cut = q && (p.trip !== q.trip || p.t - q.t > 60000); if (cut) parts.push([]); if (cut || i % step === 0 || i === g.length - 1 || !g[i + 1] || g[i + 1].trip !== p.trip) parts[parts.length - 1].push(pj(p).map(v => v.toFixed(1)).join(',')); });
  const [sx, sy] = pj(g[0]), [ex, ey] = pj(g[g.length - 1]);
  const lines = (c, w, x = '') => parts.filter(a => a.length > 1).map(a => '<polyline points="' + a.join(' ') + '" fill="none" stroke="' + c + '" stroke-width="' + w + '" stroke-linejoin="round" stroke-linecap="round"' + x + '/>').join(''), cas = dark ? '#0B0C0E' : '#FFFFFF', filt = !vw && dark ? ' style="filter:' + TILE_FILTER + '"' : '';
  const src = vw ? '© 브이월드' : '© OpenStreetMap';
  return '<rect width="320" height="170" fill="' + (dark ? '#101318' : '#E9ECEF') + '"/><g class="rTiles"' + filt + '>' + tiles + '</g>'
    + (dark ? '<rect width="320" height="170" fill="#000" opacity=".18"/>' : '')
    + lines(cas, 6, ' opacity=".85"') + lines(dark ? '#C6FF3D' : '#5E8F00', 3)
    + '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="5" fill="#0B0C0E" stroke="#C6FF3D" stroke-width="2.5"/><circle cx="' + ex.toFixed(1) + '" cy="' + ey.toFixed(1) + '" r="6" fill="#C6FF3D" stroke="#0B0C0E" stroke-width="1.5"/>'
    + (mark ? (() => { const [mx, my] = pj(mark); return '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="9" fill="#FF4D4D" fill-opacity=".25" stroke="#FF4D4D" stroke-width="2"/><circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="3.5" fill="#FF4D4D"/>'; })() : '')
    + '<text x="316" y="166" text-anchor="end" font-size="7" fill="' + (dark ? '#9AA0A6' : '#555') + '">' + src + '</text>';
}
function paintRoute(el, pts, mark) {
  el.innerHTML = pts && pts.length > 1 ? routeSvg(pts, mark) : ''; if (!el.innerHTML) return; svgTileFix(el);
  if (!vwOk()) return;
  let bad = 0;
  el.querySelectorAll('image').forEach(im => im.addEventListener('error', () => { // 브이월드가 막히면 기본 지도로 한 번 다시 그린다
    if (!vwSeen && ++bad >= 3 && vwOk()) { sessionStorage.setItem('vwBad', vwKey()); el.innerHTML = routeSvg(pts, mark); }
  }));
}
/* ---------- 운행 뒤 '맞다/아니다' 확인 ----------
   자주 지나간 덜컹거림 후보(확정 지점: 3번 이상 지나 절반 넘게 찍힘) 중 아직 답하지 않은 곳을 최대 3곳, 운행이 끝난 뒤에만 오늘 카드 안에서 한 곳씩 묻는다.
   테슬라도 자동으로 고른 뒤 사람이 검수한다. 운전 중에는 절대 띄우지 않는다. 답(hzLabels)은 폰에만 저장되고 내보내기 labels.csv 에 들어간다. */
const HZ_ASK_MAX = 3, HZ_LABEL_CAP = 300;
const hzLabels = () => { try { const o = JSON.parse(localStorage.getItem('hzLabels') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
function hzLabelSave(key, a, s) {
  const o = hzLabels(); o[key] = { a, t: Date.now(), lat: s.lat, lon: s.lon, passes: s.passes, hits: s.hits };
  const ks = Object.keys(o); if (ks.length > HZ_LABEL_CAP) ks.sort((x, y) => o[x].t - o[y].t).slice(0, ks.length - HZ_LABEL_CAP).forEach(k => delete o[k]);
  lsSet('hzLabels', JSON.stringify(o));
}
async function spotsToAsk(here) { // here(자리): 오늘 지나온 자리인지
  const now = Date.now(), from = now - 30 * 864e5, done = hzLabels(), none = { list: [], pts: [] };
  const bumps = await range('bumps', from, 9e15);
  // '확정'은 같은 칸에서 2번 이상 덜컹해야만 될 수 있다. 그런 칸이 없으면 위치 기록은 읽지 않는다
  const cnt = {}, box = new Set(), bk = (lat, lon) => Math.floor(lat / 0.003) + '_' + Math.floor(lon / 0.004);
  for (const b of bumps) if (typeof b.lat === 'number' && typeof b.lon === 'number') { const k = GolmokHazard.spotKey(b.lat, b.lon), id = k[0] + '_' + k[1]; cnt[id] = (cnt[id] || 0) + 1; }
  for (const s of GolmokHazard.spotStats([], bumps)) if (cnt[s.key] >= 2 && !done[s.key]) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) box.add(bk(s.lat + i * 0.003, s.lon + j * 0.004));
  if (!box.size) return none;
  // 3시간씩 나눠 읽고 그 칸들 둘레의 위치만 남긴다 (한 달치를 한꺼번에 올리면 폰이 멈추거나 앱이 꺼질 수 있다)
  const pts = [], STEP = 3 * 36e5;
  for (let a = from; a <= now; a += STEP) {
    const part = await range('points', a, a + STEP > now ? 9e15 : a + STEP - 1);
    if (S.rec) return none;
    for (const p of part) if (box.has(bk(p.lat, p.lon))) pts.push(p);
    if (part.length) await new Promise(r => setTimeout(r, 0));
  }
  const all = GolmokHazard.spotStats(pts, bumps, { dayOf: t => dayKey(t) });
  // 15m 칸으로 나눈 자리라 한 곳이 이웃 칸 여러 개로 잡힌다. 가까운(80m) 자리는 하나만, 이미 답한 자리 근처도 뺀다
  const doneAt = Object.values(done).filter(d => d && typeof d.lat === 'number');
  const near80 = (a, b) => Math.abs(a.lat - b.lat) < 0.0008 && Math.abs(a.lon - b.lon) < 0.001 && hav(a, b) < 80;
  const list = [];
  for (const s of all.filter(s => s.status === 'confirmed' && !done[s.key]).sort((a, b) => b.passes - a.passes || b.hits - a.hits)) {
    if (doneAt.some(d => near80(d, s)) || list.some(x => near80(x, s)) || !here(s)) continue;
    list.push(s); if (list.length >= HZ_ASK_MAX) break;
  }
  return { list, pts };
}
/* 오늘 지나온 자리 가운데 확인이 필요한 곳만, 오늘 카드 안에서 한 줄로 묻는다(창 없음, 안 답해도 된다) */
let spotQ = null; // { k, list, i }
async function askSpots() {
  if (S.rec || localStorage.getItem('hzAsk') === '0') return; // 기록 중에는 절대 묻지 않고, 설정에서 끄면 안 묻는다
  if (localStorage.getItem('hzAskDay') === today()) return; // 하루에 한 번만 살핀다 (한 달치를 훑는 일이라 운행마다 하면 느리고 배터리를 쓴다)
  const k = today(), mine = (await dayPoints(k)).filter(p => p.acc == null || p.acc <= 35);
  const { list } = await spotsToAsk(s => mine.some(p => Math.abs(p.lat - s.lat) < 0.0004 && hav(p, s) < 30));
  if (S.rec) return;
  localStorage.setItem('hzAskDay', k);
  if (!list.length) return;
  spotQ = { k, list, i: 0 };
  if (curTab === 'home') paintDay($('#nowDay'), k).catch(() => { });
}

/* ---------- 탭 ---------- */
/* 앱 아래 광고(배너): 정산·내 기록·설정·용품 화면에서만, 아래 메뉴 줄 바로 위에. 오늘 화면과 기록 중에는 숨김 */
window.__ad = h => { document.documentElement.style.setProperty('--adh', (h || 0) + 'px'); document.body.classList.toggle('hasAd', h > 0); };
function adPlace() { // 광고를 아래 메뉴 줄 바로 위에 올린다
  if (!NATIVE || typeof Android.adOffset !== 'function') return;
  const nav = document.querySelector('nav'); if (!nav || !nav.offsetHeight) return;
  let top = nav.getBoundingClientRect().top; nav.querySelectorAll('*').forEach(e => { const t = e.getBoundingClientRect().top; if (t > 0 && t < top) top = t; });
  try { Android.adOffset(Math.max(0, Math.ceil(innerHeight - top)) + 4); } catch (e) { }
}
addEventListener('resize', adPlace);
function paintAd() {
  if (!NATIVE || typeof Android.adShow !== 'function') return;
  adPlace();
  try { Android.adShow(!S.rec && curTab !== 'home' && !document.getElementById('onb').classList.contains('show')); } catch (e) { }
}
/* 아래에서 올라오는 창(시트)이 떠 있는 동안은 배너를 안 보이고 안 눌리게: 창을 닫으려고 위쪽을 누르다 광고가 눌리지 않게 */
if (NATIVE && typeof Android.adHold === 'function') {
  const holdAd = () => { try { Android.adHold(!!document.querySelector('.sheet.show') || document.body.classList.contains('typing')); } catch (e) { } };
  const mo = new MutationObserver(holdAd);
  document.querySelectorAll('.sheet,body').forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
}
/* 화면은 오늘(home)·정산(stl)·내 기록(inc) 셋, 그 밖은 설정(all)과 설정 안쪽(data·shop). 예전 이름(rec·map, ex·set·app)으로 불러도 새 자리로 간다 */
const TAB_ORDER = ['home', 'stl', 'inc'];
const TAB_WAS = { rec: 'home', map: 'inc' }, DATA_WAS = { ex: 'me', set: 'me', app: 'help' };
function show(t, g) {
  t = TAB_WAS[t] || t;
  const prev = curTab; closeEd(); stlGoalEnd(); mapClose();
  if (t === 'data') { dataG = DATA_WAS[g] || g || dataG; $('#t-data').dataset.g = dataG; }
  navDir(prev, t); curTab = t;
  if (TAB_ORDER.includes(t)) { mainTab = t; toolsTo({ home: '#nowTools', stl: '#stlTools', inc: '#logTools' }[t]); }
  paintAd(); paintHead(); setTimeout(navSync, 0);
  $$('nav button').forEach(b => { const on = b.dataset.t === t; b.classList.toggle('sel', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $$('section.tab').forEach(s => s.classList.toggle('show', s.id === 't-' + t));
  navDotMove();
  window.scrollTo(0, 0);
  refresh();
  if (t === 'data') { renderStorage(); paintBbExtra(); paintDoorCard(); }
  if (t === 'shop') renderShop().catch(() => { $('#shopList').innerHTML = '<p class="mut">목록을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</p>'; });
}
$('nav').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.t); };

$('#doorOnSel').onchange = e => { localStorage.setItem('doorOff', e.target.value === '1' ? '0' : '1'); paintDoorCard(); if (doorOn()) doorBackfill(); };
/* 블랙박스 영상 모자이크: 가져온 위험 순간 영상의 얼굴·번호판을 폰 안에서 가린 사본을 만든다 (원본은 폰에만).
   올리기는 개발자 계정 + 이 폰 스위치(기본 꺼짐) + 서버 설정(config.json clipUpload) + 와이파이 일 때만. */
function clipInfo() { try { return NATIVE && Android.clipInfo ? JSON.parse(Android.clipInfo()) : null; } catch (e) { return null; } }
function paintClipCard() {
  const c = $('#clipCard'); if (!c) return;
  const i = clipInfo();
  if (!i) { c.hidden = true; return; }
  c.hidden = false;
  const line = [];
  line.push('가져온 영상 ' + (i.clips || 0) + '개 · 모자이크 끝 ' + (i.blurred || 0) + '개' + (i.waiting ? ' · 기다림 ' + i.waiting + '개' : '') + (i.failed ? ' · 실패 ' + i.failed + '개' : ''));
  if (i.status) line.push(i.status);
  $('#clipSum').textContent = line.join('\n');
  const dev = !!i.dev;
  $('#clipDev').hidden = !(dev && devMode());
  $('#clipNotDev').hidden = true;
  if (dev && devMode()) {
    $('#clipUpSel').value = i.local ? '1' : '0';
    $('#clipUpSt').textContent = '서버 설정: ' + (i.server || '모름') + ' · 와이파이: ' + (i.wifi ? '연결됨' : '아님') + ' · 올림 ' + (i.uploaded || 0) + '개 · 남음 ' + (i.toUpload || 0) + '개' + (i.upStatus ? '\n' + i.upStatus : '');
  }
}
if ($('#clipUpSel')) $('#clipUpSel').onchange = e => {
  const on = e.target.value === '1';
  const r = NATIVE && Android.clipSetUpload ? Android.clipSetUpload(on) : 'no';
  if (r === 'notdev') { e.target.value = '0'; toast('개발자 계정에서만 켤 수 있어요.'); }
  else toast(on ? '켰어요. 서버 설정도 켜져 있고 와이파이일 때만 올라가요.' : '껐어요. 영상은 폰에만 있어요.', 5000);
  paintClipCard();
};
if ($('#clipRefresh')) $('#clipRefresh').onclick = () => { try { Android.clipKick(); } catch (e) { } setTimeout(paintClipCard, 1500); paintClipCard(); };
if ($('#bbForget')) $('#bbForget').onclick = async () => { if (!await ask('블랙박스 잊기', '기억한 블랙박스 와이파이 이름과 비밀번호를 지울까요? 다음 연결 때 비밀번호를 다시 넣어야 해요.', '지우기', '취소')) return; try { Android.blackboxForget(); } catch (e) { } paintBbExtra(); toast('지웠어요.'); };
setInterval(() => { if (document.visibilityState === 'visible' && $('#clipCard') && !$('#clipCard').hidden && $('#clipCard').offsetParent) paintClipCard(); }, 5000);
/* 실시간 전송(시험용): 운행 중 1분마다 새 기록을 사용자의 비공개 GitHub 저장소로 보낸다. 수입·사진·메모 제외.
   localStorage liveRepo(owner/name), liveTok(토큰). 꺼도 기록은 그대로. */
const LIVE = { cur: 0, trip: null, seq: 0, busy: false };
// 동의 도우미는 아래 전송 코드가 로드 중에 부르므로 먼저 만든다 (뒤에 두면 '초기화 전 접근' 오류로 앱 전체가 멈췄다)
const CONSENT_V = 1;
const consentGet = () => { try { return JSON.parse(localStorage.getItem('consent') || 'null') || {}; } catch (e) { return {}; } };
const consentOk = () => consentGet().loc === true;
const consentLive = () => consentGet().loc === true && consentGet().live === true;
// 기기 번호: 처음 켤 때 무작위로 만들어 폰에만 저장. 서버로 올리는 기록 경로에 들어가서 '내 기록 지우기'에 쓴다 (이름·전화번호와 무관)
const devId = () => {
  let d = localStorage.getItem('devId');
  if (!/^[0-9a-f]{16}$/.test(d || '')) { const a = new Uint8Array(8); crypto.getRandomValues(a); d = [...a].map(b => b.toString(16).padStart(2, '0')).join(''); lsSet('devId', d); }
  return d;
};
const devIdShow = () => devId().replace(/(.{4})(?=.)/g, '$1-').toUpperCase();
// 우리 서버(api.roadpixel.co.kr)로 보내기: 설정 ‘동의와 내 자료’의 스위치 (기본 꺼짐). 기기 비밀키는 이 폰에서 무작위로 만들어 서버에는 해시만 남는다
const srvOn = () => localStorage.getItem('srvOn') !== '0' && consentLive(); // 전송 동의가 있으면 기본 켜짐 (개발자 메뉴에서 끌 수 있음)
const srvKey = () => {
  let k = localStorage.getItem('srvKey');
  if (!/^[0-9a-f]{32}$/.test(k || '')) { const a = new Uint8Array(16); crypto.getRandomValues(a); k = [...a].map(b => b.toString(16).padStart(2, '0')).join(''); lsSet('srvKey', k); }
  return k;
};
const SRV = 'https://api.roadpixel.co.kr';
const rawUpOn = () => localStorage.getItem('rawUp') === '1' && srvOn(); // 진동 원본 올리기: 따로 동의(기본 꺼짐) + 서버 전송이 켜져 있을 때만
const liveOn = () => srvOn() || (!!(localStorage.getItem('liveRepo') && localStorage.getItem('liveTok')) && consentLive()); // 전송 동의가 있어야만 보낸다 (동의 철회·미동의면 꺼짐)
const liveSet = m => { const e = $('#liveSt'); if (e) e.textContent = m; };
const liveR = v => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v;
async function liveSend(force) {
  if (NATIVE && typeof Android.setLive === 'function') {
    try { if (typeof Android.setDevId === 'function') Android.setDevId(devId()); if (typeof Android.setSrv === 'function') Android.setSrv(srvOn(), srvOn() ? srvKey() : ''); if (typeof Android.setRawUp === 'function') Android.setRawUp(rawUpOn()); Android.setLive(localStorage.getItem('liveRepo') || '', localStorage.getItem('liveTok') || ''); } catch (e) { }
    if (liveOn()) liveSet('앱 서비스가 화면 꺼져도 1분마다 보냄 · ' + Android.liveStatus());
    return;
  }
  if (!liveOn() || LIVE.busy || (!S.rec && !force)) return;
  LIVE.busy = true;
  try {
    const trip = S.trip; if (!trip) return;
    if (LIVE.trip !== trip) { LIVE.trip = trip; LIVE.cur = S.t0 || (Date.now() - 60000); LIVE.seq = 0; }
    const from = LIVE.cur + 1, to = Date.now();
    const [pts, bumps, stops, gaps] = await Promise.all(['points', 'bumps', 'stops', 'gaps'].map(s => range(s, from, to)));
    if (!pts.length && !bumps.length && !stops.length && !gaps.length) { liveSet('보낼 새 기록 없음 ' + new Date().toLocaleTimeString('ko-KR')); return; }
    const slim = o => { const r = {}; for (const k in o) { if (['photo', 'clips', 'income', 'memo', 'id'].includes(k)) continue; const v = o[k]; if (v == null || typeof v === 'object' && !Array.isArray(v)) continue; r[k] = Array.isArray(v) ? v.slice(0, 20) : liveR(v); } return r; };
    const body = { trip, from, to, pts: pts.map(slim), bumps: bumps.map(slim), stops: stops.map(slim), gaps: gaps.map(slim) };
    const toSrv = srvOn();
    const repo = (localStorage.getItem('liveRepo') || '').trim(), tok = (localStorage.getItem('liveTok') || '').trim();
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(body))));
    const path = 'live/' + devId() + '/' + new Date(trip).toISOString().slice(0, 16).replace(/[:T]/g, '-') + '/' + String(++LIVE.seq).padStart(4, '0') + '.json';
    const r = toSrv
      ? await fetch(SRV + '/v1/' + path, { method: 'PUT', headers: { Authorization: 'Bearer ' + srvKey(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      : await fetch('https://api.github.com/repos/' + repo + '/contents/' + path, { method: 'PUT', headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'live ' + path, content: b64 }) });
    if (!r.ok) { LIVE.seq--; liveSet('전송 실패 ' + r.status + ' (' + new Date().toLocaleTimeString('ko-KR') + ')'); return; }
    LIVE.cur = to; liveSet('보냈어요 ' + new Date().toLocaleTimeString('ko-KR') + ' · 점 ' + pts.length + ' · 충격 ' + bumps.length);
  } catch (e) { liveSet('전송 실패: ' + (e.message || e)); } finally { LIVE.busy = false; }
}
setInterval(() => liveSend(false), 20000); setTimeout(() => liveSend(false), 3000);
$('#liveRepo').value = localStorage.getItem('liveRepo') || '';
$('#liveTok').value = localStorage.getItem('liveTok') ? '저장됨 (바꾸려면 새 토큰 붙여넣기)' : '';
liveSet(liveOn() ? '켜짐 — 운행 중 1분마다 전송' : '꺼짐');
$('#liveSave').onclick = () => { const r = $('#liveRepo').value.trim(), t = $('#liveTok').value.trim(); if (!/^[\w.-]+\/[\w.-]+$/.test(r)) return toast('저장소를 "아이디/이름"으로 적어 주세요.'); if (t && !t.startsWith('저장됨')) lsSet('liveTok', t); if (!localStorage.getItem('liveTok')) return toast('토큰을 붙여 넣어 주세요.'); lsSet('liveRepo', r); $('#liveTok').value = '저장됨 (바꾸려면 새 토큰 붙여넣기)'; liveSet('켜짐 — 운행 중 1분마다 전송'); liveSend(false); toast('켰어요.'); };
// 입구 노트 올리기: 내용이 바뀌었을 때만, 5분마다 확인 (전송 동의가 있고 서버 켜짐일 때만)
setInterval(() => { doorStore.push(); }, 300000); setTimeout(() => doorStore.push(), 25000);
const srvPaint = () => { const b = $('#srvToggle'); if (b) b.textContent = localStorage.getItem('srvOn') !== '0' ? '새 서버로 보내기 끄기' : '새 서버로 보내기 켜기'; };
srvPaint();
if ($('#srvToggle')) $('#srvToggle').onclick = () => {
  const on = localStorage.getItem('srvOn') !== '0';
  if (!on && !consentLive()) return toast('설정에서 기록 전송에 동의해야 켤 수 있어요.', 4000);
  lsSet('srvOn', on ? '0' : '1');
  srvPaint(); liveSet(liveOn() ? '켜짐 — 운행 중 1분마다 전송' : '꺼짐'); liveSend(false); toast(on ? '껐어요.' : '켰어요. 운행 중 1분마다 새 서버로 보내요.');
};
/* 옛 기록 한 번에 올리기: 폰 안의 위치·충격·정차·끊김 기록을 20분 조각으로 우리 서버에 보낸다 (수입·사진·메모·원본 진동은 제외). 중간에 멈추면 이어서 한다 */
let oldBusy = false;
$('#srvOld').onclick = async () => {
  if (oldBusy) return;
  if (!srvOn()) return toast('먼저 "새 서버로 보내기"를 켜 주세요. (전송 동의도 필요해요)', 4500);
  if (S.rec) return toast('기록을 끝낸 뒤에 올려 주세요.');
  oldBusy = true; const b = $('#srvOld'); b.disabled = true;
  const slim = o => { const r = {}; for (const k in o) { if (['photo', 'clips', 'income', 'memo', 'id'].includes(k)) continue; const v = o[k]; if (v == null || typeof v === 'object' && !Array.isArray(v)) continue; r[k] = Array.isArray(v) ? v.slice(0, 20) : liveR(v); } return r; };
  try {
    const trips = (await range('trips')).sort((a, b) => a.t - b.t);
    const done = +localStorage.getItem('oldUp') || 0, STEP = 20 * 60000; let sent = 0, files = 0;
    for (const tr of trips) {
      const end = tr.end || (tr.t + 12 * 3600000);
      const sess = 'o' + new Date(tr.t).toISOString().slice(0, 16).replace(/[:T]/g, '-'); let seq = 0;
      for (let f = tr.t; f <= end; f += STEP) {
        const to = Math.min(f + STEP - 1, end), part = Math.floor((f - tr.t) / STEP) + 1; seq = part;
        if (to <= done) continue;
        const [pts, bumps, stops, gaps] = await Promise.all(['points', 'bumps', 'stops', 'gaps'].map(s => range(s, f, to)));
        if (pts.length || bumps.length || stops.length || gaps.length) {
          const body = { trip: tr.t, from: f, to, old: true, pts: pts.map(slim), bumps: bumps.map(slim), stops: stops.map(slim), gaps: gaps.map(slim) };
          let r, tries = 0;
          for (;;) {
            r = await fetch(SRV + '/v1/live/' + devId() + '/' + sess + '/' + String(seq).padStart(4, '0') + '.json', { method: 'PUT', headers: { Authorization: 'Bearer ' + srvKey(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (r.ok) break;
            if ((r.status === 429 || r.status === 503) && ++tries < 6) { await new Promise(res => setTimeout(res, 5000)); continue; }
            throw new Error('서버 ' + r.status);
          }
          sent += pts.length; files++; liveSet('옛 기록 올리는 중… ' + new Date(f).toLocaleDateString('ko-KR') + ' · 점 ' + sent);
          await new Promise(res => setTimeout(res, 2500)); // 서버가 기기당 분당 30번까지 받아서 천천히
        }
        lsSet('oldUp', String(to));
      }
    }
    liveSet('옛 기록 올림 끝 · 점 ' + sent + ' · 파일 ' + files + ' · ' + new Date().toLocaleTimeString('ko-KR')); toast('옛 기록을 모두 올렸어요.', 4000);
  } catch (e) { liveSet('옛 기록 올리다 멈춤: ' + (e.message || e) + ' — 다시 누르면 이어서 올려요'); toast('올리다 멈췄어요. 다시 눌러 주세요.'); }
  finally { oldBusy = false; b.disabled = false; }
};
$('#liveNow').onclick = () => { if (!liveOn()) return toast('먼저 저장하고 켜 주세요.'); if (NATIVE && !S.rec) return toast('운행(기록) 중에만 1분마다 보내요. 기록을 켜 두면 저절로 가요.', 4500); liveSend(true); };
$('#liveOff').onclick = () => { localStorage.removeItem('liveRepo'); localStorage.removeItem('liveTok'); $('#liveRepo').value = ''; $('#liveTok').value = ''; liveSet('꺼짐'); liveSend(false); toast('껐어요.'); };
/* 내 기기 번호 + 서버 기록 지우기: 서버(개발자 저장소)의 live/<기기번호>/ 와 clips/<기기번호>/ 아래 파일을 모두 지운다 */
if ($('#devIdTxt')) $('#devIdTxt').textContent = devIdShow();
async function ghList(repo, tok, path) {
  const r = await fetch('https://api.github.com/repos/' + repo + '/contents/' + path, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' } });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('목록 ' + r.status);
  const j = await r.json(); return Array.isArray(j) ? j : [];
}
async function serverEraseMine(prog) {
  const repo = (localStorage.getItem('liveRepo') || '').trim(), tok = (localStorage.getItem('liveTok') || '').trim();
  const dev = devId(); let n = 0;
  if (localStorage.getItem('srvKey')) { // 우리 서버: 기기 번호 아래 기록과 영상을 모두 지움
    const r = await fetch(SRV + '/v1/me/' + dev, { method: 'DELETE', headers: { Authorization: 'Bearer ' + localStorage.getItem('srvKey') } });
    if (!r.ok) throw new Error('서버 ' + r.status);
    n += ((await r.json()).deleted) || 0; localStorage.removeItem('oldUp'); if (prog) prog(n);
  }
  if (!repo || !tok) return n ? { n } : { none: true };
  const walk = async dir => {
    for (const it of await ghList(repo, tok, dir)) {
      if (it.type === 'dir') { await walk(it.path); continue; }
      const r = await fetch('https://api.github.com/repos/' + repo + '/contents/' + it.path, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'erase ' + it.path, sha: it.sha }) });
      if (!r.ok && r.status !== 404) throw new Error('삭제 ' + r.status);
      n++; if (prog) prog(n);
    }
  };
  await walk('live/' + dev); await walk('clips/' + dev);
  return { n };
}
/* 내 데이터 삭제 (서버): 서버에 올린 위치·영상을 모두 지우고, 다시 올라가지 않게 전송을 끈다. 이 폰 안의 기록은 그대로 (폰 기록은 '모든 자료 지우기').
   앱을 지워도 서버 기록은 안 지워지므로 앱을 지우기 전에 누른다. 서버는 기기 번호 + 기기 비밀키가 맞을 때만 지운다 (DELETE /v1/me/<기기 번호>) */
let eraseBusy = false;
async function eraseMyServerData() {
  if (S.rec) return toast('운행 기록을 끝낸 뒤에 지울 수 있어요.');
  if (eraseBusy) return;
  const sts = [...document.querySelectorAll('.devEraseSt')], setSt = t => sts.forEach(e => { e.textContent = t; });
  if (!(localStorage.getItem('liveRepo') && localStorage.getItem('liveTok')) && !localStorage.getItem('srvKey')) { setSt('이 폰은 서버로 올린 기록이 없어요.'); return toast('이 폰은 서버로 올린 기록이 없어요. (올리기를 켠 적이 없어요)', 5000); }
  if (!await ask('내 데이터를 서버에서 지울까요?', '기기 번호 ' + devIdShow() + ' 로 서버에 올라간 위치 기록과 영상을 모두 지우고, 실시간 전송도 꺼요. 이 폰 안의 기록은 그대로예요. 되돌릴 수 없어요.\n\n※ 앱을 지워도 서버 기록은 지워지지 않아요. 앱을 지우기 전에 눌러 주세요.', '지우기', '취소', true)) return;
  eraseBusy = true; document.querySelectorAll('.devEraseBtn').forEach(b => { b.disabled = true; }); setSt('지우는 중…');
  try {
    const r = await serverEraseMine(n => setSt('지우는 중… ' + n + '개'));
    const c = consentGet(); if (c.loc && c.live) consentSet(true, false); // 지운 뒤 다시 올라가지 않게 전송 동의를 끈다
    localStorage.removeItem('srvKey'); localStorage.removeItem('oldUp'); try { liveSend(false); } catch (e) { }
    setSt((r.n ? '서버에서 ' + r.n + '개를 지웠어요' : '서버에 지울 기록이 없어요') + ' · 실시간 전송은 꺼졌어요 · ' + new Date().toLocaleTimeString('ko-KR'));
    toast(r.n ? '서버 기록을 지우고 전송을 껐어요.' : '서버에 지울 기록이 없어요. 전송은 껐어요.', 4000);
  } catch (e) { setSt('지우다 멈췄어요: ' + (e.message || e) + ' — 다시 누르면 이어서 지워요'); toast('지우다 멈췄어요. 다시 눌러 주세요.'); }
  finally { eraseBusy = false; document.querySelectorAll('.devEraseBtn').forEach(b => { b.disabled = false; }); }
}
document.querySelectorAll('.devEraseBtn').forEach(b => { b.onclick = eraseMyServerData; });
$('#wxKeyIn').value = localStorage.getItem('wxKey') ? '저장됨 (바꾸려면 새 키 붙여넣기)' : '';
$('#wxKeySave').onclick = () => { const v = $('#wxKeyIn').value.trim(); if (!v || v.startsWith('저장됨')) return toast('새 키를 붙여 넣어 주세요.'); lsSet('wxKey', v); $('#wxKeyIn').value = '저장됨 (바꾸려면 새 키 붙여넣기)'; WX.sweepAt = 0; wxSweep().catch(() => { }); toast('저장했어요. 날씨가 자동으로 기록돼요.'); };
$('#wxKeyDel').onclick = () => { localStorage.removeItem('wxKey'); $('#wxKeyIn').value = ''; toast('키를 지웠어요. 날씨 기록이 멈춰요.'); };
$('#doorVoiceSel').onchange = e => { localStorage.setItem('doorVoice', e.target.value); };
$('#doorClear').onclick = async () => { if (!(await ask('입구 노트를 모두 지울까요?', '모은 집 위치와 걸어간 길이 지워져요. 경로 기록은 남아요. 되돌릴 수 없어요.'))) return; doorBookMem = { v: 1, seen: {}, doors: [] }; doorSave(); localStorage.setItem('doorFill1', '1'); paintDoorCard(); toast('입구 노트를 지웠어요.'); };
setTimeout(() => { doorBackfill().catch(() => { }); }, 4000);

/* ---------- 첫 실행 시작 화면 · 위치정보 동의 ----------
   localStorage onbDone=1(안내를 봤음), consent={v,t,loc,live,wt}. 동의 전이거나 거둔 뒤에는 기록을 못 켜고, 켜려 하면 이 화면이 다시 뜬다.
   안드로이드는 동의 전에 권한 창을 띄우지 않는다(앱 쪽 onbDone 표시가 있을 때만 시작할 때 묻고, 여기서는 askPerms 로 묻는다). */
function consentSet(loc, live) {
  const old = consentGet();
  const c = { v: CONSENT_V, t: loc ? (old.loc ? old.t : Date.now()) : (old.t || 0), loc: !!loc, live: !!(loc && live) };
  if (!loc) c.wt = Date.now();
  lsSet('consent', JSON.stringify(c));
  paintConsent();
  try { liveSend(false); } catch (e) { }
}
const fmtKST = ms => ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
function paintConsent() {
  const c = consentGet();
  $('#cgLoc').textContent = c.loc ? '동의함' : (c.wt ? '철회함' : '동의 안 함');
  $('#cgLive').textContent = c.loc && c.live ? '켜짐' : '꺼짐';
  $('#cgAt').textContent = c.loc ? fmtKST(c.t) : (c.wt ? '철회 ' + fmtKST(c.wt) : '–');
  $('#cgLiveBtn').innerHTML = IC('signal') + (c.live && c.loc ? '실시간 전송 끄기' : '실시간 전송 켜기');
  $('#cgRaw').textContent = rawUpOn() ? '켜짐' : '꺼짐';
  $('#cgRawBtn').innerHTML = IC('signal') + (rawUpOn() ? '진동 원본 올리기 끄기' : '진동 원본 올리기 켜기');
  $('#cgRawBtn').disabled = !c.loc;
  $('#cgLiveBtn').disabled = !c.loc; $('#cgStop').disabled = !S.rec && !c.loc; $('#cgRevoke').disabled = !c.loc;
}
/* 한 장짜리 동의 화면. from: 'first' 처음 켰을 때 · 'gate' 동의 없이 시작을 눌렀을 때 · 'again' 설정에서 다시 볼 때 */
const ONB = { from: 'first' };
function onbOpen(from) {
  ONB.from = from; const c = consentGet();
  $('#onbLive').checked = c.live === true;
  $('#onbYes').textContent = from === 'again' && c.loc ? '이대로 동의해요' : '위치 사용에 동의하고 시작';
  $('#onbX').textContent = from === 'again' ? '닫기' : '나중에 할게요';
  $('#onb').classList.add('show'); $('#onb .pg').scrollTop = 0;
  paintAd(); // 동의 화면 동안 광고 배너를 숨기고 자리도 비운다
}
function onbClose() {
  $('#onb').classList.remove('show');
  paintAd(); setTimeout(navSync, 0);
  localStorage.setItem('onbDone', '1');
  if (NATIVE) { try { Android.onbDone(true); } catch (e) { } }
  paintConsent();
}
/* 폰이 묻는 허용 창(위치·알림)을 바로 이어서 띄우고, 위치가 허용되면 배터리 예외까지 한 번에 묻는다. 다시 설명하는 화면은 두지 않는다 */
function permChain() {
  const st = () => { try { return JSON.parse(Android.permState()); } catch (e) { return {}; } };
  try { Android.askPerms(); } catch (e) { return; }
  let n = 0;
  const t = setInterval(() => {
    const p = st(); if (++n > 180 || p.batt) return clearInterval(t);
    if (!p.loc || (typeof Android.permBusy === 'function' && Android.permBusy() === '1')) return;
    clearInterval(t); try { Android.batteryOpt(); } catch (e) { }
  }, 700);
}
$('#onbYes').onclick = () => {
  consentSet(true, $('#onbLive').checked); onbClose();
  if (ONB.from === 'gate') startRec().catch(e => toast('시작 실패: ' + e.message));
  else if (ONB.from === 'first' && NATIVE) permChain();
};
$('#onbX').onclick = onbClose;
$('#cgLiveBtn').onclick = () => { const c = consentGet(); if (!c.loc) return; consentSet(true, !c.live); toast(c.live ? '실시간 전송을 껐어요.' : '실시간 전송을 켰어요. 운행 중 1분마다 서버로 보내요.'); };
$('#cgStop').onclick = async () => {
  if (S.rec) { if (await ask('수집을 멈출까요?', '지금 하는 운행 기록을 끝내고 저장해요. 위치 수집이 멈춰요.', '멈추기', '취소')) { await stopRec(); toast('수집을 멈췄어요.'); } }
  else toast('지금은 수집 중이 아니에요. 운행을 시작해야만 위치를 써요.');
  paintConsent();
};
$('#cgRevoke').onclick = async () => {
  if (!(await ask('동의를 철회할까요?', '하는 중인 기록은 끝내고, 실시간 전송을 끄고, 위치 수집을 멈춰요. 다시 동의하기 전에는 운행 기록을 못 켜요. 이미 저장된 기록은 그대로 있어요.', '철회', '취소'))) return;
  if (S.rec) await stopRec().catch(() => { });
  consentSet(false, false); toast('동의를 철회했어요. 위치 수집이 멈췄어요.', 4000);
};
$('#cgRawBtn').onclick = async () => {
  if (rawUpOn()) { lsSet('rawUp', '0'); toast('껐어요. 앞으로 진동 원본을 올리지 않아요.', 3500); }
  else {
    if (!srvOn()) return toast('먼저 실시간 전송(서버 보내기)을 켜 주세요.', 4000);
    if (!(await ask('진동 원본을 올릴까요?', '운행이 끝난 뒤 와이파이에서 휴대폰 흔들림 원본(시각·가속도 값, 위치 없음)을 압축해 라이더월렛 서버(일본 도쿄)로 올려요. 서버가 노면 흔들림을 계산하는 데 쓰고, 90일 뒤 지워져요(1초 요약만 2년 보관). 언제든 끄고, 서버에 올린 것도 지울 수 있어요.', '올리기 켜기', '취소'))) return;
    lsSet('rawUp', '1'); toast('켰어요. 운행이 끝난 뒤 와이파이에서 진동 원본을 올려요.', 4000);
  }
  paintConsent(); liveSend(false);
};
$('#cgAgain').onclick = () => onbOpen('again');
paintConsent();

/* ===== 디자인 v3: 뒤로가기 · 안쪽 화면 · 도움말 · 진동 · 옆으로 넘기기 · 첫 로고 (DESIGN.md) ===== */
const DATA_TITLE = { bb: '블랙박스', fin: '거리 목표와 세금', me: '동의와 내 자료', help: '도움말과 앱 정보' };
const tabDepth = t => t === 'home' ? 0 : t === 'data' || t === 'shop' ? 2 : 1;
function paintHead() {
  const main = TAB_ORDER.includes(curTab);
  $('#hdBack').hidden = main; $('#hdGear').hidden = !main;
  $('#recBadge').hidden = !S.rec || curTab === 'home';
  document.querySelector('header').classList.toggle('inner', !main);
  $('#hdTitle').textContent = curTab === 'home' ? dayTxt(today()) : curTab === 'stl' ? '정산' : curTab === 'inc' ? '내 기록' : curTab === 'data' ? DATA_TITLE[dataG] : curTab === 'shop' ? '용품' : '설정';
}
$('#hdGear').onclick = () => show('all');
$('#recBadge').onclick = () => show('home');
function navDir(a, b) {
  const x = TAB_ORDER.indexOf(a), y = TAB_ORDER.indexOf(b);
  document.body.classList.toggle('dirR', x >= 0 && y >= 0 && y > x);
  document.body.classList.toggle('dirL', x >= 0 && y >= 0 && y < x);
}
/* 뒤로가기: 폰의 뒤로가기를 눌러 한 단계씩 올라온다(창 → 큰 지도 → 안쪽 화면 → 오늘). 오늘에서만 앱이 내려간다.
   원리: 화면이 한 단계 깊어질 때마다 기록 한 칸을 쌓고(pushState), 뒤로가기가 오면 한 칸 줄이며 그 단계를 닫는다. */
try { history.scrollRestoration = 'manual'; } catch (e) { } // 한 칸 줄일 때 브라우저가 옛 스크롤 자리로 보내지 않게
const NAV = { D: 0, skip: false };
const SHEET_CLOSE = { bragSheet: '#bgClose', askSheet: '#askNo', helpSheet: '#helpOk' };
const sheetsOpen = () => $$('.sheet.show');
function navWant() {
  return tabDepth(curTab) + sheetsOpen().length + (mapHost ? 1 : 0) + ($('#onb').classList.contains('show') && ONB.from !== 'first' ? 1 : 0);
}
function navSync() {
  const d = navWant();
  if (d > NAV.D) { for (let i = NAV.D; i < d; i++) { try { history.pushState({ d: i + 1 }, ''); } catch (e) { } } NAV.D = d; }
  else if (d < NAV.D) { NAV.skip = true; setTimeout(() => { NAV.skip = false; }, 600); try { history.go(d - NAV.D); } catch (e) { NAV.skip = false; } NAV.D = d; }
}
function navStep() { // 한 단계 위로
  const sh = sheetsOpen();
  if (sh.length) { const top = sh[sh.length - 1], b = $(SHEET_CLOSE[top.id] || '#none'); if (b) b.click(); else top.classList.remove('show'); return; }
  if ($('#onb').classList.contains('show')) { if (ONB.from !== 'first') onbClose(); return; }
  if (mapHost) return mapClose();
  if (curTab === 'data' || curTab === 'shop') return show('all');
  if (curTab === 'all') return show(mainTab);
  if (curTab !== 'home') show('home');
}
function navBack() { if (NAV.D > 0) history.back(); else navStep(); }
addEventListener('popstate', () => {
  if (NAV.skip) { NAV.skip = false; return; }
  NAV.D = Math.max(0, NAV.D - 1); navStep(); setTimeout(navSync, 80);
});
{ const mo = new MutationObserver(() => navSync());
  $$('.sheet').forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
  mo.observe($('#onb'), { attributes: true, attributeFilter: ['class'] }); }
$('#hdBack').onclick = navBack;

/* 작은 물음표: 설명은 한 줄만 두고, 더 알려 줄 것은 창으로 */
function helpName(q) {
  const host = q.closest('label,h3,h2,.lbl,.sub,summary,li,p') || q.parentElement;
  let t = '';
  if (host) { const c = host.cloneNode(true); c.querySelectorAll('.qm,button,select,input').forEach(n => n.remove()); t = c.textContent.replace(/\s+/g, ' ').trim(); }
  if (!t || t.length > 22) { const h = q.closest('.blk,details,.dg,section'); const hh = h && h.querySelector('h3,summary,h2'); if (hh) { const c = hh.cloneNode(true); c.querySelectorAll('.qm').forEach(n => n.remove()); const t2 = c.textContent.replace(/\s+/g, ' ').trim(); if (t2) t = t2; } }
  return (t && t.length <= 26) ? t : '설명';
}
function openHelp(txt, title) { $('#helpT').textContent = title || '설명'; $('#helpB').textContent = txt; $('#helpSheet').classList.add('show'); }
/* 켜기/끄기 고르개 → 스위치 */
function mkSwitches() {
  for (const id of ['hzAskSel', 'doorOnSel', 'doorVoiceSel', 'clipUpSel']) {
    const s = document.getElementById(id); if (!s) continue;
    let b = s.nextElementSibling; if (!b || !b.classList.contains('swc')) { b = document.createElement('button'); b.type = 'button'; b.className = 'swc'; b.setAttribute('role', 'switch'); b.innerHTML = '<i></i>'; s.after(b); b.onclick = () => { s.value = s.value === '1' ? '0' : '1'; s.dispatchEvent(new Event('change', { bubbles: true })); sync(); }; s.classList.add('swHid'); const l = document.querySelector('label[for="' + id + '"]'); if (l) { l.classList.add('swLbl'); const w = document.createElement('div'); w.className = 'swRow'; l.before(w); w.append(l, b); } }
    function sync() { b.setAttribute('aria-checked', s.value === '1' ? 'true' : 'false'); b.classList.toggle('on', s.value === '1'); }
    s.addEventListener('change', sync); sync(); b.sync = sync;
  }
}
mkSwitches();
for (const id of ['gVoice', 'gInc', 'ovOn']) {
  const inp = document.getElementById(id); if (!inp) continue;
  const row = inp.closest('label'); if (!row) continue;
  row.classList.add('swRow'); inp.hidden = true;
  const b = document.createElement('button'); b.type = 'button'; b.className = 'swc'; b.setAttribute('role', 'switch'); b.innerHTML = '<i></i>';
  const sync = () => { b.classList.toggle('on', inp.checked); b.setAttribute('aria-checked', inp.checked ? 'true' : 'false'); };
  b.sync = sync; b.onclick = e => { e.preventDefault(); e.stopPropagation(); inp.checked = !inp.checked; inp.dispatchEvent(new Event('change', { bubbles: true })); sync(); };
  row.append(b); inp.addEventListener('change', sync); sync();
}
// 운행 중 다른 앱 위에 뜨는 시간·km 창 (안드로이드 앱 안에서만)
function ovPaint() {
  const inp = $('#ovOn'), note = $('#ovNote'); if (!inp || !NATIVE || typeof Android.overlayState !== 'function') return;
  try {
    // 스위치는 폰의 ‘다른 앱 위에 표시’ 허용과 늘 같게: 허용이 꺼져 있으면 꺼진 것으로 보인다
    const st = JSON.parse(Android.overlayState());
    inp.checked = !!(st.on && st.can);
    if (st.lost) {
      note.hidden = false;
      note.textContent = '폰 설정에서 ‘다른 앱 위에 표시’가 꺼져 있어요. 스위치를 켜면 허용 화면이 열려요.';
    } else { note.hidden = true; note.textContent = ''; }
    document.querySelectorAll('.swc').forEach(b => b.sync && b.sync());
  } catch (e) { }
}
if (NATIVE && $('#ovOn')) {
  $('#ovOn').onchange = () => { try { Android.overlaySet($('#ovOn').checked); } catch (e) { } setTimeout(ovPaint, 600); };
  ovPaint();
}
setInterval(() => document.querySelectorAll('.swc').forEach(b => b.sync && b.sync()), 700);
/* 창 위쪽(손잡이·제목 줄)을 잡고 아래로 끌면 창이 따라 내려오고, 충분히 끌면 닫힌다. 적는 칸을 만지다 닫히지 않게 위쪽에서만 */
for (const [id, x] of Object.entries({ bragSheet: '#bgClose', helpSheet: '#helpOk' })) {
  const inn = $('#' + id + ' .in'); let y0 = null, dy = 0;
  const back = () => { inn.style.transition = 'transform .2s ease'; inn.style.transform = ''; setTimeout(() => { inn.style.transition = ''; }, 220); };
  inn.addEventListener('touchstart', e => { const t = e.touches[0]; dy = 0; y0 = e.touches.length === 1 && inn.scrollTop <= 0 && t.clientY - inn.getBoundingClientRect().top < 72 && !e.target.closest('button,a,input,select,textarea') ? t.clientY : null; }, { passive: true });
  inn.addEventListener('touchmove', e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); if (dy > 4 && e.cancelable) e.preventDefault(); inn.style.transition = 'none'; inn.style.transform = dy ? 'translateY(' + dy + 'px)' : ''; }, { passive: false });
  inn.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; if (dy > 90) { inn.style.transition = inn.style.transform = ''; $(x).click(); } else back(); });
  inn.addEventListener('touchcancel', () => { if (y0 != null) { y0 = null; back(); } });
}
$('#helpOk').onclick = () => $('#helpSheet').classList.remove('show');
$('#helpSheet').onclick = e => { if (e.target === $('#helpSheet')) $('#helpSheet').classList.remove('show'); };
document.addEventListener('click', e => { const q = e.target.closest('.qm'); if (!q) return; e.preventDefault(); e.stopPropagation(); openHelp(q.dataset.h, helpName(q)); }, true);

/* 짧은 진동: 누르면 8ms, 기록 시작·끝은 18ms */
document.addEventListener('click', e => { const b = e.target.closest('button,.btn,.allRow,.chip,summary'); if (b && !b.disabled) buzz(b.id === 'recBtn' ? 18 : 8); }, true);

/* 옆으로 넘기기: 아래 탭 순서대로 좌우로 밀면 옆 탭 (지도·입력칸·달력은 빼고) */
{ let sx = 0, sy = 0, st = 0, ok = false;
  const blocked = t => !!t.closest('#map,.leaflet-container,input,select,textarea,.cal,.rMap,.holdBtn,[data-noswipe]');
  document.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); ok = e.touches.length === 1 && !blocked(e.target) && !sheetsOpen().length && !$('#onb').classList.contains('show') && TAB_ORDER.includes(curTab); }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!ok) return; ok = false; const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - st > 700) return;
    const i = TAB_ORDER.indexOf(curTab) + (dx < 0 ? 1 : -1); if (i >= 0 && i < TAB_ORDER.length) { buzz(8); show(TAB_ORDER[i]); }
  }, { passive: true }); }

/* 숨은 개발자 메뉴: 도움말과 앱 정보에서 버전을 7번 누르면 켜지고 꺼져요 */
const devMode = () => localStorage.getItem('devMode') === '1';
function paintDev() { $$('.devOnly').forEach(e => { if (e.id !== 'clipDev') e.hidden = !devMode(); }); if ($('#clipCard') && !$('#clipCard').hidden) paintClipCard(); }
{ let n = 0, t0 = 0;
  $('#verTap').onclick = () => { const now = Date.now(); if (now - t0 > 3000) n = 0; t0 = now; n++; if (n >= 7) { n = 0; lsSet('devMode', devMode() ? '0' : '1'); paintDev(); toast(devMode() ? '개발자 메뉴를 켰어요.' : '개발자 메뉴를 껐어요.'); buzz(18); } }; }
paintDev();
/* 링크 없는 용품 코너는 숨긴다 */
loadShop().then(d => { const has = (d.items || []).some(x => x && x.title && !x.hide && safeUrl(x.url)); $('#shopRow').hidden = !has; $$('.adslot').forEach(e => { e.hidden = !has; }); }).catch(() => { $('#shopRow').hidden = true; });

/* 첫 로고: 0.7초 */
setTimeout(() => { const sp = $('#splash'); if (sp && sp.parentNode) sp.parentNode.removeChild(sp); }, 780);

/* 설정 안쪽 화면의 줄 버튼에 왼쪽 그림 붙이기 */
{
  const RI = { exMake: 'download', exDrive: 'share', exShare: 'share', bbTest: 'signal', bbFast: 'minus', bbSlow: 'plus', bbForget: 'x', clipRefresh: 'film', cgLiveBtn: 'signal', cgRawBtn: 'signal', cgStop: 'stop-circle', cgRevoke: 'shield-alert', cgAgain: 'play-circle', doorClear: 'trash', devErase: 'trash', cgErase: 'trash', wipe: 'trash', vwKeySave: 'check', vwKeyDel: 'trash', wxKeySave: 'check', wxKeyDel: 'trash', liveSave: 'check', liveNow: 'share', liveOff: 'trash' };
  for (const [id, n] of Object.entries(RI)) { const b = document.getElementById(id); if (b && !b.querySelector('.ic')) b.insertAdjacentHTML('afterbegin', IC(n)); }
}
/* ---------- 시작 ---------- */
// 앱 버전: 화면·기능을 바꿔 새로 내놓을 때마다 1씩 올려요 (sw.js 의 '// 앱 버전' 도 같이. 시험이 확인해요)
// 안드로이드 versionName 은 '앱 버전.빌드 번호'. APP_BUILD 는 앱 파일을 만들 때 빌드 번호로 바뀌어요 (웹앱은 0).
(async () => {
  const standalone = NATIVE || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  show('home');
  if (!localStorage.getItem('onbDone')) onbOpen('first'); // 처음 한 번만. 나중에 하겠다고 했으면 시작을 누를 때 다시 묻는다
  else if (NATIVE) { try { Android.onbDone(true); } catch (e) { } }
  if (NATIVE) {
    $('#battBtn').onclick = () => Android.batteryOpt();
    const st = nstat();
    if (st.rec) { localStorage.removeItem('openTrip'); await restoreNative(st); }
    else await syncNative(); // 앱이 꺼진 사이 쌓인 기록 가져오기

    paintBkLast(); paintAd();
    try { if (typeof Android.takeOpenRec === 'function' && Android.takeOpenRec() === '1') window.nativeOpenRec(); } catch (e) { }
    try { if (typeof Android.takeResumed === 'function' && Android.takeResumed() === '1') toast('꺼졌던 운행을 이어서 기록해요. 끝난 운행이면 공을 길게 눌러 끝내 주세요.', 8000); } catch (e) { }
    try { const wa = typeof Android.takeWidgetAct === 'function' ? Android.takeWidgetAct() : ''; if (wa) setTimeout(() => window.nativeWidgetAct(wa), 600); } catch (e) { }
    widgetPush();
    // 아직 자동 백업을 한 번도 안 했으면, 지금까지의 기록을 전부 한 번 저장해 둔다
    if (!st.rec && !localStorage.getItem('autoBk')) setTimeout(() => autoBackup('first').catch(() => { }), 9000);
  }
  document.querySelectorAll('.appVerTxt').forEach(e => { e.textContent = APP_VER_TXT; });
  // 갑자기 닫혀서 끝나지 않은 기록 정리
  const open = Number(localStorage.getItem('openTrip'));
  let offerDays = [];
  if (open) {
    const trips = await range('trips');
    const tr = trips.find(x => x.id === open);
    if (tr && !tr.end) {
      const pts = await range('points', tr.t);
      const mine = pts.filter(p => p.trip === open);
      let d = 0;
      for (let i = 1; i < mine.length; i++) { const x = hav(mine[i - 1], mine[i]); if (x < 500 && mine[i].acc <= 35) d += x; }
      const endT = mine.length ? mine[mine.length - 1].t : tr.t;
      await put('trips', { ...tr, end: endT, dist: Math.round(d) });
      const bumps = await range('bumps', tr.t);
      offerDays = GolmokHazard.closeOfferDays(bumps.filter(b => b.trip === open).map(b => b.t), dayKey);
      S.trip = open;
      toast('지난 기록이 중간에 끊겨서 거기까지 저장해 두었어요.', 4500);
    }
    localStorage.removeItem('openTrip');
  }
  await loadSkew();
  paintSkew();
  for (const day of offerDays) {
    if (S.rec) break;
    await maybeOfferBlackbox(day);
  }
  if (!S.rec) bbAuto('open').catch(() => { });
  refresh();
  wxSweep().catch(() => { });
  if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})().catch(e => toast('시작 오류: ' + e.message, 6000));
$('#vwKeyIn').value = localStorage.getItem('vwKey') ? '저장됨 (바꾸려면 새 키 붙여넣기)' : '';
$('#vwKeySave').onclick = () => { const v = $('#vwKeyIn').value.trim(); if (!v || v.startsWith('저장됨')) return toast('새 키를 붙여 넣어 주세요.'); lsSet('vwKey', v); sessionStorage.removeItem('vwBad'); $('#vwKeyIn').value = '저장됨 (바꾸려면 새 키 붙여넣기)'; setBase(); tileMemo.clear(); toast('저장했어요. 지도가 브이월드로 바뀌어요.'); };
$('#vwKeyDel').onclick = () => { localStorage.removeItem('vwKey'); sessionStorage.removeItem('vwBad'); $('#vwKeyIn').value = ''; setBase(); tileMemo.clear(); toast('키를 지웠어요. 기본 지도(OpenStreetMap)로 돌아가요.'); };

/* ===== 별빛 배경: 앱이 직접 그린다. 별 자리는 고정(같은 씨앗), 글자·숫자 둘레에는 별 없음, 몇 개만 아주 느리게 반짝 ===== */
{
  const cv = document.createElement('canvas'); cv.id = 'stars'; cv.setAttribute('aria-hidden', 'true'); document.body.prepend(cv);
  const ctx = cv.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1, stars = [], textEls = new Set();
  const rng = (a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(20261218);
  function build() {
    const w = innerWidth, h = innerHeight; if (!w || !h) return;
    dpr = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); W = w; H = h;
    const want = Math.round(w * h / 9500), minD = Math.sqrt(w * h / want) * 0.78, r = rng; stars = [];
    for (let tries = 0; stars.length < want && tries < want * 40; tries++) {
      const x = 18 + r() * (w - 36), y = 18 + r() * (h - 36);
      if (stars.some(s => (s.x - x) ** 2 + (s.y - y) ** 2 < minD * minD)) continue;
      stars.push({ x, y, r: 0.8 + r() * r() * 1.7, a: 0.42 + r() * 0.5, tw: 0, ph: 0, per: 0 });
    }
    // 몇 개(약 8분의 1)만 아주 느리게 반짝 (주기 8~16초)
    stars.forEach((s, i) => { if (i % 8 === 3 && !still) { s.tw = 1; s.ph = r() * 6.28; s.per = 8000 + r() * 8000; } });
  }
  // 별이 글자 옆에 찍히면 소수점처럼 보인다. 지금 보이는 글자 둘레는 모두 비운다 (화면이 바뀔 때만 다시 찾는다)
  function scanText() {
    textEls = new Set();
    document.querySelectorAll('main section.tab.show, .hd').forEach(root => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) if (w.currentNode.data.trim()) textEls.add(w.currentNode.parentElement);
    });
  }
  const rg = document.createRange();
  function draw(now) {
    if (!W) return; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const rects = [];
    for (const el of textEls) { if (!el.isConnected) continue; rg.selectNodeContents(el); const b = rg.getBoundingClientRect(); if (b.width && b.bottom > 0 && b.top < H) rects.push(b); }
    for (const s of stars) {
      if (rects.some(b => { const m = b.height > 30 ? 26 : 13; return s.x > b.left - m && s.x < b.right + m && s.y > b.top - m && s.y < b.bottom + m; })) continue;
      let a = s.a; if (s.tw) a *= 0.55 + 0.45 * Math.sin(now / s.per * 6.28 + s.ph);
      ctx.beginPath(); ctx.fillStyle = 'rgba(255,244,222,' + a.toFixed(3) + ')'; ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
  }
  const loop = now => { if (!document.hidden) draw(now); };
  build(); scanText(); draw(performance.now());
  addEventListener('resize', () => { build(); draw(performance.now()); });
  addEventListener('scroll', () => requestAnimationFrame(loop), { passive: true, capture: true });
  let mt = 0; new MutationObserver(rs => {
    if (rs.every(r => r.type !== 'attributes' && textEls.has(r.target.nodeType === 3 ? r.target.parentElement : r.target))) return; // 숫자만 바뀐 것(1초 시계 등)은 다시 찾지 않는다
    clearTimeout(mt); mt = setTimeout(() => { scanText(); draw(performance.now()); }, 350);
  }).observe(document.querySelector('main'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  // 주기가 8~16초라 1초 2번이면 충분하다. 기록 중이거나 30초 넘게 안 만졌으면 반짝임을 쉰다 (켜 두기만 해도 배터리를 쓰지 않게)
  let touched = performance.now(); addEventListener('pointerdown', () => { touched = performance.now(); }, { passive: true, capture: true });
  setInterval(() => { if (!document.hidden && !S.rec && performance.now() - touched < 30000 && stars.some(s => s.tw)) draw(performance.now()); }, 500);
  window.__stars = { redraw: () => { scanText(); draw(performance.now()); } };
}

/* ---------- 점 공 (thinking-orbs 엔진 · MIT) + 아래 탭 점 ---------- */
const ORB_LIME = [200, 254, 60], ORB_GRAY = [140, 150, 135];
const ORB_ST = {
  rec: { idle: { sp: .18, al: .72, dot: .85, gray: 0, glow: .35 }, on: { sp: 1, al: 1, dot: 1.12, gray: 0, glow: 1 }, paused: { sp: 0, al: .72, dot: .9, gray: 1, glow: 0 } },
  mic: { idle: { sp: 0, al: .5, dot: .95, gray: 1, glow: 0 }, on: { sp: 1, al: 1, dot: 1.1, gray: 0, glow: 1 }, paused: { sp: 0, al: .5, dot: .95, gray: 1, glow: 0 } }
};
const ORBS = [];
function orbReady() { return window.ThinkingOrbs && ThinkingOrbs.MODE_FRAMES; }
function addOrb(sel, cfg) {
  const cv = $(sel); if (!cv || !orbReady()) return;
  const base = ThinkingOrbs.resolvePreset('solving', 64);
  ORBS.push({ cv, ctx: cv.getContext('2d'), cfg, fn: ThinkingOrbs.MODE_FRAMES[base.mode], opts: { ...base.opts, latRings: cfg.lat, lonDensity: cfg.lon, moveCount: cfg.move }, speed: base.speed * .7, t: .6, key: '', from: null, to: null, t0: 0, dur: 600, cur: { ...ORB_ST[cfg.kind].idle } });
}
const ssm = x => x * x * (3 - 2 * x);
function orbParams(o, now) {
  const k = orbKey(o);
  if (k !== o.key) { o.from = { ...o.cur }; o.to = ORB_ST[o.cfg.kind][k]; o.t0 = now; o.dur = k === 'paused' ? 1600 : 600; o.key = k; }
  const e = ssm(Math.min(1, (now - o.t0) / o.dur));
  for (const p in o.to) o.cur[p] = o.from[p] + (o.to[p] - o.from[p]) * e;
  return o.cur;
}
function drawOrb(o, now, dt, reduce) {
  const cv = o.cv, w = cv.clientWidth; if (!w) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1), px = Math.round(w * dpr);
  const resized = cv.width !== px || cv.height !== px;
  if (resized) { cv.width = px; cv.height = px; }
  const c = orbParams(o, now), ctx = o.ctx, S0 = 300, k = px / S0;
  // 모양이 안 바뀌는 공은 다시 그리지 않는다 (멈춘 공을 1초에 33번 그리던 것 → 0번)
  const go = reduce ? 0 : c.sp * (o.cfg.kind === 'mic' ? 1 : orbPace(o, now));
  const still = !(o.speed * go > 0) && now - o.t0 > o.dur && !(o.cfg.kind === 'mic' && vHolding);
  if (still && o.still && !resized) return;
  o.still = still;
  o.t += dt * o.speed * go;
  const fr = o.fn(S0, o.t, o.opts);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, px, px);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const m = o.cfg.dotMul * c.dot * (o.cfg.kind === 'mic' ? 1 + vLevelS * .45 : 1), cx = S0 / 2;
  if (c.glow > .01) {
    const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, 140);
    g.addColorStop(0, 'rgba(200,254,60,' + (.26 * c.glow).toFixed(3) + ')'); g.addColorStop(.6, 'rgba(200,254,60,' + (.1 * c.glow).toFixed(3) + ')'); g.addColorStop(1, 'rgba(200,254,60,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S0, S0);
  }
  const rgb = ORB_LIME.map((v, i) => Math.round(v + (ORB_GRAY[i] - v) * c.gray)).join(',');
  // 점 수백 개를 하나씩 칠하지 않고, 밝기가 같은 점끼리 모아 한 번에 칠한다 (보이는 모습은 같고 배터리를 덜 쓴다)
  const by = [];
  for (const d of fr.dots) {
    const a = Math.min(1, (d.a == null ? 1 : d.a) * (.32 + .68 * (1 - d.white)) * 1.35) * c.al;
    if (a < .02) continue;
    const b = Math.max(1, Math.round(a * 24)); (by[b] || (by[b] = [])).push(d);
  }
  by.forEach((ds, b) => {
    ctx.fillStyle = 'rgba(' + rgb + ',' + (b / 24).toFixed(3) + ')'; ctx.beginPath();
    for (const d of ds) { const half = d.r * 1.25 * m, w2 = half * 2; if (ctx.roundRect) ctx.roundRect(d.x - half, d.y - half, w2, w2, half * .9); else ctx.rect(d.x - half, d.y - half, w2, w2); }
    ctx.fill();
  });
}
let orbLast = 0, orbRaf = 0;
// 도는 공만 그린다: 말하는 중·바뀌는 중·막 만졌을 때의 기록 중에는 1초 30번, 아주 천천히 도는 쉬는 공은 1초 12번쯤.
// 30초 넘게 안 만지면 쉬는 공은 멈추고, 기록 중 공은 5초마다 한 번씩만 돌아서 기록 중임을 알린다 (화면을 한 번 그릴 때마다 배터리를 쓴다).
// 보이는 공이 모두 멈춰 있으면 아예 그리지 않고, 화면을 만지거나 상태가 바뀌면 다시 시작한다.
const ORB_AWAKE = 30000;
let orbTouched = performance.now();
const orbAwake = now => Math.max(0, Math.min(1, (orbTouched + ORB_AWAKE + 1000 - now) / 1000)); // 1 = 돎, 마지막 1초 동안 서서히 0
const ORB_BEAT = 5000, ORB_TURN = 1300;
const orbBeat = now => (now - orbTouched - ORB_AWAKE - 1000) % ORB_BEAT; // 안 만지는 동안 지금이 몇 번째 ms 인지 (0~ORB_TURN 이면 도는 때)
function orbPace(o, now) { // 지금 도는 빠르기 (0 = 멈춤)
  const a = orbAwake(now); if (a > 0 || o.key !== 'on') return o.key === 'paused' ? 1 : a;
  const b = orbBeat(now); return b < ORB_TURN ? 1.5 * Math.sin(Math.PI * b / ORB_TURN) : 0;
}
const orbTurning = now => vHolding || ORBS.some(o => o.key && now - o.t0 <= o.dur);
const orbGap = now => orbTurning(now) ? 26 : S.rec && !S.paused ? (orbAwake(now) ? 26 : 40) : 70;
const orbReduce = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches);
const orbKey = o => o.cfg.kind === 'mic' ? (vHolding ? 'on' : 'idle') : !S.rec ? 'idle' : S.paused ? 'paused' : 'on';
const orbMoves = o => o.cv.clientWidth > 0 && (!o.still || o.key !== orbKey(o) || o.cfg.kind !== 'mic' && ORB_ST[o.cfg.kind][o.key].sp > 0 && !orbReduce() && orbPace(o, performance.now()) > 0 || o.cv.width !== Math.round(o.cv.clientWidth * Math.min(3, window.devicePixelRatio || 1)));
let orbT = 0;
function orbNext(ms) { orbRaf = 1; clearTimeout(orbT); orbT = setTimeout(() => { if (document.hidden) return; if (ORBS.some(orbMoves)) orbRaf = requestAnimationFrame(orbLoop); else orbNext(orbRest()); }, ms); }
// 다음에 볼 때까지 쉬는 시간: 도는 공이 있으면 그리는 간격, 모두 멈췄으면 0.4초(기록 중이면 다음에 돌 때가 먼저 오면 그때)
function orbRest() { const now = performance.now(); if (ORBS.some(orbMoves)) return orbGap(now); return S.rec && !S.paused && !orbAwake(now) ? Math.max(16, Math.min(400, ORB_BEAT - orbBeat(now) + 8)) : 400; }
function orbLoop(now) {
  const dt = Math.min(.1, Math.max(0, now - orbLast) / 1000), reduce = orbReduce(); orbLast = now;
  for (const o of ORBS) drawOrb(o, now, dt, reduce);
  orbNext(orbRest());
}
function orbStart() { if (!orbRaf && ORBS.length) { orbTouched = orbLast = performance.now(); orbRaf = requestAnimationFrame(orbLoop); } }
function orbStop() { if (orbRaf > 1) cancelAnimationFrame(orbRaf); clearTimeout(orbT); orbRaf = 0; }
addEventListener('pointerdown', () => { orbTouched = performance.now(); }, { passive: true, capture: true });
addEventListener('click', () => { if (orbRaf === 1 && !document.hidden) orbNext(30); });
document.addEventListener('visibilitychange', () => { if (document.hidden) orbStop(); else orbStart(); });
function navDotMove() {
  const d = $('#navDot'), b = $('nav button.sel'), n = $('#nav'); if (!d || !n.offsetHeight) return; /* 적는 동안 메뉴 줄이 숨어 있으면 자리를 잴 수 없다 */ d.hidden = !b; if (!b) return;
  const r = b.getBoundingClientRect(), nr = n.getBoundingClientRect();
  if (!r.width) return;
  d.style.transform = 'translateX(' + (r.left - nr.left + r.width / 2 - d.offsetWidth / 2).toFixed(1) + 'px)';
  clearTimeout(navDotMove.t); navDotMove.t = setTimeout(() => { const b2 = $('nav button.sel'); if (!b2) return; const r2 = b2.getBoundingClientRect(), n2 = $('#nav').getBoundingClientRect(); d.style.transform = 'translateX(' + (r2.left - n2.left + r2.width / 2 - d.offsetWidth / 2).toFixed(1) + 'px)'; }, 700);
}
addOrb('.orbR', { kind: 'rec', lat: 12, lon: 31, move: 6, dotMul: 1 });
addOrb('.orbM', { kind: 'mic', lat: 8, lon: 22, move: 6, dotMul: 1.1 });

orbStart();
navDotMove(); setTimeout(() => { navDotMove(); const d = $('#navDot'); if (d) d.classList.add('go'); }, 60);
window.addEventListener('resize', navDotMove);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(navDotMove);

}
