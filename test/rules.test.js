// 내보내기(드라이브용에 수입이 없는지)와 입금 예정일 규칙
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const R = require('../rules.js');

const h = { iso: t => new Date(t).toISOString(), hzKind: b => b.kind || 'bump', wxName: c => (c == null ? '' : '맑음') };
const sample = drive => ({
  pts: [{ t: 1, trip: 1, lat: 37.5, lon: 126.9, acc: 5, spd: 3 }, { t: 2, trip: 1, lat: 37.5001, lon: 126.9001, acc: 5, spd: 3 }],
  bumps: [{ t: 1, trip: 1, lat: 37.5, lon: 126.9, g: 2 }], gaps: [], halts: [], decels: [], vmax: 10,
  visits: [{ t: 1, end: 2, plat: 37.5, plon: 126.9, walk: 20, elat: 37.5002, elon: 126.9002, kind: 'delivery' }],
  doors: [{ id: 1, lat: 37.5, lon: 126.9, first: 1, last: 2, path: [[37.5, 126.9]] }],
  raw: [], trips: [{ id: 1, t: 1, end: 2, dist: 10 }], wl: [], wd: { '2026-12-10': { code: 0 } },
  inc: [{ day: '2026-12-10', kind: 'inc', plat: '배민', cnt: 3, amt: 12000, promo: 3000, memo: '' }],
  stops: [{ id: 1, t: 1, lat: 37.5, lon: 126.9, tags: ['출입구'], memo: '쪽문' }], drive, now: 3
});

test('드라이브용 내보내기에는 수입 파일도, 수입 열도, 수입 설명도 없다', () => {
  const files = R.exportFiles(sample(true), h);
  const names = files.map(f => f[0]);
  assert.ok(!names.includes('income.csv'));
  assert.ok(names.includes('points.csv') && names.includes('visits.csv') && names.includes('README.txt'));
  for (const [n, c] of files) {
    assert.doesNotMatch(String(c).split('\n')[0], /(^|,)(amt|promo)(,|$)/, n);
    assert.ok(!String(c).includes('12000'), n + ' 에 금액이 있어요');
  }
  assert.ok(!files.find(f => f[0] === 'README.txt')[1].includes('income.csv'));
});

test('보통 내보내기에는 수입 파일이 들어간다', () => {
  const files = R.exportFiles(sample(false), h);
  const inc = files.find(f => f[0] === 'income.csv');
  assert.ok(inc);
  assert.match(inc[1], /12000/);
});

test('입구 노트가 꺼져 있으면 doors.csv를 만들지 않는다', () => {
  const d = sample(true); d.doors = null;
  assert.ok(!R.exportFiles(d, h).some(f => f[0] === 'doors.csv'));
});

test('입금 예정일: 쿠팡은 수~화 일한 것을 그 다음 금요일, 배민은 정한 규칙, 휴일이면 다음 영업일', () => {
  assert.equal(R.payDate('쿠팡이츠', '2026-12-09'), '2026-12-18'); // 수 → 다음 주 금
  assert.equal(R.payDate('쿠팡이츠', '2026-12-15'), '2026-12-18'); // 화 → 그 주 금
  assert.equal(R.payDate('배민', '2026-12-07'), '2026-12-10'); // 월 → 목
  assert.equal(R.payDate('배민', '2026-12-08'), '2026-12-11'); // 화 → 금
  assert.equal(R.payDate('배민', '2026-12-09'), '2026-12-14'); // 수 → 다음 주 월
  assert.equal(R.payDate('배민', '2026-12-10'), '2026-12-15'); // 목 → 다음 주 화
  assert.equal(R.payDate('배민', '2026-12-11'), '2026-12-16'); // 금 → 다음 주 수
  assert.equal(R.payDate('배민', '2026-12-12'), '2026-12-16'); // 토 → 수
  assert.equal(R.payDate('배민', '2026-12-13'), '2026-12-16'); // 일 → 수
  assert.equal(R.payDate('배민', '2026-12-22'), '2026-12-28'); // 화 → 금(12/25 성탄절) → 다음 월
  assert.equal(R.payDate('요기요', '2026-12-07'), '');
});

test('공휴일 목록에 내년 것이 들어 있다 (없으면 해마다 넣어 주세요)', () => {
  const next = new Date().getFullYear() + 1;
  const n = [...R.HOLI].filter(k => k.startsWith(next + '-')).length;
  if (new Date().getMonth() === 11) assert.ok(n >= 10, next + '년 공휴일을 rules.js HOLI 에 넣어 주세요');
  assert.ok([...R.HOLI].some(k => k.startsWith(String(new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0)))));
});

test('정차(halts)·급감속(decels) 줄이 있어도 내보내기가 깨지지 않는다', () => {
  const d = sample(false);
  d.halts = [{ t: 1, end: 2, trip: 1, sec: 60, lat: 37.5, lon: 126.9 }];
  d.decels = [{ t: 1, trip: 1, lat: 37.5, lon: 126.9, from: 30, to: 5, rate: 4 }];
  const files = R.exportFiles(d, h);
  const halts = files.find(f => f[0] === 'halts.csv')[1];
  assert.match(String(halts), /1970-01-01T00:00:00\.001Z/);
});

test('trips.csv 에 기록 꼬리표 열이 들어간다', () => {
  const base = { pts: [], bumps: [], gaps: [], halts: [], decels: [], vmax: 0, visits: [], doors: null, raw: [], wl: [], wd: {}, inc: [], stops: [], drive: false, now: 0 };
  const files = R.exportFiles({ ...base, trips: [{ id: 1, t: 0, end: 1000, dist: 5, appVer: 12, sens: 22, rawOn: 1, bumpKmh: 10, passKmh: 5, accMax: 35, model: 'samsung SM-S911N', mount: 'handle', bike: 'PCX' }] }, { iso: t => 'T' + t, hzKind: () => 'bump', wxName: () => '' });
  const t = files.find(f => f[0] === 'trips.csv')[1];
  assert.match(t.split('\n')[0], /appVer,sens,rawOn,bumpKmh,passKmh,accMax,model,mount,bike/);
  assert.match(t, /12,22,1,10,5,35,samsung SM-S911N,handle,PCX/);
});

test('counts.csv: 날짜별 점·충격·운행 개수가 들어간다', () => {
  const base = { pts: [{ t: 1e12 }, { t: 1e12 + 1000 }], bumps: [{ t: 1e12, clips: [] }], gaps: [], halts: [], decels: [], vmax: 0, visits: [], doors: null, raw: [], wl: [], wd: {}, inc: [], stops: [], drive: false, now: 0, trips: [{ id: 1, t: 1e12 }] };
  const files = R.exportFiles(base, { iso: t => new Date(t + 9 * 3600e3).toISOString().replace('Z', '+09:00'), hzKind: () => 'bump', wxName: () => '' });
  const c = files.find(f => f[0] === 'counts.csv')[1].replace(/^\ufeff/, '').trim().split('\n');
  assert.equal(c[0], 'day,trips,points,bumps,gaps,raw_samples');
  assert.match(c[1], /^2001-09-09,1,2,1,0,0$/);
});
