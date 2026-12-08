/* Fixed stand-in for the 2026-12-06 ride. That zip is not in this repo.
   Drop a real export at test/fixtures/ride.zip or set GOLMOK_RIDE_ZIP and the
   structural zip test in golden.test.js will run it. Golden snapshots stay on
   this function so CI does not move when a zip is added.
   Clock: 2026-12-06 12:00 KST. One trip past a hard brake, a short creep,
   a 10s light, then a delivery stop with a walk to the door. */
const L = require('../logic.js');

const T0 = Date.parse('2026-12-06T03:00:00.000Z');
const lat0 = 37.5563;
const lon0 = 126.9235;
const mlat = 1 / 111320;
const mlon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));

function pt(sec, spd, acc, northM, eastM) {
  return {
    t: T0 + Math.round(sec * 1000), trip: 1,
    lat: +(lat0 + northM * mlat).toFixed(7),
    lon: +(lon0 + eastM * mlon).toFixed(7),
    acc, alt: 18.2, spd, hdg: 90,
    vib: 0.4, vmax: 1.1, gx: 0.1, gy: 0.2, gz: 9.7, ns: 20
  };
}

function buildPoints() {
  const pts = [];
  let east = 0;
  let sec = 0;
  const push = (spd, acc, north) => {
    pts.push(pt(sec, spd, acc, north, east));
    east += Math.max(spd, 0);
    sec += 1;
  };
  for (let i = 0; i < 9; i++) push(12, 5, 0); // 0..8 s, 12 m/s
  push(5, 5, 0); // 9 s hard brake 12 → 5
  for (let i = 0; i < 5; i++) push(8, 5, 0); // 10..14
  push(12, 5, 0); // 15
  push(4, 5, 0); // 16 hard brake 12 → 4
  for (let i = 0; i < 3; i++) push(8, 5, 0); // 17..19
  // 4 s creep. Under 8 s, so it is not a halt and not a visit.
  for (let i = 0; i < 5; i++) push(0.2, 5, 0); // 20..24
  for (let i = 0; i < 8; i++) push(8, 5, 0); // 25..32
  // Ease into the light. Each step loses under 3 m/s, so this is not a hard brake.
  for (const spd of [6.2, 4.6, 3.2, 2.0, 1.0, 0.6]) push(spd, 5, 0);
  const lightAt = sec;
  for (let i = 0; i < 11; i++) push(0, 6, 0); // 10 s from first to last sample
  for (let i = 0; i < 10; i++) push(8, 5, 0);
  for (const spd of [6.2, 4.6, 3.2, 2.0, 1.0, 0.6]) push(spd, 5, 0);
  const parkAt = sec;
  const parkEast = east;
  // First 5 s are the parking fix (good GPS). Then a walk north.
  for (let i = 0; i < 5; i++) push(0.3, 8, 0);
  for (let i = 0; i <= 64; i++) {
    const north = (i / 64) * 22;
    const acc = i === 54 ? 12 : 30; // door sample stays accurate enough to count
    push(0.4, acc, north);
  }
  // Three riding samples, then far enough that the stop counts as over.
  const leave = sec;
  for (let i = 0; i < 3; i++) push(5, 8, 22);
  for (let i = 0; i < 16; i++) push(8, 6, 22);
  return { pts, lightAt, parkAt, parkEast, leave, lastSec: sec - 1 };
}

function motionSamples(park) {
  const fix = { lat: lat0, lon: lon0, acc: 6, spd: 12 };
  return [
    { t: T0 + 1000, x: 0, y: 0, z: 11.9, recording: true, fix },
    { t: T0 + 1100, x: 0, y: 0, z: 12, recording: true, fix },
    { t: T0 + 1200, x: 0, y: 0, z: 12.01, recording: true, fix },
    { t: T0 + 2600, x: 0, y: 0, z: 20, recording: true, fix },
    { t: T0 + 2700, x: 0, y: 0, z: 20, recording: true, fix },
    { t: T0 + 2701, x: 0, y: 0, z: 20, recording: true, fix },
    { t: T0 + 8000, x: 8, y: 8, z: 8, recording: false, fix },
    { t: T0 + 10000, x: 8, y: 8, z: 8, recording: true, fix: { ...fix, lat: park.lat, lon: park.lon } }
  ];
}

function foldBumps(samples) {
  let last = 0;
  const hits = [];
  for (const s of samples) {
    const m = L.motionMagnitude(s);
    if (L.isBump(m, L.DEFAULT_BUMP_MS2, s.t, last, s.recording)) {
      last = s.t;
      hits.push(L.bumpRecord(m, s.t, 1, s.fix || null));
    }
  }
  return hits;
}

function syntheticRide() {
  const built = buildPoints();
  const park = built.pts.find(p => p.t === T0 + built.parkAt * 1000);
  const motion = motionSamples(park);
  const bumps = foldBumps(motion);
  let dist = 0;
  for (let i = 1; i < built.pts.length; i++) {
    const a = built.pts[i - 1], b = built.pts[i];
    if (b.acc > 35) continue;
    const d = L.hav(a, b);
    if (d < 500) dist += d;
  }
  const end = built.pts[built.pts.length - 1].t;
  const gaps = [{ t: T0 + (built.parkAt + 20) * 1000, to: T0 + (built.parkAt + 35) * 1000, trip: 1, min: 0.3 }];
  return {
    t0: T0,
    now: Date.parse('2026-12-06T12:30:00+09:00'),
    lightAt: built.lightAt,
    parkAt: built.parkAt,
    trips: [{ id: 1, t: T0, end, dist: Math.round(dist), src: 'app' }],
    points: built.pts,
    bumps,
    motion,
    gaps,
    stops: [{
      id: 4,
      t: T0 + built.parkAt * 1000,
      trip: 1,
      lat: park.lat,
      lon: park.lon,
      acc: 8,
      tags: ['출입구', '주차 위치'],
      memo: '쪽문, 오토바이 금지',
      photo: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
    }],
    income: [{ id: 2, t: T0 + 3600e3, day: '2026-12-06', kind: 'inc', plat: '배민', cnt: 1, amt: 4500, promo: 500, memo: '' }],
    raw: [{
      t: T0 + 2000, end: T0 + 2100, trip: 1,
      x: [0.12, -0.34], y: [0.5, 0.22], z: [1.2, 0.8],
      gx: [0.1, null], gy: [9.7, 9.71], gz: [0.2, 0.19]
    }]
  };
}

module.exports = { syntheticRide, foldBumps, T0, lat0, lon0 };
