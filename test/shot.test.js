const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const S = require('../shot.js');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures-' + n + '.txt'), 'utf8');
const NOW = new Date(2026, 11, 10, 12, 0);
const NOW_12 = new Date(2026, 11, 12, 20, 0);

test('쿠팡 첫 화면: 날짜별 줄과 건수를 읽는다', () => {
  const r = S.parse(fx('coupang1'), NOW);
  assert.equal(r.kind, 'coupang');
  assert.equal(r.total, 331000);
  assert.equal(r.totalCnt, 45);
  assert.deepEqual(r.days.map(d => [d.day, d.cnt, d.amt]), [
    ['2026-12-03', 3, 12500], ['2026-12-05', 17, 98700], ['2026-12-06', 5, 21900], ['2026-12-07', 8, 40100], ['2026-12-08', 12, 43800]]);
});

test('쿠팡 두 장을 합치면 총 수입과 정확히 맞는다 (겹치는 보너스는 한 번만)', () => {
  const b = S.build([S.parse(fx('coupang1'), NOW), S.parse(fx('coupang2'), NOW)]);
  assert.equal(b.ok, true, b.notes.join('/'));
  assert.equal(b.rows.reduce((a, x) => a + x.amt + x.promo, 0), 331000);
  assert.equal(b.rows.reduce((a, x) => a + x.cnt, 0), 45);
  assert.equal(b.rows.find(x => x.day === '2026-12-05').promo, 45000);
});

test('쿠팡 한 장만 올리면 합이 안 맞는다고 알린다', () => {
  const b = S.build([S.parse(fx('coupang1'), NOW)]);
  assert.equal(b.ok, false);
  assert.match(b.notes.join(' '), /달라요/);
});

test('배민 화면: 건수와 수입, 날짜는 오늘로 넣는다', () => {
  const b = S.build([S.parse(fx('baemin'), NOW)]);
  assert.deepEqual(b.rows.map(x => [x.plat, x.day, x.cnt, x.amt]), [['배민', '2026-12-10', 14, 41300]]);
});

test('알 수 없는 화면은 null', () => {
  assert.equal(S.parse('안녕하세요 12/3 5,000원', NOW), null);
});

test('연도: 올해 1월에 12월 화면을 읽으면 작년 날짜', () => {
  const r = S.parse('내 수입\n일별 배달 수수료\n12/28 월 배달 3건 9,000원', new Date(2027, 0, 3));
  assert.equal(r.days[0].day, '2026-12-28');
});

// ---- 배민 카메라 사진 (다른 폰으로 찍음, 밝은·어두운 화면) ----
test('배민 마이페이지 사진: 건수와 수입 (쉼표 자리 글자가 깨져도)', () => {
  const r = S.parse(fx('bm-home'), NOW);
  assert.equal(r.kind, 'baemin');
  assert.equal(r.cnt, 10);
  assert.equal(r.amt, 27400);
});

test('배민 배달내역 어두운 화면 사진: 합계와 날짜를 읽는다', () => {
  const r = S.parse(fx('bm-list'), NOW);
  assert.equal(r.kind, 'baemin');
  assert.equal(r.src, 'list');
  assert.equal(r.amt, 27400);
  assert.equal(r.day, '2026-12-10');
  assert.equal(r.dayKnown, true);
});

test('배민 배달미션: "완료 시 최대" 줄은 빼고 10건 15,000원만', () => {
  const r = S.parse(fx('bm-mission'), NOW);
  assert.equal(r.kind, 'baemin_mission');
  assert.deepEqual(r.rows.map(x => [x.cnt, x.amt, x.word]), [[10, 15000, '오늘']]);
});

test('배민 사진 세 장: 12/10 10건, 배달료 27,400, 미션 15,000', () => {
  const b = S.build(['bm-home', 'bm-list', 'bm-mission'].map(n => S.parse(fx(n), NOW)));
  assert.deepEqual(b.rows.map(x => [x.plat, x.day, x.cnt, x.amt, x.promo]), [['배민', '2026-12-10', 10, 27400, 15000]]);
  assert.match(b.notes.join(' '), /미션/);
});

test('배민 미션 줄이 겹쳐 두 번 읽혀도 한 번만 센다', () => {
  const t = fx('bm-mission');
  const r = S.parse(t + '\n' + t, NOW);
  assert.equal(r.rows.length, 1);
});

test('배민 홈과 배달내역 금액이 다르면 경고', () => {
  const b = S.build([S.parse('마이페이지\n완료건수 수입\n10건 27,000원', NOW), S.parse(fx('bm-list'), NOW)]);
  assert.equal(b.ok, false);
  assert.match(b.notes.join(' '), /달라요/);
});

test('배민 미션만 올려도 저장할 줄이 생긴다 (날짜는 오늘)', () => {
  const b = S.build([S.parse(fx('bm-mission'), NOW)]);
  assert.equal(b.rows.length, 1);
  assert.equal(b.rows[0].promo, 15000);
});

// ---- 쿠팡이츠: 조정 내역(원천징수·산재보험, 마이너스)과 제목 없이 잘린 화면 (금액은 모두 지어낸 값) ----
test('쿠팡 조정 내역: 마이너스 줄은 보너스로 세지 않고 합계 검산에만 쓴다', () => {
  const r = S.parse(fx('coupang4'), NOW);
  assert.equal(r.bonus.length, 8, '제목이 없어도 미션 줄 8개');
  assert.deepEqual(r.adj.map(x => [x.label, x.amt]), [['tax', -10900], ['ins', -2300]]);
});

test('쿠팡 두 장(총 수입은 세금·보험을 뺀 금액): 날짜별 합 + 미션 − 조정 = 총 수입', () => {
  const b = S.build([S.parse(fx('coupang3'), NOW), S.parse(fx('coupang4'), NOW)]);
  assert.equal(b.ok, true, b.notes.join('/'));
  // 저장하는 금액은 세금·보험을 빼기 전 값(앱이 따로 빼므로 두 번 빼지 않는다)
  assert.equal(b.rows.reduce((a, x) => a + x.amt + x.promo, 0), 331000);
  assert.equal(b.rows.reduce((a, x) => a + x.cnt, 0), 45);
  assert.match(b.notes.join(' '), /원천징수 10,900원/);
  assert.match(b.notes.join(' '), /산재보험 2,300원/);
});

test('쿠팡 조정 내역 없이 올리면 빠진 것 같다고 알린다', () => {
  const b = S.build([S.parse(fx('coupang3'), NOW), S.parse(fx('coupang2'), NOW)]);
  assert.equal(b.ok, false);
  assert.match(b.notes.join(' '), /조정 내역/);
});

test('쿠팡 마이너스 기호가 안 읽혀도 원천징수·산재보험은 뺀 금액으로 본다', () => {
  const t = fx('coupang4').replace('-10,900', '10,900').replace('-2,300', '2,300');
  const b = S.build([S.parse(fx('coupang3'), NOW), S.parse(t, NOW)]);
  assert.equal(b.ok, true, b.notes.join('/'));
});

// ---- 쿠팡 카메라 사진 한 장: 보정·띠로 여러 번 읽은 글자 5개 (금액은 지어낸 값) ----
test('쿠팡 사진: 여러 번 읽은 글자를 따로 풀어 합치면 한 번씩만 센다', () => {
  const passes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures-coupang-photo.json'), 'utf8'));
  const r = S.parseMany(passes, new Date(2026, 11, 12));
  assert.equal(r.kind, 'coupang');
  assert.equal(r.total, 51200);
  assert.equal(r.bonus.length, 1, '같은 미션 줄이 겹쳐 두 번 세어지면 안 돼요');
  assert.equal(r.bonus[0].day, '2026-12-12', '깨진 날짜(02/12)는 같은 일자의 다른 줄로 맞춘다');
  const b = S.build([r]);
  assert.equal(b.ok, true, b.notes.join('/'));
  assert.deepEqual(b.rows.map(x => [x.day, x.cnt, x.amt, x.promo]), [['2026-12-12', 10, 31200, 20000]]);
});

test('쿠팡 사진: 글자를 이어 붙여 풀던 때는 미션이 두 번 세어졌다 (이어 붙이면 틀린다는 확인)', () => {
  const passes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures-coupang-photo.json'), 'utf8'));
  const r = S.parse(passes.join('\n'), new Date(2026, 11, 12));
  assert.ok(r.bonus.length > 1);
});

test('쿠팡 사진(날짜 글자가 거의 다 깨짐): 합계는 맞추고 날짜는 주 범위 안 오늘로 넣되 확인하라고 알린다', () => {
  const passes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures-coupang-photo2.json'), 'utf8'));
  const r = S.parseMany(passes, NOW_12);
  assert.equal(r.total, 51200);
  assert.deepEqual(r.period, { start: '2026-12-09', end: '2026-12-15' });
  const b = S.build([r], NOW_12);
  assert.deepEqual(b.rows.map(x => [x.day, x.cnt, x.amt, x.promo]), [['2026-12-12', 10, 31200, 20000]]);
  assert.equal(b.ok, false);
  assert.match(b.notes.join(' '), /날짜를 못 읽은/);
  assert.match(b.notes.join(' '), /합계 51,200원이 날짜별 합과 맞아요/);
});

test('주 범위: 끝이 오늘 뒤여도 작년으로 돌리지 않고, 말이 안 되는 월은 버린다', () => {
  const r = S.parse('내 수입\n< 12/9 ~ 12/15 >\n총 수입\n51,200원\n일별 배달 수수료\n12/12 토 배달 10건 31,200원', NOW_12);
  assert.deepEqual(r.period, { start: '2026-12-09', end: '2026-12-15' });
  assert.equal(S.parse('내 수입\n< 18/5 ~ 19/18 >\n일별 배달 수수료\n12/12 토 배달 10건 31,200원', NOW_12).period, null);
});
