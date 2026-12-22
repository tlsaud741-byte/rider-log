// 블랙박스의 긴 TS 파일(3분 200MB)에서 필요한 30초만 받기, 가져올 위험 순간 고르기, 시계 맞추기
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const J = 'android/app/src/main/java/kr/golmok/rider/';

test('TS 일부만 받기 (TsCut + BlackboxHttp.savePart)', { timeout: 120000 }, t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscut-'));
  const rels = ['TsCut', 'BlackboxHttp', 'BlackboxProto', 'AmbaTcp'].map(n => J + n + '.java');
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, ...rels]);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, ...rels.map(r => path.join(tmp, r)), path.join(__dirname, 'java', 'TsCutTest.java')], { env, stdio: 'pipe' });
  const r = spawnSync('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.TsCutTest'], { encoding: 'utf8', env, timeout: 100000 });
  assert.equal(r.status, 0, r.stdout.split('\n').filter(l => !l.startsWith('PASS')).join('\n') || r.stderr);
  assert.ok((r.stdout.match(/PASS/g) || []).length >= 16, r.stdout);
});

test('영상으로 받을 순간: 하루 최대 3개, 사고 의심 → 급제동 → 급핸들, 노면 충격은 뺀다 (12/22 실제 기록 모양: 충격 330 + 급핸들 19)', () => {
  global.window = global; require('../hazard.js');
  const H = global.GolmokHazard;
  const T = Date.UTC(2026, 11, 22, 4, 0, 0), min = 60000;
  const bumps = Array.from({ length: 330 }, (_, i) => ({ id: i, t: T + i * 1.5 * min, kind: 'bump', ms2: 22 + i % 60 }));
  const sw = Array.from({ length: 19 }, (_, i) => ({ id: 1000 + i, t: T + i * 20 * min, kind: 'swerve', dps: 111 + (i * 7) % 19, ms2: 40 - i }));
  assert.deepEqual(H.topEvents(bumps, 3), []); // 충격만 있는 날은 영상을 받지 않는다
  assert.deepEqual(H.topEvents(bumps.concat(sw), 3).map(e => e.dps).sort(), [127, 128, 129]); // 가장 빨리 꺾은 셋
  const brake = { id: 2000, t: T + 33 * min, kind: 'brake', decel: 6 }, crash = { id: 2001, t: T + 47 * min, kind: 'crash', ms2: 35 };
  assert.deepEqual(H.topEvents(bumps.concat(sw, [brake, crash]), 3).map(e => e.kind).sort(), ['brake', 'crash', 'swerve']);
  assert.deepEqual(H.topEvents([sw[0]], 3), [sw[0]]); // 모자라도 채우지 않는다
  // 30초 안에 붙은 것은 한 영상
  assert.deepEqual(H.topEvents([crash, { ...brake, t: crash.t - 5000 }, { ...sw[0], t: crash.t + 29000 }, { ...sw[1], t: crash.t + 31000 }], 3).map(e => e.id), [2001, 1001]);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /const BB_MAX_EVENTS = 3;/);
  assert.match(app, /offerLine\(k, top\.length, today\(\)\)/); // 묻는 개수 = 실제로 받을 개수
});

test("'30초만 받아 보기': 녹화 중인 파일 말고 다 찍힌 가장 최근 앞 카메라 파일의 가운데 30초 (12/23 D7 목록 모양)", () => {
  global.window = global; require('../hazard.js');
  const H = global.GolmokHazard;
  const f = n => ({ name: n, folder: 'Normal', src: '/SD/DCIM/F/' + n });
  const d7 = ['REC_261223-004211-009702F.TS', 'REC_261220-202246-009701F.TS', 'REC_261220-201946-009700F.TS', 'REC_261220-201646-009699F.TS', 'KEY_250127-124637-001587F.TS'].map(f);
  // 가장 최근(00:42)은 녹화 중, 20:22 는 뒤가 안 이어져 길이를 모름 (60초로 침) → 앞쪽 10~40초
  let c = H.tryCut(d7);
  assert.equal(c.name, 'REC_261220-202246-009701F.TS'); assert.deepEqual([c.from, c.to], [10000, 40000]);
  c = H.tryCut(d7.filter(x => !/0097(01|02)/.test(x.name)).concat(f('REC_261220-202246-009701F.TS')));
  assert.equal(c.name, 'REC_261220-201946-009700F.TS'); assert.deepEqual([c.from, c.to], [75000, 105000]); assert.equal(c.src, '/SD/DCIM/F/' + c.name);
  assert.equal(H.tryCut([]), null);
  // 3분 파일 안의 위험 순간도 제 파일을 찾는다 (KEY = 손으로 잠근 옛 파일은 끼어들지 않음)
  const at = Date.UTC(2026, 11, 20, 11, 19, 0); // 20:19:00
  assert.deepEqual(H.clipCutsForEvents(d7, [{ id: 1, t: at }], 0, 15000).map(x => [x.name, x.from, x.to]), [['REC_261220-201646-009699F.TS', 119000, 149000]]);
});

test('받는 동안 화면을 멈추지 않고(뒤에서 돌림), 목록 시각을 시계로 착각하지 않는다', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /pulled = await bbJob\('pull'/);
  assert.match(app, /begun = await bbJob\('begin'/);
  assert.match(app, /clipCutsForEvents\(begun\.files \|\| \[\], events, bbSkew\(\), 15000\)/);
  assert.doesNotMatch(app, /cameraXml|cameraClock/);
  const bb = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), J + 'Blackbox.java'], { encoding: 'utf8' });
  assert.match(bb, /h\.stop = \(\) -> RecService\.running/); // 기록을 시작하면 받기를 멈춘다
  assert.match(bb, /new File\(app\.getCacheDir\(\), "bbtry"\)/); // 시험 영상은 모자이크·올리기 폴더에 두지 않는다
});
