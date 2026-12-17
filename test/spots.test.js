// 확정 지점: 앱(hazard.js spotStats)과 가공 도구(tools/avprep.py)가 같은 지점·같은 숫자를 낸다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
require('../hazard.js');
const H = global.GolmokHazard;

const cosL = Math.cos(37.55 * Math.PI / 180), lonAt = x => 126.92 + x / (111320 * cosL);
function ride() {
  const pts = [], bumps = [], T = [{ b: [600, 900] }, { b: [600] }, { b: [600] }, { b: [] }];
  T.forEach((r, ti) => {
    const t0 = Date.parse('2026-12-10T10:00:00+09:00') + ti * 3600e3;
    for (let i = 0; i < 150; i++) pts.push({ t: t0 + i * 1000, trip: ti + 1, lat: 37.55, lon: +lonAt(i * 8).toFixed(7), acc: 5, spd: 8 });
    for (const x of r.b) bumps.push({ t: t0 + (x / 8) * 1000, trip: ti + 1, kind: 'bump', lat: 37.55, lon: +lonAt(x).toFixed(7), acc: 5, spd: 8, g: 2.5, ms2: 25 });
  });
  return { pts, bumps };
}

test('spotStats: 3번 이상 지나 절반 넘게 찍힌 곳만 confirmed, 많이 지났는데 드물게 찍힌 곳은 weak', () => {
  const { pts, bumps } = ride();
  const r = H.spotStats(pts, bumps, { dayOf: t => new Date(t + 9 * 3600e3).toISOString().slice(0, 10) });
  const conf = r.filter(x => x.status === 'confirmed');
  assert.equal(conf.length, 1);
  assert.equal(conf[0].passes, 4); assert.equal(conf[0].hits, 3);
  assert.equal(r.filter(x => x.status === 'weak').length, 1, '900m 곳은 4번 지났지만 1번만 찍혀 weak');
});

test('spotStats: GPS 오차가 큰 점·느린 점은 통과로 안 센다', () => {
  const { pts, bumps } = ride();
  const noisy = pts.map(p => ({ ...p, acc: 50 }));
  assert.ok(H.spotStats(noisy, bumps, {}).every(x => x.passes === 0 && x.status === 'unknown'));
  const slow = pts.map(p => ({ ...p, spd: 1 }));
  assert.ok(H.spotStats(slow, bumps, {}).every(x => x.passes === 0));
});

const py = spawnSync('python3', ['--version']);
test('spotStats 와 avprep 의 확정 지점이 같다', { skip: py.status !== 0 }, () => {
  const { pts, bumps } = ride();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-o-'));
  const iso = ms => new Date(ms + 9 * 3600e3).toISOString().replace('Z', '+09:00');
  fs.writeFileSync(path.join(dir, 'points.csv'), 'time,trip,lat,lon,acc,alt,spd,speed_kmh,hdg,vib,vmax,gx,gy,gz,ns\n' + pts.map(p => [iso(p.t), p.trip, p.lat, p.lon, p.acc, 30, p.spd, 28.8, 90, 1.2, 2, 0, 0, 9, 10].join(',')).join('\n'));
  fs.writeFileSync(path.join(dir, 'bumps.csv'), 'time,trip,kind,lat,lon,acc,spd,g,ms2,decel,dps,clips\n' + bumps.map(b => [iso(b.t), b.trip, 'bump', b.lat, b.lon, 5, b.spd, b.g, b.ms2, '', '', ''].join(',')).join('\n'));
  const r = spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'avprep.py'), out, dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = f => fs.readFileSync(path.join(out, 'shareable', f), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).filter(Boolean).map(l => l.split(','));
  const c = rows('confirmed_points.csv')[0], js = H.spotStats(pts, bumps, {}).find(x => x.status === 'confirmed');
  assert.equal(+c[2], js.passes); assert.equal(+c[3], js.hits);
  assert.ok(Math.abs(+c[0] - js.lat) < 1e-5 && Math.abs(+c[1] - js.lon) < 1e-5);
});
