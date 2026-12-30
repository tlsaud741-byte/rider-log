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

test('옛 앱 내보내기를 다시 읽으면 기록·수입·비용이 그대로 돌아온다 (옛 앱 → 새 앱 옮기기)', () => {
  const iso = t => new Date(t).toISOString();
  const d = sample(false);
  d.pts = [{ t: 1797000000123, trip: 7, lat: 37.5483614, lon: 126.9193595, acc: 4, alt: 35.7, spd: 6.22, hdg: 93, vib: 3.87, vmax: 8.19, gx: 0.41, gy: 7.48, gz: 6.02, ns: 53 }];
  d.trips = [{ id: 7, t: 1797000000000, end: 1797000900000, dist: 1234 }];
  d.bumps = [{ t: 1797000000500, trip: 7, kind: 'brake', lat: 37.5, lon: 126.9, decel: -6.5, spd: 5 }];
  d.inc = [{ day: '2026-12-10', kind: 'inc', plat: '배민', cnt: 3, amt: 12000, promo: 3000, memo: '비, "많음", 쉼표' }, { day: '2026-12-11', kind: 'cost', plat: '기름', cnt: 0, amt: 8000, promo: 0, memo: '=SUM(A1)' }];
  d.gaps = [{ t: 1797000100000, to: 1797000160000, trip: 7, min: 1 }];
  d.stops = [{ id: 3, t: 1797000000700, trip: 7, lat: 37.5, lon: 126.9, acc: 5, tags: ['출입구', '쪽문'], memo: '줄\n바꿈' }];
  const files = {}; for (const [n, c] of R.exportFiles(d, { ...h, iso })) files[n] = c;
  const r = R.importRows(files);
  assert.deepEqual(r.pts, [{ t: 1797000000123, trip: 7, lat: 37.5483614, lon: 126.9193595, acc: 4, alt: 35.7, spd: 6.22, hdg: 93, vib: 3.87, vmax: 8.19, gx: 0.41, gy: 7.48, gz: 6.02, ns: 53 }]);
  assert.equal(r.trips[0].old, 7); assert.equal(r.trips[0].t, 1797000000000); assert.equal(r.trips[0].end, 1797000900000); assert.equal(r.trips[0].dist, 1234);
  assert.equal(r.bumps[0].kind, 'brake'); assert.equal(r.bumps[0].decel, -6.5);
  assert.deepEqual(r.inc, [{ day: '2026-12-10', kind: 'inc', plat: '배민', cnt: 3, amt: 12000, promo: 3000, memo: '비, "많음", 쉼표' }, { day: '2026-12-11', kind: 'cost', plat: '기름', cnt: 0, amt: 8000, promo: 0, memo: '=SUM(A1)' }]);
  assert.deepEqual(r.gaps, [{ t: 1797000100000, to: 1797000160000, trip: 7, min: 1 }]);
  assert.deepEqual(r.stops[0].tags, ['출입구', '쪽문']); assert.equal(r.stops[0].memo, '줄\n바꿈'); assert.equal(r.stops[0].old, 3);
});

test('옛 앱 zip: 끝 시각이 숫자인 trips.csv 와 입구 노트(doors.csv)도 읽는다', () => {
  const r = R.importRows({
    'trips.csv': '\ufeffid,start,end,dist,src,file\n1,2026-12-06T03:01:37.954+09:00,1796493781110,11,app,\n',
    'doors.csv': '\ufeffid,lat,lon,plat,plon,n,lost,first,last,sec,ratio,path\n1796806191000,37.55,126.91,37.5508,126.9168,2,1,2026-12-09T17:49:51.000+09:00,2026-12-10T17:49:51.000+09:00,108,2.28,37.550827 126.916842;37.550801 126.916809\n',
    'income.csv': '\ufeffday,kind,plat,cnt,amt,promo,memo\n2026-12-06,수입,쿠팡이츠,1,3500,15000,\n'
  });
  assert.equal(r.trips[0].end, 1796493781110);
  assert.equal(r.doors.length, 1);
  assert.equal(r.doors[0].n, 2); assert.equal(r.doors[0].lost, 1); assert.equal(r.doors[0].path.length, 2); assert.deepEqual(r.doors[0].path[0], [37.550827, 126.916842]);
  assert.equal(r.doors[0].last - r.doors[0].first, 864e5);
  assert.deepEqual(r.inc, [{ day: '2026-12-06', kind: 'inc', plat: '쿠팡이츠', cnt: 1, amt: 3500, promo: 15000, memo: '' }]);
});

test('음성 입력 나누기', () => {
  const P = (t) => R.parseVoice(t, '2026-12-19');
  assert.deepEqual(P('배민 13건 15,000원, 미션 15,000원'), [{ type: 'inc', cat: '배민', day: '2026-12-19', cnt: 13, amt: 15000, promo: 15000 }]);
  assert.deepEqual(P('주유 2만 원'), [{ type: 'cost', cat: '기름값', day: '2026-12-19', cnt: 0, amt: 20000, promo: 0 }]);
  const x = P('어제 쿠팡 8건 52000원 프로모션 1만원 보험 3만원');
  assert.equal(x.length, 2); assert.equal(x[0].cat, '쿠팡이츠'); assert.equal(x[0].day, '2026-12-18'); assert.equal(x[0].promo, 10000); assert.equal(x[1].cat, '보험(유상운송 등)');
  assert.equal(P('배달의민족 열 건 3만 5천원')[0].cnt, 10); assert.equal(P('배달의민족 열 건 3만 5천원')[0].amt, 35000);
  assert.equal(P('12000원')[0].cat, ''); // 못 알아들은 줄은 확인 화면에서 고른다
  assert.equal(R.koNum('만오천'), 15000); assert.equal(R.koNum('1만 5천'), 15000);
});

test('음성 인식이 자주 틀리는 말 보정', () => {
  const P = (t) => R.parseVoice(t, '2026-12-19');
  assert.equal(P('쿠팡 열쇠권 52000원')[0].cnt, 13);
  assert.equal(P('쿠팡 열셋 건 52000원')[0].cnt, 13);
  assert.equal(P('배민 열두견 41000원')[0].cnt, 12);
  assert.equal(P('쿠팡 13권 52000원')[0].cnt, 13);
  assert.equal(P('쿠팡 열쇠권 52000원')[0].cat, '쿠팡이츠');
  assert.equal(P('베민 3건 9000원')[0].cat, '배민');
});

test('음성: 원 없이 말한 숫자 (숫자만·11만·1만 5천·십일만)', () => {
  const P = (t) => R.parseVoice(t, '2026-12-20').map(r => [r.cat, r.cnt, r.amt, r.promo]);
  assert.deepEqual(P('쿠팡 18건 110000'), [['쿠팡이츠', 18, 110000, 0]]);
  assert.deepEqual(P('쿠팡 18건 11만'), [['쿠팡이츠', 18, 110000, 0]]);
  assert.deepEqual(P('쿠팡 18건 11만원'), [['쿠팡이츠', 18, 110000, 0]]);
  assert.deepEqual(P('쿠팡 18건 십일만'), [['쿠팡이츠', 18, 110000, 0]]);
  assert.deepEqual(P('쿠팡 18건 1만 5천 미션 2만'), [['쿠팡이츠', 18, 15000, 20000]]);
  assert.deepEqual(P('배민 3건 9000 미션 1000'), [['배민', 3, 9000, 1000]]);
});

test('음성: 건수를 개·콜·번·회로 말해도 건으로 읽는다', () => {
  const P = (t) => R.parseVoice(t, '2026-12-20').map(r => [r.cat, r.cnt, r.amt, r.promo]);
  assert.deepEqual(P('배민 10개 15000원'), [['배민', 10, 15000, 0]]);
  assert.deepEqual(P('배민 10 개 15000원 미션 20000원'), [['배민', 10, 15000, 20000]]);
  assert.deepEqual(P('쿠팡 열세 콜 11만 원'), [['쿠팡이츠', 13, 110000, 0]]);
  assert.deepEqual(P('쿠팡 5번 5만원'), [['쿠팡이츠', 5, 50000, 0]]);
  assert.deepEqual(P('배민 열 개 1만 5천원'), [['배민', 10, 15000, 0]]);
});

test('급핸들의 축별 회전 값이 bumps.csv 로 나가고 다시 불러와도 남는다', () => {
  const ev = { t: 1797940000000, trip: 1, kind: 'swerve', dps: 130.5, rra: 12.3, rrb: -45.6, rrg: 121.4, lat: 37.5, lon: 126.9, spd: 8 };
  const base = { trips: [], pts: [], bumps: [ev], gaps: [], halts: [], decels: [], vmax: 0, visits: [], doors: null, raw: [], wl: [], wd: {}, inc: [], stops: [], drive: false, now: 0 };
  const h = { iso: t => new Date(t + 9 * 3600e3).toISOString().replace('Z', '+09:00'), hzKind: b => b.kind, wxName: () => '' };
  const files = R.exportFiles(base, h);
  const [head, row] = files.find(f => f[0] === 'bumps.csv')[1].replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(l => l.split(','));
  const got = k => Number(row[head.indexOf(k)]);
  assert.deepEqual([got('rra'), got('rrb'), got('rrg')], [12.3, -45.6, 121.4]);
  const back = R.importRows(Object.fromEntries(files)).bumps[0];
  assert.deepEqual([back.rra, back.rrb, back.rrg, back.dps], [12.3, -45.6, 121.4, 130.5]);
});

test('음성: 뭉개진 숫자·말이 안 되는 금액은 채우지 않는다', () => {
  const P = (t) => R.parseVoice(t, '2026-12-23').map(r => [r.cat, r.cnt, r.amt, r.promo, !!r.unclear]);
  assert.deepEqual(P('쿠팡 66,4원'), [['쿠팡이츠', 0, 66004, 0, false]]);
  assert.deepEqual(P('쿠팡 18건 66,4'), [['쿠팡이츠', 18, 66004, 0, false]]);
  assert.equal(R.parseVoice('쿠팡 18건 66,4원', '2026-12-23')[0].guess, true);
  assert.deepEqual(P('쿠팡 18건 6,4원'), [['쿠팡이츠', 18, 0, 0, true]]);
  assert.deepEqual(P('쿠팡 18건 66,4만원'), [['쿠팡이츠', 18, 0, 0, true]]);
  assert.deepEqual(P('쿠팡 6건 4원'), [['쿠팡이츠', 6, 0, 0, true]]);
  assert.deepEqual(P('배민 3건 9000원 미션 5원'), [['배민', 3, 9000, 0, true]]);
  assert.deepEqual(P('쿠팡 6건 66,400원'), [['쿠팡이츠', 6, 66400, 0, false]]);
  assert.deepEqual(P('쿠팡 6건, 6만 4천원'), [['쿠팡이츠', 6, 64000, 0, false]]);
});

test('음성: 띄어 말한 숫자를 한 숫자로 붙이지 않고, 말한 건수를 다른 숫자가 덮지 않는다', () => {
  const P = (t) => R.parseVoice(t, '2026-12-23').map(r => [r.cat, r.cnt, r.amt, r.promo, !!r.unclear]);
  assert.deepEqual(P('배민 5 13,500원'), [['배민', 5, 13500, 0, false]]);
  assert.deepEqual(P('배민 5 3500원'), [['배민', 5, 3500, 0, false]]);
  assert.deepEqual(P('배민 13, 15000원'), [['배민', 13, 15000, 0, false]]);
  assert.deepEqual(P('쿠팡 18건 66, 4원'), [['쿠팡이츠', 18, 66004, 0, false]]);
  assert.deepEqual(P('쿠팡 18건 66 4원'), [['쿠팡이츠', 18, 0, 0, true]]);
  assert.deepEqual(P('쿠팡 18건 66 004원'), [['쿠팡이츠', 18, 66004, 0, false]]);
  assert.deepEqual(P('쿠팡 18건 육만육천사원 미션 칠천오백원'), [['쿠팡이츠', 18, 66004, 7500, false]]);
  assert.deepEqual(P('쿠팡 3500, 5건'), [['쿠팡이츠', 5, 3500, 0, false]]);
  assert.deepEqual(P('배달의 민족 13건 15,000원'), [['배민', 13, 15000, 0, false]]);
});

test('음성: 앱 안 음성 인식(TinyASR)이 자주 바꿔 적는 말을 바로잡는다', () => {
  const P = (t) => R.parseVoice(t, '2026-12-29').map(r => [r.cat, r.cnt, r.amt, r.promo]);
  assert.deepEqual(P('쿠팡 18건 66004원'), [['쿠팡이츠', 18, 66004, 0]]); // 폰 음성 인식은 66,4 로 적던 말
  assert.deepEqual(P('오늘 뱀인 11건 했고 4만 5000원 벌었어.'), [['배민', 11, 45000, 0]]);
  assert.deepEqual(P('예민 일곱 건 31200원, 쿠팡 네 건 16000원.'), [['배민', 7, 31200, 0], ['쿠팡이츠', 4, 16000, 0]]);
  assert.deepEqual(P('여기요 두 건 7000원.'), [['요기요', 2, 7000, 0]]);
  assert.deepEqual(P('주요 20000원.'), [['기름값', 0, 20000, 0]]);
  assert.deepEqual(P('쿠팡 망한 건 157200원.'), [['쿠팡이츠', 40, 157200, 0]]);
  assert.deepEqual(P('쿠팡 스물넷 건 92300원.'), [['쿠팡이츠', 24, 92300, 0]]);
  assert.deepEqual(P('쿠팡 25건 고만 8700원 미션 10000원.'), [['쿠팡이츠', 25, 98700, 10000]]);
  const r = R.parseVoice('쿠팡이츠 스물두 건 83000억 원.', '2026-12-29')[0]; // 오백 → 억
  assert.deepEqual([r.cnt, r.amt, r.guess], [22, 83500, true]); // 짐작이라 저장 전에 물어본다
  assert.deepEqual(P('배민 쉰 건 15만원.'), [['배민', 50, 150000, 0]]);
  assert.deepEqual(P('쿠팡 예순두 건 21만원.'), [['쿠팡이츠', 62, 210000, 0]]);
  assert.deepEqual(P('주요 2만'), [['기름값', 0, 20000, 0]]);
  assert.deepEqual(P('주요 15000'), [['기름값', 0, 15000, 0]]);
});
