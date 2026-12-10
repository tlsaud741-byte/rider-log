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
