/* Golden checks for recording math.
   The 2026-12-06 ride zip is not in the repo. test/synthetic-ride.js is the
   stand-in. To run the same shape checks on a real export:
     GOLMOK_RIDE_ZIP=/path/to/golmok.zip npm test
   or commit the zip at test/fixtures/ride.zip.
   Snapshots stay on the synthetic ride so adding a zip does not move them.
   Times use Asia/Seoul (npm test sets TZ). */
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const JSZip = require('jszip');
const L = require('../logic.js');
const { syntheticRide, foldBumps } = require('./synthetic-ride');

const CSV_HEADERS = {
  'points.csv': 'time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns',
  'bumps.csv': 'time,trip,lat,lon,acc,spd,g',
  'gaps.csv': 'from,to,trip,min',
  'halts.csv': 'from,to,trip,sec,lat,lon',
  'visits.csv': 'from,to,trip,sec,plat,plon,elat,elon,walk,sure,why',
  'decels.csv': 'time,trip,lat,lon,from,to,rate',
  'sensor_raw.csv': 'time_ms,trip,ax,ay,az,gx,gy,gz',
  'trips.csv': 'id,start,end,dist,src,file',
  'income.csv': 'day,kind,plat,cnt,amt,promo,memo',
  'stops.csv': 'id,time,trip,lat,lon,acc,tags,memo,photo_file'
};

function header(text) {
  return String(text).replace(/^\uFEFF/, '').split('\n')[0];
}

function byName(files) {
  const m = new Map();
  for (const f of files) m.set(f.name, f.data);
  return m;
}

// lastBump / lastDec start at 0 in the app, and a real clock is far past that.
const T = 1700000000000;
function pt(t, spd, acc, trip = 1) {
  return { t: T + t, trip, lat: 37.5, lon: 127, acc, spd };
}

test('bump threshold is 12 m/s², strict, with 1.5 s gap', () => {
  assert.equal(L.DEFAULT_BUMP_MS2, 12);
  assert.equal(L.motionMagnitude({ x: 0, y: 0, z: 12 }), 12);
  assert.equal(L.motionMagnitude({ x: 0, y: 0, z: 12.01 }), 12.01);
  const sens = L.DEFAULT_BUMP_MS2;
  assert.equal(L.isBump(12, sens, 5000, 0, true), false);
  assert.equal(L.isBump(12.01, sens, 5000, 0, true), true);
  assert.equal(L.isBump(20, sens, 5000, 0, false), false);
  assert.equal(L.isBump(20, sens, 1500, 0, true), false);
  assert.equal(L.isBump(20, sens, 1501, 0, true), true);
  assert.equal(L.bumpRecord(12.01, 1200, 1, { lat: 1, lon: 2, acc: 3, spd: 4 }).g, 1.22);
  assert.equal(L.bumpRecord(20, 2701, 1, null).g, 2.04);
  assert.equal(L.bumpRecord(Math.sqrt(192), 10000, 1, null).g, 1.41);

  const samples = [
    { t: 10000, x: 0, y: 0, z: 11.9, recording: true },
    { t: 10100, x: 0, y: 0, z: 12, recording: true },
    { t: 10200, x: 0, y: 0, z: 12.01, recording: true, fix: { lat: 37, lon: 127, acc: 5, spd: 8 } },
    { t: 11600, x: 0, y: 0, z: 30, recording: true },
    { t: 11700, x: 0, y: 0, z: 30, recording: true },
    { t: 11701, x: 0, y: 0, z: 30, recording: true },
    { t: 20000, x: 9, y: 9, z: 9, recording: false }
  ];
  const hits = foldBumps(samples);
  assert.deepEqual(hits.map(h => h.t), [10200, 11701]);
  assert.equal(hits[0].g, 1.22);
  assert.equal(hits[0].lat, 37);
  assert.equal(hits[1].g, 3.06);
  assert.equal(hits[1].lat, null);
  assert.equal(L.BUMP_COOLDOWN_MS, 1500);
});

test('distance counts only past the accuracy floor and under 45 m/s', () => {
  const floor = acc => Math.max(3, acc * 0.5);
  assert.equal(L.countsTowardDistance(floor(10), 1, 10), false);
  assert.equal(L.countsTowardDistance(floor(10) + 0.01, 1, 10), true);
  assert.equal(L.countsTowardDistance(floor(4) + 0.01, 1, 4), true);
  assert.equal(L.countsTowardDistance(90, 2, 10), false);
  assert.equal(L.countsTowardDistance(44.99, 1, 10), true);
  assert.equal(L.countsTowardDistance(45, 1, 10), false);
  assert.equal(L.countsTowardDistance(100, 0, 8), false);
});

test('halts need 8 s under 0.5 m/s, and a gap or trip change splits them', () => {
  const slow = (t, trip = 1) => pt(t, 0, 5, trip);
  assert.equal(L.analyze([slow(0), slow(7999)]).halts.length, 0);
  const held = L.analyze([slow(0), slow(8000)]);
  assert.equal(held.halts.length, 1);
  assert.equal(held.halts[0].sec, 8);
  assert.equal(L.analyze([slow(0), slow(20000)]).halts.length, 1);
  assert.equal(L.analyze([slow(0), slow(20001)]).halts.length, 0);
  assert.equal(L.analyze([slow(0, 1), slow(10000, 2)]).halts.length, 0);
  assert.equal(L.analyze([pt(0, 0.5, 5), pt(10000, 0.5, 5)]).halts.length, 0);
  assert.equal(L.analyze([pt(0, 0.49, 5), pt(8000, 0.49, 5)]).halts.length, 1);
});

test('hard brake is 4.2 m/s down by 3 m/s² inside 3 s, then quiet for 5 s', () => {
  const pair = (spd0, spd1, dt) => L.analyze([pt(0, spd0, 5), pt(dt, spd1, 5)]).decels;
  assert.equal(pair(10, 7, 1000).length, 1);
  assert.equal(pair(10, 7, 1000)[0].rate, 3);
  assert.equal(pair(10, 7, 1000)[0].from, 36);
  assert.equal(pair(10, 7, 1000)[0].to, 25.2);
  assert.equal(pair(4.2, 1.2, 1000).length, 1);
  assert.equal(pair(4.19, 1, 1000).length, 0);
  assert.equal(pair(10, 7.1, 1000).length, 0);
  assert.equal(pair(10, 4, 700).length, 0);
  assert.equal(pair(10, 0, 3001).length, 0);
  assert.equal(pair(10, 0, 3000).length, 1);

  const quiet = L.analyze([
    pt(0, 10, 5), pt(1000, 5, 5),
    pt(5000, 10, 5), pt(6000, 4, 5)
  ]).decels;
  assert.equal(quiet.length, 1);
  const again = L.analyze([
    pt(0, 10, 5), pt(1000, 5, 5),
    pt(5000, 10, 5), pt(6001, 4, 5)
  ]).decels;
  assert.deepEqual(again.map(d => d.t), [T + 1000, T + 6001]);
});

test('top speed ignores spikes at 42 m/s or accuracy over 30 m', () => {
  const a = L.analyze([
    pt(0, 10, 10),
    pt(1000, 50, 10),
    pt(2000, 30, 31),
    pt(3000, 41.9, 30),
    pt(4000, null, 5)
  ]);
  assert.equal(a.vmax, 150.8);
  // 급감속은 150km/h 상한과 정확도를 보지 않는다. 50m/s 튐 다음 점은 급감속으로 남는다.
  assert.deepEqual(a.decels.map(d => ({ from: d.from, to: d.to, rate: d.rate })), [{ from: 180, to: 108, rate: 20 }]);
});

function delivery({ seconds, walkM, badGps }) {
  const lat0 = 37.5;
  const lon0 = 127;
  const mlat = 1 / 111320;
  const mlon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
  const pts = [{ t: 0, trip: 1, lat: lat0, lon: lon0, acc: 5, spd: 8 }];
  for (let s = 1; s <= seconds; s++) {
    const north = walkM * (s / seconds);
    const door = s === seconds - 2;
    const acc = s <= 5 ? 8 : (door ? 10 : (badGps ? 40 : 8));
    pts.push({
      t: s * 1000, trip: 1,
      lat: +(lat0 + north * mlat).toFixed(7), lon: lon0,
      acc, spd: 0.2
    });
  }
  const endLat = pts[pts.length - 1].lat;
  for (let k = 1; k <= 16; k++) {
    const spd = k <= 3 ? 5 : 8;
    pts.push({
      t: (seconds + k) * 1000, trip: 1, lat: endLat,
      lon: +(lon0 + k * 8 * mlon).toFixed(7),
      acc: 8, spd
    });
  }
  return pts;
}

test('a short stop is not a delivery visit; a minute on foot with a door is', () => {
  assert.equal(L.findVisits(delivery({ seconds: 40, walkM: 20, badGps: false })).length, 0);
  const one = L.findVisits(delivery({ seconds: 70, walkM: 20, badGps: false }));
  assert.equal(one.length, 1);
  assert.ok(one[0].sec >= 60);
  assert.ok(one[0].walk >= 12);
  assert.equal(one[0].sure, '보통');
  assert.match(one[0].why, /걸어서/);
  const both = L.findVisits(delivery({ seconds: 50, walkM: 20, badGps: true }));
  assert.equal(both.length, 1);
  assert.ok(both[0].sec >= 45 && both[0].sec < 60);
  assert.equal(both[0].sure, '높음');
  assert.match(both[0].why, /GPS 약해짐/);
});

test('synthetic ride snapshots: stops, braking, parking, entrance, zip shape', async (t) => {
  const ride = syntheticRide();
  const analysis = L.analyze(ride.points);
  const visits = L.findVisits(ride.points, ride.gaps);
  assert.equal(analysis.vmax, 43.2);
  assert.deepEqual(analysis.halts.map(h => h.sec), [10, 69]);
  assert.equal(analysis.decels.length, 2);
  assert.deepEqual(analysis.decels.map(d => d.from), [43.2, 43.2]);
  assert.ok(analysis.decels.every(d => d.rate >= 3));
  assert.equal(visits.length, 1);
  assert.equal(visits[0].sure, '높음');
  assert.ok(visits[0].walk >= 12);
  assert.ok(visits[0].sec >= 60);
  assert.match(visits[0].why, /걸어서/);
  assert.match(visits[0].why, /GPS 약해짐/);
  assert.match(visits[0].why, /앱이 잠시 꺼짐/);
  assert.notEqual(visits[0].elat, visits[0].plat);

  const built = L.buildExport({
    trips: ride.trips, pts: ride.points, bumps: ride.bumps, stops: ride.stops,
    inc: ride.income, gaps: ride.gaps, raw: ride.raw, now: ride.now
  });
  assert.deepEqual(built.analysis, analysis);
  assert.deepEqual(built.visits, visits);
  const names = built.files.map(f => f.name);
  assert.deepEqual(names, [
    'points.csv', 'bumps.csv', 'gaps.csv', 'halts.csv', 'visits.csv', 'decels.csv',
    'sensor_raw.csv', 'trips.csv', 'income.csv', 'stops.csv', 'photos/stop_4.jpg',
    'map.geojson', 'route.gpx', 'README.txt'
  ]);
  const files = byName(built.files);
  for (const [name, head] of Object.entries(CSV_HEADERS)) {
    assert.equal(header(files.get(name)), head, name);
    if (name === 'sensor_raw.csv') assert.equal(String(files.get(name)).charCodeAt(0) === 0xFEFF, false);
    else assert.equal(String(files.get(name)).charCodeAt(0), 0xFEFF, name);
  }
  assert.match(String(files.get('stops.csv')), /"쪽문, 오토바이 금지"/);
  assert.match(String(files.get('stops.csv')), /출입구\|주차 위치/);
  assert.match(String(files.get('trips.csv')), /,app,/);
  assert.match(String(files.get('README.txt')), /43\.2km\/h/);
  assert.match(String(files.get('README.txt')), /\+09:00/);
  assert.deepEqual(files.get('photos/stop_4.jpg'), ride.stops[0].photo);

  const gj = JSON.parse(files.get('map.geojson'));
  assert.equal(gj.type, 'FeatureCollection');
  assert.deepEqual(gj.features.map(f => f.properties.kind), [
    'route', 'halt', 'halt', 'parking_est', 'entrance_est', 'decel', 'decel',
    'bump', 'bump', 'bump', 'stop'
  ]);
  const gpx = String(files.get('route.gpx'));
  assert.match(gpx, /<gpx version="1.1" creator="golmok"/);
  assert.match(gpx, /<trk><name>trip 1<\/name>/);
  assert.match(gpx, /<trkpt lat="37\.5563"/);

  const noRaw = L.buildExport({
    trips: ride.trips, pts: ride.points, bumps: [], stops: [],
    inc: [], gaps: [], raw: [], now: ride.now
  });
  assert.equal(noRaw.files.some(f => f.name === 'sensor_raw.csv'), false);
  assert.equal(noRaw.files.some(f => f.name.endsWith('.jpg')), false);

  const z = new JSZip();
  for (const f of built.files) z.file(f.name, f.data);
  const zip = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const back = await JSZip.loadAsync(zip);
  const zipped = Object.keys(back.files).filter(n => !back.files[n].dir).sort();
  assert.deepEqual(zipped, [...names].sort());

  t.assert.snapshot(JSON.stringify({ bumps: ride.bumps, halts: analysis.halts, decels: analysis.decels, visits }, null, 2));
  t.assert.snapshot(JSON.stringify(Object.fromEntries([...files].filter(([n]) => n.endsWith('.csv')).map(([n, data]) => [n, header(data)])), null, 2));
  t.assert.snapshot(String(files.get('map.geojson')));
  t.assert.snapshot(String(files.get('route.gpx')));
  t.assert.snapshot(String(files.get('README.txt')));
  t.assert.snapshot(String(files.get('halts.csv')));
  t.assert.snapshot(String(files.get('visits.csv')));
  t.assert.snapshot(String(files.get('decels.csv')));
  t.assert.snapshot(String(files.get('bumps.csv')));
});

function rideZipPath() {
  if (process.env.GOLMOK_RIDE_ZIP) return process.env.GOLMOK_RIDE_ZIP;
  const committed = path.join(__dirname, 'fixtures', 'ride.zip');
  if (fs.existsSync(committed)) return committed;
  return '';
}

function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') { cur += '"'; i++; }
        else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  const head = rows[0] || [];
  return rows.slice(1).filter(r => r.some(cell => cell !== '')).map(r => {
    const o = {};
    head.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
}

test('a real ride zip can replace the synthetic fixture', { skip: rideZipPath() ? false : 'no 12/6 zip in the repo; synthetic-ride.js is the stand-in' }, async () => {
  const buf = fs.readFileSync(rideZipPath());
  const zip = await JSZip.loadAsync(buf);
  const names = Object.keys(zip.files).filter(n => !zip.files[n].dir);
  for (const required of ['points.csv', 'halts.csv', 'visits.csv', 'decels.csv', 'map.geojson', 'route.gpx']) {
    assert.ok(names.includes(required), required);
  }
  for (const [name, head] of Object.entries(CSV_HEADERS)) {
    const file = zip.file(name);
    if (!file) continue;
    assert.equal(header(await file.async('string')), head, name);
  }
  const points = parseCsv(await zip.file('points.csv').async('string')).map(p => ({
    t: Date.parse(p.time),
    trip: Number(p.trip),
    lat: Number(p.lat),
    lon: Number(p.lon),
    acc: p.acc === '' ? null : Number(p.acc),
    spd: p.spd === '' ? null : Number(p.spd)
  }));
  assert.ok(points.length > 0);
  const analysis = L.analyze(points);
  const visits = L.findVisits(points, []);
  assert.equal(typeof analysis.vmax, 'number');
  assert.ok(Array.isArray(analysis.halts));
  assert.ok(Array.isArray(analysis.decels));
  assert.ok(Array.isArray(visits));
  const geo = JSON.parse(await zip.file('map.geojson').async('string'));
  assert.equal(geo.type, 'FeatureCollection');
  const gpx = await zip.file('route.gpx').async('string');
  assert.match(gpx, /<gpx /);
});
