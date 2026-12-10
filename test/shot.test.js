const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const S = require('../shot.js');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures-' + n + '.txt'), 'utf8');
const NOW = new Date(2026, 11, 10, 12, 0);

test('쿠팡 첫 화면: 날짜별 줄과 건수를 읽는다', () => {
  const r = S.parse(fx('coupang1'), NOW);
  assert.equal(r.kind, 'coupang');
  assert.equal(r.total, 365414);
  assert.equal(r.totalCnt, 51);
  assert.deepEqual(r.days.map(d => [d.day, d.cnt, d.amt]), [
    ['2026-12-03', 4, 13840], ['2026-12-05', 19, 109088], ['2026-12-06', 6, 24383], ['2026-12-07', 9, 44328], ['2026-12-08', 13, 46775]]);
});

test('쿠팡 두 장을 합치면 총 수입과 정확히 맞는다 (겹치는 보너스는 한 번만)', () => {
  const b = S.build([S.parse(fx('coupang1'), NOW), S.parse(fx('coupang2'), NOW)]);
  assert.equal(b.ok, true, b.notes.join('/'));
  assert.equal(b.rows.reduce((a, x) => a + x.amt + x.promo, 0), 365414);
  assert.equal(b.rows.reduce((a, x) => a + x.cnt, 0), 51);
  assert.equal(b.rows.find(x => x.day === '2026-12-05').promo, 50000);
});

test('쿠팡 한 장만 올리면 합이 안 맞는다고 알린다', () => {
  const b = S.build([S.parse(fx('coupang1'), NOW)]);
  assert.equal(b.ok, false);
  assert.match(b.notes.join(' '), /달라요/);
});

test('배민 화면: 건수와 수입, 날짜는 오늘로 넣는다', () => {
  const b = S.build([S.parse(fx('baemin'), NOW)]);
  assert.deepEqual(b.rows.map(x => [x.plat, x.day, x.cnt, x.amt]), [['배민', '2026-12-10', 15, 45120]]);
});

test('알 수 없는 화면은 null', () => {
  assert.equal(S.parse('안녕하세요 12/3 5,000원', NOW), null);
});

test('연도: 올해 1월에 12월 화면을 읽으면 작년 날짜', () => {
  const r = S.parse('내 수입\n일별 배달 수수료\n12/28 월 배달 3건 9,000원', new Date(2027, 0, 3));
  assert.equal(r.days[0].day, '2026-12-28');
});
