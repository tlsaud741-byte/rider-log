// 가짜 라이더 기록 만들기 (AI 아님: 씨앗 숫자 하나로 늘 같은 기록이 나오는 계산 프로그램)
'use strict';

function rng(seed) {
  let a = (seed >>> 0) || 1;
  const f = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  f.int = (lo, hi) => lo + Math.floor(f() * (hi - lo + 1));
  f.range = (lo, hi) => lo + f() * (hi - lo);
  f.pick = a => a[Math.floor(f() * a.length)];
  f.chance = p => f() < p;
  f.norm = () => { let u = 0, v = 0; while (!u) u = f(); while (!v) v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return f;
}

const LAT0 = 37.55, LON0 = 126.92;
const M = 1 / 111320, LONM = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180));
const toLL = (x, y) => ({ lat: LAT0 + y * M, lon: LON0 + x * LONM });
const SEOUL = 9 * 3600e3;
const MIDNIGHT_KST = Date.UTC(2026, 11, 11, 15, 0, 0); // 2026-12-12 00:00 KST

/* 한 날의 운행을 만든다.
   opts: { big: 점 개수를 아주 크게, chaos: 이상한 값 섞기 강도 0~1 } */
function ride(seed, opts) {
  const o = Object.assign({ big: false, chaos: 0.5, midnight: null, jitter: 0.35, noJump: false, noTunnel: false }, opts || {});
  const R = rng(seed);
  const pts = [], gaps = [], tags = [];
  let x = R.range(-500, 500), y = R.range(-500, 500), hdg = R.range(0, 360), t;
  // 시작 시각: 자정 직전에서 시작할 때가 많게
  const mid = o.midnight == null ? R.chance(0.3) : o.midnight;
  t = mid ? MIDNIGHT_KST - R.int(60, 1800) * 1000 : MIDNIGHT_KST + R.int(8, 20) * 3600e3;
  let trip = 1, truth = 0;
  const trips = [], lastPos = {};
  const tripStart = () => { trips.push({ id: trip, t, x, y }); };
  tripStart();
  const jit = (acc) => ({ x: R.norm() * acc * o.jitter, y: R.norm() * acc * o.jitter });
  let accBase = R.pick([4, 6, 8, 12, 20]);
  const emit = (spd, extra) => {
    const j = jit(accBase);
    const ll = toLL(x + j.x, y + j.y);
    const p = { t, trip, lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7), acc: Math.max(1, Math.round(accBase * R.range(0.7, 1.6))), alt: null, spd: spd == null ? null : +spd.toFixed(2), hdg: Math.round((hdg + 360) % 360), vib: +Math.abs(R.norm() * (spd > 3 ? 1.5 : 0.4)).toFixed(2) };
    if (extra) Object.assign(p, extra);
    pts.push(p); lastPos[trip] = { x, y };
  };
  const step = (spd, dt) => {
    t += dt;
    const m = spd * dt / 1000; truth += m;
    x += Math.sin(hdg * Math.PI / 180) * m; y += Math.cos(hdg * Math.PI / 180) * m;
  };
  const nSeg = o.big ? 400 : R.int(4, 30);
  for (let s = 0; s < nSeg; s++) {
    let kind = R.pick(['cruise', 'cruise', 'cruise', 'signal', 'signal', 'visit', 'visit', 'tunnel', 'jump', 'off', 'turn', 'stand', 'newtrip', 'wait']);
    if ((o.noJump && kind === 'jump') || (o.noTunnel && kind === 'tunnel')) kind = 'cruise';
    tags.push(kind);
    if (kind === 'cruise') {
      const sp = R.range(3, 14), n = R.int(10, o.big ? 400 : 120);
      for (let i = 0; i < n; i++) { hdg += R.norm() * 2; const dt = R.chance(0.05) ? R.int(2000, 5000) : R.int(800, 1200); step(sp * R.range(0.8, 1.15), dt); emit(sp); }
    } else if (kind === 'turn') {
      const d = R.pick([-90, 90, 180, -180, 60]); for (let i = 0; i < 8; i++) { hdg += d / 8; step(4, 1000); emit(4); }
    } else if (kind === 'signal' || kind === 'stand') {
      const n = R.int(5, kind === 'stand' ? 900 : 120);
      for (let i = 0; i < n; i++) { step(0, 1000); emit(R.chance(0.1) ? R.range(0, 1.2) : 0); }
    } else if (kind === 'wait') {
      const n = R.int(100, 400); for (let i = 0; i < n; i++) { step(0, 1000); emit(0); }
    } else if (kind === 'visit') {
      // 세우고 걸어 나가 머물고 돌아온다 (헬멧 쓴 채 걷기: 속도 1.3, 폰 흔들림 큼)
      const dist = R.range(5, 90), stay = R.int(5, 300), px = x, py = y, h0 = hdg;
      for (let i = 0; i < 3; i++) { step(0, 1000); emit(0); }
      const n = Math.round(dist / 1.3);
      for (let i = 0; i < n; i++) { x = px + Math.sin(h0 * Math.PI / 180) * (i + 1) * 1.3; y = py + Math.cos(h0 * Math.PI / 180) * (i + 1) * 1.3; truth += 1.3; t += 1000; emit(R.range(0.9, 1.7), { vib: +R.range(0.4, 2.5).toFixed(2) }); }
      for (let i = 0; i < stay; i++) { t += 1000; emit(R.chance(0.2) ? 0.3 : 0); }
      for (let i = n; i >= 0; i--) { x = px + Math.sin(h0 * Math.PI / 180) * i * 1.3; y = py + Math.cos(h0 * Math.PI / 180) * i * 1.3; truth += 1.3; t += 1000; emit(1.3); }
      x = px; y = py;
    } else if (kind === 'tunnel') {
      const sec = R.int(5, 240), mode = R.pick(['drop', 'frozen', 'badacc', 'nospd']), sp = R.range(5, 12);
      const n = sec;
      for (let i = 0; i < n; i++) {
        step(sp, 1000);
        if (mode === 'drop') continue;
        if (mode === 'frozen') { const q = pts[pts.length - 1]; if (q) pts.push({ ...q, t, spd: R.chance(0.5) ? 0 : q.spd }); }
        else if (mode === 'badacc') emit(sp, { acc: R.int(80, 900) });
        else emit(null, { hdg: null });
      }
      if (mode === 'drop') { const a = pts[pts.length - 1]; if (a && t - a.t > 20000) gaps.push({ t: a.t, to: t, trip, min: +((t - a.t) / 60000).toFixed(1) }); }
    } else if (kind === 'jump') {
      const far = R.pick([60, 300, 3000, 30000, 600000]), perm = R.chance(0.3), n = R.int(1, 10);
      const ox = x, oy = y, a = R.range(0, 6.28);
      for (let i = 0; i < n; i++) { x = ox + Math.cos(a) * far; y = oy + Math.sin(a) * far; step(8, 1000); emit(8, { acc: R.chance(0.5) ? R.int(3, 15) : R.int(100, 2000) }); }
      if (!perm) { x = ox; y = oy; }
    } else if (kind === 'off') {
      const sec = R.pick([25, 90, 600, 3600, 3 * 3600]);
      const a = pts[pts.length - 1];
      step(0, sec * 1000);
      if (a) gaps.push({ t: a.t, to: t, trip, min: +(sec / 60).toFixed(1) });
      if (sec >= 3600 && R.chance(0.5)) { trip++; tripStart(); }
    } else if (kind === 'newtrip') { trip++; tripStart(); }
  }
  trips.forEach(tr => { const lp = lastPos[tr.id]; if (lp) { tr.ex = lp.x; tr.ey = lp.y; } const next = pts.filter(p => p.trip === tr.id); tr.end = next.length ? next[next.length - 1].t : tr.t; });

  // 이상한 값 섞기
  const C = o.chaos;
  const ex = [];
  if (R.chance(C)) ex.push('dups');
  if (R.chance(C)) ex.push('ooo');
  if (R.chance(C * 0.7)) ex.push('nulls');
  if (R.chance(C * 0.5)) ex.push('badspd');
  if (R.chance(C * 0.3)) ex.push('zero');
  if (R.chance(C * 0.3)) ex.push('sameT');
  for (const e of ex) {
    if (e === 'dups') for (let i = 0; i < pts.length; i += R.int(5, 40)) pts.splice(i, 0, { ...pts[i] });
    if (e === 'ooo') for (let k = 0; k < 20; k++) { const i = R.int(0, Math.max(0, pts.length - 2)); const q = pts[i]; pts[i] = pts[i + 1]; pts[i + 1] = q; }
    if (e === 'nulls') for (const p of pts) { if (R.chance(0.03)) p.acc = null; if (R.chance(0.03)) p.spd = null; if (R.chance(0.03)) p.vib = null; if (R.chance(0.03)) p.hdg = null; }
    if (e === 'badspd') for (const p of pts) { if (R.chance(0.01)) p.spd = R.pick([-1, 200, 1e6]); }
    if (e === 'zero') for (let i = 0; i < pts.length; i += R.int(30, 200)) { pts[i].lat = 0; pts[i].lon = 0; }
    if (e === 'sameT') for (let i = 1; i < pts.length; i += R.int(10, 60)) pts[i].t = pts[i - 1].t;
  }
  return { pts, gaps, trips, tags, ex, seed, truth };
}

/* 보통 앱이 쓰는 방식 그대로: 점들을 시간순으로 한 번 정렬한 것 (앱 버퍼는 시간순) */
const sorted = pts => pts.slice().sort((a, b) => a.t - b.t);

module.exports = { rng, ride, sorted, toLL, MIDNIGHT_KST, LAT0, LON0, M, LONM };
