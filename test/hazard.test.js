const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const sandbox = {};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'hazard.js'), 'utf8'), sandbox);
const H = sandbox.GolmokHazard;

function fix(t, spd, acc) {
  return { t: t, spd: spd, acc: acc == null ? 5 : acc, lat: 37.5, lon: 126.9 };
}

test('bump stays strictly above 18 m/s² and keeps the 1500 ms quiet period', () => {
  assert.equal(H.BUMP_MS2, 18);
  assert.equal(H.BUMP_QUIET_MS, 1500);
  assert.equal(H.isBump(18, 18), false);
  assert.equal(H.isBump(18.01, 18), true);
  assert.equal(H.isBump(7, 12), false);
  assert.equal(H.isBump(16, 16), false);
  assert.equal(H.isBump(16.1, 16), true);
  assert.equal(H.isBump(9, null), false);
  assert.equal(H.quietOpen(10000, 8500, 1500), false);
  assert.equal(H.quietOpen(10000, 8500, H.BUMP_QUIET_MS), false);
  assert.equal(H.quietOpen(10001, 8500, 1500), true);
  assert.equal(H.quietOpen(5000, null, 1500), true);
});

test('hard brake needs at least 10 km/h and deceleration strictly above 6 m/s²', () => {
  assert.equal(H.BRAKE_MIN_KMH, 10);
  assert.equal(H.BRAKE_DECEL_MS2, 6);
  assert.equal(H.isHardBrake(10, 6), false);
  assert.equal(H.isHardBrake(10, 6.01), true);
  assert.equal(H.isHardBrake(9.99, 9), false);
  assert.equal(H.isHardBrake(36, 6.1), true);

  const hit = H.brakeFromFixes(fix(1_000, 10), fix(2_000, 3.9));
  assert.equal(hit.kind, 'brake');
  assert.equal(hit.decel, 6.1);
  assert.equal(hit.speedKmh, 36);
  assert.equal(hit.lat, 37.5);

  assert.equal(H.brakeFromFixes(fix(1_000, 10), fix(2_000, 4)), null);
  assert.equal(H.brakeFromFixes(fix(1_000, 2.77), fix(1_400, 0)), null);
  assert.equal(H.brakeFromFixes(fix(1_000, 2.78), fix(1_460, 0)).kind, 'brake');
  assert.equal(H.brakeFromFixes(fix(1_000, 10, 36), fix(2_000, 3)), null);
  assert.equal(H.brakeFromFixes(fix(1_000, 10, 35), fix(1_399, 3)), null);
  assert.equal(H.brakeFromFixes(fix(1_000, 10), fix(1_400, 7.5)).decel, 6.25);
  assert.equal(H.brakeFromFixes(fix(1_000, 20), fix(4_000, 1)).kind, 'brake');
  assert.equal(H.brakeFromFixes(fix(1_000, 20), fix(4_001, 1)), null);
  assert.equal(H.brakeFromFixes(fix(1_000, null), fix(2_000, 0)), null);
});

test('hard swerve needs riding speed, a sustained heading change, and a cooldown', () => {
  assert.equal(H.SWERVE_DPS, 110);
  assert.equal(H.rotationDps(0, 0, 110), 110);
  assert.equal(H.isHardSwerve(110), false);
  assert.equal(H.isHardSwerve(110.01), true);
  assert.equal(H.isHardSwerve(H.rotationDps(0, 0, 109.9)), false);
  assert.ok(H.rotationDps(90, 90, 0) > 110);
  assert.equal(H.isHardSwerve(H.rotationDps(90, 90, 0)), true);
  assert.equal(H.rotationDps(80, null, 0), null);
  assert.equal(H.rotationDps(Number.NaN, 0, 0), null);

  const bearings = [{ t: 0, hdg: 0, acc: 5 }, { t: 1000, hdg: 12, acc: 5 }];
  assert.equal(H.keepSwerve(120, 30 / 3.6, H.headingTurn(bearings, 1000), 9000), true);
  assert.equal(H.keepSwerve(120, 24 / 3.6, H.headingTurn(bearings, 1000), 9000), false);
  assert.equal(H.keepSwerve(110, 30 / 3.6, H.headingTurn(bearings, 1000), 9000), false);
  assert.equal(H.keepSwerve(120, 30 / 3.6, H.headingTurn([{ t: 0, hdg: 0, acc: 5 }, { t: 1000, hdg: 4, acc: 5 }], 1000), 9000), false);
  assert.equal(H.keepSwerve(120, 30 / 3.6, H.headingTurn(bearings, 1000), 8000), false);
  const state = { last: 0 };
  assert.equal(H.noteSwerve(state, { t: 1000, dps: 120, speedMps: 8 }, bearings).kind, 'swerve');
  assert.equal(H.noteSwerve(state, { t: 5000, dps: 150, speedMps: 8 }, [{ t: 4000, hdg: 12, acc: 5 }, { t: 5000, hdg: 30, acc: 5 }]), null);
});

test('a bump while stopped or during a mount snap is not a road bump', () => {
  const state = { last: 0, holdUntil: 0, prev: null, pending: null };
  const level = { gx: 0, gy: 0, gz: 9.8 };
  assert.equal(H.noteBump(state, { t: 1000, ms2: 20, ...level, speedMps: 0.2 }, 12), null);
  H.noteBump(state, { t: 2500, ms2: 0, ...level, speedMps: 0.2 }, 12);
  assert.equal(state.pending, null);
  const riding = { gx: 0, gy: 0, gz: 9.8, speedMps: 4 };
  assert.equal(H.noteBump(state, { t: 3000, ms2: 20, ...riding }, 12), null);
  assert.ok(state.pending);
  assert.equal(H.noteBump(state, { t: 4000, ms2: 0, ...riding }, 12).kind, 'bump');
  const snap = { last: 0, holdUntil: 0, prev: { t: 5000, gx: 0, gy: 0, gz: 9.8 }, pending: { t: 5200, ms2: 40, g: 4, spd: 5, kind: 'bump' } };
  assert.equal(H.noteBump(snap, { t: 5600, ms2: 1, gx: 9.8, gy: 0, gz: 0, speedMps: 5 }, 12), null);
  assert.equal(snap.pending, null);
  assert.ok(snap.holdUntil > 5600);
});

test('a visit counts only after a walk, and a long wait is the pickup', () => {
  const ride = (t, lat, spd) => ({ t: t, trip: 1, lat: lat, lon: 126.9, acc: 5, spd: spd });
  const stop = (t0, sec, lat) => {
    const rows = [ride(t0 - 5000, 37.5, 6), ride(t0 - 2000, 37.5, 5)];
    for (let s = 0; s <= sec; s++) rows.push(ride(t0 + s * 1000, s > 8 && s < 20 ? lat : 37.5, s > 8 && s < 20 ? 1.2 : 0.1));
    rows.push(ride(t0 + (sec + 1) * 1000, 37.5008, 4));
    rows.push(ride(t0 + (sec + 2) * 1000, 37.5012, 4));
    rows.push(ride(t0 + (sec + 3) * 1000, 37.5016, 4));
    return rows;
  };
  const walked = H.findVisits(stop(1_000_000, 70, 37.50025), []);
  assert.equal(walked.length, 1);
  assert.equal(walked[0].kind, 'delivery');
  assert.ok(walked[0].walk >= 12);
  const waited = H.findVisits(stop(2_000_000, 300, 37.50025), []);
  assert.equal(waited[0].kind, 'pickup');
  const sat = [];
  sat.push(ride(3_000_000, 37.5, 6));
  for (let s = 0; s <= 200; s++) sat.push(ride(3_010_000 + s * 1000, 37.5, 0));
  sat.push(ride(3_220_000, 37.5008, 4), ride(3_221_000, 37.5012, 4), ride(3_222_000, 37.5016, 4));
  assert.equal(H.findVisits(sat, []).length, 0);
  assert.equal(H.deliveryCount(walked.concat(waited)), 1);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(app, /deliveryCount\(findVisits\(pts, gaps\)\)/); // 건수는 정산에 등록한 값만 쓴다
  assert.match(app, /d\.cnt \? d\.cnt \+ '건' : '–', '배달'/);
});

test('clip match uses filename time in Korea and the phone-to-camera skew', () => {
  const start = H.seoulMs(2026, 12, 8, 12, 0, 0);
  const files = [
    { name: 'REC_261208-120000F.TS', folder: 'Normal' },
    { name: 'REC_261208-120000R.TS', folder: 'Normal' },
    { name: 'REC_261208-120100F.TS', folder: 'Normal' },
    { name: 'GSR_261208-120000F.TS', folder: 'GSR' },
    { name: 'note.txt', folder: 'Normal' }
  ];
  const names = rows => Array.from(rows, c => c.folder + '/' + c.name).sort();
  const at = [{ t: start }];
  assert.deepEqual(names(H.clipsForEvents(files, at, 0)), ['GSR/GSR_261208-120000F.TS', 'Normal/REC_261208-120000F.TS', 'Normal/REC_261208-120000R.TS']);

  assert.deepEqual(Array.from(H.clipsForEvents(files, [{ t: start + 60000 }], 0), c => c.name), ['REC_261208-120100F.TS']);

  assert.deepEqual(Array.from(H.clipsForEvents(files, [{ t: start - 60000 }], 60000), c => c.name).sort(), ['GSR_261208-120000F.TS', 'REC_261208-120000F.TS', 'REC_261208-120000R.TS']);
  assert.equal(H.clipsForEvents(files, [{ t: start + 30000 }], -120000).length, 0);

  const raw = '<LIST><time>2026-12-08 12:00:30</time></LIST>';
  const clock = H.cameraClock(raw, files);
  assert.equal(clock.camera, start + 30000);
  assert.equal(clock.source, '목록의 시각');
  const fromName = H.cameraClock('no clock', [{ name: 'REC_261208-120100F.TS', folder: 'Normal' }]);
  assert.equal(fromName.camera, start + 60000);
  assert.match(fromName.source, /REC_261208-120100F\.TS/);
});

test('storage names and the signing key stay put', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const keys = [...app.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*'([^']*)'/g)].map(m => m[1]);
  const pin = ['dFee', 'dIns', 'doorBook', 'doorFill1', 'doorMap', 'doorOff', 'doorVoice', 'dTax', 'gInc', 'gKm', 'gMon', 'gStep', 'gVoice', 'gWeek', 'golmokDong', 'hexOn', 'interT', 'openTrip', 'plat', 'rawOn', 'sens2', 'stlP', 'tipDone', 'uiMode', 'wxDay', 'wxLoc', 'wxLog'];
  for (const key of keys) assert.ok(pin.includes(key), key);
  for (const key of pin) assert.ok(app.includes("'" + key + "'"), key);
  assert.match(app, /indexedDB\.open\('golmok', 1\)/);
  assert.equal([...app.matchAll(/indexedDB\.open\(/g)].length, 1);
  assert.match(app, /const STORES = \{ trips: 'id', points: 'id', bumps: 'id', stops: 'id', income: 'id', gaps: 'id', raw: 'id' \}/);
  assert.match(app, /createIndex\('t', 't'\)/);

  const keystore = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/golmok-pilot.keystore']);
  const crypto = require('node:crypto');
  assert.equal(crypto.createHash('sha256').update(keystore).digest('hex'), 'e49a058f03353fcd6f4ea72c4a333f89875b41d5af2c8db31580ea305789716e');
  const gradle = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/build.gradle'], { encoding: 'utf8' });
  assert.match(gradle, /storeFile file\('golmok-pilot\.keystore'\)/);
  assert.match(gradle, /keyAlias 'golmok'/);
  assert.equal(gradle.split('signingConfig signingConfigs.pilot').length - 1, 2);

  const watch = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/java/kr/golmok/rider/HazardWatch.java'], { encoding: 'utf8' });
  assert.match(watch, /SWERVE_DPS = 80/);
  assert.match(watch, /SWERVE_MIN_KMH = 15/);
  assert.match(watch, /SWERVE_HEADING_DEG = 10/);
  assert.match(watch, /SWERVE_COOLDOWN_MS = 8000/);
  const rec = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/java/kr/golmok/rider/RecService.java'], { encoding: 'utf8' });
  assert.match(rec, /BUMP_MIN_KMH = 8/);
  assert.match(rec, /HANDLE_DEG = 35/);
  assert.match(rec, /BUMP_CONFIRM_MS = 1000/);
  const box = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/java/kr/golmok/rider/Blackbox.java'], { encoding: 'utf8' });
  assert.match(box, /192\.72\.1\.1/);
  assert.match(box, /MotoDV_/);
  assert.match(box, /RecService\.running/);
  assert.match(box, /action=dir&property=Normal&format=all&count=\.\.&from=\.\./);

  const manifest = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/AndroidManifest.xml'], { encoding: 'utf8' });
  assert.equal(manifest.includes('usesCleartextTraffic'), false);
  assert.match(manifest, /android:networkSecurityConfig="@xml\/network_security_config"/);
  const nsc = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/res/xml/network_security_config.xml'], { encoding: 'utf8' });
  assert.match(nsc, /<base-config cleartextTrafficPermitted="false">/);
  assert.match(nsc, /<domain includeSubdomains="false">192\.72\.1\.1<\/domain>/);
  assert.equal((nsc.match(/cleartextTrafficPermitted="true"/g) || []).length, 1);
  const hosts = [...nsc.matchAll(/<domain[^>]*>([^<]+)<\/domain>/g)].map(m => m[1]);
  assert.deepEqual(hosts, ['192.72.1.1']);
});

test('daily prompt counts an overnight trip that was already asked', () => {
  const day = '2026-12-08';
  const overnight = { id: 3, t: Date.UTC(2026, 11, 7, 14, 0, 0), bbAsked: day };
  const later = { id: 4, t: Date.UTC(2026, 11, 7, 16, 30, 0) };
  assert.equal(H.askedOnDay([overnight, later], day), true);
  assert.equal(H.askedOnDay([later], day), false);
  assert.equal(H.askedOnDay([{ id: 5, t: Date.UTC(2026, 11, 8, 0, 10, 0), bbAsked: '2026-12-07' }], day), false);

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const fn = app.slice(app.indexOf('async function maybeOfferBlackbox'), app.indexOf('async function paintBbExtra'));
  assert.match(fn, /askedOnDay\(/);
  assert.match(fn, /range\('trips'\)/);
  assert.doesNotMatch(fn, /dayRange\('trips'/);
});

test('distance-over-time speed is not stored as a hard brake', () => {
  const prev = { t: 1_000, spd: 10, acc: 5, lat: 37.5, lon: 126.9, gps: true };
  const tracked = H.trackSpeed(null, 0);
  assert.equal(tracked.gps, false);
  assert.equal(tracked.spd, 0);
  assert.equal(H.brakeFromFixes(prev, { t: 2_000, spd: tracked.spd, acc: 5, lat: 37.5, lon: 126.9, gps: tracked.gps }), null);
  assert.equal(H.brakeFromFixes(prev, { t: 2_000, spd: 3.9, acc: 5, lat: 37.5, lon: 126.9, gps: true }).kind, 'brake');
  assert.equal(H.trackSpeed(10, 0).gps, true);
  assert.equal(H.trackSpeed(10, 0).spd, 10);

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const note = app.slice(app.indexOf('function noteFix'), app.indexOf('function seoulClock'));
  assert.match(note, /gps === false/);
  const pos = app.slice(app.indexOf('function onPos'), app.indexOf('function onPosErr'));
  assert.match(pos, /trackSpeed\(/);
  assert.match(pos, /gps: false/);

  const rec = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/src/main/java/kr/golmok/rider/RecService.java'], { encoding: 'utf8' });
  assert.match(rec, /if \(!fromGps && spd >= 0\) b\.append\(",\\"gps\\":false"\)/);
  assert.match(rec, /sens = 12f/);
  assert.match(rec, /getFloatExtra\("sens", 12f\)/);
});

test('startup close of an open trip offers the clip prompt once', () => {
  assert.equal(H.shouldOfferClips(true, false, 2, false), true);
  assert.equal(H.shouldOfferClips(true, false, 2, true), false);
  assert.equal(H.shouldOfferClips(true, false, 0, false), false);
  assert.equal(H.shouldOfferClips(true, true, 2, false), false);
  const end = Date.UTC(2026, 11, 8, 1, 0, 0);
  assert.equal(H.closeOfferAt(end, [end - 60000]), end - 60000);
  assert.equal(H.closeOfferAt(end, []), end);

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const boot = app.slice(app.indexOf('갑자기 닫혀서 끝나지 않은 기록 정리'));
  assert.match(boot, /maybeOfferBlackbox\(/);
  assert.match(boot, /closeOfferDays\(/);
  const retry = app.slice(app.indexOf('async function paintBbExtra'), app.indexOf('async function nudgeSkew'));
  assert.match(retry, /failedRetryDays\(/);
  assert.doesNotMatch(retry, /dayRange\('trips'/);
  assert.doesNotMatch(retry, /maybeOfferBlackbox\(/);
});

test('recovery prompt names the hazard day and a no marks only that day', () => {
  assert.equal(H.offerLine('2026-12-07', 2, '2026-12-08'), '12월 7일 위험 순간 2개 블랙박스에서 가져올까요?');
  assert.equal(H.offerLine('2026-12-08', 3, '2026-12-08').indexOf('오늘'), 0);
  assert.equal(H.offerLine('2026-12-07', 2, '2026-12-08').indexOf('오늘'), -1);

  const afterNo = H.markAsked(null, '2026-12-07');
  assert.equal(H.askedOnDay([{ bbAsked: afterNo }], '2026-12-07'), true);
  assert.equal(H.askedOnDay([{ bbAsked: afterNo }], '2026-12-08'), false);
  const both = H.markAsked(afterNo, '2026-12-08');
  assert.equal(H.askedOnDay([{ bbAsked: both }], '2026-12-07'), true);
  assert.equal(H.askedOnDay([{ bbAsked: both }], '2026-12-08'), true);

  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const fn = app.slice(app.indexOf('async function maybeOfferBlackbox'), app.indexOf('async function paintBbExtra'));
  assert.match(fn, /offerLine\(/);
  assert.doesNotMatch(fn, /'오늘 위험 순간 '/);
});

test('overnight recovery offers every hazard day once', () => {
  const dayOf = t => (t < 1_000_000 ? '2026-12-07' : '2026-12-08');
  assert.deepEqual(Array.from(H.closeOfferDays([100, 2_000_000, 200, 2_000_100], dayOf)), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(Array.from(H.closeOfferDays([], dayOf)), []);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const boot = app.slice(app.indexOf('갑자기 닫혀서 끝나지 않은 기록 정리'));
  assert.match(boot, /closeOfferDays\(/);
  assert.match(boot, /for \(const day of offerDays\)/);
});

test('failed download on an overnight trip still shows retry for that day', () => {
  const overnight = { id: 9, t: Date.UTC(2026, 11, 7, 15, 0, 0), bbFail: true, bbDone: false, bbAsked: '2026-12-07' };
  assert.deepEqual(Array.from(H.failedRetryDays([overnight])), ['2026-12-07']);
  assert.deepEqual(Array.from(H.failedRetryDays([{ id: 9, t: overnight.t, bbFail: true, bbDone: true, bbAsked: '2026-12-07' }])), []);
  assert.deepEqual(Array.from(H.failedRetryDays([{ id: 1, t: Date.UTC(2026, 11, 8, 1, 0, 0), bbFail: false, bbDone: false }])), []);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const click = app.slice(app.indexOf("if ($('#bbRetry'))"), app.indexOf("if ($('#bbFast'))"));
  assert.match(click, /failedRetryDays\(/);
  assert.match(click, /dayRange\('bumps', day\)/);
  assert.doesNotMatch(click, /dayRange\('bumps', today\(\)\)/);
});

test('2026-12-09 ride replay', () => {
  const zip = '/cursor/stores/self/uploads/1b652308e415e6d11e1dd5bed3a50045e03943b6ae288a139607482b3bca4910.zip';
  const rawPath = '/cursor/stores/self/uploads/bc47ac9cb9e08c5f1be667a15b25d226ca5327670e47ba9984b401c224dfe364.csv';
  if (!fs.existsSync(zip) || !fs.existsSync(rawPath)) return;
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync('/tmp/golmok-ride-');
  execFileSync('unzip', ['-qo', zip, 'points.csv', 'bumps.csv', '-d', dir]);
  const rows = file => {
    const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\n/).filter(Boolean);
    const head = lines[0].split(',').map(h => h.replace(/^\uFEFF/, ''));
    return lines.slice(1).map(line => {
      const cols = line.split(',');
      const o = {};
      head.forEach((h, i) => { o[h] = cols[i] || ''; });
      return o;
    });
  };
  const pts = rows(path.join(dir, 'points.csv')).map(r => ({
    t: Date.parse(r.time), trip: Number(r.trip), lat: +r.lat, lon: +r.lon,
    acc: r.acc === '' ? null : +r.acc, spd: r.spd === '' ? null : +r.spd, hdg: r.hdg === '' ? null : +r.hdg
  }));
  const visits = H.findVisits(pts, []);
  assert.equal(visits.length, 17);
  assert.equal(visits.filter(v => v.kind === 'pickup').length, 2);
  assert.equal(H.deliveryCount(visits), 15);
  assert.equal(visits.filter(v => v.walk < 12).length, 0);
  const sw = rows(path.join(dir, 'bumps.csv')).filter(b => b.kind === 'swerve');
  assert.equal(sw.length, 1173);
  const speedAt = t => {
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].t < t) lo = m + 1; else hi = m; }
    let best = null, bd = 1e18;
    for (let i = Math.max(0, lo - 6); i < Math.min(pts.length, lo + 7); i++) {
      const p = pts[i];
      if (p.spd == null || (p.acc != null && p.acc > 35)) continue;
      const d = Math.abs(p.t - t);
      if (d < bd) { bd = d; best = p.spd; }
    }
    return best != null && bd <= 2500 ? best : null;
  };
  const swState = { last: 0 };
  let swerve = 0;
  for (const e of sw) if (H.noteSwerve(swState, { t: Date.parse(e.time), dps: +e.dps, speedMps: speedAt(Date.parse(e.time)) }, pts)) swerve++;
  assert.equal(swerve, 6);
  const bumpState = { last: 0, holdUntil: 0, prev: null, pending: null };
  let bumps = 0, lastT = 0;
  const text = fs.readFileSync(rawPath, 'utf8');
  const lines = text.split(/\n/);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const c = lines[i].split(',');
    const t = +c[0];
    lastT = t;
    const hit = H.noteBump(bumpState, { t: t, ms2: Math.hypot(+c[2], +c[3], +c[4]), gx: +c[5], gy: +c[6], gz: +c[7], speedMps: speedAt(t) }, 12);
    if (hit) bumps++;
  }
  if (H.noteBump(bumpState, { t: lastT + 2000, ms2: 0, gx: 0, gy: 0, gz: 9.8, speedMps: 0 }, 12)) bumps++;
  assert.equal(bumps, 45);
  const recordedBumps = rows(path.join(dir, 'bumps.csv')).filter(b => b.kind === 'bump').length;
  assert.equal(recordedBumps, 209);
});
