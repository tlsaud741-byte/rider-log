// 입구 노트: 걸은 길, 헤맴 판단, 같은 집 묶기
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
// 달려와서 (0,0)에 세우고 legs를 따라 걷고, 머문 뒤 돌아와 떠나는 하루
function ride(t0, legs, stay) {
  const pts = []; let t = t0;
  const P = (x, y, spd) => { pts.push({ t, spd, acc: 5, trip: 1, ...at(x, y) }); t += 1000; };
  for (let i = 30; i > 0; i--) P(-i * 8, 0, 8);
  for (let i = 0; i < 4; i++) P(0, 0, 0);
  let cx = 0, cy = 0;
  const walk = (tx, ty, back) => { const d = Math.hypot(tx - cx, ty - cy), n = Math.max(1, Math.round(d / 1.3)); for (let i = 1; i <= n; i++) P(cx + (tx - cx) * i / n, cy + (ty - cy) * i / n, 1.3); cx = tx; cy = ty; };
  for (const [x, y] of legs) walk(x, y);
  for (let i = 0; i < stay; i++) P(cx, cy, 0);
  for (const [x, y] of legs.slice(0, -1).reverse()) walk(x, y);
  walk(0, 0);
  for (let i = 1; i <= 30; i++) P(i * 8, 0, 8);
  return pts;
}

test('곧장 걸어간 배달은 헤맴이 아니고 길이 남는다', () => {
  const V = H.findVisits(ride(1e12, [[0, 25]], 30), []);
  assert.equal(V.length, 1);
  const v = V[0];
  assert.equal(v.kind, 'delivery');
  assert.ok(v.walk >= 22 && v.walk <= 27, 'walk ' + v.walk);
  assert.equal(v.lost, false);
  assert.ok(v.path.length >= 3, 'path ' + v.path.length);
});

test('막다른 골목 두 번 들어갔다 나온 배달은 헤맴', () => {
  // 고민글처럼: 1번 골목(막힘) → 2번 골목(막힘) → 옆 건물 통로로 문까지 25m
  const legs = [[-20, 0], [-20, 30], [-20, 0], [20, 0], [20, 30], [20, 0], [0, 0], [0, 25]];
  const V = H.findVisits(ride(1e12, legs, 30), []);
  const v = V.find(x => x.walk >= 12);
  assert.ok(v, '방문 못 찾음');
  assert.ok(v.wlen > v.walk * 2.2, 'wlen ' + v.wlen + ' walk ' + v.walk);
  assert.equal(v.lost, true);
  // 문은 막다른 골목 끝(36m)이 아니라 오래 서 있던 곳(25m)
  const dd = H.hav({ lat: v.plat, lon: v.plon }, { lat: v.dlat, lon: v.dlon });
  assert.ok(dd > 22 && dd < 28, 'door ' + dd);
});

test('같은 집 두 번이면 한 곳으로 묶이고, 다음엔 곧은 길을 기억한다', () => {
  const legs = [[-20, 0], [-20, 30], [-20, 0], [20, 0], [20, 30], [20, 0], [0, 0], [0, 25]];
  let book = H.doorBook(null, H.findVisits(ride(1e12, legs, 30), []));
  assert.equal(book.doors.length, 1);
  assert.equal(book.doors[0].lost, 1);
  book = H.doorBook(book, H.findVisits(ride(1e12 + 864e5, [[3, 24]], 30), []));
  assert.equal(book.doors.length, 1);
  const d = book.doors[0];
  assert.equal(d.n, 2);
  assert.equal(d.lost, 1);
  assert.ok(d.ratio < 1.5, 'ratio ' + d.ratio);
  // 같은 방문을 또 넣어도 늘지 않는다
  book = H.doorBook(book, H.findVisits(ride(1e12 + 864e5, [[3, 24]], 30), []));
  assert.equal(book.doors[0].n, 2);
  // 세운 곳 근처에 오면 찾는다, 멀면 안 찾는다
  assert.ok(H.nearDoor(book, at(5, 2)));
  assert.equal(H.nearDoor(book, at(200, 0)), null);
  assert.equal(H.bearingWord(at(0, 0), at(0, 25)), '북쪽');
});

test('다른 집(문이 60m 떨어짐)은 따로 남는다', () => {
  let book = H.doorBook(null, H.findVisits(ride(1e12, [[0, 25]], 30), []));
  book = H.doorBook(book, H.findVisits(ride(1e12 + 864e5, [[0, -40]], 30), []));
  assert.equal(book.doors.length, 2);
});
