'use strict';
// 입금 예정일 전수 검사. TZ 환경변수를 바꿔 가며 test/fuzz.test.js 가 따로 돌린다 (폰은 한국 시간, CI는 UTC).
// 정답은 rules.js 와 다른 방식(요일 표 + 하루씩 세기)으로 따로 계산한다.
const R = require('../../rules.js');
const DAY = 86400000;
const ymd = ms => new Date(ms).toISOString().slice(0, 10);
const wdOf = ms => new Date(ms).getUTCDay(); // 0=일
const first = (from, wd) => { let d = from + DAY; while (wdOf(d) !== wd) d += DAY; return d; }; // from 다음 날부터 처음 오는 요일 wd
function oracle(plat, work) {
  let d;
  if (plat === '배민') d = first(work, [3, 4, 5, 1, 2, 3, 3][wdOf(work)]); // 일→수 월→목 화→금 수→(다음)월 목→화 금→수 토→수
  else if (plat === '쿠팡이츠') { let end = work; while (wdOf(end) !== 2) end += DAY; d = first(end, 5); } // 수~화 한 주의 끝(화) 다음 금요일
  else return '';
  const hol = new Set(R.HOLI);
  while (wdOf(d) === 0 || wdOf(d) === 6 || hol.has(ymd(d))) d += DAY;
  return ymd(d);
}
const bad = [];
const start = Date.UTC(2026, 11, 12), end = Date.UTC(2027, 11, 15);
for (const plat of ['배민', '쿠팡이츠']) {
  let prev = '';
  for (let w = start; w <= end; w += DAY) {
    const k = ymd(w), got = R.payDate(plat, k), want = oracle(plat, w);
    if (got !== want) bad.push(plat + ' ' + k + ' 기대 ' + want + ' 실제 ' + got);
    if (!(got > k)) bad.push(plat + ' ' + k + ' 입금이 일한 날보다 늦지 않음: ' + got);
    if ((Date.parse(got) - w) / DAY > 14) bad.push(plat + ' ' + k + ' 14일 넘게 뒤: ' + got);
    if (!R.isBiz(new Date(+got.slice(0, 4), +got.slice(5, 7) - 1, +got.slice(8, 10)))) bad.push(plat + ' ' + k + ' 입금일이 휴일/주말: ' + got);
    if (got < prev) bad.push(plat + ' ' + k + ' 늦게 일한 날이 더 일찍 입금: ' + prev + '→' + got);
    prev = got;
  }
}
for (const bogus of ['', null, undefined, '요기요', '배민 ']) if (R.payDate(bogus, '2026-12-14') !== '') bad.push('모르는 앱 "' + bogus + '" 인데 날짜가 나옴');
for (const k of ['', 'abc', '2026-13-45', null]) { try { const r = R.payDate('배민', k); if (r && !/^\d{4}-\d\d-\d\d$/.test(r)) bad.push('이상한 날짜 ' + k + ' → ' + r); } catch (e) { bad.push('이상한 날짜 ' + k + ' 에서 던짐: ' + e.message); } }
console.log(JSON.stringify(bad));
