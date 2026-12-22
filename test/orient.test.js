// 폰 방향 보정 시험(tools/orient.py): 폰이 기울어 있어도 위아래 충격은 '수직', 앞뒤 충격은 '수평'으로 나온다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const py = spawnSync('python3', ['--version']);
test('orient: 기울어진 폰에서도 위아래/앞뒤 충격을 가른다', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ori-'));
  const t0 = Date.parse('2026-12-10T10:00:00+09:00');
  // 폰이 30° 기울어 중력이 (0, 4.9, 8.5). 중력 방향 단위벡터 u, 위아래 충격은 u 방향, 앞뒤 충격은 x 축(u 와 직각)
  const u = [0, 0.5, 0.866];
  const raw = ['time_ms,trip,ax,ay,az,gx,gy,gz'];
  for (let i = 0; i < 1000; i++) {
    const t = t0 + i * 50;
    let a = [0, 0, 0];
    if (Math.abs(t - (t0 + 10000)) < 100) a = u.map(x => x * 20);        // 10초: 위아래 충격
    if (Math.abs(t - (t0 + 30000)) < 100) a = [20, 0, 0];                // 30초: 앞뒤 충격
    raw.push([t, 1, ...a, ...u.map(x => x * 9.8)].join(','));
  }
  const iso = ms => new Date(ms + 9 * 3600e3).toISOString().replace('Z', '+09:00');
  fs.writeFileSync(path.join(dir, 'sensor_raw.csv'), raw.join('\n'));
  fs.writeFileSync(path.join(dir, 'bumps.csv'), 'time,trip,kind\n' + [iso(t0 + 10000), iso(t0 + 30000)].map(t => t + ',1,bump').join('\n'));
  const r = spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'orient.py'), path.join(dir, 'sensor_raw.csv'), path.join(dir, 'bumps.csv'), path.join(dir, 'o.csv')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = fs.readFileSync(path.join(dir, 'o.csv'), 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map(l => l.split(','));
  assert.ok(+rows[0][4] > 0.9, '위아래 충격은 수직 비율이 높아야 해요: ' + rows[0]);
  assert.ok(+rows[1][4] < 0.1, '앞뒤 충격은 수직 비율이 낮아야 해요: ' + rows[1]);
});

test('orient: 강제 종료로 잘린 줄 뒤에 새 머리줄이 붙어도, 일시정지로 시간 차가 커도 시각이 맞다', { skip: py.status !== 0 }, () => {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ori2-')), 'sensor_raw_5.csv');
  const head = t => `# raw2 trip=5 t0=${t} unit=0.01 total=1\nd,x,y,z\n0,0,0,981\n10,0,0,981\n`;
  fs.writeFileSync(p, head(1797759197000) + '10,0,0,9' + head(1797759300000) + '600000,981,0,0\n10,981,0,0\n');
  const code = 'import sys, json, importlib.util as u; s = u.spec_from_file_location("o", sys.argv[1]); m = u.module_from_spec(s); s.loader.exec_module(m); print(json.dumps(m.read_raw(sys.argv[2])))';
  const r = spawnSync('python3', ['-I', '-c', code, path.join(__dirname, '..', 'tools', 'orient.py'), p], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = JSON.parse(r.stdout);
  assert.deepEqual(rows.map(x => x[0]), [1797759197000, 1797759197010, 1797759300000, 1797759300010, 1797759900010, 1797759900020]);
  for (const x of rows) for (const v of x[2]) assert.ok(Math.abs(v) < 0.1, '가짜 충격이 생겼어요: ' + x);
});
