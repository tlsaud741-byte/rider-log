// 자율주행 가공 도구: 수입 안 들어감, 끝 200m·손님 집 30m 안 칸 제외
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');

const py = spawnSync('python3', ['--version']);
test('avprep: 수입·집 앞·운행 끝을 shareable 에서 뺀다', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-in-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-out-'));
  const M = 1 / 111320;
  const rows = ['time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'];
  const t0 = Date.parse('2026-12-10T10:00:00+09:00');
  // 동쪽→북쪽 한 줄, 1초마다 8m/s, 1200m
  for (let i = 0; i < 150; i++) {
    const x = i * 8, lat = 37.55, lon = 126.92 + x / (111320 * Math.cos(37.55 * Math.PI / 180));
    const iso = new Date(t0 + i * 1000 + 9 * 3600e3).toISOString().replace('Z', '+09:00');
    rows.push([iso, 1, lat, lon.toFixed(7), 5, 30, 8, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(','));
  }
  fs.writeFileSync(path.join(dir, 'points.csv'), '﻿' + rows.join('\n'));
  // 600m 지점이 손님 집 문 (픽업으로 잘못 분류돼도 빠져야 한다)
  const doorLon = 126.92 + 600 / (111320 * Math.cos(37.55 * Math.PI / 180));
  fs.writeFileSync(path.join(dir, 'visits.csv'), '﻿from,to,trip,sec,plat,plon,elat,elon,walk,dlat,dlon,wlen,lost,kind,pair,sure,why\n' +
    ['2026-12-10T10:10:00.000+09:00', '2026-12-10T10:11:00.000+09:00', 1, 60, 37.55, doorLon, 37.55, doorLon, 20, 37.55, doorLon, 20, 'false', 'pickup', '', '보통', 'x'].join(',') + '\n');
  fs.writeFileSync(path.join(dir, 'income.csv'), 'plat,amt,promo\n쿠팡,3500,15000\n');
  execFileSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'avprep.py'), out, dir], { stdio: 'pipe' });
  const cells = fs.readFileSync(path.join(out, 'shareable', 'road_cells_15m.csv'), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map(l => l.split(','));
  assert.ok(cells.length > 30, '도로 칸이 만들어져야 해요');
  const lonAt = c => (+c[1] - 126.92) * 111320 * Math.cos(37.55 * Math.PI / 180);
  for (const c of cells) {
    const x = lonAt(c);
    assert.ok(x >= 195, '처음 200m는 빠져야 해요: ' + x);
    assert.ok(x <= 1200 - 195, '끝 200m는 빠져야 해요: ' + x);
    assert.ok(Math.abs(x - 600) > 28, '손님 집 30m 안은 빠져야 해요: ' + x);
  }
  for (const f of fs.readdirSync(path.join(out, 'shareable'))) {
    const body = fs.readFileSync(path.join(out, 'shareable', f), 'utf8');
    assert.doesNotMatch(body, /3500|15000|amt|promo|쿠팡/);
  }
  const card = JSON.parse(fs.readFileSync(path.join(out, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(card.privacy.income_included, false);
});

test('avprep: 속도·GPS 기준이 앱(hazard.js)과 같다', () => {
  require('../hazard.js');
  const py = fs.readFileSync(path.join(__dirname, '..', 'tools', 'avprep.py'), 'utf8');
  const H2 = global.GolmokHazard;
  assert.ok(H2, 'hazard.js 가 GolmokHazard 를 내놓아야 해요');
  assert.equal(+py.match(/BUMP_MS2, BUMP_KMH = (\d+), (\d+)/)[2], H2.BUMP_MIN_KMH);
  assert.equal(+py.match(/BUMP_MS2, BUMP_KMH = (\d+), (\d+)/)[1], H2.BUMP_MS2);
  assert.equal(+py.match(/^PASS_KMH = (\d+)/m)[1], H2.PASS_MIN_KMH);
  assert.equal(+py.match(/^ACC_PASS_MAX = (\d+)/m)[1], H2.GPS_ACC_MAX);
});

function mkRide(dir, trips, { counts } = {}) {
  const rows = ['time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'], bumps = ['time,trip,kind,lat,lon,acc,spd,g,ms2,decel,dps,clips'], tr = ['id,start,end,dist,src,file,appVer,sens,rawOn,bumpKmh,passKmh,accMax,model,mount,bike'];
  const cosL = Math.cos(37.55 * Math.PI / 180), lonAt = x => (126.92 + x / (111320 * cosL)).toFixed(7);
  trips.forEach((T, ti) => {
    const t0 = Date.parse('2026-12-1' + (T.day || 0) + 'T10:00:00+09:00') + ti * 3600e3;
    const iso = ms => new Date(ms + 9 * 3600e3).toISOString().replace('Z', '+09:00');
    for (let i = 0; i < 150; i++) rows.push([iso(t0 + i * 1000), ti + 1, 37.55, lonAt(i * 8), 5, 30, 8, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(','));
    for (const x of T.bumpAt || []) bumps.push([iso(t0 + (x / 8) * 1000), ti + 1, 'bump', 37.55, lonAt(x), 5, 8, 2.5, 25, '', '', ''].join(','));
    tr.push([ti + 1, iso(t0), iso(t0 + 150000), 1200, 'android', '', 12, T.sens || 22, 1, 10, 5, 35, 'samsung SM-S911N', 'handle', ''].join(','));
  });
  fs.writeFileSync(path.join(dir, 'points.csv'), '﻿' + rows.join('\n'));
  fs.writeFileSync(path.join(dir, 'bumps.csv'), '﻿' + bumps.join('\n'));
  fs.writeFileSync(path.join(dir, 'trips.csv'), '﻿' + tr.join('\n'));
  if (counts) fs.writeFileSync(path.join(dir, 'counts.csv'), counts);
}
const run = (dir, out) => spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'avprep.py'), out, dir], { encoding: 'utf8' });
const readCsv = f => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).filter(Boolean).map(l => l.split(','));

test('avprep: 3번 이상 지나가 절반 넘게 찍힌 곳만 확정, 2번 이하는 아직 모름', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-in-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-out-'));
  mkRide(dir, [{ bumpAt: [600, 900] }, { bumpAt: [600] }, { bumpAt: [600] }, { bumpAt: [] }]);
  const r = run(dir, out);
  assert.equal(r.status, 0, r.stderr);
  const conf = readCsv(path.join(out, 'shareable', 'confirmed_points.csv'));
  const unc = readCsv(path.join(out, 'shareable', 'unconfirmed_points.csv'));
  assert.equal(conf.length, 1, '600m 한 곳만 확정');
  assert.equal(conf[0][2], '4'); assert.equal(conf[0][3], '3'); assert.equal(conf[0][9], 'confirmed');
  assert.equal(unc.length, 1);
  assert.ok(['unknown', 'weak'].includes(unc[0][9]));
  const card = JSON.parse(fs.readFileSync(path.join(out, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(card.thresholds.pass_min_kmh, 5);
  assert.equal(card.record_tags.sens['22'], 4);
  assert.equal(card.version, 3);
  assert.equal(card.field_check.checked, 0);
  if (spawnSync('python3', ['-I', '-c', 'import h3']).status === 0) {
    assert.match(conf[0][10], /^8b[0-9a-f]{13}$/, 'H3 칸 번호(해상도 11)');
    assert.match(conf[0][11], /^8c[0-9a-f]{13}$/, 'H3 칸 번호(해상도 12)');
    assert.ok(card.coverage.cells_passed > 20 && card.coverage.cells_3plus_share > 0);
  }
  const head = fs.readFileSync(path.join(out, 'shareable', 'road_cells_15m.csv'), 'utf8').split('\n')[0];
  assert.match(head, /cell_trust/); assert.doesNotMatch(head, /conf\b/);
});

test('avprep: 앱이 적은 점 개수보다 받은 점이 적으면 경고, 감도가 섞이면 경고', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-in-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-out-'));
  mkRide(dir, [{ day: 0, sens: 12 }, { day: 0, sens: 22 }], { counts: 'day,trips,points,bumps,gaps,raw_samples\n2026-12-10,2,500,0,0,0\n' });
  const r = run(dir, out);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /2026-12-10 점이 모자라요/);
  assert.match(r.stderr, /감도가 다른/);
});

test('avprep: 여러 라이더가 같은 trip 번호여도 안 섞이고, 자정을 넘겨도 한 운행으로 이어지며, doors.csv 문 앞은 뺀다', { skip: py.status !== 0 }, () => {
  const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-r1-')), d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-r2-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-out2-'));
  // 라이더 1: trip=1 (자정 23:59:00 ~ 00:01:30 넘김)
  const iso = ms => new Date(ms + 9 * 3600e3).toISOString().replace('Z', '+09:00');
  const lonAt = m => 126.92 + m / 88200;
  const t0 = Date.parse('2026-12-10T23:59:00+09:00');
  const r1 = ['time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'];
  for (let i = 0; i < 150; i++) r1.push([iso(t0 + i * 1000), 1, 37.55, lonAt(i * 8), 5, 30, 8, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(','));
  fs.writeFileSync(path.join(d1, 'points.csv'), '\ufeff' + r1.join('\n'));
  fs.writeFileSync(path.join(d1, 'trips.csv'), '\ufeffid,start,end,dist,src\n1,' + iso(t0) + ',' + iso(t0 + 150000) + ',1200,android\n');
  fs.writeFileSync(path.join(d1, 'doors.csv'), '\ufeffid,lat,lon,plat,plon,n,lost,first,last,sec,ratio,path\n1,37.55,' + lonAt(600) + ',37.55,' + lonAt(600) + ',1,0,' + iso(t0) + ',' + iso(t0) + ',10,1,\n');
  // 라이더 2: 같은 날 같은 trip=1 이지만 다른 시각·다른 위치
  const t1 = Date.parse('2026-12-10T14:00:00+09:00');
  const r2 = ['time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'];
  for (let i = 0; i < 150; i++) r2.push([iso(t1 + i * 1000), 1, 37.60, lonAt(i * 8), 5, 30, 8, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(','));
  fs.writeFileSync(path.join(d2, 'points.csv'), '\ufeff' + r2.join('\n'));
  fs.writeFileSync(path.join(d2, 'trips.csv'), '\ufeffid,start,end,dist,src\n1,' + iso(t1) + ',' + iso(t1 + 150000) + ',1200,android\n');

  const res = spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'avprep.py'), out, d1, d2], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const card = JSON.parse(fs.readFileSync(path.join(out, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(card.trips, 2, '자정 넘긴 운행은 1개로, 다른 라이더 trip=1 은 따로 세어 총 2개');
  assert.ok(card.privacy.door_points_used >= 1 && card.privacy.cells_dropped_near_doors >= 1, 'doors.csv 문 앞 제외 적용');
  assert.equal(card.points_trimmed, card.points - card.points_after_privacy_trim);
});

test('avprep: 안드로이드 GPS 끊김·날씨·비공개 정답 분리·문 없음 대체 가리기(2분 정차)와 ride-live 경고를 확인한다', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-rich-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-rich-out-'));
  const iso = ms => new Date(ms + 9 * 3600e3).toISOString().replace('Z', '+09:00');
  const lonAt = m => 126.92 + m / 88200;
  const t0 = Date.parse('2026-12-10T10:00:00+09:00');
  const pts = ['time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns'];
  // 0~149초 주행, 70초→105초 사이에 35초 GPS 끊김 포함
  for (let i = 0; i < 150; i++) {
    const t = t0 + (i >= 71 ? (i + 35) * 1000 : i * 1000);
    pts.push([iso(t), 1, 37.55, lonAt(i * 8), 5, 30, 8, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(','));
  }
  fs.writeFileSync(path.join(dir, 'points.csv'), '\ufeff' + pts.join('\n'));
  fs.writeFileSync(path.join(dir, 'trips.csv'), '\ufeffid,start,end,dist,src\n1,' + iso(t0) + ',' + iso(t0 + 185000) + ',1200,android\n');
  fs.writeFileSync(path.join(dir, 'bumps.csv'), '\ufefftime,trip,kind,lat,lon,acc,spd,g,ms2,decel,dps\n'
    + iso(t0 + 75000) + ',1,bump,37.55,' + lonAt(600) + ',5,8,2.5,25,,\n'
    + iso(t0 + 80000) + ',1,swerve,37.55,' + lonAt(640) + ',5,8,,,,130\n');
  fs.writeFileSync(path.join(dir, 'labels.csv'), '\ufefftime,lat,lon,answer,passes,hits\n' + iso(t0 + 75000) + ',37.55,' + lonAt(600) + ',yes,3,2\n');
  fs.writeFileSync(path.join(dir, 'weather.csv'), '\ufefftime,trip,lat,lon,temp,prec,rain,snow,wind,code,name,wet\n' + iso(t0 + 60000) + ',1,37.55,' + lonAt(500) + ',3,2,2,0,1,61,비,1\n');

  const res = run(dir, out);
  assert.equal(res.status, 0, res.stderr);
  const card = JSON.parse(fs.readFileSync(path.join(out, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(card.layers.gps_gaps, 1, '안드로이드 points.csv 35초 끊김 감지');
  assert.equal(card.rider_labels.yes, 1);
  assert.equal(card.weather_summary.wet_median_kmh, 28.8);
  assert.ok(!fs.existsSync(path.join(out, 'shareable', 'hazard_events.csv')), '미검증 위험 층은 shareable 에 넣지 않는다');
  assert.ok(!fs.existsSync(path.join(out, 'shareable', 'rider_labels.csv')), '정확한 시각이 든 labels 는 shareable 에 넣지 않는다');
  assert.ok(fs.existsSync(path.join(out, 'private', 'rider_labels.csv')));
  assert.match(res.stderr, /가린 문이 0곳/);

  // ride-live JSON 폴더: 방문 파일이 없어도 2분 정차 자리를 문 후보로 대신 빼고 경고한다
  const liveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-live-')), liveOut = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-live-out-'));
  const sess = path.join(liveDir, 'n2026-12-18-10-00'); fs.mkdirSync(sess);
  const lines = [];
  for (let i = 0; i < 60; i++) lines.push({ k: 'p', t: t0 + i * 1000, trip: 7, lat: 37.55, lon: lonAt(i * 8), acc: 5, spd: 8, vib: 1.2, hdg: 90 });
  // 600m 지점에서 130초 정차 (손님 집 후보)
  for (let i = 0; i < 130; i++) lines.push({ k: 'p', t: t0 + (60 + i) * 1000, trip: 7, lat: 37.55, lon: lonAt(480), acc: 5, spd: 0.2, vib: 0.3, hdg: 90 });
  for (let i = 60; i < 150; i++) lines.push({ k: 'p', t: t0 + (130 + i) * 1000, trip: 7, lat: 37.55, lon: lonAt(i * 8), acc: 5, spd: 8, vib: 1.2, hdg: 90 });
  fs.writeFileSync(path.join(sess, '0001.json'), JSON.stringify({ native: true, from: 1, to: 280, dropped: 0, lines }));
  const rLive = run(liveDir, liveOut);
  assert.equal(rLive.status, 0, rLive.stderr);
  const lcard = JSON.parse(fs.readFileSync(path.join(liveOut, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(lcard.privacy.door_source, 'dwell_2min_fallback');
  assert.ok(lcard.privacy.door_points_used >= 1 && lcard.privacy.cells_dropped_near_doors >= 1);
  assert.match(rLive.stderr, /2분 넘게 선 자리/);
});

test('avprep: 마포·서대문 10개 동 H3 기준 파일은 행정동 전체 면적(area_cells)으로 구분해 계산한다', { skip: py.status !== 0 }, () => {
  const roadsCsv = path.join(__dirname, '..', 'tools', 'mapo_seodaemun_h3_11.csv');
  assert.ok(fs.existsSync(roadsCsv), 'mapo_seodaemun_h3_11.csv 파일이 있어야 해요');
  if (spawnSync('python3', ['-c', 'import h3']).status !== 0) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-dong-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-dong-out-'));
  mkRide(dir, [{ day: 0 }, { day: 1 }, { day: 2 }]);
  const r = spawnSync('python3', [path.join(__dirname, '..', 'tools', 'avprep.py'), out, dir, '--roads', roadsCsv], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const card = JSON.parse(fs.readFileSync(path.join(out, 'shareable', 'dataset_card.json'), 'utf8'));
  assert.equal(card.coverage.available, true);
  assert.equal(card.coverage.denominator_type, 'dong_area_all');
  assert.ok(card.coverage.area_cells > 5000);
  assert.ok(card.coverage.area_cells_passed > 10);
  assert.ok(!('road_cells' in card.coverage), '동 전체 면적을 road_cells 로 부르면 안 된다');
  assert.ok(Array.isArray(card.coverage.by_dong) && card.coverage.by_dong.length === 10);
  assert.ok(fs.existsSync(path.join(out, 'shareable', 'coverage_by_dong.csv')));
});
