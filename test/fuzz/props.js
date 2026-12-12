'use strict';
// 검사 항목: 어떤 기록이 들어와도 지켜져야 하는 것들. 걸리면 {씨앗, 이유} 를 돌려 준다.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..', '..');
const sb = {}; sb.globalThis = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(root, 'hazard.js'), 'utf8'), sb);
const H = sb.GolmokHazard;
const R = require(path.join(root, 'rules.js'));

// 숫자가 하나라도 NaN/무한이면 이름을 돌려 준다 (JSON 으로 저장하면 NaN 이 null 로 바뀌어 조용히 틀어지므로)
function badNumber(v, p, seen) {
  p = p || '$'; seen = seen || new Set();
  if (typeof v === 'number') return Number.isFinite(v) ? null : p + '=' + v;
  if (v && typeof v === 'object') {
    if (seen.has(v)) return null; seen.add(v);
    for (const k of Object.keys(v)) { const r = badNumber(v[k], p + '.' + k, seen); if (r) return r; }
  }
  return null;
}

function bbox(pts) {
  let a = 90, b = -90, c = 180, d = -180;
  for (const p of pts) { if (p.lat < a) a = p.lat; if (p.lat > b) b = p.lat; if (p.lon < c) c = p.lon; if (p.lon > d) d = p.lon; }
  return { a, b, c, d };
}

/* 방문·대기·분류·입구 노트: 던지지 않고, 숫자가 멀쩡하고, 말이 되는 값 */
function checkVisits(sc, label, input) {
  const errs = [];
  const pts = input;
  const t0 = Date.now();
  let visits, waits, stops, book, places;
  try {
    visits = H.findVisits(pts, sc.gaps);
    waits = H.findWaits(pts, visits);
    stops = H.classifyStops(visits, waits, {});
    places = H.placeBook(null, stops);
    book = H.doorBook(null, stops);
    book = H.doorBook(book, stops); // 두 번 넣어도 늘지 않아야 한다
    H.orderEstimate(stops); H.deliveryCount(visits);
    if (pts.length) H.nearDoor(book, pts[0]);
  } catch (e) { return [label + ' 던짐: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)]; }
  const ms = Date.now() - t0;
  if (ms > 8000) errs.push(label + ' 너무 느림 ' + ms + 'ms (' + pts.length + '점)');
  const bad = badNumber(stops) || badNumber(book);
  if (bad) errs.push(label + ' NaN/무한: ' + bad);
  const bb = bbox(pts);
  const KIND = new Set(['pickup', 'delivery', 'unknown', 'creep']);
  for (const v of stops) {
    if (!KIND.has(v.kind)) errs.push(label + ' 알 수 없는 종류 ' + v.kind);
    if (!(v.sec >= 0)) errs.push(label + ' 머문 시간이 음수: ' + v.sec);
    if (!(v.end >= v.t)) errs.push(label + ' 끝이 시작보다 앞: ' + v.t + '→' + v.end);
    if (v.src !== 'wait' && (v.walk < 0 || v.wlen < 0)) errs.push(label + ' 걸은 거리 음수');
    if (v.plat < bb.a - 1e-6 || v.plat > bb.b + 1e-6 || v.plon < bb.c - 1e-6 || v.plon > bb.d + 1e-6) errs.push(label + ' 위치가 기록 범위 밖: ' + v.plat + ',' + v.plon);
    if (v.walk > 0 && v.walk < H.WALK_MIN_M && v.src !== 'wait') errs.push(label + ' 12m 못 걸었는데 방문: ' + v.walk);
  }
  // 한 운행 안에서 방문끼리 겹치면 안 됨 (정렬된 기록일 때만 의미 있음)
  const bt = {};
  for (const v of visits) (bt[v.trip] || (bt[v.trip] = [])).push(v);
  for (const k of Object.keys(bt)) { const a = bt[k].sort((x, y) => x.t - y.t); for (let i = 1; i < a.length; i++) if (a[i].t < a[i - 1].end) errs.push(label + ' 방문이 겹침 trip ' + k + ': ' + a[i - 1].t + '~' + a[i - 1].end + ' / ' + a[i].t); }
  // 입구 노트: 문 번호 중복 없음, n>=1, 같은 방문을 두 번 넣어도 안 늘어남
  const ids = new Set();
  for (const d of book.doors) { if (ids.has(d.id)) errs.push(label + ' 문 id 중복'); ids.add(d.id); if (!(d.n >= 1)) errs.push(label + ' 문 n<1'); if (d.lost > d.n) errs.push(label + ' 헤맨 횟수가 방문 수보다 큼'); }
  const book2 = H.doorBook(null, stops), n1 = book2.doors.reduce((s, d) => s + d.n, 0);
  const book3 = H.doorBook(book2, stops), n2 = book3.doors.reduce((s, d) => s + d.n, 0);
  if (n1 !== n2) errs.push(label + ' 같은 방문을 다시 넣으니 문 방문 수가 늘어남 ' + n1 + '→' + n2);
  return errs;
}

/* 충격·급핸들: 센서 값 흐름을 넣어도 던지지 않고, 규칙(속도 아래·잠잠 시간)을 어기지 않는다 */
function checkSensors(seed, R_) {
  const errs = [];
  const bs = {}, ss = {};
  const bears = [];
  const bumps = [], sw = [];
  let t = 1e12 + seed * 1000;
  const n = R_.int(500, 4000);
  for (let i = 0; i < n; i++) {
    t += R_.pick([10, 20, 20, 20, 50, 400, 1000, 5000]);
    const spd = R_.pick([null, 0, 1, 2.8, 3, 7, 7, 14, -3, NaN, 1e9]);
    const ms2 = R_.pick([0, 3, 12, 17.9, 18.1, 30, 80, NaN, -5, Infinity, null]);
    const dps = R_.pick([0, 50, 100, 111, 300, NaN, null, -9]);
    const g = () => R_.pick([0, 0, 9.81, -9.81, 5, NaN, null, 1e6]);
    try {
      if (R_.chance(0.2)) { bears.push({ t, hdg: R_.pick([0, 90, 180, 270, 359, 10, 20, null, NaN]), acc: 5 }); if (bears.length > 8) bears.shift(); }
      const b = H.noteBump(bs, { t, ms2, speedMps: spd, gx: g(), gy: g(), gz: g() });
      if (b) bumps.push(b);
      const s = H.noteSwerve(ss, { t, dps, speedMps: spd }, bears);
      if (s) sw.push(s);
    } catch (e) { return ['센서 던짐 seed ' + seed + ': ' + e.message]; }
  }
  for (const b of bumps) {
    if (!(b.ms2 > H.BUMP_MS2)) errs.push('충격이 기준 이하인데 기록: ' + b.ms2);
    if (!(b.spd * 3.6 >= H.BUMP_MIN_KMH)) errs.push('충격인데 속도가 기준 미만: ' + b.spd);
  }
  for (let i = 1; i < bumps.length; i++) if (bumps[i].t - bumps[i - 1].t < H.BUMP_QUIET_MS) errs.push('충격이 1.5초 안에 두 번');
  for (const s of sw) if (!(s.dps > H.SWERVE_DPS)) errs.push('급핸들이 기준 이하');
  for (let i = 1; i < sw.length; i++) if (sw[i].t - sw[i - 1].t <= H.SWERVE_COOLDOWN_MS) errs.push('급핸들이 8초 안에 두 번');
  // 급제동 (GPS 두 점)
  for (let k = 0; k < 50; k++) {
    const a = { t: 0, spd: R_.pick([0, 5, 10, 20, NaN, -1, null]), acc: R_.pick([5, 50, null]) }, b = { t: R_.pick([100, 500, 1000, 3000, 5000, -1000]), spd: R_.pick([0, 1, 5, NaN]), acc: 5, lat: 37, lon: 126 };
    try { const r = H.brakeFromFixes(a, b); if (r && (!(r.decel > H.BRAKE_DECEL_MS2) || !(r.speedKmh >= H.BRAKE_MIN_KMH))) errs.push('급제동 기준 위반 ' + JSON.stringify(r)); } catch (e) { errs.push('급제동 던짐 ' + e.message); }
  }
  return errs;
}

module.exports = { H, R, badNumber, bbox, checkVisits, checkSensors };
