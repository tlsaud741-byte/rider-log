/* Records written by the previous app still load.
   Object stores have been golmok version 1 since the first upload (c34b4d3):
   trips, points, bumps, stops, income, gaps, raw, each keyed by id with index t.
   Later rows gained optional trips.src (android) and export reads trips.file
   and income.promo. This test writes the older shape with the old open() and
   reads it with the current openDatabase/readRange. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const indexedDB = require('fake-indexeddb/lib/fakeIndexedDB');
const IDBKeyRange = require('fake-indexeddb/lib/FDBKeyRange');
const L = require('../logic.js');
const { syntheticRide } = require('./synthetic-ride');

globalThis.indexedDB = indexedDB;
globalThis.IDBKeyRange = IDBKeyRange;

function drop() {
  return new Promise((res, rej) => {
    const req = indexedDB.deleteDatabase('golmok');
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
    req.onblocked = () => res();
  });
}

/** Same upgrade the first app ran. Kept here so a future version bump has to migrate on purpose. */
function openPrevious() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('golmok', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      const stores = { trips: 'id', points: 'id', bumps: 'id', stops: 'id', income: 'id', gaps: 'id', raw: 'id' };
      for (const [n, k] of Object.entries(stores)) {
        const s = d.createObjectStore(n, { keyPath: k, autoIncrement: true });
        s.createIndex('t', 't');
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function putAll(db, store, rows) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    for (const row of rows) s.put(row);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

test('previous v1 rows load in the current database code', async () => {
  await drop();
  const ride = syntheticRide();
  const oldPoints = ride.points.map(p => {
    const o = { ...p };
    delete o.vib; delete o.vmax; delete o.gx; delete o.gy; delete o.gz; delete o.ns;
    return o;
  });
  const oldTrip = { t: ride.trips[0].t, end: ride.trips[0].end, dist: ride.trips[0].dist };
  const oldIncome = { t: ride.income[0].t, day: '2026-12-06', kind: 'inc', plat: '배민', cnt: 1, amt: 4500, memo: '' };
  const oldStop = {
    t: ride.stops[0].t, trip: 1, lat: ride.stops[0].lat, lon: ride.stops[0].lon,
    acc: 8, tags: ['출입구'], memo: '옛 메모'
  };
  const oldBump = { t: ride.bumps[0].t, trip: 1, g: ride.bumps[0].g, lat: ride.bumps[0].lat, lon: ride.bumps[0].lon, acc: 6, spd: 12 };
  const oldGap = { ...ride.gaps[0] };
  const oldRaw = { ...ride.raw[0] };

  const previous = await openPrevious();
  await putAll(previous, 'trips', [oldTrip]);
  await putAll(previous, 'points', oldPoints);
  await putAll(previous, 'income', [oldIncome]);
  await putAll(previous, 'stops', [oldStop]);
  await putAll(previous, 'bumps', [oldBump]);
  await putAll(previous, 'gaps', [oldGap]);
  await putAll(previous, 'raw', [oldRaw]);
  previous.close();

  const db = await L.openDatabase(indexedDB);
  assert.deepEqual([...db.objectStoreNames].sort(), Object.keys(L.STORES).sort());
  const tx = db.transaction(Object.keys(L.STORES));
  for (const name of Object.keys(L.STORES)) {
    const store = tx.objectStore(name);
    assert.equal(store.keyPath, 'id');
    assert.equal(store.autoIncrement, true);
    assert.equal(store.indexNames.contains('t'), true);
  }

  const trips = await L.readRange(db, 'trips');
  const points = await L.readRange(db, 'points');
  const income = await L.readRange(db, 'income');
  const stops = await L.readRange(db, 'stops');
  const bumps = await L.readRange(db, 'bumps');
  const gaps = await L.readRange(db, 'gaps');
  const raw = await L.readRange(db, 'raw');
  assert.equal(points.length, oldPoints.length);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].src, undefined);
  assert.equal(trips[0].dist, oldTrip.dist);
  assert.equal(income[0].promo, undefined);
  assert.equal(income[0].amt, 4500);
  assert.deepEqual(stops[0].tags, ['출입구']);
  assert.equal(stops[0].photo, undefined);
  assert.equal(bumps[0].g, oldBump.g);
  assert.equal(gaps[0].min, oldGap.min);
  assert.deepEqual(raw[0].x, oldRaw.x);
  assert.equal(points[0].vib, undefined);
  assert.equal(points[0].spd, oldPoints[0].spd);

  const loadedAnalysis = L.analyze(points);
  const memoryAnalysis = L.analyze(oldPoints);
  assert.deepEqual(loadedAnalysis, memoryAnalysis);
  assert.deepEqual(L.findVisits(points, gaps), L.findVisits(oldPoints, gaps));
  assert.equal(loadedAnalysis.vmax, 43.2);
  assert.equal(L.findVisits(points, gaps).length, 1);

  const built = L.buildExport({
    trips, pts: points, bumps, stops, inc: income, gaps, raw, now: ride.now
  });
  const text = Object.fromEntries(built.files.map(f => [f.name, String(f.data)]));
  assert.match(text['trips.csv'], /,app,/);
  assert.match(text['income.csv'], /,4500,0,/);
  assert.match(text['points.csv'], /time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns/);
  assert.equal(built.files.some(f => f.name.startsWith('photos/')), false);
  db.close();
});
