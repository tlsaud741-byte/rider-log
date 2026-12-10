// 방문 감지 v2: 오래 기다린 곳, 걸은 증거, 픽업/배달 점수, 식당 장부
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const sb = {}; sb.globalThis = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'hazard.js'), 'utf8'), sb);
const H = sb.GolmokHazard;

const M = 1 / 111320, LON = 1 / (111320 * Math.cos(37.55 * Math.PI / 180));
const at = (x, y) => ({ lat: 37.55 + y * M, lon: 126.92 + x * LON });
/* 달려와서 세우고, 제자리 sit초 기다리고(걷기 없음), 다시 떠난다 */
function waitRide(t0, sit, x0) {
  const pts = []; let t = t0;
  const P = (x, spd, vib) => { pts.push({ t, spd, acc: 5, trip: 1, vib, ...at(x, 0) }); t += 1000; };
  for (let i = 30; i > 0; i--) P(x0 - i * 8, 8, 2);
  for (let i = 0; i < sit; i++) P(x0, 0, 0.2);
  for (let i = 1; i <= 30; i++) P(x0 + i * 8, 8, 2);
  return pts;
}
/* 달려와서 세우고 legs만큼 걷고(vibWalk) 머문 뒤 돌아온다. creep=true면 걷지 않고 오토바이만 20m 앞으로 기어간다 */
function walkRide(t0, dist, stay, opt) {
  const o = opt || {}; const pts = []; let t = t0;
  const P = (x, spd, vib) => { pts.push({ t, spd, acc: 5, trip: 1, vib, ...at(x, 0) }); t += 1000; };
  for (let i = 30; i > 0; i--) P(-i * 8, 8, 2);
  for (let i = 0; i < 4; i++) P(0, 0, 0.2);
  const n = Math.round(dist / 1.3);
  for (let i = 1; i <= n; i++) P(i * 1.3, o.creep ? 0.4 : 1.3, o.creep ? 0.2 : 2);
  for (let i = 0; i < stay; i++) P(dist, 0, o.creep ? 0.2 : 1);
  for (let i = n; i >= 0; i--) P(i * 1.3, o.creep ? 0.4 : 1.3, o.creep ? 0.2 : 2);
  for (let i = 1; i <= 30; i++) P(i * 8, 8, 2);
  return pts;
}

test('걷지 않고 110초 넘게 기다린 곳은 대기 후보, 신호 정도는 아니다', () => {
  assert.equal(H.WAIT_MIN_SEC, 110);
  const W = H.findWaits(waitRide(1e12, 150, 0), []);
  assert.equal(W.length, 1);
  assert.equal(W[0].src, 'wait');
  assert.ok(W[0].sec >= 148 && W[0].sec <= 152);
  assert.equal(H.findWaits(waitRide(1e12, 90, 0), []).length, 0);
});

test('이미 방문으로 잡힌 곳은 대기로 또 세지 않는다', () => {
  const pts = walkRide(1e12, 30, 150);
  const V = H.findVisits(pts, []);
  assert.equal(V.length, 1);
  assert.equal(H.findWaits(pts, V).length, 0);
});

test('걸은 흔적 없이 앞으로 기어간 정차는 creep, 사람이 걸은 방문은 아니다', () => {
  const creep = H.classifyStops(H.findVisits(walkRide(1e12, 20, 40, { creep: true }), []), [], {});
  assert.equal(creep.length, 1);
  assert.equal(creep[0].kind, 'creep');
  const real = H.classifyStops(H.findVisits(walkRide(1e12, 30, 40), []), [], {});
  assert.equal(real.length, 1);
  assert.notEqual(real[0].kind, 'creep');
  assert.ok(real[0].ev >= 2);
  assert.equal(H.orderEstimate(creep).estimate, 0);
});

test('점수: 오래 머문 대기는 픽업, 짧게 걸은 방문은 배달', () => {
  const W = H.findWaits(waitRide(1e12, 300, 0), []);
  const S = H.classifyStops([], W, {});
  assert.equal(S[0].kind, 'pickup');
  assert.equal(S[0].pair, 1);
  const D = H.classifyStops(H.findVisits(walkRide(1e12, 30, 40), []).map(v => (v.kind = '', v)), [], {});
  D[0].t += 0;
  assert.ok(['delivery', 'unknown'].includes(D[0].kind));
});

test('식당 장부: 다른 날에도 선 곳이면 픽업 쪽으로 점수가 오른다', () => {
  const day1 = H.classifyStops([], H.findWaits(waitRide(1e12, 300, 0), []), {});
  const book = H.placeBook(null, day1);
  assert.equal(book.places.length, 1);
  assert.equal(H.placeRepeat(book, day1[0]), 0); // 같은 날은 안 센다
  const v2 = H.findVisits(walkRide(1e12 + 2 * 864e5, 30, 100), []);
  assert.equal(H.placeRepeat(book, v2[0]), 1);
  const without = H.classifyStops(JSON.parse(JSON.stringify(v2)), [], {})[0].pscore;
  const withBook = H.classifyStops(JSON.parse(JSON.stringify(v2)), [], { places: book })[0].pscore;
  assert.equal(withBook - without, 2);
  // 같은 방문을 두 번 넣어도 장부는 한 번만 센다
  assert.equal(H.placeBook(book, day1).added, 0);
});
