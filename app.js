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
/* 화면 모양: 'uiMode' 가 '1' 이면 예전 화면, 없거나 '2' 면 새 화면(홈·가운데 운행·전체). 자료는 똑같고 보이는 틀만 바뀐다 */
const UI2 = () => true;
/* 아이콘(선 한 세트, index.html 맨 위 symbol). 이모지는 쓰지 않는다 — DESIGN.md */
const IC = n => '<svg class="ic"><use href="#i-' + n + '"/></svg>';
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { } };
let curTab = 'inc', dataG = 'ex';
if (UI2()) {
  document.body.classList.add('ui2'); curTab = 'home';
  $$('section.tab').forEach(s => s.classList.toggle('show', s.id === 't-home'));
  $$('nav button').forEach(b => { const on = b.dataset.t === 'home'; b.classList.toggle('sel', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
}
let toastT;
function toast(m, ms = 2600) { const e = $('#toast'); e.textContent = m; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = 'none', ms); }
/* 작은 저장 칸(localStorage, 약 5MB)에 쓴다. 꽉 차면 조용히 넘어가지 않고 한 번 알린다 */
let lsFullAt = 0;
function lsSet(k, v) {
  try { localStorage.setItem(k, v); return true; }
  catch (e) { if (Date.now() - lsFullAt > 6e5) { lsFullAt = Date.now(); toast('휴대폰 작은 저장 칸이 꽉 차서 입구 노트·날씨 기록을 더 저장하지 못했어요. 설정 → 자료에서 확인해 주세요.', 7000); } return false; }
}
const lsKB = () => { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch (e) { } return Math.round(n * 2 / 1024); };
/* 비밀번호 칸이 있는 묻기 창: 확인이면 넣은 글자(빈 글자 포함), 취소면 null */
async function askText(title, body, yes, no, ph) {
  const box = $('#askIn');
  box.value = ''; box.placeholder = ph || ''; box.hidden = false;
  try { const ok = await ask(title, body, yes, no); return ok ? box.value.trim() : null; }
  finally { box.hidden = true; box.value = ''; }
}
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
const S = { paused: false, pausedMs: 0, pauseAt: 0, pauses: [], rec: false, trip: null, watch: null, last: null, lastGood: null, dist: 0, bumps: 0, stops: 0, fix: null, wake: null, timer: null, hiddenAt: 0 };
const M = { n: 0, sq: 0, max: 0, gx: 0, gy: 0, gz: 0, on: false, lastBump: 0, bump: { last: 0, holdUntil: 0, prev: null } };
const HZ = { prev: null, lastBrake: 0, lastSwerve: 0, last: 0, bears: [] };
let bbSkewMem = 0, bbSkewSet = false;
let bbAutoSkew = null, bbBusy = false, bbLast = ''; // bbAutoSkew: 블랙박스 시계를 직접 읽어 잰 차이(ms, 블랙박스 − 휴대폰). 못 읽었으면 null
const APP_VER = 65, APP_BUILD = 0;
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
  if (!M.on) { M.on = true; setPill('#pSen', '센서 켜짐', 'on'); }
  const now = Date.now();
  if (!NATIVE && S.rec && !S.paused) {
    const f = S.fix;
    const bump = GolmokHazard.noteBump(M.bump, { t: now, ms2: m, gx: g && g.x != null ? g.x : null, gy: g && g.y != null ? g.y : null, gz: g && g.z != null ? g.z : null, speedMps: f && typeof f.spd === 'number' ? f.spd : null }, sens);
    if (bump) {
      S.bumps++; $('#nBump').textContent = S.bumps;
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

function setPill(sel, text, cls) { const e = $(sel); e.textContent = text; e.className = 'pill' + (cls ? ' ' + cls : ''); }

function onPos(p) {
  const c = p.coords, t = p.timestamp || Date.now();
  const f = { lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy), alt: c.altitude, spd: c.speed, hdg: c.heading };
  S.fix = { ...f, t }; meSet(S.fix);
  setPill('#pGps', 'GPS ' + f.acc + 'm', f.acc <= 20 ? 'on' : f.acc <= 50 ? 'mid' : 'bad');
  $('#nAcc').textContent = f.acc;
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
  buf.push(pt); S.last = pt; noteFix(pt);
  if (pt.hdg != null) { HZ.bears.push({ t: pt.t, hdg: pt.hdg, acc: pt.acc }); if (HZ.bears.length > 8) HZ.bears.shift(); }
  $('#nDist').textContent = (S.dist / 1000).toFixed(1);
  $('#nSpd').textContent = pt.spd == null ? '–' : Math.round(pt.spd * 3.6);
  kgCheck(); kgRecUI(kgBase + S.dist);
  if (live) live.addPoint(pt);
}
function onPosErr(e) {
  if (e.code === 1) { setPill('#pGps', '위치 거절됨', 'bad'); S.gpsNo = true; if (S.rec && !S.last) dropRec().catch(() => { }); toast('위치를 허용해야 기록할 수 있어요. 자료 탭 > 사용법을 봐 주세요.', 6000); }
  else setPill('#pGps', 'GPS 찾는 중', 'mid');
}
function startGps() { if (S.watch != null) return; if (!navigator.geolocation) { toast('이 브라우저는 위치를 지원하지 않아요.'); return; } S.gpsNo = false; S.watch = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }); }
function stopGps() { if (S.watch != null) navigator.geolocation.clearWatch(S.watch); S.watch = null; }

async function motionPermission() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') { setPill('#pSen', '센서 거절됨', 'bad'); toast('흔들림 센서를 허용하지 않아 경로만 기록해요.', 4000); return; }
    }
    window.addEventListener('devicemotion', onMotion);
  } catch (e) { setPill('#pSen', '센서 안 됨', 'bad'); }
}
async function wakeOn() {
  try { if ('wakeLock' in navigator) { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); $('#wakeMsg').textContent = '기록 중에는 화면이 자동으로 꺼지지 않게 해 두었어요. 그래도 자동 잠금을 ‘안 함’으로 두면 더 안전해요.'; return; } } catch (e) { }
  $('#wakeMsg').textContent = '화면이 꺼지지 않게 설정 → 디스플레이 및 밝기 → 자동 잠금 → ‘안 함’으로 바꿔 주세요.';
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
    $('#nDist').textContent = (S.dist / 1000).toFixed(1); kgRecUI(kgBase + S.dist);
    $('#nBump').textContent = st.bumps || 0;
    $('#nSpd').textContent = st.spd >= 0 ? Math.round(st.spd * 3.6) : '–';
    $('#nAcc').textContent = st.acc >= 0 ? st.acc : '–';
    if (st.acc >= 0 && st.fixAge >= 0 && st.fixAge < 15000) setPill('#pGps', 'GPS ' + st.acc + 'm', st.acc <= 20 ? 'on' : st.acc <= 50 ? 'mid' : 'bad');
    else setPill('#pGps', 'GPS 찾는 중', 'mid');
    setPill('#pSen', '백그라운드 기록 중', 'on');
    if (st.paused) { setPill('#pGps', '일시정지', 'mid'); setPill('#pSen', '일시정지', 'mid'); } // 쉬는 동안은 위치와 센서를 끈다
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
function paintPause() {
  const pb = $('#pauseBtn'), hint = $('#recHint');
  document.body.classList.toggle('is-paused', !!(S.rec && S.paused));
  if (pb) { pb.hidden = !S.rec; pb.classList.toggle('on', S.paused); pb.setAttribute('aria-pressed', S.paused ? 'true' : 'false'); pb.innerHTML = IC(S.paused ? 'play' : 'pause') + '<span>' + (S.paused ? '운행 다시 시작' : '일시정지') + '</span>'; }
  if (hint && S.rec) hint.textContent = S.paused ? '일시정지 중 · 기록하지 않아요' : '정지하려면 길게 누르세요';
}
function resetPause() { Object.assign(S, { paused: false, pausedMs: 0, pauseAt: 0, pauses: [] }); }
function endPause() { if (S.paused) { const n = Date.now(); S.pausedMs += n - S.pauseAt; S.pauses.push([S.pauseAt, n]); S.paused = false; } }
function togglePause() {
  if (!S.rec) return;
  const n = Date.now();
  if (!S.paused) { S.paused = true; S.pauseAt = n; S.lastGood = null; S.last = null; HZ.prev = null; }
  else endPause();
  if (NATIVE) { try { Android.pause && Android.pause(S.paused); } catch (e) { } }
  paintPause();
  toast(S.paused ? '일시정지했어요. 다시 누르면 같은 기록으로 이어져요.' : '운행을 다시 시작했어요.');
}
function setRecFace(on) {
  const b = $('#recBtn');
  b.classList.toggle('on', !!on);
  b.classList.remove('holding');
  b.style.setProperty('--p', '0');
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.setAttribute('aria-label', on ? '기록 중. 길게 누르면 정지' : '기록 시작');
  const hint = $('#recHint');
  if (hint) hint.textContent = on ? '정지하려면 길게 누르세요' : '눌러서 기록을 시작해요';
  document.body.classList.toggle('is-rec', !!on);
  const badge = $('#recBadge');
  if (badge) badge.hidden = !on;
  const nl = $('#navRecLbl'); if (nl) nl.textContent = on ? '운행 중' : '운행';
  const hl = $('#hRideLbl'); if (hl) hl.textContent = on ? '운행 중 보기' : '운행 시작';
  paintDock();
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
  $('#wakeMsg').textContent = '화면을 꺼도, 배달앱을 써도 계속 기록돼요. 위쪽 알림에 ‘라이더월렛 기록 중’이 보이면 정상이에요.';
}
window.nativeMsg = m => toast(m, 7000);
/* '기록 켤까요?' 알림을 눌러 열면 운행 화면으로 (시작은 REC 버튼으로) */
window.nativeOpenRec = () => { if (!S.rec) { show('rec'); toast('움직이고 있어요. REC 를 누르면 기록이 시작돼요.', 5000); } };
window.nativeStarted = () => { nativeUiOn(Date.now()); toast('기록을 시작했어요. 화면을 꺼도 계속 기록돼요.'); };
window.nativeResume = () => { try { ovPaint(); bellPaint(); } catch (e) { } if (S.rec) syncNative().catch(() => { }); else { const st = nstat(); if (st.rec) restoreNative(st); else bbAuto('open').catch(() => { }); } battWarn(nstat()); };
async function restoreNative(st) {
  S.trip = Number(st.trip); nativeUiOn(st.t0 || Date.now(), st); await syncNative(); kgArm().catch(() => { });
}
async function startNativeRec() {
  const t = Date.now();
  S.trip = await put('trips', { t, end: null, dist: 0, src: 'android', ...recTag() });
  Object.assign(S, { last: null, lastGood: null, dist: 0, bumps: 0 });
  HZ.prev = null; HZ.lastBrake = 0; HZ.lastSwerve = 0;
  localStorage.setItem('openTrip', S.trip);
  $('#nDist').textContent = '0.0'; $('#nBump').textContent = '0';
  await kgArm().catch(() => { });
  const r = Android.start(String(S.trip), sens, rawOn);
  if (r === 'ok') { nativeUiOn(t); toast('기록을 시작했어요. 화면을 꺼도 계속 기록돼요.'); }
  else toast('위치 권한을 허용하면 바로 기록이 시작돼요.', 5000);
}
async function stopNativeRec() {
  const st = nstat();
  endPause(); if (NATIVE) { try { Android.pause && Android.pause(false); } catch (e) { } }
  Android.stop(); clearInterval(syncT); clearInterval(S.timer); S.rec = false;
  await new Promise(r => setTimeout(r, 600)); widgetPush();
  await syncNative(); await flush();
  const tr = (await range('trips')).find(x => x.id === S.trip);
  const skew = bbSkewSet ? { bbSkewMs: bbSkewMem } : {};
  if (Date.now() - (tr?.t || S.t0 || 0) < 10000 && !(st.dist || S.dist)) { await del('trips', S.trip).catch(() => { }); localStorage.removeItem('openTrip'); setRecFace(false); setPill('#pSen', '센서 꺼짐'); setPill('#pGps', 'GPS 대기'); toast('10초도 안 돼서 저장하지 않았어요.'); renderToday(); return; }
  await put('trips', { ...(tr || { t: S.t0 }), id: S.trip, end: Date.now(), dist: Math.round(st.dist || S.dist || 0), src: 'android', ...skew, ...(S.pauses.length ? { pauses: S.pauses } : {}) });
  localStorage.removeItem('openTrip');
  setRecFace(false);
  setPill('#pSen', '센서 꺼짐'); setPill('#pGps', 'GPS 대기');
  toast('저장했어요. ' + ((st.dist || 0) / 1000).toFixed(1) + 'km');
  setTimeout(() => autoBackup('ride').catch(() => { }), 3000);
  doorScanRecent(16 * 3600000).then(paintDoorCard).catch(() => { });
  renderToday();
  const bb = bbAfterRide().catch(() => null);
  if (UI2()) await rideReport(S.trip).catch(() => { });
  if (!bbKnown()) await maybeOfferBlackbox(null, await bb);
  await askSpots().catch(() => { });
}

async function startRec() {
  if (!consentOk()) { onbOpen(1, 'gate'); return; } // 위치 동의 없이는 기록을 못 켠다
  if (NATIVE) return startNativeRec();
  await motionPermission();
  startGps();
  const t = Date.now();
  S.trip = await put('trips', { t, end: null, dist: 0, ...recTag() });
  Object.assign(S, { rec: true, last: null, lastGood: null, dist: 0, bumps: 0 });
  resetPause();
  await kgArm().catch(() => { });
  HZ.prev = null; HZ.lastBrake = 0; HZ.lastSwerve = 0;
  takeMotion();
  localStorage.setItem('openTrip', S.trip);
  await wakeOn();
  try { navigator.storage?.persist?.(); } catch (e) { }
  if (S.gpsNo) { S.gpsNo = false; await dropRec(); return; } // 준비하는 사이에 위치를 거절했다
  setRecFace(true);
  $('#nDist').textContent = '0.0'; $('#nBump').textContent = '0'; $('#nTime').textContent = hmsLive(0);
  S.timer = setInterval(() => { $('#nTime').textContent = hmsLive(activeMs()); }, 1000);
  S.t0 = t;
  toast('기록을 시작했어요. 화면을 켜 둔 채로 다니세요.');
}
/* 인터넷 창에서 위치를 거절했을 때: 점이 하나도 없는 운행을 남기지 않고 시작을 되돌린다 */
async function dropRec() {
  clearInterval(S.timer); S.rec = false; resetPause(); stopGps(); wakeOff(); setRecFace(false);
  localStorage.removeItem('openTrip'); await del('trips', S.trip); renderToday();
}
async function stopRec() {
  if (NATIVE) return stopNativeRec();
  endPause(); S.rec = false; clearInterval(S.timer); rawFlush(); await flush();
  const skew = bbSkewSet ? { bbSkewMs: bbSkewMem } : {};
  const pz = S.pauses.length ? { pauses: S.pauses } : {};
  const tr0 = (await range('trips')).find(x => x.id === S.trip) || {};
  await put('trips', { ...tr0, id: S.trip, t: S.t0, end: Date.now(), dist: Math.round(S.dist), ...skew, ...pz });
  localStorage.removeItem('openTrip'); wakeOff();
  setRecFace(false);
  toast('저장했어요. ' + (S.dist / 1000).toFixed(1) + 'km');
  doorScanRecent(16 * 3600000).then(paintDoorCard).catch(() => { });
  renderToday();
  if (UI2()) await rideReport(S.trip).catch(() => { });
  await maybeOfferBlackbox();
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
  if (toastIfEarly && active && S.rec && p < 1) toast('조금만 더 길게 누르면 기록이 멈춰요');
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
      armClickBlock();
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
    else toast('정지하려면 버튼을 길게 누르세요');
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
  const day = $('#mapDate') && $('#mapDate').value;
  if (day && day !== dayKey(b.t)) return;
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
   새 창이나 단추는 띄우지 않고 운행 마침 창과 블랙박스 화면의 한 줄(bbSay)로만 알린다. */
const BB_MAX_EVENTS = 3; // 하루에 영상을 가져올 위험 순간 (사고 의심 → 급제동 → 급핸들, 센 것부터)
const BB_DAYS = 7; // 이보다 오래된 것은 블랙박스가 덮어썼다고 보고 찾지 않는다
let bbScanAt = 0, bbFailAt = 0;
async function bbPending() { return GolmokHazard.pendingClips(await range('bumps', dayStart(today()) - (BB_DAYS - 1) * 864e5), dayKey, BB_MAX_EVENTS); }
function bbSay(t) { for (const q of ['#rBb', '#bbProg']) { const el = $(q); if (el) { el.textContent = t || ''; el.hidden = !t; } } }
/* 지금 블랙박스가 켜져 있는지 앱(자바)에 물어본다. scan: 둘레 와이파이를 새로 훑음 (최대 5초). 붙지는 않는다 */
async function bbNear(scan) {
  if (!NATIVE || !window.Android || !Android.blackboxJob || bbBusy) return null;
  bbBusy = true;
  try { return await bbJob('near', scan ? 'scan' : ''); } catch (e) { return null; } finally { bbBusy = false; }
}
/* why: 'end' 기록을 끝낸 순간 · 'open' 앱을 열었을 때 · 'wifi' 폰이 와이파이에 붙었을 때 */
async function bbAuto(why) {
  if (!NATIVE || !window.Android || !Android.blackboxJob || bbBusy || S.rec || nstat().rec || !bbKnown()) return;
  const now = Date.now(), end = why === 'end';
  if (!end && now - bbFailAt < 600000) return; // 조금 전에 실패했으면 쉬었다가
  if (why === 'open' && now - bbScanAt < 180000) return; // 와이파이 훑기는 자주 하면 안드로이드가 막는다
  const list = await bbPending();
  if (!list.length || bbBusy) return;
  if (why !== 'wifi') bbScanAt = now;
  const near = await bbNear(why !== 'wifi');
  if (!near || S.rec || nstat().rec) return;
  if (near.quiet || (end && near.can)) { await withBlackbox(true, list, true); return; }
  if (end) bbSay(near.seen ? '폰 와이파이를 ' + bbKnown() + '에 붙이면 위험했던 순간 영상 ' + list.length + '개를 알아서 가져와요.' : bbOffLine(list.length));
}
function bbOffLine(n) { return '블랙박스가 꺼져 있어 위험했던 순간 영상 ' + n + '개는 다음에 가져와요. 시동이 켜져 있을 때 앱을 열면 알아서 받고, 시동을 끄기 전에 기록을 끝내면 바로 받아요.'; }
/* 폰이 와이파이에 막 붙었다고 앱(자바)이 알려 줌. 주소가 잡힐 틈을 조금 둔다 */
let bbWifiT = 0;
window.bbWifi = () => { clearTimeout(bbWifiT); bbWifiT = setTimeout(() => bbAuto('wifi').catch(() => { }), 2500); };
/* 기록을 끝내자마자 (운행 마침 창을 보는 동안 시동을 끄기 전에) 시작한다. 아직 기억한 블랙박스가 없으면 둘레에 있는지만 봐 둔다 */
async function bbAfterRide() {
  bbSay('');
  if (bbKnown()) { bbAuto('end').catch(() => { }); return null; }
  return (await bbPending()).length ? bbNear(true) : null;
}
// download: 위험 순간 영상까지 받기. quiet: 앱이 알아서 하는 것 (화면을 옮기지 않음). test: true = 가상 폰 시험, 'try' = '30초만 받아 보기'
async function withBlackbox(download, events, quiet, test) {
  if (bbBusy) { if (!quiet) toast('블랙박스 일을 하고 있어요. 끝나면 다시 눌러 주세요.', 4000); return null; }
  bbBusy = true;
  try { return await withBlackbox1(download, events, quiet, test); } finally { bbBusy = false; paintBbExtra(); }
}
async function withBlackbox1(download, events, quiet, test) {
  const recNow = () => S.rec || nstat().rec;
  if (recNow()) { if (!quiet) toast('기록 중에는 블랙박스에 연결하지 않아요.', 5000); return null; }
  if (!quiet) {
    show('data', 'bb');
    const box = $('#bbSteps');
    if (box) box.textContent = '';
    bbSay('블랙박스를 찾는 중이에요. 시동이나 블랙박스 전원이 켜져 있어야 해요. 휴대폰 안내가 뜨면 허용해 주세요.');
  } else bbSay('블랙박스에서 위험했던 순간 영상 ' + events.length + '개를 가져오는 중이에요.');
  await new Promise(r => setTimeout(r, 40));
  let begun;
  try { const bp = ($('#bbPass') && $('#bbPass').value || '').trim(); begun = await bbJob(quiet ? 'beginQuiet' : 'begin', bp); }
  catch (e) { begun = { ok: false, steps: [{ id: 'connect', title: '연결', ok: false, detail: '연결을 시작하지 못했어요.' }], files: [], raw: '' }; }
  bbSay('');
  if (begun.ok) bbAutoSkew = typeof begun.camSkewMs === 'number' ? begun.camSkewMs : null;
  bbLast = begun.ok ? 'ok' : 'bad';
  showBbSteps(begun);
  if ($('#bbTry')) $('#bbTry').hidden = !(begun.ok && (begun.files || []).length && !(download && !test));
  // 결과 카드가 자료 탭 아래쪽에 있어서, 끝나면 바로 보이게 내려 준다
  if (!quiet) try { const c = $('#bbCard'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'start' }); } catch (e) { }
  try {
    if (!begun.ok) {
      bbFailAt = Date.now();
      if (!test) bbSay(download ? '블랙박스에 붙지 못했어요. 시동이나 블랙박스 전원이 켜져 있는지 봐 주세요. 못 가져온 영상 ' + events.length + '개는 다음에 알아서 가져와요.' : '블랙박스에 붙지 못했어요. 시동이나 블랙박스 전원이 켜져 있는지 봐 주세요.');
      return begun;
    }
    if (!download || recNow()) return begun;
    if (test === 'try') return await bbTryOne(begun);
    const files = begun.files || [];
    if (test) {
      // 가상 폰 시험: 목록의 첫 영상 시작 20초 뒤를 위험 순간으로 친다 (기록은 건드리지 않음)
      const r = GolmokHazard.clipRanges(files)[0];
      events = r ? [{ id: null, t: r.start + 20000 - (bbSkew() || 0) }] : [];
    } else {
      // 블랙박스가 이미 덮어쓴 순간은 '없음'으로 적어 두고 다시 찾지 않는다
      for (const ev of GolmokHazard.goneClips(files, events, bbSkew())) { await put('bumps', { ...ev, noClip: true }); events = events.filter(e => e !== ev); }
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
        for (const ev of mine) if (p.past.includes(ev.id) && GolmokHazard.clipRanges(files).some(c => c.start > ev.t + bbSkew())) await put('bumps', { ...ev, noClip: true });
      } else { bad++; sum.log.push(p.error || '받기 실패'); }
      sum.bytes += p.gotBytes || 0;
      sum.log.push(...(p.log || []));
    }
    const left = test ? 0 : (await bbPending()).length;
    if (left) bbFailAt = Date.now(); // 남았으면 10분은 스스로 다시 붙지 않는다 (같은 것을 되풀이하지 않게)
    bbSay((done.size ? '위험했던 순간 영상 ' + done.size + '개를 이 폰에 저장했어요.' : bad ? '영상을 받지 못했어요.' : left ? '' : '블랙박스에 그때 영상이 남아 있지 않아요.')
      + (left ? ' 남은 ' + left + '개는 다음에 알아서 가져와요.' : ''));
    if (quiet && done.size && !$('#rptSheet').classList.contains('show')) toast('블랙박스에서 위험했던 순간 영상 ' + done.size + '개를 가져왔어요.', 4000);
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
function bbLine(ok, title, detail, shot) {
  const box = $('#bbSteps');
  if (box) box.insertAdjacentHTML('afterbegin', '<div class="bbStep"><span class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? '됨' : '실패') + '</span> ' + esc(title) + '<div class="mut">' + esc(detail).replace(/\n/g, '<br>') + '</div>' + (shot && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(shot) ? '<img class="bbShot" alt="받은 영상의 한 장면" src="' + shot + '">' : '') + '</div>');
}
/* '30초만 받아 보기': 운행 없이 받기·자르기가 되는지 본다. 다 찍힌 가장 최근 파일의 가운데 30초를 받아 확인만 하고 지운다 */
async function bbTryOne(begun) {
  const c = GolmokHazard.tryCut(begun.files || []);
  if (!c) { bbLine(false, '30초 받아 보기', '받아 볼 영상이 없어요.'); return begun; }
  let p;
  try { p = await bbJob('pull', JSON.stringify([{ name: c.name, folder: c.folder, src: c.src || '', from: c.from, to: c.to, test: true }]), bbProgress); }
  catch (e) { p = { ok: false, saved: [], error: '받기 실패' }; }
  bbSay('');
  const s = (p.saved || [])[0];
  const good = !!(s && s.durMs > 5000 && s.shot);
  const sec = s && s.ms ? s.ms / 1000 : 0;
  bbLine(good, '30초 받아 보기', (s ? c.name + '\n' + Math.round((s.durMs || 0) / 1000) + '초 영상 · ' + (s.w || '?') + '×' + (s.h || '?') + '\n' + bbMb(s.got) + ' 받음 · ' + Math.round(sec) + '초 걸림' + (sec > 0 ? ' (1초에 ' + bbMb(s.got / sec) + ')' : '') + '\n' + (s.part ? '필요한 부분만 받았어요' : '파일을 통째로 받았어요') : (p.error || '못 받았어요') + '\n' + c.name)
    + (p.rec === 'on' ? '\n받는 동안에도 블랙박스 녹화가 이어졌어요' : p.rec === 'same' ? '\n받는 동안 녹화가 이어졌는지는 목록만으로 알 수 없어요' : '')
    + ((p.log || []).length ? '\n' + p.log.join('\n') : ''), s && s.shot);
  return begun;
}
/* 처음 한 번: 둘레에 블랙박스가 보일 때만 동의를 받는다. 블랙박스가 없는 사람이나 이미 시동을 끈 뒤에는 묻지 않는다.
   한 번 붙은 블랙박스는 여기서 묻지 않고 bbAuto 가 알아서 한다 */
async function maybeOfferBlackbox(day, near) {
  if (!NATIVE || !window.Android || !Android.blackboxBegin || S.rec || bbKnown()) return;
  const k = day || today();
  const [bumps, trips] = await Promise.all([dayRange('bumps', k), range('trips')]);
  const top = GolmokHazard.pendingClips(bumps, () => k, BB_MAX_EVENTS);
  if (!GolmokHazard.shouldOfferClips(true, S.rec, top.length, GolmokHazard.askedOnDay(trips, k))) return;
  near = near || await bbNear(true);
  if (!near || !near.dash || S.rec) return;
  const say = GolmokHazard.offerLine(k, top.length, today()) + '\n\n앞뒤 15초씩만 받아요. 얼굴·번호판은 가리고, 원본은 이 폰에만 남아요. 다음부터는 묻지 않고 알아서 가져와요. 받는 동안 블랙박스 녹화가 잠깐 멈출 수 있어요. (개인정보 처리방침 9번)\n\n끝날 때까지 시동을 끄지 마세요.';
  const pass = near.joined ? (await ask('블랙박스 처음 연결', say, '동의하고 연결', '다음에') ? '' : null) : await askText('블랙박스 처음 연결', say, '동의하고 연결', '다음에', '블랙박스 와이파이 비밀번호');
  await patchTrip({ bbAsked: k });
  if (pass == null) return;
  if ($('#bbPass')) $('#bbPass').value = pass;
  await withBlackbox(true, top);
}
function bbKnown() { try { return NATIVE && Android.blackboxKnown ? (Android.blackboxKnown() || '') : ''; } catch (e) { return ''; } }
async function paintBbExtra() {
  paintClipCard();
  try {
    const kn = bbKnown(), left = await bbPending();
    if ($('#bbKnownTxt')) $('#bbKnownTxt').textContent = kn
      ? '기억한 블랙박스: ' + kn + '\n' + (left.length ? '아직 못 가져온 영상 ' + left.length + '개 (' + [...new Set(left.map(e => dayKey(e.t).slice(5).replace('-', '/')))].join(', ') + '). 시동이 켜져 있을 때 앱을 열면 알아서 가져와요.' : '위험했던 순간이 생기면 알아서 가져와요.')
      : '폰 와이파이를 블랙박스에 붙이거나 아래에 비밀번호를 넣고 한 번만 연결하면, 다음부터는 알아서 가져와요.';
    if ($('#bbTestTxt')) $('#bbTestTxt').textContent = kn && left.length ? '지금 가져오기' : '블랙박스 연결하기';
    if ($('#bbPassBox')) $('#bbPassBox').hidden = !!kn && bbLast !== 'bad';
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

/* ---------- 도착 기록 ---------- */
const TAGS = ['출입구', '주차 위치', '엘리베이터', '공동현관 비번 필요', '경비실', '계단만 있음', '오토바이 진입 불가', '골목 좁음', '경사 심함', '기타'];
let selTags = new Set(), photoBlob = null, stopFix = null;
$('#tags').innerHTML = TAGS.map(t => '<button class="chip" data-tag="' + esc(t) + '">' + esc(t) + '</button>').join('');
$('#tags').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; const t = b.dataset.tag; selTags.has(t) ? selTags.delete(t) : selTags.add(t); b.classList.toggle('sel'); };
$('#stopBtn').onclick = () => {
  selTags.clear(); photoBlob = null; $$('.chip').forEach(c => c.classList.remove('sel')); $('#sMemo').value = ''; $('#photoPrev').style.display = 'none';
  stopFix = S.fix && Date.now() - S.fix.t < 30000 ? S.fix : null;
  $('#stopLoc').textContent = stopFix ? '현재 위치로 저장해요 (오차 약 ' + stopFix.acc + 'm)' : '위치 확인 중…';
  if (!stopFix && navigator.geolocation) navigator.geolocation.getCurrentPosition(p => { stopFix = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), t: Date.now() }; $('#stopLoc').textContent = '현재 위치로 저장해요 (오차 약 ' + stopFix.acc + 'm)'; }, () => { $('#stopLoc').textContent = '위치를 못 잡았어요. 사진과 메모만 저장돼요.'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  $('#stopSheet').classList.add('show');
};
$('#sCancel').onclick = () => $('#stopSheet').classList.remove('show');
$('#photo').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { photoBlob = await shrink(f, 1600, 0.8); $('#photoPrev').src = URL.createObjectURL(photoBlob); $('#photoPrev').style.display = 'block'; }
  catch (err) { toast('사진을 읽지 못했어요.'); }
  e.target.value = '';
};
function shrink(file, max, q) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(b => b ? res(b) : rej(new Error('blob')), 'image/jpeg', q); };
    img.onerror = rej; img.src = u;
  });
}
$('#sSave').onclick = async () => {
  if (!photoBlob && !selTags.size && !$('#sMemo').value.trim()) { toast('사진, 항목, 메모 중 하나는 넣어 주세요.'); return; }
  const f = stopFix;
  await put('stops', { t: Date.now(), trip: S.rec ? S.trip : null, lat: f?.lat ?? null, lon: f?.lon ?? null, acc: f?.acc ?? null, tags: [...selTags], memo: $('#sMemo').value.trim(), photo: photoBlob });
  $('#stopSheet').classList.remove('show'); toast('도착 기록을 저장했어요.'); renderToday();
};

/* ---------- 오늘 요약 ---------- */
async function renderToday() {
  const k = today();
  const [trips, inc, stops, bumps] = await Promise.all([dayRange('trips', k), dayRange('income', k), dayRange('stops', k), dayRange('bumps', k)]);
  let dist = 0, ms = 0; for (const t of trips) { dist += t.dist || 0; ms += rideMs(t); }
  if (S.rec) dist += 0; // 진행 중 거리는 위 숫자판에
  const sum = inc.filter(x => x.kind !== 'cost').reduce((a, b) => a + (b.amt || 0) + (b.promo || 0), 0);
  const typed = inc.reduce((a, b) => a + (b.cnt || 0), 0);
  const cnt = typed; // 정산에 등록한 건수만 쓴다 (자동 추정은 틀릴 수 있어 숫자로 내세우지 않는다)
  kgRecUI(dist + (S.rec ? S.dist : 0)); kgIncUI(dist + (S.rec ? S.dist : 0));
  $('#dDist').textContent = (dist / 1000).toFixed(1); $('#dTime').textContent = hms(ms); $('#dInc').textContent = won(sum);
  $('#nStop').textContent = stops.length;
  const nBump = bumps.filter(b => hzKind(b) === 'bump').length, nBrake = bumps.filter(b => hzKind(b) === 'brake').length, nSw = bumps.filter(b => hzKind(b) === 'swerve').length, nCr = bumps.filter(b => hzKind(b) === 'crash').length;
  $('#dMore').textContent = '기록 ' + trips.length + '번 · 도착 기록 ' + stops.length + '곳 · 충격 ' + nBump + '번 · 급제동 ' + nBrake + '번 · 급핸들 ' + nSw + '번' + (nCr ? ' · 사고 의심 ' + nCr + '번' : '') + (cnt ? ' · 배달 ' + cnt + '건' : '');
}

/* ---------- 정산 ---------- */
const PLATS = ['배민', '쿠팡이츠', '요기요', '땡겨요', '기타'];
let plat = localStorage.getItem('plat') || '배민', per = 'day';
const D = () => ({ tax: num(localStorage.getItem('dTax'), 3.3), ins: num(localStorage.getItem('dIns'), 1), fee: num(localStorage.getItem('dFee'), 0), goal: num(localStorage.getItem('gMon'), 0) });
function num(v, d) { const n = parseFloat(v); return isNaN(n) ? d : n; }
$('#platChips').innerHTML = PLATS.map(p => '<button class="chip' + (p === plat ? ' sel' : '') + '" data-p="' + p + '">' + p + '</button>').join('');
$('#platChips').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; plat = b.dataset.p; localStorage.setItem('plat', plat); $$('#platChips .chip').forEach(c => c.classList.toggle('sel', c === b)); };
for (const [id, d] of [['dTax', 3.3], ['dIns', 1], ['dFee', 0], ['gMon', '']]) { const el = $('#' + id); el.value = localStorage.getItem(id) ?? d; el.onchange = () => { localStorage.setItem(id, el.value); renderIncome(); }; }
$('#iDate').value = today();
const tOf = k => k === today() ? Date.now() : dayStart(k) + 12 * 36e5;
/* 저장 단추를 빠르게 두 번 눌러도 한 번만 저장한다. fn 이 true 를 돌려주면(저장됨) 창이 닫힐 때까지 잠깐 더 잠근다 */
const once = fn => { let busy = false; return async e => { if (busy) return; busy = true; let ok = false; try { ok = await fn(e); } finally { if (ok) setTimeout(() => { busy = false; }, 700); else busy = false; } }; };
/* 넣어도 되는 금액·날짜인지. 안 되면 까닭을 알려 주고 false */
function okMoney(k, ...n) {
  if (n.some(v => v < 0)) { toast('0보다 작은 숫자는 넣을 수 없어요. 빠진 돈은 비용에 적어 주세요.', 4000); return false; }
  if (k > today()) { toast('앞으로 올 날짜에는 넣을 수 없어요.'); return false; }
  return true;
}
const closeAdd = () => setTimeout(() => $('#addSheet').classList.remove('show'), 400);
$('#iSave').onclick = once(async () => {
  const amt = Number($('#iAmt').value) || 0, promo = Number($('#iPromo').value) || 0, cnt = Number($('#iCnt').value) || 0;
  if (!amt && !promo) { toast('배달료를 적어 주세요.'); return; }
  const k = $('#iDate').value || today();
  if (!okMoney(k, amt, promo, cnt)) return;
  await put('income', { t: tOf(k), day: k, kind: 'inc', plat, cnt, amt, promo, memo: $('#iMemo').value.trim() });
  $('#iAmt').value = $('#iPromo').value = $('#iMemo').value = ''; $('#iCnt').value = 1; toast((k === today() ? '' : mdTxt(k) + ' ') + plat + ' ' + won(amt + promo) + '원 저장'); renderIncome();
  closeAdd(); return true;
});

/* ===== 정산 음성 입력: 폰 음성 인식(Android.voiceStart) → 글 → GolmokRules.parseVoice → 확인 후 저장 ===== */
const V_INC = ['배민', '쿠팡이츠', '요기요', '땡겨요', '기타'], V_COST = ['기름값', '오토바이 렌트·리스', '보험(유상운송 등)', '수리·정비', '통신비', '식비', '기타'];
let vItems = [];
// 말한 것이 하나면 새 창 없이 아래 ‘수입 적기’·‘비용 적기’ 칸에 바로 채운다. 여러 건이거나 어디 것인지 모를 때만 목록으로 보여 준다
let vFilled = false, vBaseDate = '';
function vClearForm() { // 앞에서 말로 채운 값은 남기지 않는다
  if (!vFilled) return; vFilled = false;
  $('#iAmt').value = $('#iPromo').value = $('#cAmt').value = ''; $('#iCnt').value = 1; if (vBaseDate) $('#iDate').value = vBaseDate;
}
function vFill(r) {
  vClearForm(); vFilled = true; vBaseDate = $('#iDate').value;
  if (r.day && r.day !== today()) $('#iDate').value = r.day;
  if (r.type === 'cost') { $('#cCat').value = r.cat; $('#cAmt').value = r.amt || ''; return; }
  const chip = $$('#platChips .chip').find(c => c.dataset.p === r.cat); if (chip) chip.click();
  $('#iCnt').value = r.cnt || (r.unclear ? '' : 1); $('#iAmt').value = r.amt || ''; $('#iPromo').value = r.promo || '';
}
const vNote = list => list.some(r => r.unclear) ? '숫자를 정확히 못 알아들은 칸은 비워 뒀어요. ‘쿠팡 6건 6만 4천 원’처럼 다시 말하거나 직접 적어 주세요.'
  : list.some(r => r.guess) ? '금액 ' + list.filter(r => r.guess).map(r => won(r.amt) + '원').join(', ') + '은 짐작해서 읽었어요. 꼭 확인해 주세요.' : '';
function paintVoice() {
  const opt = c => '<optgroup label="수입"><option value="">고르세요</option>' + V_INC.map(p => '<option value="i:' + p + '"' + (c === 'i:' + p ? ' selected' : '') + '>' + p + '</option>').join('') + '</optgroup><optgroup label="비용">' + V_COST.map(p => '<option value="c:' + p + '"' + (c === 'c:' + p ? ' selected' : '') + '>' + p + '</option>').join('') + '</optgroup>';
  $('#vRows').innerHTML = vItems.map((r, i) => {
    const key = r.cat ? (r.type === 'cost' ? 'c:' : 'i:') + r.cat : '', inc = !key.startsWith('c:');
    return '<li><select data-i="' + i + '" data-f="cat" aria-label="어디에 넣을까요">' + opt(key) + '</select> <input type="date" data-i="' + i + '" data-f="day" value="' + esc(r.day) + '" style="width:auto">'
      + '<div class="row">' + (inc ? '<div><label>건수</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="cnt" value="' + (r.unclear && !r.cnt ? '' : r.cnt) + '"></div>' : '')
      + '<div><label>' + (inc ? '배달료(원)' : '금액(원)') + '</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="amt" value="' + (r.unclear && !r.amt ? '' : r.amt) + '"></div>'
      + (inc ? '<div><label>미션(원)</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="promo" value="' + r.promo + '"></div>' : '') + '</div></li>';
  }).join('');
  const unk = vItems.filter(r => !r.cat).length;
  $('#vBtns').hidden = !vItems.length;
  $('#vSave').disabled = !vItems.some(r => r.amt || r.promo);
  vMode('done', !vItems.length ? '알아듣지 못했어요. 글을 고친 뒤 ‘수정’을 누르거나, 다시 말해 주세요.' : vNote(vItems) || (unk ? '어디에 넣을지 못 알아들은 줄이 ' + unk + '개 있어요. 골라 주세요.' : '맞는지 보고 저장하세요.'));
}
function parseVoiceText() {
  vItems = (GolmokRules.parseVoice($('#vText').value, today()) || []).map(r => ({ ...r }));
  if (vItems.length !== 1 || !vItems[0].cat) { vClearForm(); paintVoice(); vShow(); return; }
  const r = vItems[0]; vFill(r); vItems = []; $('#vRows').innerHTML = ''; $('#vBtns').hidden = true;
  vMode('done', vNote([r]) || '아래 ‘' + (r.type === 'cost' ? '비용' : '수입') + ' 적기’ 칸에 채웠어요. 확인하고 저장을 눌러 주세요.');
  vShow();
}
window.onVoice = txt => { // Android가 인식 결과를 넘겨 준다 (null=취소, ''=못 들음, '!…'=오류)
  if (!$('#addSheet').classList.contains('show')) return; // 창을 닫았으면 버린다
  if (txt != null && !txt.startsWith('!') && !txt.trim() && $('#vText').value.trim()) txt = $('#vText').value; // 최종이 비어 와도 화면에 나온 글자는 살린다
  if (txt == null) { if ($('#vText').value) parseVoiceText(); else vMode('idle', '못 들었어요. 단추를 누른 채로 다시 말해 주세요.'); return; }
  if (txt.startsWith('!')) { vMode('done', txt.slice(1) + ' 아래 칸에 직접 적고 ‘수정’을 눌러도 돼요.'); return; }
  if (!txt.trim()) { vMode('idle', '못 들었어요. 단추를 누른 채로 다시 말해 주세요.'); return; }
  $('#vText').value = txt; parseVoiceText();
};
// 처음 정산 화면을 열면 '수입 넣기' 옆에 말풍선을 한 번만 보여 준다 (꾹 누르기는 눈에 안 보이는 기능)
let vTipT = 0;
function voiceTipMaybe() {
  if (!(NATIVE && typeof Android.voiceHold === 'function') || localStorage.getItem('voiceTip')) return;
  if (!localStorage.getItem('tourDone') || document.querySelector('.sheet.show,#onb.show') || !$('#tour').hidden) return;
  const el = $('#voiceTip'); el.hidden = false; lsSet('voiceTip', '1');
  const off = () => { el.hidden = true; clearTimeout(vTipT); };
  el.onclick = off; vTipT = setTimeout(off, 9000);
}
// 말하기 칸 글씨를 단계에 맞춘다: idle(말하기 전) · listen(듣는 중) · wait(정리 중) · done(말한 뒤 확인)
function vMode(m, msg) {
  const T = { idle: '', listen: '듣고 있어요', wait: '정리하고 있어요', done: '말한 내용 확인' }[m];
  $('#vTitle').textContent = T; $('#vTitle').hidden = !T;
  $('#vTextBlk').hidden = (m === 'idle' && NATIVE) || (m === 'wait' && !$('#vText').value);
  $('#vTextLbl').textContent = m === 'done' ? '알아들은 말 (틀리면 고칠 수 있어요)' : '듣고 있는 말';
  $('#vParseRow').hidden = !(m === 'done' || !NATIVE);
  $('#vHold span').textContent = vHolding ? '듣고 있어요' : (m === 'done' ? '다시 말하려면 꾹 누르기' : '꾹 눌러 말하기');
  $('#vMsg').textContent = msg || '';
  $('#shotCard').hidden = m === 'done' && NATIVE; // 결과를 볼 때는 아래 적는 칸이 한 화면에 들어오게
}
// 말한 결과의 안내 글이 맨 위에 보이게 창을 올린다
const vShow = () => { $('#addSheet .in').scrollTop = Math.max(0, $('#voiceCard').offsetTop - 12); };
function vReset() {
  vClearForm(); vItems = []; $('#vText').value = ''; $('#vRows').innerHTML = ''; $('#vBtns').hidden = true; $('#vSave').disabled = true;
  vMode(NATIVE ? 'idle' : 'done', NATIVE ? '예) 배민 13건 15000원' : '말한 글을 적고 ‘수정’을 눌러 주세요.');
}
let vHolding = false, vLevel = 0, vLevelS = 0;
window.onVoiceLevel = v => { vLevel = Math.max(0, Math.min(1, (Number(v) + 2) / 12)); };
let vLevelT = 0; // 말하는 동안에만 돈다
function vLevelRun() { if (!vLevelT) vLevelT = setInterval(() => { vLevelS += ((vHolding ? vLevel : 0) - vLevelS) * .35; if (!vHolding && vLevelS < .01) { vLevelS = 0; clearInterval(vLevelT); vLevelT = 0; } }, 40); }
// 듣는 동안엔 예시 자리에 받아 적은 글자를 보여 준다 (단추가 손가락 밑에서 밀리지 않게 줄 수를 그대로 둔다)
window.onVoicePartial = txt => { if (vHolding) { $('#vText').value = txt; $('#vMsg').textContent = '말을 다 하면 손을 떼세요.\n' + (txt.length > 24 ? '…' + txt.slice(-24) : txt); } };
window.onVoiceState = st => { // 'perm' = 마이크 권한을 방금 물었음
  if (st === 'perm') vMode('idle', '마이크를 쓰게 허용해 주세요. 허용한 뒤 단추를 다시 누르고 말하세요.');
};
function holdStart(e, el) {
  $('#voiceTip').hidden = true;
  e.preventDefault(); if (vHolding) return;
  if (!(NATIVE && typeof Android.voiceHold === 'function')) { vMode('done', '이 기기는 음성 인식을 못 불러와요. 아래 칸에 적고 ‘다시 나누기’를 눌러 주세요.'); return; }
  vReset(); // 앞에서 말한 결과는 지우고 새로 듣는다
  vHolding = true; vLevelRun(); $('#vHold').classList.add('on'); $('#vHold span').textContent = '듣고 있어요';
  vMode('listen', '말을 다 하면 손을 떼세요.\n예시) 배민 10건 15000원 미션 20000원'); $('#vTextBlk').hidden = true;
  try { (el || $('#vHold')).setPointerCapture(e.pointerId); } catch (x) { }
  try { Android.voiceHold(true); } catch (x) { }
}
function holdEnd(e) {
  if (e) e.preventDefault(); if (!vHolding) return;
  vHolding = false; $('#vHold').classList.remove('on');
  vMode('wait', '잠깐만요…');
  try { Android.voiceHold(false); } catch (x) { }
}
// '수입 넣기' 창 안의 말하기 단추: 누르고 있으면 그 자리에서 바로 듣고, 손을 떼면 끝
{ const b = $('#vHold'); let tm = 0, long = false;
  b.addEventListener('pointerdown', e => { long = false; clearTimeout(tm); e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) { }
    tm = setTimeout(() => { long = true; try { navigator.vibrate && navigator.vibrate(30); } catch (x) { } holdStart(e, b); }, 200); });
  const up = e => { clearTimeout(tm); if (long) { long = false; holdEnd(e); } else if (e.type === 'pointerup') toast('누른 채로 말하고, 다 하면 손을 떼세요.'); };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('contextmenu', e => e.preventDefault()); }
// '수입 넣기' 단추: 한 번 누르면 직접 입력, 꾹(0.45초) 누르고 있으면 말로 입력(손 떼면 끝)
for (const f of [$('#fab'), $('#hAdd')]) { let tm = 0, long = false;
  f.addEventListener('pointerdown', e => { long = false; clearTimeout(tm); if (!(NATIVE && typeof Android.voiceHold === 'function')) return;
    tm = setTimeout(() => { long = true; try { navigator.vibrate && navigator.vibrate(30); } catch (x) { } openAdd(); $('#addSheet .in').scrollTop = 0; holdStart(e, f); }, 450); });
  const up = e => { clearTimeout(tm); if (long) { holdEnd(e); } };
  f.addEventListener('pointerup', up); f.addEventListener('pointercancel', up); f.addEventListener('contextmenu', e => e.preventDefault());
  f.addEventListener('click', e => { if (long) { e.stopImmediatePropagation(); e.preventDefault(); long = false; } }, true); }
$('#vParse').onclick = parseVoiceText;
$('#vText').onkeydown = e => { if (e.key === 'Enter') parseVoiceText(); };
$('#vNo').onclick = vReset;
$('#vRows').oninput = $('#vRows').onchange = e => {
  const t = e.target, r = vItems[Number(t.dataset.i)]; if (!r) return;
  if (t.dataset.f === 'cat') { const v = t.value; r.type = v.startsWith('c:') ? 'cost' : 'inc'; r.cat = v.slice(2); if (e.type === 'change') paintVoice(); }
  else { r[t.dataset.f] = t.dataset.f === 'day' ? t.value : (Number(t.value) || 0); $('#vSave').disabled = !vItems.some(x => x.amt || x.promo); }
};
$('#vSave').onclick = once(async () => {
  const ok = vItems.filter(r => r.amt || r.promo);
  if (!ok.length) { toast('저장할 금액이 없어요.'); return; }
  if (ok.some(r => !r.cat)) { toast('어디에 넣을지 골라 주세요.'); return; }
  if (ok.some(r => !okMoney(r.day || today(), r.amt || 0, r.promo || 0, r.cnt || 0))) return;
  for (const r of ok) {
    const k = r.day || today();
    if (r.type === 'cost') await put('income', { t: tOf(k), day: k, kind: 'cost', plat: r.cat, cnt: 0, amt: r.amt, promo: 0, memo: '음성' });
    else await put('income', { t: tOf(k), day: k, kind: 'inc', plat: r.cat, cnt: r.cnt || 0, amt: r.amt || 0, promo: r.promo || 0, memo: '음성' });
  }
  $('#addSheet').classList.remove('show'); toast(ok.length + '건 저장했어요.'); renderIncome();
  return true;
});
/* 스크린샷 수입 입력: 읽기는 shot.js, 저장 전에 사용자가 고친다 */
let shotRows = [];
function paintShot() {
  $('#shotRows').innerHTML = shotRows.map((r, i) => '<li style="display:block"><b>' + esc(r.plat) + '</b> <input type="date" data-i="' + i + '" data-f="day" value="' + esc(r.day) + '" style="width:auto">'
    + '<div class="row"><div><label>건수</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="cnt" value="' + r.cnt + '"></div>'
    + '<div><label>배달료(원)</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="amt" value="' + r.amt + '"></div>'
    + '<div><label>미션(원)</label><input type="number" inputmode="numeric" data-i="' + i + '" data-f="promo" value="' + r.promo + '"></div></div></li>').join('');
}
$('#shotBtn').onclick = () => $('#shotFile').click();
$('#shotRows').oninput = e => { const t = e.target, r = shotRows[Number(t.dataset.i)]; if (!r) return; r[t.dataset.f] = t.dataset.f === 'day' ? t.value : (Number(t.value) || 0); };
$('#shotNo').onclick = () => { shotRows = []; $('#shotOut').hidden = true; $('#shotMsg').textContent = ''; };
$('#shotFile').onchange = async () => {
  const files = [...$('#shotFile').files]; $('#shotFile').value = ''; if (!files.length) return;
  const msg = $('#shotMsg'); $('#shotOut').hidden = true;
  const results = [];
  try {
    for (let i = 0; i < files.length; i++) {
      msg.textContent = '읽는 중… (' + (i + 1) + '/' + files.length + ') 처음에는 글자 데이터를 받느라 1분쯤 걸려요.';
      results.push(await GolmokShot.readParse(files[i], m => { if (m.status === 'recognizing text') msg.textContent = '읽는 중… (' + (i + 1) + '/' + files.length + ') ' + Math.round(m.progress * 100) + '%'; }));
    }
  } catch (err) { msg.textContent = '글자를 읽지 못했어요. 인터넷 연결을 확인하고 다시 해 보세요.'; return; }
  const b = GolmokShot.build(results);
  if (!b.rows.length) { msg.textContent = '배민·쿠팡 수입 화면을 찾지 못했어요. 화면 전체가 정면으로 나오게 밝은 곳에서 다시 찍어 보거나, 아래 "수입 적기"에 직접 적어 주세요.'; return; }
  shotRows = b.rows; paintShot();
  msg.textContent = (b.ok ? '' : '주의 · ') + b.notes.join(' ') + ' 숫자를 눈으로 확인하고 저장하세요.';
  $('#shotOut').hidden = false;
};
$('#shotSave').onclick = once(async () => {
  if (shotRows.some(r => (r.amt || r.promo) && !okMoney(r.day || today(), r.amt || 0, r.promo || 0))) return;
  let n = 0;
  for (const r of shotRows) {
    if (!r.amt && !r.promo) continue;
    const k = r.day || today();
    // 같은 날 같은 앱을 스크린샷으로 또 넣으면 먼저 넣은 것을 바꾼다 (두 번 세지 않게)
    for (const o of await dayRange('income', k)) if (o.kind === 'inc' && o.plat === r.plat && o.memo === '스크린샷') await del('income', o.id);
    await put('income', { t: tOf(k), day: k, kind: 'inc', plat: r.plat, cnt: r.cnt || 0, amt: r.amt || 0, promo: r.promo || 0, memo: '스크린샷' });
    n++;
  }
  shotRows = []; $('#shotOut').hidden = true; $('#shotMsg').textContent = '';
  toast(n + '일치 수입을 저장했어요.'); renderIncome();
  closeAdd(); return true;
});
$('#cSave').onclick = once(async () => {
  const amt = Number($('#cAmt').value); if (!amt) { toast('금액을 적어 주세요.'); return; }
  const k = $('#iDate').value || today();
  if (!okMoney(k, amt)) return;
  await put('income', { t: tOf(k), day: k, kind: 'cost', plat: $('#cCat').value, cnt: 0, amt, promo: 0, memo: '' });
  $('#cAmt').value = ''; toast('비용을 저장했어요.'); renderIncome();
  closeAdd(); return true;
});
$('#per').onclick = e => { const b = e.target.closest('button'); if (!b) return; per = b.dataset.p; $$('#per button').forEach(x => x.classList.toggle('sel', x === b)); renderIncome(); };
const mdTxt = k => (+k.slice(5, 7)) + '월 ' + (+k.slice(8, 10)) + '일';
function perRange(p) {
  const s = dayStart(today()), d = new Date(s);
  if (p === 'day') return [s, s + 864e5 - 1, mdTxt(today())];
  if (p === 'week') { const w = (d.getDay() + 6) % 7, f = s - w * 864e5; return [f, f + 7 * 864e5 - 1, '이번 주 ' + mdTxt(dayKey(f)) + ' ~ ' + mdTxt(dayKey(f + 6 * 864e5))]; }
  const f = new Date(d.getFullYear(), d.getMonth(), 1).getTime() + DAY_OFF, t = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() + DAY_OFF - 1; return [f, t, (d.getMonth() + 1) + '월 전체'];
}
async function renderIncome() {
  const [from, to, lbl] = perRange(per), d = D();
  const [rows, trips] = await Promise.all([range('income', from, to), range('trips', from, to)]);
  const inc = rows.filter(r => r.kind !== 'cost'), cost = rows.filter(r => r.kind === 'cost');
  const gross = inc.reduce((a, r) => a + r.amt + (r.promo || 0), 0), promo = inc.reduce((a, r) => a + (r.promo || 0), 0), cnt = inc.reduce((a, r) => a + (r.cnt || 0), 0);
  const tax = Math.floor(gross * d.tax / 100 / 10) * 10, ins = Math.round(gross * d.ins / 100), fee = Math.round(gross * d.fee / 100);
  const costs = cost.reduce((a, r) => a + r.amt, 0), pay = gross - tax - ins - fee, net = pay - costs;
  let ms = 0, dist = 0; for (const t of trips) { ms += rideMs(t); dist += t.dist || 0; }
  const h = ms / 36e5, km = dist / 1000;
  $('#perLbl').textContent = lbl;
  $('#net').textContent = won(net) + '원';
  $('#netSub').textContent = '받을 돈 ' + won(pay) + '원' + (costs ? ' − 비용 ' + won(costs) + '원' : '') + (cnt ? ' · ' + cnt + '건' : '');
  $('#kHour').textContent = h > 0.05 && gross ? won(net / h) : '–';
  $('#kKm').textContent = km > 0.2 && gross ? won(net / km) : '–';
  $('#kCnt').textContent = cnt ? won(gross / cnt) : '–';
  const byP = {}; for (const r of inc) { const o = byP[r.plat] ||= { c: 0, a: 0 }; o.c += r.cnt || 0; o.a += r.amt + (r.promo || 0); }
  const tr = (l, v, c = '') => '<tr class="' + c + '"><td>' + l + '</td><td>' + v + '</td></tr>';
  $('#brk').innerHTML = Object.entries(byP).map(([p, o]) => tr(esc(p) + ' · ' + o.c + '건', won(o.a) + '원')).join('') +
    (promo ? tr('그중 미션·프로모션·팁', won(promo) + '원') : '') +
    tr('총 배달 수입', won(gross) + '원', 'tot') +
    tr('원천세 ' + d.tax + '%', '−' + won(tax) + '원', 'neg') + (d.ins ? tr('고용·산재보험 ' + d.ins + '%', '−' + won(ins) + '원', 'neg') : '') + (d.fee ? tr('기타 수수료 ' + d.fee + '%', '−' + won(fee) + '원', 'neg') : '') +
    (costs ? tr('내 비용(기름값 등)', '−' + won(costs) + '원', 'neg') : '') + tr('실수령 예상', won(net) + '원', 'tot');
  $('#autoTxt').textContent = trips.length ? '운행 시간 ' + hms(ms) + ', 거리 ' + km.toFixed(1) + 'km는 기록 탭의 GPS에서 가져왔어요.' : '기록 탭에서 REC를 누르고 다니면 시간과 거리가 들어와 시간당·km당 수입이 계산돼요.';
  if (d.goal > 0) { const [mf, mt] = perRange('month'); const mrows = await range('income', mf, mt); const mg = mrows.filter(r => r.kind !== 'cost').reduce((a, r) => a + r.amt + (r.promo || 0), 0); const p = Math.min(100, mg / d.goal * 100); $('#goalBox').hidden = false; $('#goalBar').style.width = p + '%'; $('#goalTxt').textContent = '이번 달 목표 ' + won(d.goal) + '원 중 ' + won(mg) + '원 (' + p.toFixed(0) + '%) · 남은 금액 ' + won(Math.max(0, d.goal - mg)) + '원'; } else $('#goalBox').hidden = true;
  await kgCalcPer(); kgEstUI().catch(() => { });
  const all = await range('income'); all.sort((a, b) => b.t - a.t);
  $('#incList').innerHTML = all.length ? all.slice(0, 150).map(x => '<li><div><b>' + esc(x.day) + '</b> ' + esc(x.plat) + (x.kind === 'cost' ? ' <span class="mut">비용</span>' : (x.cnt ? ' · ' + esc(x.cnt) + '건' : '')) + (x.memo ? '<br><span class="mut">' + esc(x.memo) + '</span>' : '') + '</div><span class="amt' + (x.kind === 'cost' ? ' danger' : '') + '">' + (x.kind === 'cost' ? '−' : '') + won(x.amt + (x.promo || 0)) + '원</span><button class="x" data-del="' + x.id + '">지우기</button></li>').join('') : '<li class="empty">아직 내역이 없어요. 위에서 오늘 번 돈을 적어 보세요.</li>';
  await renderDash();
  await renderStl().catch(() => { });
  await renderPay().catch(() => { });
  renderToday();
  if (UI2()) renderHome().catch(() => { });
  widgetPush();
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
  if (act === 'start') { if (!S.rec) { show('rec'); startRec().catch(e => toast('시작 실패: ' + e.message)); } else show('rec'); }
  else if (act === 'add') { show('inc'); openAdd(); }
};
if (NATIVE) setInterval(widgetPush, 60000);
function grossOf(rows) { return rows.filter(r => r.kind !== 'cost').reduce((a, r) => a + (r.amt || 0) + (r.promo || 0), 0); }
async function renderDash() {
  const [df, dt] = perRange('day');
  const [dRows, dTrips] = await Promise.all([range('income', df, dt), range('trips', df, dt)]);
  const gross = grossOf(dRows);
  let ms = 0, dist = 0; for (const t of dTrips) { ms += rideMs(t); dist += t.dist || 0; }
  const h = ms / 36e5;
  $('#todayEarn').textContent = won(gross) + '원';
  { const tc = dRows.filter(r => r.kind !== 'cost').reduce((s, r) => s + (r.cnt || 0), 0); $('#todayCnt').textContent = tc ? tc + '건 · 건당 ' + won(gross / tc) : '아직 적은 수입이 없어요'; }
  $('#todayDist').textContent = (dist / 1000).toFixed(1);
  $('#todayTime').textContent = hms(ms);
  $('#todayHour').textContent = h > 0.05 && gross ? won(Math.round(gross / h)) : '–';
  $('#todayRoutes').textContent = dTrips.length ? '기록한 경로 ' + dTrips.length + '개' : '오늘 기록한 경로가 없어요';
  const [wf] = perRange('week');
  const [wRows, pRows] = await Promise.all([range('income', wf, wf + 7 * 864e5 - 1), range('income', wf - 7 * 864e5, wf - 1)]);
  const byDay = [0, 0, 0, 0, 0, 0, 0];
  for (const r of wRows) {
    if (r.kind === 'cost') continue;
    const idx = Math.round((dayStart(r.day || dayKey(r.t)) - wf) / 864e5);
    if (idx >= 0 && idx < 7) byDay[idx] += (r.amt || 0) + (r.promo || 0);
  }
  const weekGross = byDay.reduce((a, b) => a + b, 0), prevGross = grossOf(pRows);
  $('#weekEarn').textContent = won(weekGross) + '원';
  const delta = $('#weekDelta');
  if (prevGross > 0) {
    const pct = Math.round((weekGross - prevGross) / prevGross * 100);
    delta.hidden = false;
    delta.textContent = pct === 0 ? '지난주와 같아요' : '지난주보다 ' + Math.abs(pct) + '% ' + (pct > 0 ? '많아요' : '적어요');
    delta.classList.toggle('down', pct < 0);
  } else delta.hidden = true;
  const max = Math.max(...byDay, 0), labels = ['월', '화', '수', '목', '금', '토', '일'];
  const todayIdx = (new Date(Date.now() - DAY_OFF).getDay() + 6) % 7, peak = byDay.indexOf(max);
  $('#weekBars').innerHTML = byDay.map((v, i) => {
    const ht = max > 0 ? Math.max(v ? 14 : 6, Math.round(v / max * 92)) : 6;
    const badge = i === peak && v > 0 ? (v >= 10000 ? (v / 10000).toFixed(v % 10000 ? 1 : 0) + '만' : won(v)) : '';
    return '<div class="barCol' + (i === todayIdx ? ' now' : '') + '"><em>' + badge + '</em><i style="height:' + ht + 'px"></i><span>' + labels[i] + '</span></div>';
  }).join('');
  $('#weekBars').setAttribute('aria-label', labels.map((l, i) => l + ' ' + won(byDay[i]) + '원').join(', '));
  $('#weekNote').hidden = weekGross > 0;
}
/* ===== 정산 보기: 일·주·월·년 (같은 자료를 기준만 바꿔 보여 준다. 새 저장 자료는 주간 목표 'gWeek' 하나뿐) ===== */
let stlP = localStorage.getItem('stlP') || 'month', stlF = 'all', stlOff = 0, stlM = 'amt', stlPromo = true, stlSel = '';
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const pcol = p => ({ '배민': '#C6FF3D', '쿠팡이츠': '#E4E7EC' }[p] || '#9AA0A8');
const kOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const brk = (x, y) => y ? '일반 ' + won(x) + ' + <span class="mc">미션</span> ' + won(y) : '';
function stlSpan() {
  const t = new Date(Date.now() - DAY_OFF), base = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  let a, b, label;
  if (stlP === 'day') { a = new Date(base); a.setDate(a.getDate() + stlOff); b = new Date(a); label = (a.getMonth() + 1) + '월 ' + a.getDate() + '일 (' + DOW[a.getDay()] + ')'; }
  else if (stlP === 'week') { a = new Date(base); a.setDate(a.getDate() - ((base.getDay() + 6) % 7) + stlOff * 7); b = new Date(a); b.setDate(b.getDate() + 6); label = (a.getMonth() + 1) + '.' + pad(a.getDate()) + ' ~ ' + (b.getMonth() + 1) + '.' + pad(b.getDate()) + ' (월~일)'; }
  else if (stlP === 'month') { a = new Date(base.getFullYear(), base.getMonth() + stlOff, 1); b = new Date(a.getFullYear(), a.getMonth() + 1, 0); label = a.getFullYear() + '년 ' + (a.getMonth() + 1) + '월'; }
  else { a = new Date(base.getFullYear() + stlOff, 0, 1); b = new Date(a.getFullYear(), 11, 31); label = a.getFullYear() + '년'; }
  return { a, b, label, base };
}
function stlAgg(map, a, b) {
  const o = { a: 0, p: 0, c: 0, days: 0, byP: {} };
  for (const d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
    const x = map[kOf(d)]; if (!x) continue;
    o.a += x.a; o.p += x.p; o.c += x.c; if (x.a + x.p > 0) o.days++;
    for (const [p, v] of Object.entries(x.byP)) { const q = o.byP[p] ||= { a: 0, p: 0, c: 0 }; q.a += v.a; q.p += v.p; q.c += v.c; }
  }
  return o;
}
function stlDed(g) { const d = D(), tax = Math.floor(g * d.tax / 100 / 10) * 10, ins = Math.round(g * d.ins / 100), fee = Math.round(g * d.fee / 100); return { tax, ins, fee, sum: tax + ins + fee, pay: g - tax - ins - fee, rate: d.tax + d.ins + d.fee }; }
function stlVal(x) { if (!x) return 0; const g = x.a + (stlPromo ? x.p : 0); return stlM === 'cnt' ? x.c : stlM === 'unit' ? (x.c ? Math.round(g / x.c) : 0) : g; }
function stlFmt(v) { if (!v) return ''; return stlM === 'cnt' ? v + '건' : stlM === 'unit' ? (v / 1000).toFixed(1) + '천' : (v / 10000).toFixed(1) + '만'; }
const stlUnitTxt = () => stlM === 'cnt' ? '단위: 건' : stlM === 'unit' ? '단위: 천원 (건당)' : '단위: 만원';
const stlMetricBtns = () => '<div class="stlSeg" role="group" aria-label="보기 기준">' + [['amt', '금액'], ['cnt', '건수'], ['unit', '단가']].map(([k, l]) => '<button type="button" data-act="m" data-v="' + k + '"' + (stlM === k ? ' class="sel"' : '') + '>' + l + '</button>').join('') + '</div>';
function stlDetail(o) {
  const g = o.a + o.p, de = stlDed(g), u = o.c ? Math.round(g / o.c) : 0;
  const r = (l, v, c = '') => '<div class="' + c + '"><span>' + l + '</span><b>' + v + '</b></div>';
  return '<div class="stlDet"><div>' + r('총 수입', won(g) + '원') + r('일반 배달료', won(o.a) + '원') + r('미션·프로모', won(o.p) + '원') + r('배달건수', o.c + '건') + r('배달단가', won(u) + '원') + r('하루 평균', o.days ? won(g / o.days) + '원' : '–') + '</div><div>' +
    r('원천세', won(de.tax) + '원') + (de.ins ? r('고용·산재보험', won(de.ins) + '원') : '') + (de.fee ? r('기타 수수료', won(de.fee) + '원') : '') + r('공제합계', won(de.sum) + '원', 'neg') + r('지급예정', won(de.pay) + '원', 'pay') + (stlCostTot && !o.perApp ? r('내 비용', '−' + won(stlCostTot) + '원', 'neg') + r('실수령 예상', won(de.pay - stlCostTot) + '원', 'pay') : '') + '</div></div>';
}
let stlRows = {}, stlSweepAt = 0, stlCostTot = 0;
function stlDayBox(k, x, td) {
  const pd = new Date(dayStart(k));
  let h = '<div class="stlPop"><h3>' + (pd.getMonth() + 1) + '월 ' + pd.getDate() + '일 (' + DOW[pd.getDay()] + ')</h3>';
  h += '<p class="wxL">' + wxLine(k) + '</p>';
  if (td && td.n) h += '<p class="wkL">운행 ' + td.n + '번 · ' + (td.dist / 1000).toFixed(1) + 'km · ' + hms(td.ms) + '</p>';
  if (x) {
    h += Object.entries(x.byP).map(([p, v]) => '<div><span class="n">' + esc(p) + '</span><b>' + won(v.a + v.p) + '원</b><span>' + v.c + '건 (' + won(v.c ? (v.a + v.p) / v.c : 0) + ')' + (v.p ? ' · ' + brk(v.a, v.p) : '') + '</span></div>').join('') + '<div class="tot"><span class="n">합계</span><b>' + won(x.a + x.p) + '원</b><span>' + x.c + '건 (' + won(x.c ? (x.a + x.p) / x.c : 0) + ')' + (x.p ? ' · ' + brk(x.a, x.p) : '') + '</span></div>';
    h += '<p class="mut eHint">적은 내역 (눌러서 고치기)</p>' + x.list.map(r => { stlRows[r.id] = r; return '<button type="button" class="eRow" data-act="edit" data-id="' + r.id + '"><span class="n">' + esc(r.plat) + '</span><b>' + won((r.amt || 0) + (r.promo || 0)) + '원</b><span>' + (r.cnt || 0) + '건' + (r.memo ? ' · ' + esc(r.memo) : '') + '</span><em>고치기 ›</em></button>'; }).join('');
  } else h += '<p class="mut">이 날은 적은 수입이 없어요.</p>';
  h += '<div class="row eBtns"><button type="button" data-act="add" data-k="' + k + '">이 날 수입 넣기</button>' + '' + '</div></div>';
  return h;
}
async function renderStl() {
  const box = $('#stlBody'); if (!box) return;
  $$('#stlP button').forEach(b => b.classList.toggle('sel', b.dataset.v === stlP));
  const { a, b, label, base } = stlSpan();
  $('#stlLbl').textContent = label; $('#stl').classList.toggle('off', stlOff !== 0);
  $('#stlNext').disabled = stlOff >= 0;
  const [rows, trips] = await Promise.all([range('income'), range('trips', a.getTime() + DAY_OFF, b.getTime() + DAY_OFF + 864e5 - 1)]);
  const map = {};
  for (const r of rows) {
    if (r.kind === 'cost' || (stlF !== 'all' && r.plat !== stlF)) continue;
    const k = r.day || dayKey(r.t), x = map[k] ||= { a: 0, p: 0, c: 0, byP: {}, list: [] }, q = x.byP[r.plat] ||= { a: 0, p: 0, c: 0 };
    x.a += r.amt || 0; x.p += r.promo || 0; x.c += r.cnt || 0; q.a += r.amt || 0; q.p += r.promo || 0; q.c += r.cnt || 0; x.list.push(r);
  }
  const o = stlAgg(map, a, b), g = o.a + o.p, de = stlDed(g), d = D();
  const cList = rows.filter(r => r.kind === 'cost' && (r.day || dayKey(r.t)) >= kOf(a) && (r.day || dayKey(r.t)) <= kOf(b)).sort((x, y) => (y.t || 0) - (x.t || 0) || y.id - x.id), cTot = cList.reduce((s, r) => s + (r.amt || 0), 0);
  stlCostTot = cTot;
  let ms = 0, dist = 0; const tdays = {}; for (const t of trips) { const tm = rideMs(t); ms += tm; dist += t.dist || 0; const q = tdays[dayKey(t.t)] ||= { n: 0, ms: 0, dist: 0 }; q.n++; q.ms += tm; q.dist += t.dist || 0; }
  stlRows = {};
  const gWeek = num(localStorage.getItem('gWeek'), 0);
  const goal = stlP === 'month' ? d.goal : stlP === 'week' ? gWeek : 0;
  const pct = goal > 0 ? Math.min(100, g / goal * 100) : 0;
  // 남은 날 (지금 보는 기간이 이번일 때만)
  let rem = 0; if (stlOff === 0 && (stlP === 'month' || stlP === 'week')) { for (const x = new Date(base); x <= b; x.setDate(x.getDate() + 1)) { if (x > base || !(map[kOf(x)] && map[kOf(x)].a + map[kOf(x)].p > 0)) rem++; } }
  const u = o.c ? Math.round(g / o.c) : 0, es = Object.entries(o.byP).sort((x, y) => (y[1].a + y[1].p) - (x[1].a + x[1].p));
  const stlFChips = () => '<div class="stlF" id="stlF">' + [['all', '전체'], ['배민', '배민'], ['쿠팡이츠', '쿠팡']].map(([f, l]) => '<button type="button" data-f="' + f + '"' + (stlF === f ? ' class="sel"' : '') + '>' + l + '</button>').join('') + '</div>';
  // 첫 화면은 큰 숫자 하나. 나머지(건당·일반/미션·앱별)는 아래 '요약'으로 내린다
  let h = '<div class="stlHero"><span class="hl">' + ({ day: '오늘', week: '이번 주', month: '이번 달', year: '올해' }[stlP]) + (stlOff ? ' 기간' : '') + ' 수입</span><b>' + won(g) + '<small>원</small></b>' +
    '<div class="hs"><span>' + o.c + '건' + (o.c ? ' · 건당 ' + won(u) + '원' : '') + '</span>' + (de.sum > 0 ? '<span>공제 −' + won(de.sum) + '</span>' : '') + (cTot ? '<span>비용 −' + won(cTot) + '</span>' : '') + '<span class="pay">실수령 ' + won(de.pay - cTot) + '</span></div></div>' + stlFChips();
  let det = '<div class="stlSub"><h3>요약</h3>' +
    '<div class="fin"><span>최종 평균 건당</span><b>' + (o.c ? won(g / o.c) : '–') + '<small>원</small></b>' + (o.c ? '<em>실수령 기준 ' + won(de.pay / o.c) + '원</em>' : '') + '</div>' +
    '<div class="split"><div><span>일반 배달료</span><b>' + won(o.a) + '원</b><small>' + (o.c ? '건당 ' + won(o.a / o.c) : '–') + '</small></div><div class="ms"><span>미션·프로모션</span><b>' + won(o.p) + '원</b><small>' + (o.c ? '건당 ' + won(o.p / o.c) : '–') + '</small></div></div>' +
    (es.length ? '<div class="mix">' + es.map(([p, v]) => '<i style="flex:' + Math.max(1, v.a + v.p) + ';background:' + pcol(p) + '"></i>').join('') + '</div><div class="mixLg">' + es.map(([p, v]) => '<span><i style="background:' + pcol(p) + '"></i>' + esc(p) + ' <b>' + won(v.a + v.p) + '</b>' + '<small> ' + v.c + '건</small>' + (v.p ? '<small class="bk">' + brk(v.a, v.p) + '</small>' : '') + '</span>').join('') + '</div>' : '<p class="sub">이 기간에 적은 수입이 없어요.</p>');
  const st = (l, v, s = '') => '<div><span>' + l + '</span><b>' + v + '</b>' + (s ? '<small>' + s + '</small>' : '') + '</div>';
  det += '<div class="stlStats">' + (stlP === 'day'
    ? st('시간당', ms > 18e5 && g ? won(g / (ms / 36e5)) : '–') + st('운행거리', (dist / 1000).toFixed(1) + 'km') + st('운행시간', hms(ms))
    : st('일평균', o.days ? won(g / o.days) : '–', o.days + '일') + (stlP === 'year' || !(goal > 0 && rem) ? st('운행거리', (dist / 1000).toFixed(1) + 'km') : st('하루 필요', won(Math.max(0, goal - g) / rem), '남은 ' + rem + '일')) + st('운행시간', hms(ms))) + '</div>';
  if (stlP === 'month') {
    const first = a.getDay(), n = b.getDate(); let vals = []; for (let i = 1; i <= n; i++) vals.push(stlVal(map[kOf(new Date(a.getFullYear(), a.getMonth(), i))]));
    const mx = Math.max(...vals, 1), tk = today(), wxDays = {};
    for (let i = 1; i <= n; i++) { const k = kOf(new Date(a.getFullYear(), a.getMonth(), i)), w = wxOfDay(k); if (w && w.code > 0) wxDays[k] = wxIcon(w); }
    h += '<div class="stlBar">' + stlMetricBtns() + '<label class="stlChk"><input type="checkbox" data-act="promo"' + (stlPromo ? ' checked' : '') + '> 미션 포함</label></div>';
    h += '<div class="stlCal">' + DOW.map((w, i) => '<b class="w' + (i === 0 ? ' su' : i === 6 ? ' sa' : '') + '">' + w + '</b>').join('');
    for (let i = 0; i < first; i++) h += '<span></span>';
    for (let i = 1; i <= n; i++) {
      const k = kOf(new Date(a.getFullYear(), a.getMonth(), i)), v = vals[i - 1], dw = (first + i - 1) % 7;
      h += '<button type="button" data-act="sel" data-k="' + k + '" class="c' + (k === stlSel ? ' sel' : '') + (k === tk ? ' now' : '') + '"><em class="' + (dw === 0 ? 'su' : dw === 6 ? 'sa' : '') + '">' + i + '</em>' + (wxDays[k] || map[k] && map[k].p > 0 ? '<span class="ci">' + (wxDays[k] ? '<span class="wxi">' + wxDays[k] + '</span>' : '') + (map[k] && map[k].p > 0 ? '<span class="bolt">' + IC('bolt') + '</span>' : '') + '</span>' : '') + '<strong>' + stlFmt(v) + '</strong></button>';
    }
    h += '</div>';
    if (stlSel && stlSel >= kOf(a) && stlSel <= kOf(b)) h += stlDayBox(stlSel, map[stlSel], tdays[stlSel]);
    else h += '<p class="mut">날짜를 누르면 그날 날씨·운행·내역이 나오고, 내역을 눌러 고칠 수 있어요.</p>';
  } else if (stlP === 'week') {
    h += '<label class="stlGoal"><span>주간 목표</span><input type="number" inputmode="numeric" id="gWeek" value="' + (gWeek || '') + '" placeholder="예: 1500000"></label>';
    const wv = [0, 1, 2, 3, 4, 5, 6].map(i => { const dd = new Date(a); dd.setDate(dd.getDate() + i); const x = map[kOf(dd)]; return { dd, x, v: x ? x.a + x.p : 0 }; }), wmx = Math.max(...wv.map(r => r.v), 1);
    h += '<div class="stlDays">' + wv.map(({ dd, x, v }) => { const k = kOf(dd), dw = dd.getDay(); const wi = (w => w && w.code > 0 ? wxIcon(w) : '')(wxOfDay(k)); return '<button type="button" data-act="day" data-k="' + k + '" class="wkRow' + (k === today() ? ' now' : '') + '"><span class="dn ' + (dw === 0 ? 'su' : dw === 6 ? 'sa' : '') + '">' + DOW[dw] + ' ' + dd.getDate() + (wi ? ' ' + wi : '') + '</span><div class="tr"><i style="width:' + (v ? Math.max(3, Math.round(v / wmx * 100)) : 0) + '%"></i></div><span class="v">' + (v ? won(v) + '<small>' + x.c + '건' + (x.p ? ' · ' + brk(x.a, x.p) : '') + '</small>' : '<small>–</small>') + '</span></button>'; }).join('') + '</div><p class="mut">요일을 누르면 그날 날씨·운행·내역을 보고 고칠 수 있어요.</p>';
  } else if (stlP === 'day') {
    const k = kOf(a); h += stlDayBox(k, map[k], tdays[k]);
  } else {
    const y = a.getFullYear(), mAgg = yy => [...Array(12)].map((_, m) => stlAgg(map, new Date(yy, m, 1), new Date(yy, m + 1, 0)));
    // 작년 자료는 범위 밖일 수 있으니 따로 모은다
    const all = {}; for (const r of rows) { if (r.kind === 'cost' || (stlF !== 'all' && r.plat !== stlF)) continue; const k = r.day || dayKey(r.t), x = all[k] ||= { a: 0, p: 0, c: 0, byP: {} }; x.a += r.amt || 0; x.p += r.promo || 0; x.c += r.cnt || 0; }
    const cur = [...Array(12)].map((_, m) => stlAgg(all, new Date(y, m, 1), new Date(y, m + 1, 0))), prev = [...Array(12)].map((_, m) => stlAgg(all, new Date(y - 1, m, 1), new Date(y - 1, m + 1, 0)));
    const v = x => stlVal({ a: x.a, p: x.p, c: x.c }), mx = Math.max(...cur.map(v), ...prev.map(v), 1);
    const tot = arr => arr.reduce((s, x) => ({ a: s.a + x.a, p: s.p + x.p, c: s.c + x.c }), { a: 0, p: 0, c: 0 });
    const tc = tot(cur), tp = tot(prev), tv = x => stlM === 'cnt' ? x.c + '건' : stlM === 'unit' ? won(x.c ? (x.a + (stlPromo ? x.p : 0)) / x.c : 0) + '원' : won(x.a + (stlPromo ? x.p : 0)) + '원';
    h += '<div class="stlBar">' + stlMetricBtns() + '<label class="stlChk"><input type="checkbox" data-act="promo"' + (stlPromo ? ' checked' : '') + '> 미션 포함</label></div>';
    h += '<div class="stlLegend"><div><i style="background:var(--lime)"></i>' + String(y).slice(2) + '년 <b>' + tv(tc) + '</b></div><div><i style="background:#6E747C"></i>' + String(y - 1).slice(2) + '년 <b>' + tv(tp) + '</b></div></div><p class="mut" style="text-align:right;margin:0 2px">' + stlUnitTxt() + '</p>';
    h += '<div class="yBars">' + cur.map((x, m) => '<button type="button" data-act="gom" data-m="' + m + '"><div class="pair"><i class="o" style="height:' + (v(prev[m]) ? Math.max(4, Math.round(v(prev[m]) / mx * 100)) : 0) + '%"></i><i class="n" style="height:' + (v(x) ? Math.max(4, Math.round(v(x) / mx * 100)) : 0) + '%"></i></div><span>' + (m + 1) + '</span></button>').join('') + '</div>';
    h += '<h3 class="stlH">월별 내역</h3>';
    const lst = cur.map((x, m) => [x, m]).filter(([x]) => x.a + x.p > 0).reverse();
    h += lst.length ? lst.map(([x, m]) => '<button type="button" class="monRow" data-act="gom" data-m="' + m + '"><span class="dn">' + String(y).slice(2) + '년 ' + pad(m + 1) + '월</span><b>' + won(x.a + x.p) + '원</b><span>' + x.c + '건 (' + won(x.c ? (x.a + x.p) / x.c : 0) + ')</span></button>').join('') : '<p class="mut">이 해에는 적은 수입이 없어요.</p>';
  }
  h += det + '</div>';
  { // 비용 내역: 이 기간에 적은 비용을 한 줄씩. 눌러서 고치기·지우기 (돈 정보라 서버로 안 나간다)
    const cl = cList, ct = cTot;
    h += '<div class="stlSub stlCost"><h3>비용' + (ct ? ' <b class="neg">−' + won(ct) + '원</b>' : '') + '</h3>' +
      (cl.length ? '<p class="mut eHint">적은 비용 (눌러서 고치기)</p>' + cl.slice(0, 60).map(r => { stlRows[r.id] = r; const dk = r.day || dayKey(r.t); return '<button type="button" class="eRow cRow" data-act="cedit" data-id="' + r.id + '"><span class="n">' + esc(r.plat) + '</span><b class="neg">−' + won(r.amt || 0) + '원</b><span>' + (+dk.slice(5, 7)) + '월 ' + (+dk.slice(8, 10)) + '일' + (r.memo ? ' · ' + esc(r.memo) : '') + '</span><em>고치기 ›</em></button>'; }).join('') : '<p class="mut">이 기간에 적은 비용이 없어요.</p>') +
      '<div class="row eBtns"><button type="button" data-act="cadd">비용 적기</button></div></div>';
  }
  if (stlP !== 'day') h += '<details class="stlMore"' + (stlP === 'week' ? ' open' : '') + '><summary>' + (stlP === 'week' ? '앱별 이번 주 정산' : '공제·지급 자세히') + '</summary>' + (stlP === 'week' && Object.keys(o.byP).length ? Object.entries(o.byP).map(([p, v]) => '<h3 class="stlH"><i class="dot" style="background:' + pcol(p) + '"></i>' + esc(p) + '</h3>' + stlDetail({ perApp: 1, a: v.a, p: v.p, c: v.c, days: Object.keys(map).filter(k => k >= kOf(a) && k <= kOf(b) && map[k].byP[p] && map[k].byP[p].a + map[k].byP[p].p > 0).length })).join('') : stlDetail(o)) + '</details>';
  else h += '<details class="stlMore"><summary>공제·지급 자세히</summary>' + stlDetail(o) + '</details>';
  box.innerHTML = h; fitBig();
  if (Date.now() - stlSweepAt > 6e5) { stlSweepAt = Date.now(); wxSweep().then(n => { if (n) renderStl(); }).catch(() => { }); }
}
$('#stl').addEventListener('click', e => {
  const t = e.target.closest('[data-act],#stlNext,#stlPrev,#stlNow,#stlP button,#stlF button'); if (!t) return;
  if (t.id === 'stlNext') stlOff++; else if (t.id === 'stlPrev') stlOff--; else if (t.id === 'stlNow') { stlOff = 0; stlSel = ''; }
  else if (t.parentElement && t.parentElement.id === 'stlF') { stlF = t.dataset.f; stlSel = ''; }
  else if (t.parentElement && t.parentElement.id === 'stlP') { stlP = t.dataset.v; stlOff = 0; stlSel = ''; localStorage.setItem('stlP', stlP); }
  else {
    const a = t.dataset.act;
    if (a === 'm') stlM = t.dataset.v;
    else if (a === 'sel') stlSel = stlSel === t.dataset.k ? '' : t.dataset.k;
    else if (a === 'day') { const s = stlSpan(); stlP = 'day'; stlOff = Math.round((dayStart(t.dataset.k) - s.base.getTime()) / 864e5); stlSel = ''; localStorage.setItem('stlP', stlP); }
    else if (a === 'edit') { openEdit(stlRows[t.dataset.id]); return; }
    else if (a === 'cedit') { openCost(stlRows[t.dataset.id]); return; }
    else if (a === 'cadd') { openCost(null); return; }
    else if (a === 'add') { openAdd(t.dataset.k); return; }
    else if (a === 'map') { $('#mapDate').value = t.dataset.k; show('map'); return; }
    else if (a === 'gom') { const s = stlSpan(); stlOff = (s.a.getFullYear() - s.base.getFullYear()) * 12 + Number(t.dataset.m) - s.base.getMonth(); stlP = 'month'; stlSel = ''; localStorage.setItem('stlP', stlP); }
    else if (a === 'promo') { stlPromo = t.checked; }
  }
  renderStl();
});
/* 적은 수입 한 줄 고치기·지우기 (같은 id 로 덮어써서 내역이 두 번 세지지 않게) */
let editRow = null;
function openEdit(r) {
  if (!r) return; editRow = r;
  const ps = PLATS.includes(r.plat) ? PLATS : [r.plat, ...PLATS];
  $('#ePlat').innerHTML = ps.map(p => '<option' + (p === r.plat ? ' selected' : '') + '>' + esc(p) + '</option>').join('');
  $('#eCnt').value = r.cnt || 0; $('#eAmt').value = r.amt || 0; $('#ePromo').value = r.promo || ''; $('#eDate').value = r.day || dayKey(r.t); $('#eMemo').value = r.memo || '';
  $('#editSheet').classList.add('show');
}
{ const sh = $('#editSheet'), cl = () => { sh.classList.remove('show'); editRow = null; };
  $('#eClose').onclick = cl; sh.onclick = e => { if (e.target === sh) cl(); };
  $('#eSave').onclick = once(async () => {
    const r = editRow; if (!r) return;
    const amt = Number($('#eAmt').value) || 0, promo = Number($('#ePromo').value) || 0, cnt = Number($('#eCnt').value) || 0, k = $('#eDate').value || r.day;
    if (!amt && !promo) { toast('배달료를 적어 주세요. 없앨 거면 "이 내역 지우기"를 누르세요.'); return; }
    if (!okMoney(k, amt, promo, cnt)) return;
    await put('income', { ...r, plat: $('#ePlat').value, cnt, amt, promo, memo: $('#eMemo').value.trim(), day: k, t: k === r.day ? r.t : tOf(k) });
    cl(); toast('고쳤어요.'); renderIncome(); renderToday().catch(() => { });
  });
  $('#eDel').onclick = async () => {
    const r = editRow; if (!r) return;
    if (!(await ask('이 내역을 지울까요?', '되돌릴 수 없어요.'))) return;
    await del('income', r.id); cl(); toast('지웠어요.'); renderIncome(); renderToday().catch(() => { });
  };
}
/* 비용 한 줄 고치기·지우기·새로 적기 (income 저장소에 kind:'cost' 로 같은 id 덮어쓰기) */
let costRow = null;
const COST_CATS = ['기름값', '오토바이 렌트·리스', '보험(유상운송 등)', '수리·정비', '통신비', '식비', '기타'];
function openCost(r) {
  costRow = r || null;
  const cats = !r || COST_CATS.includes(r.plat) ? COST_CATS : [r.plat, ...COST_CATS];
  $('#kCat').innerHTML = cats.map(c => '<option' + (r && c === r.plat ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  $('#kAmt').value = r ? r.amt || '' : ''; $('#kDate').value = r ? (r.day || dayKey(r.t)) : today(); $('#kMemo').value = r ? r.memo || '' : '';
  $('#kTitle').textContent = r ? '비용 고치기' : '비용 적기'; $('#kDel').hidden = !r;
  $('#costSheet').classList.add('show');
}
{ const sh = $('#costSheet'), cl = () => { sh.classList.remove('show'); costRow = null; };
  $('#kClose').onclick = cl; sh.onclick = e => { if (e.target === sh) cl(); };
  $('#kSave').onclick = once(async () => {
    const amt = Number($('#kAmt').value); if (!amt || amt < 0) { toast('금액을 적어 주세요. 없앨 거면 "이 비용 지우기"를 누르세요.'); return; }
    const k = $('#kDate').value || today(); if (k > today()) { toast('앞으로 올 날짜에는 넣을 수 없어요.'); return; }
    const base = costRow || { kind: 'cost', cnt: 0, promo: 0 };
    await put('income', { ...base, kind: 'cost', plat: $('#kCat').value, amt, memo: $('#kMemo').value.trim(), day: k, t: costRow && k === costRow.day ? costRow.t : tOf(k) });
    const was = !!costRow; cl(); toast(was ? '고쳤어요.' : '비용을 저장했어요.'); renderIncome(); renderToday().catch(() => { });
    return true;
  });
  $('#kDel').onclick = async () => {
    const r = costRow; if (!r) return;
    if (!(await ask('이 비용을 지울까요?', '되돌릴 수 없어요.'))) return;
    await del('income', r.id); cl(); toast('지웠어요.'); renderIncome(); renderToday().catch(() => { });
  };
}
$('#stl').addEventListener('change', e => { if (e.target.id === 'gWeek') { localStorage.setItem('gWeek', e.target.value); renderStl(); } });
/* ===== 입금 예정: 앱마다 정해진 지급 규칙으로 날짜를 계산한다 (휴일·주말이면 다음 영업일) ===== */
const payDate = GolmokRules.payDate;
async function renderPay() {
  const box = $('#payCard'); if (!box) return;
  const tk = today(), rows = (await range('income')).filter(r => r.kind !== 'cost'), by = {};
  for (const r of rows) {
    const p = payDate(r.plat, r.day || dayKey(r.t)); if (!p || p < tk) continue;
    const o = (by[p] ||= {})[r.plat] ||= 0; by[p][r.plat] = o + (r.amt || 0) + (r.promo || 0);
  }
  const days = Object.keys(by).sort();
  if (!days.length) { box.hidden = true; return; }
  let total = 0;
  const lbl = k => { const d = new Date(dayStart(k)), n = Math.round((d - new Date(dayStart(tk))) / 864e5); return n === 0 ? '오늘지급' : (d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + DOW[d.getDay()]; };
  const rowsH = days.map(k => { const sum = Object.values(by[k]).reduce((s, g) => s + stlDed(g).pay, 0); total += sum; return '<div class="pr"><span>' + lbl(k) + '</span><b>' + won(sum) + '</b></div>'; }).join('');
  box.innerHTML = '<div class="ph">들어올 돈</div>' + rowsH + '<div class="pr tot"><span>총미지급</span><b>' + won(total) + '</b></div>';
  box.hidden = false;
}
{ const sh = $('#addSheet'), cl = () => sh.classList.remove('show');
  $('#fab').onclick = () => openAdd(); $('#addClose').onclick = cl; sh.onclick = e => { if (e.target === sh) cl(); }; }
$('#todayRec').onclick = () => { $('#mapDate').value = today(); show('map'); };
$('#incList').onclick = async e => { const b = e.target.closest('[data-del]'); if (!b) return; if (await ask('이 내역을 지울까요?', '되돌릴 수 없어요.')) { await del('income', Number(b.dataset.del)); renderIncome(); } };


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
  kgRecUI(kgBase + (S.rec ? S.dist : 0));
}
function kgCheck() {
  if (NATIVE || !kgNext) return;
  const g = KG(), st = kgStepM(g), tot = kgBase + S.dist; if (!st || tot < kgNext) return;
  const r = Math.floor(tot / st) * st; kgNext = r + st;
  const [show, say] = kgText(r, g, g.inc ? kgPer.net : 0); kgFire(show, say, g.voice);
}
function kgLine(tot, g) {
  const G = g.km * 1000, p = Math.min(100, tot / G * 100), st = kgStepM(g);
  let sub = tot >= G ? '목표 달성! 수고하셨어요' : '남은 거리 ' + kmS(G - tot) + 'km';
  if (kgPer.net > 0) sub += ' · 약 ' + manwon(tot / 1000 * kgPer.net);
  if (S.rec && st && tot < G + st * 20) { const nx = (Math.floor(tot / st) + 1) * st; sub += ' · 다음 알림 ' + kmS(nx) + 'km'; }
  return [p, '오늘 ' + kmS(tot) + ' / ' + kmS(G) + 'km (' + Math.floor(p) + '%)', sub];
}
function kgRecUI(tot) {
  const g = KG(); $('#kgHint').hidden = g.km > 0; $('#kgRec').hidden = !(g.km > 0); if (!(g.km > 0)) return;
  const [p, a, b] = kgLine(tot, g); $('#kgRecBar').style.width = p + '%'; $('#kgRecTxt').innerHTML = esc(a) + '<small>' + esc(b) + '</small>';
}
function kgIncUI(tot) {
  const g = KG(); $('#kgBox').hidden = !(g.km > 0); if (!(g.km > 0)) return;
  const [p, a, b] = kgLine(tot, g); $('#kgBar').style.width = p + '%'; $('#kgTxt').innerHTML = esc(a) + '<small>' + esc(b) + '</small>';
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
  kgArm().catch(() => { }); renderIncome();
};
$('#kgTest').onclick = () => {
  kgUnlock(); const g = KG(); const gg = g.km > 0 ? g : { ...g, km: 40, mode: 'p' };
  const [show, say] = kgText(gg.km * 500, { ...gg, mode: 'p' }, g.inc ? kgPer.net : 0); kgFire(show, say, g.voice);
};
$('#kgPop').onclick = () => $('#kgPop').hidden = true;
$('#kgGo').onclick = e => { e.preventDefault(); show('inc'); const dt = $('#kgCard').closest('details'); if (dt) dt.open = true; setTimeout(() => $('#kgCard').scrollIntoView({ behavior: 'smooth' }), 80); };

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
   자료 탭에서 붙여 넣은 키(vwKey)가 있으면 그게 먼저. 키가 없거나 막히면 OpenStreetMap 으로 대신한다. */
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
$('#brag1').onclick = () => openBrag(today());
$('#brag2').onclick = () => openBrag(today());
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
/* 지도 접기·펴기 (고른 상태는 기억) */
function paintFold() {
  const f = localStorage.getItem('mapFold') === '1';
  $('#t-map').classList.toggle('folded', f); $('#mapFoldTxt').textContent = f ? '지도 펴기' : '지도 접기'; $('#mapFoldBtn').setAttribute('aria-expanded', f ? 'false' : 'true');
}
$('#mapFoldBtn').onclick = () => { localStorage.setItem('mapFold', localStorage.getItem('mapFold') === '1' ? '0' : '1'); paintFold(); if (localStorage.getItem('mapFold') !== '1') { ensureMap(); setTimeout(() => map.invalidateSize(), 60); } };
paintFold();
async function renderMap() {
  ensureMap(); setTimeout(() => map.invalidateSize(), 50);
  $('#mapDate').value = today(); // 지도는 오늘 것만
  const k = today(); syncDate();
  if (ptsDay.k !== k) $('#mapSum').textContent = '오늘 기록을 불러오는 중이에요…';
  const [pts, bumps, stops, gaps] = await Promise.all([dayPoints(k), dayRange('bumps', k), dayRange('stops', k), dayRange('gaps', k)]);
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
  let dist = 0, last = null; for (const p of pts) { if (p.acc > 35) continue; if (last && p.trip === last.trip) { const d = hav(last, p); if (d < 500 && !(p.spd != null && p.spd >= 0 && p.spd < 0.5)) dist += d; } last = p; }
  const gm = gaps.reduce((a, g) => a + g.min, 0);
  $('#mapTitle').textContent = '오늘 기록';
  const nBump = bumps.filter(b => hzKind(b) === 'bump').length, nBrake = bumps.filter(b => hzKind(b) === 'brake').length, nSw = bumps.filter(b => hzKind(b) === 'swerve').length, nCr = bumps.filter(b => hzKind(b) === 'crash').length;
  $('#mapSum').textContent = pts.length ? '약 ' + (dist / 1000).toFixed(1) + 'km · 최고 ' + A.vmax + 'km/h · 정차 ' + A.halts.length + '번(' + Math.round(A.halts.reduce((a, h) => a + h.sec, 0) / 60) + '분) · 급감속 ' + A.decels.length + '번 · 충격 ' + nBump + '번 · 급제동 ' + nBrake + '번 · 급핸들 ' + nSw + '번' + (nCr ? ' · 사고 의심 ' + nCr + '번' : '') + ' · 배달 방문 추정 ' + V.length + '곳 · 도착 기록 ' + stops.length + '곳' + (gm ? ' · 빠진 시간 약 ' + Math.round(gm) + '분' : '') : '오늘은 경로 기록이 없어요.';
  if (nDoor) $('#mapSum').textContent += ' · 입구 노트 ' + nDoor + '곳(전체 날짜)';
  const hzList = $('#hzList');
  if (hzList) hzList.innerHTML = bumps.length ? bumps.slice().sort((a, b) => a.t - b.t).map(b => '<li><div><b>' + esc(hzText(b)) + '</b></div></li>').join('') : '<li class="empty">오늘은 위험 순간이 없어요.</li>';
  $('#stopList').innerHTML = stops.length ? stops.map(s => '<li>' + (s.photo ? '<img class="thumb" data-sid="' + s.id + '" alt="">' : '<span class="thumb"></span>') + '<div><b>' + tstr(s.t) + '</b> ' + esc(s.tags.join(', ')) + (s.memo ? '<br><span class="mut">' + esc(s.memo) + '</span>' : '') + '</div><button class="x" data-sdel="' + s.id + '">지우기</button></li>').join('') : '<li class="empty">오늘 도착 기록이 없어요.</li>';
  for (const s of stops) if (s.photo) { const i = $('[data-sid="' + s.id + '"]'); if (i) i.src = URL.createObjectURL(s.photo); }
}
/* ---------- 내 위치: 파란 점 + 오차 원 (기록 중이 아니어도 지도 탭을 보는 동안 켜진다) ---------- */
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
$('#mapDate').value = today();
const WD = ['일', '월', '화', '수', '목', '금', '토'];
function syncDate() {
  const v = $('#mapDate').value || today(), d = new Date(v + 'T00:00:00');
  $('#mapDateTxt').textContent = (d.getMonth() + 1) + '/' + d.getDate() + ' (' + WD[d.getDay()] + ')' + (v === today() ? ' · 오늘' : '');
  $('#mapToday').hidden = v === today(); $('#dNext').disabled = v >= today();
}
function shiftDate(n) { const d = new Date(($('#mapDate').value || today()) + 'T00:00:00'); d.setDate(d.getDate() + n); const p = x => String(x).padStart(2, '0'); const v = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); if (v > today()) return; $('#mapDate').value = v; renderMap(); }
$('#mapDate').onchange = renderMap;
$('#dPrev').onclick = () => shiftDate(-1); $('#dNext').onclick = () => shiftDate(1);
$('#mapToday').onclick = () => { $('#mapDate').value = today(); renderMap(); };
$('#doorBtn').onclick = () => { localStorage.setItem('doorMap', doorMapOn() ? '0' : '1'); if (layer) drawDoors(layer, []); toast(doorMapOn() ? '문 입구 표시를 켰어요.' : '문 입구 표시를 껐어요.'); };
$('#mapFit').onclick = () => { if (mapBounds) map.fitBounds(mapBounds, { padding: [30, 30] }); };
$('#stopList').onclick = async e => { const b = e.target.closest('[data-sdel]'); if (!b) return; if (await ask('이 도착 기록을 지울까요?', '사진과 메모가 지워져요.')) { await del('stops', Number(b.dataset.sdel)); renderMap(); renderToday(); } };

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
  doorFocus = Number(b.dataset.door); localStorage.setItem('doorMap', '1'); show('map');
});

/* ---------- 날씨 자동 기록 (화면 없음, 기상청 공공데이터 — 인증키 필요) ----------
   수입·비용 같은 돈 정보는 절대 넣지 않는다. 날짜별 요약(wxDay)과 운행 중 표본(wxLog)만 휴대폰에 쌓고 내보내기에 별도 파일로 넣는다.
   운행 중 표본: 초단기실황(5km 격자, 1시간 단위 관측). 날짜별 요약: 종관기상관측(ASOS) 가까운 관측소 일자료(다음 날 낮부터).
   인증키는 저장소에 넣지 않는다. 앱을 만들 때 GitHub 비밀값 WX_KEY 로 WX_KEY_BUILTIN 을 채운다(apk.yml). 자료 탭에서 붙여 넣은 키(wxKey)가 있으면 그게 먼저. */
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
// 정산 화면용: 그날 날씨 한 줄. 하루 요약(wxDay)이 있으면 그것, 없으면 운행 중 표본(wxLog)으로 대신한다.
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
  if (!w) return !wxKey() ? '이 날 날씨 기록이 없어요.' : k >= today() ? '오늘 날씨는 운행하는 동안 받아요.' : '이 날 날씨는 아직 못 받았어요. 앱을 다시 열면 받아요.';
  const t = w.tmin != null && w.tmax != null ? (Math.round(w.tmin) === Math.round(w.tmax) ? Math.round(w.tmax) + '℃' : Math.round(w.tmin) + '~' + Math.round(w.tmax) + '℃') : '';
  const mm = w.prec > 0 ? ' ' + (Math.round(w.prec * 10) / 10) + 'mm' : '', cm = w.snow > 0 ? ' 눈 ' + w.snow + 'cm' : '';
  return wxIcon(w) + ' ' + WX_NAME(w.code) + mm + cm + (t ? ' · ' + t : '') + (w.part ? ' (운행 중 관측)' : '');
}

/* ---------- 내보내기 ---------- */
let exFile = null, exDriveMode = false;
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
const makeExport = async drive => {
  $('#exMsg').textContent = '만드는 중…'; $('#exShare').hidden = true;
  try {
    await flush();
    const all = $('#exRange').value === 'all'; const from = all ? 0 : dayStart(today()), to = all ? 9e15 : from + 864e5 - 1;
    rawFlush();
    const [trips, pts, bumps, stops, inc, gaps, raw] = await Promise.all(['trips', 'points', 'bumps', 'stops', 'income', 'gaps', 'raw'].map(s => range(s, from, to)));
    const A = analyze(pts), V = findVisits(pts, gaps);
    const z = new JSZip();
    const dRows = wxJ('wxDay', {}), wd = {};
    for (const k of Object.keys(dRows)) if (dayStart(k) >= from - 864e5 && dayStart(k) <= to) wd[k] = dRows[k];
    const files = GolmokRules.exportFiles({ labels: hzLabels(), pts, bumps, gaps, halts: A.halts, decels: A.decels, vmax: A.vmax, visits: V, doors: doorOn() ? doorLoad().doors : null, raw, trips,
      wl: wxJ('wxLog', []).filter(x => x.t >= from && x.t <= to), wd, inc, stops, drive, now: Date.now() }, { iso, hzKind, wxName: WX_NAME });
    for (const [n, c] of files) z.file(n, c);
    for (const s of stops) if (s.photo) z.file('photos/stop_' + s.id + '.jpg', s.photo);
    const name = 'golmok_' + (all ? 'all_' : '') + today() + '.zip';
    if (NATIVE) {
      const r = await nativeSaveZip(name, z, drive);
      if (r.startsWith('ERR')) { $('#exMsg').textContent = (drive ? '보내지 못했어요: ' : '저장하지 못했어요: ') + r; return; }
      const [where, nr] = r.split('|');
      const rawTxt = Number(nr) ? ' (흔들림 원시값 ' + nr + '개 운행도 zip 안에 같이 들어 있어요)' : '';
      if (drive) { localStorage.setItem('lastDrive', Date.now()); $('#exMsg').textContent = '열린 창에서 Drive를 고르세요. 수입 파일은 빼고 올려요' + rawTxt + '. 폴더는 라이더월렛 → 원본_내보내기 → ' + today() + ' (없으면 새 폴더).'; }
      else { $('#exMsg').textContent = '저장했어요: ' + where + rawTxt + '. 내 파일 앱 → 다운로드 → 라이더월렛 폴더에서 찾을 수 있어요.'; setTimeout(maybeInter, 1500); }
      return;
    }
    const blob = await z.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    exFile = new File([blob], name, { type: 'application/zip' });
    exDriveMode = !!drive;
    $('#exMsg').textContent = name + ' · ' + (blob.size / 1048576).toFixed(1) + 'MB · 위치 ' + pts.length + '개, 사진 ' + stops.filter(s => s.photo).length + '장. ' + (drive ? '수입 파일은 뺐어요. 아래 버튼을 누르고 Drive를 고르세요. 폴더: 라이더월렛 → 원본_내보내기 → ' + today() : '아래 버튼을 누르고 ‘파일에 저장’을 고르세요.');
    $('#exShare').hidden = false;
  } catch (e) { $('#exMsg').textContent = '만들지 못했어요: ' + e.message; }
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
      const haveI = new Set((await range('income')).map(key)); let ni = 0;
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
  e.textContent = t ? '마지막 자동 백업: ' + new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' · 다운로드/라이더월렛 폴더' : '아직 자동 백업 전이에요. 운행을 끝내면 저절로 저장돼요.';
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
    if (r.startsWith('ERR')) { if (why === 'ride') toast('자동 백업을 못 했어요: ' + r.slice(4) + '. 자료 탭에서 직접 내보내 주세요.', 6000); return; }
    localStorage.setItem('autoBk', String(now));
    paintBkLast();
    // 운행 끝날 때마다의 백업은 조용히 한다(창을 가려서). 마지막 시각은 자료 탭에 보인다. 처음 한 번과 실패만 알린다
    if (!last) toast('지금까지 모든 기록을 휴대폰 다운로드/라이더월렛 폴더에 백업했어요.', 4500);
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
  if (!(await ask('모든 자료를 지울까요?', '경로, 사진, 수입, 입구 노트(배달한 집 위치), 식당 장부, 날씨 기록이 전부 지워지고 되돌릴 수 없어요. 목표·세율 같은 설정은 남아요. 서버에 올린 기록은 안 지워져요(‘내 데이터 삭제’로 따로 지워요).' + (NATIVE ? ' 폰의 다운로드/라이더월렛 폴더에 있는 백업 파일도 남으니, 필요 없으면 파일 앱에서 지워 주세요.' : '') + ' 먼저 내보내기를 해 두세요.'))) return;
  buf = []; await clearAll();
  for (const k of WIPE_KEYS) localStorage.removeItem(k);
  localStorage.setItem('doorFill1', '1');
  doorBookMem = null; placeBookMem = null; WX.grid = {};
  if (NATIVE && Android.wipe) { try { Android.wipe(); } catch (e) { } }
  toast('모두 지웠어요.'); renderToday(); renderIncome(); paintDoorCard();
};
// 비밀번호는 처음 연결에 성공하면 앱 안쪽(Android)에 기억한다. 예전에 화면 저장소에 남긴 값은 지운다.
try { localStorage.removeItem('bbPass'); } catch (e) { }
// 가상 폰 시험용 (앱이 시험 신호를 받으면 부름): '블랙박스 연결 테스트'를 누른 것과 같다
window.zipPickTestFromIntent = () => { show('data', 'ex'); const b = $('#imOld'); if (!b) return ''; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2); };
window.bbTestFromIntent = () => { show('data', 'bb'); const b = $('#bbTest'); if (b && !b.disabled) b.click(); };
// 가상 폰 시험용: 목록을 읽고 첫 영상의 한 순간 앞뒤 15초를 실제로 받아 자르기까지 (기록은 건드리지 않음)
window.bbPullTestFromIntent = async () => { if ($('#bbTest')) $('#bbTest').disabled = true; try { await withBlackbox(true, [], null, true); } finally { if ($('#bbTest')) $('#bbTest').disabled = false; } };
if ($('#bbTest')) $('#bbTest').onclick = async () => {
  $('#bbTest').disabled = true;
  try { const left = await bbPending(); await withBlackbox(left.length > 0, left); } finally { $('#bbTest').disabled = false; }
};
window.bbTryFromIntent = () => { show('data', 'bb'); const b = $('#bbTry'); if (b && !b.disabled) b.click(); };
if ($('#bbTry')) $('#bbTry').onclick = async () => {
  $('#bbTry').disabled = true;
  try { await withBlackbox(true, [], null, 'try'); } finally { $('#bbTry').disabled = false; }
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

/* ---------- 새 화면: 홈 · 운행 중 막대 · 운행 마침 리포트 ---------- */
document.body.appendChild($('#addSheet')); // 정산 탭 밖(홈·리포트)에서도 열리게
// 열 때마다 날짜를 오늘(또는 고른 날)로 맞춘다. 앱을 켜 둔 채 날이 바뀌면 어제로 저장되던 것을 막는다
const openAdd = k => { vReset(); $('#iDate').value = typeof k === 'string' && k ? k : today(); $('#addSheet').classList.add('show'); };
async function renderHome() {
  const [df, dt] = perRange('day');
  const [rows, trips] = await Promise.all([range('income', df, dt), range('trips', df, dt)]);
  const gross = grossOf(rows), de = stlDed(gross);
  let ms = 0, dist = 0; for (const t of trips) { ms += rideMs(t); dist += t.dist || 0; }
  if (S.rec) dist = Math.max(dist, kgBase + S.dist);
  $('#hNet').textContent = won(de.pay) + '원';
  $('#hSub').textContent = gross ? '번 돈 ' + won(gross) + '원 − 세금·보험 ' + won(de.sum) + '원' : '오늘 수입을 넣으면 세금·보험을 뺀 금액이 보여요';
  $('#hKm').textContent = (dist / 1000).toFixed(1);
  $('#hTime').textContent = hms(ms);
  $('#hHour').textContent = ms > 18e4 && gross ? won(Math.round(de.pay / (ms / 36e5))) : '–';
  const typed = rows.filter(r => r.kind !== 'cost').reduce((s, r) => s + (r.cnt || 0), 0);
  $('#hCnt').textContent = typed || '–'; // 정산에 등록한 건수만 (자동 추정은 숫자로 내세우지 않는다)
  const g = KG(); $('#hGoal').hidden = !(g.km > 0); $('#hGoalHint').hidden = g.km > 0 || D().goal > 0;
  if (g.km > 0) { const [p, a, b] = kgLine(dist, g); $('#hGoalBar').style.width = p + '%'; $('#hGoalTxt').innerHTML = esc(a) + '<small>' + esc(b) + '</small>'; }
  { const dd = D(); if (dd.goal > 0) { const [mf, mt] = perRange('month'); const mg = grossOf(await range('income', mf, mt)); const pp = Math.min(100, mg / dd.goal * 100); $('#hMon').hidden = false; $('#hMonBar').style.width = pp + '%'; $('#hMonTxt').innerHTML = '이번 달 ' + won(mg) + ' / ' + won(dd.goal) + '원<small>' + pp.toFixed(0) + '%' + (mg < dd.goal ? ' · 남은 ' + won(dd.goal - mg) + '원' : ' · 달성') + '</small>'; } else $('#hMon').hidden = true; }
  const pc = $('#payCard');
  $('#hPay').innerHTML = pc && !pc.hidden ? pc.innerHTML.replace(/<div class="ph">[^<]*<\/div>/, '') : '<p class="mut" style="margin:0">수입을 넣으면 들어올 날짜와 금액이 보여요.</p>';
  $('#hWeek').textContent = $('#weekEarn').textContent;
  const wd = $('#weekDelta'), hd = $('#hWeekDelta'); hd.hidden = wd.hidden; hd.textContent = wd.textContent; hd.className = wd.className;
  $('#hBars').innerHTML = $('#weekBars').innerHTML;
  fitBig();
}
/* 폰 글씨를 크게 키워 숫자가 칸을 넘치면: 홈 네 칸은 두 줄로, 달력 금액은 조금 작게 */
function fitBig() {
  const g = $('.hStats');
  if (g && g.offsetWidth) { g.classList.remove('two'); g.classList.toggle('two', [...g.querySelectorAll('b')].some(b => b.scrollWidth > b.clientWidth + 1)); }
  $$('.stlCal').forEach(c => { if (c.offsetWidth) { c.classList.remove('tight'); c.classList.toggle('tight', [...c.querySelectorAll('strong')].some(b => b.offsetWidth > b.parentElement.clientWidth)); } });
}
/* 접기·펼치기·분할로 창 크기가 바뀌면 숫자 맞춤을 다시 (v61부터 화면을 새로 열지 않음) */
addEventListener('resize', () => { clearTimeout(fitBig.t); fitBig.t = setTimeout(fitBig, 150); });
$('#hRide').onclick = () => show('rec');
$('#hAdd').onclick = () => openAdd();
$('#hBrag').onclick = () => openBrag(today());
$('#hGoalGo').onclick = e => { e.preventDefault(); $('#kgGo').click(); };
$('#t-all').onclick = e => { const b = e.target.closest('[data-go]'); if (b) show(b.dataset.go, b.dataset.g); };
function paintDock() {
  const d = $('#liveDock'); if (!d) return;
  const on = false; // 운행 중 띠는 뺐어요 (운행 탭에서 시간·거리가 보이고, 가운데 공을 가려서)
  d.hidden = !on; document.body.classList.toggle('dock', on);
  if (on) { $('#ldTime').textContent = $('#nTime').textContent; $('#ldKm').textContent = $('#nDist').textContent + ' km'; }
}
$('#liveDock').onclick = () => show('rec');
// 운행 마침 리포트: 기록을 끝내면 이번 운행만 모아 보여 준다. 닫거나, 거기서 연 창을 닫으면 다음 단계(블랙박스 묻기)로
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
  // 지도 위에 경로를 그린다. 타일은 SVG 안에 같이 넣어서 지도 탭과 같은 브이월드·밝기 설정을 따른다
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
  const step = Math.max(1, Math.floor(g.length / 600)), pp = g.filter((p, i) => i % step === 0 || i === g.length - 1).map(p => pj(p).map(v => v.toFixed(1)).join(','));
  const [sx, sy] = pj(g[0]), [ex, ey] = pj(g[g.length - 1]);
  const line = pp.join(' '), cas = dark ? '#0B0C0E' : '#FFFFFF', filt = !vw && dark ? ' style="filter:' + TILE_FILTER + '"' : '';
  const src = vw ? '© 브이월드' : '© OpenStreetMap';
  return '<rect width="320" height="170" fill="' + (dark ? '#101318' : '#E9ECEF') + '"/><g class="rTiles"' + filt + '>' + tiles + '</g>'
    + (dark ? '<rect width="320" height="170" fill="#000" opacity=".18"/>' : '')
    + '<polyline points="' + line + '" fill="none" stroke="' + cas + '" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/>'
    + '<polyline points="' + line + '" fill="none" stroke="' + (dark ? '#C6FF3D' : '#5E8F00') + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>'
    + '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="5" fill="#0B0C0E" stroke="#C6FF3D" stroke-width="2.5"/><circle cx="' + ex.toFixed(1) + '" cy="' + ey.toFixed(1) + '" r="6" fill="#C6FF3D" stroke="#0B0C0E" stroke-width="1.5"/>'
    + (mark ? (() => { const [mx, my] = pj(mark); return '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="9" fill="#FF4D4D" fill-opacity=".25" stroke="#FF4D4D" stroke-width="2"/><circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="3.5" fill="#FF4D4D"/>'; })() : '')
    + '<text x="316" y="166" text-anchor="end" font-size="7" fill="' + (dark ? '#9AA0A6' : '#555') + '">' + src + '</text>';
}
function paintRptMap(pts) {
  const el = $('#rMap'); el.innerHTML = pts && pts.length > 1 ? routeSvg(pts) : ''; if (!el.innerHTML) return; svgTileFix(el);
  if (!vwOk()) return;
  let bad = 0;
  el.querySelectorAll('image').forEach(im => im.addEventListener('error', () => { // 브이월드가 막히면 기본 지도로 한 번 다시 그린다
    if (!vwSeen && ++bad >= 3 && vwOk()) { sessionStorage.setItem('vwBad', vwKey()); el.innerHTML = routeSvg(pts); }
  }));
}
async function rideReport(id) {
  const tr = (await range('trips')).find(x => x.id === id); if (!tr) return;
  const end = tr.end || Date.now();
  const [pa, sa, dayTrips] = await Promise.all([range('points', tr.t - 1000, end + 5000), range('stops', tr.t - 1000, end + 5000), dayRange('trips', dayKey(tr.t))]);
  const pts = pa.filter(p => p.trip == null || p.trip === id), stops = sa.filter(x => x.trip == null || x.trip === id);
  const ms = Math.max(0, end - tr.t - (tr.pauses || []).reduce((s, [x, y]) => s + (y - x), 0)), km = (tr.dist || 0) / 1000;
  $('#rT').textContent = tstr(tr.t) + ' – ' + tstr(end);
  $('#rKm').textContent = km.toFixed(1);
  $('#rTime').textContent = hms(ms);
  $('#rSpd').textContent = ms > 6e4 && km > 0.05 ? (km / (ms / 36e5)).toFixed(0) : '–';
  const vmax = analyze(pts).vmax; $('#rMax').textContent = vmax > 0 ? Math.round(vmax) : '–';
  $('#rStop').textContent = stops.length;
  $('#rCell').textContent = hexCover(pts).size;
  paintRptMap(pts);
  const g = KG(), tot = dayTrips.reduce((s, t) => s + (t.id === id ? (tr.dist || 0) : (t.dist || 0)), 0);
  $('#rDay').textContent = (tot / 1000).toFixed(1);
  $('#rGoal').hidden = !(g.km > 0);
  if (g.km > 0) { const [p, a, b] = kgLine(tot, g); $('#rGoalBar').style.width = p + '%'; $('#rGoalTxt').innerHTML = esc(a) + '<small>' + esc(b) + '</small>'; }
  $('#rNote').textContent = '지나간 칸은 약 25m 크기 격자예요. 배달 건수는 수입 넣기에서 적은 값만 써요.';
  { // 자료가 폰에만 있으니, 3일 넘게 드라이브에 안 올렸으면 권한다
    const ld = Number(localStorage.getItem('lastDrive')) || 0, days = Math.floor((Date.now() - ld) / 864e5);
    $('#rBack').hidden = !!ld && days < 3;
    $('#rBackTxt').textContent = ld ? '드라이브에 올린 지 ' + days + '일 됐어요. 폰을 잃어버리면 기록이 함께 사라져요.' : '아직 드라이브에 올린 적이 없어요. 폰을 잃어버리면 기록이 함께 사라져요.';
  }
  const sh = $('#rptSheet'); sh.classList.add('show');
  const pick = await new Promise(res => {
    $('#rClose').onclick = () => res('close'); $('#rInc').onclick = () => res('inc'); $('#rBrag').onclick = () => res('brag'); $('#rDrive').onclick = () => res('drive');
    sh.onclick = e => { if (e.target === sh) res('close'); };
  });
  sh.classList.remove('show');
  renderIncome().catch(() => { });
  if (pick === 'close') return;
  if (pick === 'drive') { show('data', 'ex'); $('#exRange').value = 'all'; makeExport(true); return; }
  const other = pick === 'inc' ? $('#addSheet') : $('#bragSheet');
  if (pick === 'inc') openAdd(); else openBrag(dayKey(tr.t));
  await new Promise(res => { const t = setInterval(() => { if (!other.classList.contains('show')) { clearInterval(t); res(); } }, 500); });
  renderIncome().catch(() => { });
}

/* ---------- 운행 뒤 '맞다/아니다' 확인 ----------
   자주 지나간 덜컹거림 후보(확정 지점: 3번 이상 지나 절반 넘게 찍힘) 중 아직 답하지 않은 곳을 최대 3곳, 운행이 끝난 뒤에만 한 곳씩 묻는다.
   테슬라도 자동으로 고른 뒤 사람이 검수한다. 운전 중에는 절대 띄우지 않는다. 답(hzLabels)은 폰에만 저장되고 내보내기 labels.csv 에 들어간다. */
const HZ_ASK_MAX = 3, HZ_LABEL_CAP = 300;
const hzLabels = () => { try { const o = JSON.parse(localStorage.getItem('hzLabels') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
function hzLabelSave(key, a, s) {
  const o = hzLabels(); o[key] = { a, t: Date.now(), lat: s.lat, lon: s.lon, passes: s.passes, hits: s.hits };
  const ks = Object.keys(o); if (ks.length > HZ_LABEL_CAP) ks.sort((x, y) => o[x].t - o[y].t).slice(0, ks.length - HZ_LABEL_CAP).forEach(k => delete o[k]);
  lsSet('hzLabels', JSON.stringify(o));
}
async function spotsToAsk() {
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
    if (doneAt.some(d => near80(d, s)) || list.some(x => near80(x, s))) continue;
    list.push(s); if (list.length >= HZ_ASK_MAX) break;
  }
  return { list, pts };
}
async function askSpots() {
  if (S.rec || localStorage.getItem('hzAsk') === '0') return; // 기록 중에는 절대 묻지 않고, 설정에서 끄면 안 묻는다
  if (localStorage.getItem('hzAskDay') === today()) return; // 하루에 한 번만 살핀다 (한 달치를 훑는 일이라 운행마다 하면 느리고 배터리를 쓴다)
  const { list, pts } = await spotsToAsk();
  if (S.rec) return;
  localStorage.setItem('hzAskDay', today());
  if (!list.length) return;
  const sh = $('#chkSheet'); sh.classList.add('show');
  let i = 0;
  for (; i < list.length; i++) {
    const s = list[i];
    $('#chkN').textContent = (i + 1) + ' / ' + list.length;
    const near = pts.filter(p => Math.abs(p.lat - s.lat) < 0.003 && Math.abs(p.lon - s.lon) < 0.004 && hav(p, s) < 700);
    const lastTrip = near.length ? near[near.length - 1].trip : null;
    // 넓게(약 600m 폭) 보여 주고, +/- 로 크기를 바꾼다. 이 자리를 가운데 두고 지나온 길도 같이 그린다
    let zoom = 16; const trail = near.filter(p => p.trip === lastTrip), mark = { lat: s.lat, lon: s.lon };
    const draw = () => { $('#chkMap').innerHTML = trail && trail.length > 1 ? routeSvg(trail, mark, zoom) : ''; svgTileFix($('#chkMap')); $('#chkZi').disabled = zoom >= 18; $('#chkZo').disabled = zoom <= 14; };
    $('#chkZi').onclick = () => { zoom = Math.min(18, zoom + 1); draw(); }; $('#chkZo').onclick = () => { zoom = Math.max(14, zoom - 1); draw(); };
    draw();
    const base = s.passes + '번 지나갔고 그중 ' + s.hits + '번 덜컹했어요. 빨간 점이 그 자리예요.';
    const dong = dongNear(s.lat, s.lon);
    $('#chkTxt').textContent = (dong ? dong + ' · ' : '') + base;
    if (!dong) lookupDong(s.lat, s.lon).then(n => { if (n && $('#chkSheet').classList.contains('show') && $('#chkN').textContent.startsWith((i + 1) + ' /')) $('#chkTxt').textContent = n + ' · ' + base; }).catch(() => { });
    const pick = await new Promise(res => { $('#chkYes').onclick = () => res('y'); $('#chkNo').onclick = () => res('n'); $('#chkMaybe').onclick = () => res('?'); $('#chkStop').onclick = () => res('stop'); });
    if (pick === 'stop') break;
    hzLabelSave(s.key, pick, s);
  }
  sh.classList.remove('show');
  if (i >= list.length) toast('확인해 줘서 고마워요.');
}

/* ---------- 탭 ---------- */
/* 앱 아래 광고(배너): 정산·홈·전체·자료·용품 화면에서만, 아래 메뉴 줄 바로 위에. 운행 화면·지도·기록 중에는 숨김 */
window.__ad = h => { document.documentElement.style.setProperty('--adh', (h || 0) + 'px'); document.body.classList.toggle('hasAd', h > 0); };
function adPlace() { // 광고를 아래 메뉴 줄(운행 버튼 포함) 바로 위에 올린다
  if (!NATIVE || typeof Android.adOffset !== 'function') return;
  const nav = document.querySelector('nav'); if (!nav) return;
  let top = nav.getBoundingClientRect().top; nav.querySelectorAll('*').forEach(e => { const t = e.getBoundingClientRect().top; if (t > 0 && t < top) top = t; });
  try { Android.adOffset(Math.max(0, Math.ceil(innerHeight - top)) + 4); } catch (e) { }
}
addEventListener('resize', adPlace);
function paintAd() {
  if (!NATIVE || typeof Android.adShow !== 'function') return;
  adPlace();
  try { Android.adShow(!S.rec && !['rec', 'map'].includes(curTab) && !document.getElementById('onb').classList.contains('show') && document.getElementById('tour').hidden); } catch (e) { }
}
/* 아래에서 올라오는 창(시트)이 떠 있는 동안은 배너를 안 보이고 안 눌리게: 창을 닫으려고 위쪽을 누르다 광고가 눌리지 않게 */
if (NATIVE && typeof Android.adHold === 'function') {
  const holdAd = () => { try { Android.adHold(!!document.querySelector('.sheet.show')); } catch (e) { } };
  const mo = new MutationObserver(holdAd);
  document.querySelectorAll('.sheet').forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
}
function show(t, g) {
  const prevTab = curTab; if (t === 'data') { dataG = g || dataG; $('#t-data').dataset.g = dataG; } navDir(prevTab, t);
  curTab = t; paintDock(); paintAd(); paintHead(); setTimeout(navSync, 0);
  const nt = UI2() && (t === 'shop' || t === 'data') ? 'all' : t;
  $$('nav button').forEach(b => { const on = b.dataset.t === nt; b.classList.toggle('sel', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $$('section.tab').forEach(s => s.classList.toggle('show', s.id === 't-' + t));
  navDotMove();
  window.scrollTo(0, 0);
  if (t === 'map') { $('#mapDate').value = today(); renderMap(); meStart(); if (S.fix && Date.now() - S.fix.t < 120000) meSet(S.fix); } else meStop();
  if (t === 'inc') voiceTipMaybe();
  if (t === 'inc' || t === 'home') renderIncome(); if (t === 'data') { renderStorage(); paintBbExtra(); paintDoorCard(); } if (t === 'shop') renderShop().catch(() => { $('#shopList').innerHTML = '<p class="mut">목록을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</p>'; });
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
// 우리 서버(api.roadpixel.co.kr)로 보내기: 자료 탭 📡 카드의 스위치 (기본 꺼짐). 기기 비밀키는 이 폰에서 무작위로 만들어 서버에는 해시만 남는다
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
   localStorage onbDone=1(안내를 봤음), consent={v,t,loc,live,wt}. 동의 철회 뒤에는 loc=false 라서 운행 기록을 못 켜고, 켜려 하면 이 안내의 동의 쪽이 다시 떠요.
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
const ONB = { page: 0, from: 'first', timer: null, start: 0 };
function onbPerm() {
  if (NATIVE) { try { return JSON.parse(Android.permState()); } catch (e) { return {}; } }
  return { loc: ONB.webLoc === true, web: true };
}
function onbPaint() {
  const set = (id, ok) => { const e = $(id); e.textContent = ok ? '허용됨' : '필요'; e.classList.toggle('ok', !!ok); };
  const p = onbPerm();
  set('#cLoc', p.loc); set('#cNot', p.notif); set('#cAct', p.act); set('#cBat', p.batt);
  const basic = !!(p.loc && (!NATIVE || (p.notif && p.act)));
  if (NATIVE && ONB.chain && basic && !p.batt && !ONB.batAuto) { ONB.batAuto = true; try { Android.batteryOpt(); } catch (e) { } } // 권한이 다 허용되면 배터리 예외 창을 이어서 띄운다
  const all = NATIVE ? basic && !!p.batt : basic;
  const b = $('#onbAsk'); b.hidden = all;
  b.lastChild.textContent = NATIVE && basic && !p.batt ? '배터리 예외 켜기' : '허용하기';
}
function onbGo(n) {
  ONB.page = n;
  document.querySelectorAll('#onb .pg').forEach(e => e.classList.toggle('on', Number(e.dataset.p) === n));
  document.querySelectorAll('#onbDots i').forEach((e, i) => e.classList.toggle('on', i === n));
  $('#onbNext').textContent = n === 3 ? '시작하기' : '다음';
  $('#onbNext').disabled = n === 1 && !$('#onbLoc').checked;
  $('#onbPrev').hidden = n === 0 || (n <= ONB.start && ONB.from !== 'first');
  setTimeout(navSync, 0);
  clearInterval(ONB.timer);
  if (n === 2) { onbPaint(); ONB.timer = setInterval(onbPaint, 800); }
  if (n === 3) $('#onbDoneTxt').textContent = '위치 동의가 저장됐어요. 이제 운행을 켜면 기록이 시작돼요.';
  $('#onb .pg.on').scrollTop = 0;
}
function onbOpen(page, from) {
  ONB.from = from || 'first'; ONB.start = page;
  const c = consentGet();
  $('#onbLoc').checked = c.loc === true; $('#onbLive').checked = c.live === true;
  $('#onb').classList.add('show');
  paintAd(); // 시작 화면 동안 광고 배너를 완전히 숨기고 자리도 비운다
  onbGo(page);
}
function onbClose() {
  clearInterval(ONB.timer); $('#onb').classList.remove('show');
  paintAd(); setTimeout(navSync, 0);
  localStorage.setItem('onbDone', '1'); localStorage.setItem('battAsked', '1');
  if (NATIVE) { try { Android.onbDone(true); } catch (e) { } }
  paintConsent();
}
$('#onbLoc').onchange = () => { $('#onbNext').disabled = ONB.page === 1 && !$('#onbLoc').checked; if (!$('#onbLoc').checked) $('#onbLive').checked = false; };
$('#onbLive').onchange = () => { if ($('#onbLive').checked) $('#onbLoc').checked = true; $('#onbNext').disabled = ONB.page === 1 && !$('#onbLoc').checked; };
$('#onbNext').onclick = () => {
  if (ONB.page === 1) consentSet($('#onbLoc').checked, $('#onbLive').checked);
  if (ONB.page === 3) { const ok = consentOk(); const first = ONB.from === 'first'; onbClose(); if (first && !localStorage.getItem('tourDone')) setTimeout(tourStart, 500); if (ONB.from === 'gate' && ok) toast('동의했어요. 운행 버튼을 다시 눌러 주세요.', 4000); return; }
  onbGo(ONB.page + 1);
};
$('#onbAsk').onclick = () => {
  if (NATIVE) { const p = onbPerm(); ONB.chain = true; try { if (p.loc && p.notif && p.act) { ONB.batAuto = true; Android.batteryOpt(); } else Android.askPerms(); } catch (e) { } return; }
  if (!navigator.geolocation) return toast('이 기기는 위치를 지원하지 않아요.');
  navigator.geolocation.getCurrentPosition(() => { ONB.webLoc = true; onbPaint(); }, () => { ONB.webLoc = false; toast('위치를 허용하지 않았어요. 설정에서 바꿀 수 있어요.'); onbPaint(); }, { timeout: 15000 });
};
$('#onb').addEventListener('click', e => { // 설명만 있는 안내 화면(첫 쪽·마지막 쪽)은 아무 곳이나 눌러도 넘어간다. 동의·권한 화면은 버튼으로만
  if (![0, 3].includes(ONB.page) || e.target.closest('button,a,input,label')) return;
  $('#onbNext').click();
});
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
$('#cgAgain').onclick = () => onbOpen(0, 'again');
paintConsent();

/* ===== 디자인 v3: 뒤로가기 · 안쪽 화면 · 도움말 · 진동 · 옆으로 넘기기 · 둘러보기 · 첫 로고 (DESIGN.md) ===== */
const TAB_ORDER = ['home', 'inc', 'rec', 'map', 'all'];
const DATA_TITLE = { ex: '내보내기', bb: '블랙박스', set: '운행 설정', me: '내 정보 · 동의', app: '앱 정보 · 지우기', help: '사용법' };
const tabDepth = t => t === 'home' ? 0 : (t === 'data' || t === 'shop') ? 2 : 1;
function paintHead() {
  const inner = curTab === 'data' || curTab === 'shop';
  $('#hdBack').hidden = !inner;
  document.querySelector('header').classList.toggle('inner', inner);
  $('#hdTitle').textContent = curTab === 'data' ? DATA_TITLE[dataG] : curTab === 'shop' ? '용품' : ({ home: '라이더월렛', inc: '정산', rec: '운행', map: '지도', all: '설정' }[curTab] || '라이더월렛');
  document.querySelector('.brand').classList.toggle('noLogo', curTab !== 'home');
  $('#hdQ').hidden = curTab !== 'inc';
}
function navDir(a, b) {
  const x = TAB_ORDER.indexOf(a), y = TAB_ORDER.indexOf(b);
  document.body.classList.toggle('dirR', x >= 0 && y >= 0 && y > x);
  document.body.classList.toggle('dirL', x >= 0 && y >= 0 && y < x);
}
/* 뒤로가기: 폰의 뒤로가기를 눌러 한 단계씩 올라온다(창 → 안쪽 화면 → 홈). 홈에서만 앱이 내려간다.
   원리: 화면이 한 단계 깊어질 때마다 기록 한 칸을 쌓고(pushState), 뒤로가기가 오면 한 칸 줄이며 그 단계를 닫는다. */
const NAV = { D: 0, skip: false };
const SHEET_CLOSE = { rptSheet: '#rClose', chkSheet: '#chkStop', stopSheet: '#sCancel', bragSheet: '#bgClose', editSheet: '#eClose', costSheet: '#kClose', addSheet: '#addClose', askSheet: '#askNo', helpSheet: '#helpOk' };
const sheetsOpen = () => $$('.sheet.show');
function navWant() {
  let d = tabDepth(curTab) + sheetsOpen().length;
  if (!$('#tour').hidden) d += 1;
  if ($('#onb').classList.contains('show')) d += (ONB.from === 'first' ? 0 : 1) + ONB.page - ONB.start;
  return Math.max(0, d);
}
function navSync() {
  const d = navWant();
  if (d > NAV.D) { for (let i = NAV.D; i < d; i++) { try { history.pushState({ d: i + 1 }, ''); } catch (e) { } } NAV.D = d; }
  else if (d < NAV.D) { NAV.skip = true; setTimeout(() => { NAV.skip = false; }, 600); try { history.go(d - NAV.D); } catch (e) { NAV.skip = false; } NAV.D = d; }
}
function navStep() { // 한 단계 위로
  if (!$('#tour').hidden) return tourEnd();
  const sh = sheetsOpen();
  if (sh.length) { const top = sh[sh.length - 1], b = $(SHEET_CLOSE[top.id] || '#none'); if (b) b.click(); else top.classList.remove('show'); return; }
  if ($('#onb').classList.contains('show')) { if (ONB.page > ONB.start) onbGo(ONB.page - 1); else if (ONB.from !== 'first') onbClose(); return; }
  if (curTab === 'data' || curTab === 'shop') return show('all');
  if (curTab !== 'home') show('home');
}
function navBack() { if (NAV.D > 0) history.back(); else navStep(); }
addEventListener('popstate', () => {
  if (NAV.skip) { NAV.skip = false; return; }
  NAV.D = Math.max(0, NAV.D - 1); navStep(); setTimeout(navSync, 80);
});
{ const mo = new MutationObserver(() => navSync());
  $$('.sheet').forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
  mo.observe($('#onb'), { attributes: true, attributeFilter: ['class'] }); mo.observe($('#tour'), { attributes: true, attributeFilter: ['hidden'] }); }
$('#hdBack').onclick = navBack;
$('#onbPrev').onclick = () => { if (ONB.page > 0) onbGo(ONB.page - 1); };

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
/* 알림함: 앱 아이콘 숫자로 뜨던 알림(목표 알림·기록 켜기 알림)을 앱 안에서 보여 준다. 열면 아이콘 숫자가 사라진다 */
function ibCount() { try { return NATIVE && Android.inboxUnread ? Android.inboxUnread() : 0; } catch (e) { return 0; } }
function bellPaint() { const n = ibCount(), el = $('#bellN'); if (!el) return; el.hidden = !n; el.textContent = n > 9 ? '9+' : n; }
function ibOpen() {
  let list = []; try { list = JSON.parse(Android.inboxList()); } catch (e) { }
  const box = $('#ibList'); box.innerHTML = '';
  if (!list.length) { box.innerHTML = '<p class="sub">새 알림이 없어요.</p>'; }
  for (const it of list) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ibItem' + (it.read ? '' : ' new'); b.dataset.go = it.go || 'home';
    const d = new Date(it.t), tm = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const t = document.createElement('b'); t.textContent = it.title; const x = document.createElement('small'); x.textContent = it.text; const tt = document.createElement('time'); tt.textContent = tm;
    b.append(t, x, tt); box.append(b);
  }
  $('#inboxSheet').classList.add('show');
  try { Android.inboxRead(); } catch (e) { } bellPaint();
}
if (NATIVE && $('#bellBtn')) {
  $('#bellBtn').onclick = ibOpen;
  { // 아래로 쓸어 닫기 (장갑 낀 한 손용)
    const inn = $('#inboxSheet .in'); let y0 = null;
    inn.addEventListener('touchstart', e => { y0 = inn.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
    inn.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) $('#inboxSheet').classList.remove('show'); y0 = null; }, { passive: true });
  }
  $('#ibClose').onclick = () => $('#inboxSheet').classList.remove('show');
  $('#inboxSheet').onclick = e => { if (e.target === $('#inboxSheet')) $('#inboxSheet').classList.remove('show'); };
  $('#ibList').onclick = e => { const b = e.target.closest('.ibItem'); if (!b) return; $('#inboxSheet').classList.remove('show'); show(b.dataset.go); };
  bellPaint(); setInterval(bellPaint, 5000);
}
/* 창 위쪽(손잡이·제목 줄)을 잡고 아래로 끌면 창이 따라 내려오고, 충분히 끌면 닫힌다. 적는 칸을 만지다 닫히지 않게 위쪽에서만 */
for (const [id, x] of Object.entries({ addSheet: '#addClose', editSheet: '#eClose', costSheet: '#kClose', bragSheet: '#bgClose', helpSheet: '#helpOk' })) {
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

/* 옆으로 넘기기: 아래 탭 순서대로 좌우로 밀면 옆 탭 (지도·입력칸·가로로 긴 곳은 빼고) */
{ let sx = 0, sy = 0, st = 0, ok = false;
  const blocked = t => !!t.closest('#map,.leaflet-container,input,select,textarea,.stlCal,.yBars,.rMap,#hBars,[data-noswipe]');
  document.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); ok = e.touches.length === 1 && !blocked(e.target) && !sheetsOpen().length && !$('#onb').classList.contains('show') && $('#tour').hidden && TAB_ORDER.includes(curTab); }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!ok) return; ok = false; const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - st > 700) return;
    const i = TAB_ORDER.indexOf(curTab) + (dx < 0 ? 1 : -1); if (i >= 0 && i < TAB_ORDER.length) { buzz(8); show(TAB_ORDER[i]); }
  }, { passive: true }); }

/* 숨은 개발자 메뉴: 앱 정보에서 버전을 7번 누르면 켜지고 꺼져요 */
const devMode = () => localStorage.getItem('devMode') === '1';
function paintDev() { $$('.devOnly').forEach(e => { if (e.id !== 'clipDev') e.hidden = !devMode(); }); if ($('#clipCard') && !$('#clipCard').hidden) paintClipCard(); }
{ let n = 0, t0 = 0;
  $('#verTap').onclick = () => { const now = Date.now(); if (now - t0 > 3000) n = 0; t0 = now; n++; if (n >= 7) { n = 0; lsSet('devMode', devMode() ? '0' : '1'); paintDev(); toast(devMode() ? '개발자 메뉴를 켰어요.' : '개발자 메뉴를 껐어요.'); buzz(18); } }; }
paintDev();
/* 링크 없는 용품 코너는 숨긴다 */
loadShop().then(d => { const has = (d.items || []).some(x => x && x.title && !x.hide && safeUrl(x.url)); $('#shopRow').hidden = !has; $$('.adslot').forEach(e => { e.hidden = !has; }); }).catch(() => { $('#shopRow').hidden = true; });

/* 둘러보기: 처음 한 번, 버튼 하나씩. 언제든 '건너뛰기' */
const TOUR = [
  { t: 'home', sel: 'nav .recC', title: '운행', body: '여기서 기록을 시작하고 끝내요. 켜 두기만 하면 거리·시간·위험한 곳이 저절로 쌓여요.' },
  { t: 'home', sel: 'nav [data-t="home"]', title: '홈', body: '오늘 번 돈, 달린 거리와 시간, 목표를 한눈에 봐요.' },
  { t: 'home', sel: 'nav [data-t="inc"]', title: '정산', body: '수입과 세금을 일·주·월·년으로 자세히 봐요. ‘수입 넣기’를 꾹 누르고 말하면 ‘쿠팡 13건 4만 원’처럼 바로 넣어져요.' },
  { t: 'home', sel: 'nav [data-t="map"]', title: '지도', body: '오늘 다닌 길과 정차, 위험했던 곳을 봐요.' },
  { t: 'home', sel: 'nav [data-t="all"]', title: '설정', body: '운행 설정·블랙박스·내보내기가 모여 있어요.' },
  { t: 'home', sel: '#hAdd', title: '수입 넣기', body: '배민·쿠팡 수입을 적거나, 화면을 캡처해 올리면 읽어 와요.' },
  { t: 'home', sel: '#hBrag', title: '기록 이미지', body: '오늘 기록을 이미지로 만들어 공유해요.' },
];
const TourS = { i: 0 };
function tourPlace() {
  const st = TOUR[TourS.i], el = $(st.sel); if (!el) return;
  const r = el.getBoundingClientRect(), pad = 6, ring = $('#tourRing'), tip = $('#tourTip');
  ring.style.left = (r.left - pad) + 'px'; ring.style.top = (r.top - pad) + 'px'; ring.style.width = (r.width + pad * 2) + 'px'; ring.style.height = (r.height + pad * 2) + 'px';
  ring.style.borderRadius = (r.height < 70 && r.width > r.height * 1.4) || r.width < 70 ? '999px' : '18px';
  const low = r.top > innerHeight * 0.5;
  if (low) { tip.style.top = 'auto'; tip.style.bottom = (innerHeight - r.top + 18) + 'px'; } else { tip.style.bottom = 'auto'; tip.style.top = (r.bottom + 18) + 'px'; }
}
function tourShow() {
  const st = TOUR[TourS.i];
  if (curTab !== st.t) show(st.t);
  $('#tourT').textContent = st.title; $('#tourB').textContent = st.body; $('#tourN').textContent = (TourS.i + 1) + ' / ' + TOUR.length;
  $('#tourNext').textContent = TourS.i === TOUR.length - 1 ? '끝내기' : '다음';
  setTimeout(tourPlace, 60);
}
function tourStart() { if (!$('#tour').hidden) return; TourS.i = 0; $('#tour').hidden = false; paintAd(); show('home'); tourShow(); }
function tourEnd() { $('#tour').hidden = true; lsSet('tourDone', '1'); paintAd(); }
$('#tourNext').onclick = () => { if (TourS.i >= TOUR.length - 1) return tourEnd(); TourS.i++; tourShow(); };
$('#tourSkip').onclick = tourEnd;
$('#tourAgain').onclick = () => { show('home'); setTimeout(tourStart, 200); };
addEventListener('resize', () => { if (!$('#tour').hidden) tourPlace(); });

/* 첫 로고: 0.7초 */
setTimeout(() => { const sp = $('#splash'); if (sp && sp.parentNode) sp.parentNode.removeChild(sp); }, 780);

/* 설정 안쪽 화면의 줄 버튼에 왼쪽 그림 붙이기 */
{
  const RI = { exMake: 'download', exDrive: 'cloud-up', exShare: 'share', bbTest: 'signal', bbTry: 'film', bbFast: 'minus', bbSlow: 'plus', bbForget: 'x', clipRefresh: 'film', cgLiveBtn: 'signal', cgRawBtn: 'signal', cgStop: 'stop-circle', cgRevoke: 'shield-alert', cgAgain: 'play-circle', doorClear: 'trash', devErase: 'trash', cgErase: 'trash', wipe: 'trash', vwKeySave: 'check', vwKeyDel: 'trash', wxKeySave: 'check', wxKeyDel: 'trash', liveSave: 'check', liveNow: 'share', liveOff: 'trash', brag2: 'image' };
  for (const [id, n] of Object.entries(RI)) { const b = document.getElementById(id); if (b && !b.querySelector('.ic')) b.insertAdjacentHTML('afterbegin', IC(n)); }
}
/* ---------- 시작 ---------- */
// 앱 버전: 화면·기능을 바꿔 새로 내놓을 때마다 1씩 올려요 (sw.js 의 '// 앱 버전' 도 같이. 시험이 확인해요)
// 안드로이드 versionName 은 '앱 버전.빌드 번호'. APP_BUILD 는 앱 파일을 만들 때 빌드 번호로 바뀌어요 (웹앱은 0).
(async () => {
  const standalone = NATIVE || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!localStorage.getItem('onbDone')) onbOpen(0, 'first'); // 처음 한 번만
  else if (consentGet().loc !== true && !consentGet().wt) onbOpen(1, 'first'); // 동의를 한 번도 안 정했으면(예전 ‘둘러보기’로 넘긴 경우) 동의부터
  else if (NATIVE) { try { Android.onbDone(true); } catch (e) { } }
  if (NATIVE) {
    $('#battBtn').onclick = () => Android.batteryOpt();
    const st = nstat();
    if (st.rec) { localStorage.removeItem('openTrip'); await restoreNative(st); }
    else await syncNative(); // 앱이 꺼진 사이 쌓인 기록 가져오기
    $('#wakeMsg').textContent = st.rec ? $('#wakeMsg').textContent : '시작을 누르면 화면을 꺼도, 배달앱을 써도 계속 기록돼요.';
    paintBkLast(); paintAd();
    try { if (typeof Android.takeOpenRec === 'function' && Android.takeOpenRec() === '1') window.nativeOpenRec(); } catch (e) { }
    try { if (typeof Android.takeResumed === 'function' && Android.takeResumed() === '1') toast('꺼졌던 운행을 이어서 기록해요. 끝난 운행이면 운행 탭에서 길게 눌러 정지해 주세요.', 8000); } catch (e) { }
    try { const wa = typeof Android.takeWidgetAct === 'function' ? Android.takeWidgetAct() : ''; if (wa) setTimeout(() => window.nativeWidgetAct(wa), 600); } catch (e) { }
    widgetPush();
    // 처음 켤 때 한 번: 배터리 절약 예외를 바로 물어본다 (갤럭시가 기록을 멈추지 않게)
    if (st.battOk === false && !localStorage.getItem('battAsked') && localStorage.getItem('onbDone')) {
      localStorage.setItem('battAsked', '1');
      setTimeout(async () => {
        // 처음 권한 묻는 창(위치·알림·움직임)이 닫힌 뒤에 묻는다. 겹쳐 뜨면 헷갈려서
        for (let i = 0; i < 90 && typeof Android.permBusy === 'function' && Android.permBusy() === '1'; i++) await new Promise(r => setTimeout(r, 1000));
        if (await ask('배터리 절약 예외를 켜 주세요', '갤럭시가 오래 켠 앱을 멈출 수 있어요. 다음 창에서 ‘허용’을 누르면 하루 종일 기록이 이어져요.', '켜기', '나중에')) { try { Android.batteryOpt(); } catch (e) { } }
      }, 1500);
    }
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
  renderToday(); renderIncome();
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
  mic: { idle: { sp: 0, al: .5, dot: .95, gray: 1, glow: 0 }, on: { sp: 1, al: 1, dot: 1.1, gray: 0, glow: 1 }, paused: { sp: 0, al: .5, dot: .95, gray: 1, glow: 0 } },
  tab: { idle: { sp: 0, al: .72, dot: 1, gray: 1, glow: 0 }, on: { sp: 1, al: 1, dot: 1, gray: 0, glow: .8 }, paused: { sp: 0, al: .72, dot: 1, gray: 1, glow: 0 } }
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
  if (o.cfg.label) {
    const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, 66);
    g.addColorStop(0, 'rgba(5,8,20,.82)'); g.addColorStop(1, 'rgba(5,8,20,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - 66, cx - 66, 132, 132);
    ctx.fillStyle = '#F2FFD6'; ctx.font = '800 30px Pretendard,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('REC', cx, cx + 1);
  }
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
  const d = $('#navDot'), b = $('nav button.sel'), n = $('#nav'); if (!d || !b) return;
  const r = b.getBoundingClientRect(), nr = n.getBoundingClientRect();
  if (!r.width) return;
  d.style.transform = 'translateX(' + (r.left - nr.left + r.width / 2 - d.offsetWidth / 2).toFixed(1) + 'px)';
  clearTimeout(navDotMove.t); navDotMove.t = setTimeout(() => { const b2 = $('nav button.sel'); if (!b2) return; const r2 = b2.getBoundingClientRect(), n2 = $('#nav').getBoundingClientRect(); d.style.transform = 'translateX(' + (r2.left - n2.left + r2.width / 2 - d.offsetWidth / 2).toFixed(1) + 'px)'; }, 700);
}
addOrb('.orbR', { kind: 'rec', lat: 12, lon: 31, move: 6, dotMul: 1, label: true });
addOrb('.orbM', { kind: 'mic', lat: 8, lon: 22, move: 6, dotMul: 1.1, label: false });
addOrb('.orbT', { kind: 'tab', lat: 8, lon: 22, move: 6, dotMul: 1.15, label: false });
orbStart();
navDotMove(); setTimeout(() => { navDotMove(); const d = $('#navDot'); if (d) d.classList.add('go'); }, 60);
window.addEventListener('resize', navDotMove);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(navDotMove);

}
