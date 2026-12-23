// 앱이 강제로 꺼져도 이어서 기록, 일시정지 때 센서 끄기, 일시정지 시간은 시간당 수입에서 빼기
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const J = 'android/app/src/main/java/kr/golmok/rider/';
const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
const src = f => execFileSync('tar', ['xzOf', path.join(root, 'android.tar.gz'), f.includes('/') ? f : J + f], { encoding: 'utf8', maxBuffer: 1 << 24 });
const body = (s, head) => { const i = s.indexOf(head); assert.ok(i >= 0, head + ' 가 없어요'); return s.slice(i, s.indexOf('\n    }\n', i)); };

test('RecState: 거리·시간·쉰 구간을 적고 그대로 읽는다', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recstate-')), out = path.join(tmp, 'out'); fs.mkdirSync(out);
  fs.writeFileSync(path.join(tmp, 'RecState.java'), src('RecState.java'));
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, 'RecState.java'), path.join(__dirname, 'java/RecStateTest.java')], { env });
  const r = spawnSync('java', ['-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.RecStateTest'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal((r.stdout.match(/PASS/g) || []).length, 10, r.stdout);
});

test('일시정지하면 위치·센서·깨워 두기를 모두 끄고, 정지하면 적어 둔 운행을 지운다', () => {
  const s = src('RecService.java');
  const off = body(s, 'private void unlisten()');
  for (const x of ['removeUpdates(this)', 'unregisterListener(this)', 'stairs.stop()', 'HazardWatch.stop()', 'wl.release()']) assert.ok(off.includes(x), x);
  assert.match(body(s, 'private void applyPause()'), /unlisten\(\);[\s\S]*if \(!paused\) listen\(\);/);
  const start = body(s, 'public int onStartCommand');
  assert.match(start, /"stop"[\s\S]{0,120}ending = true;\s*clearState\(this\)/);
  assert.match(start, /if \(!paused\) listen\(\);/);
  assert.match(body(s, 'private boolean goForeground'), /catch \(RuntimeException e\) \{ return false; \}/);
  assert.equal((s.match(/startForeground\(1/g) || []).length, 2, 'startForeground 는 goForeground 안에서만 불러요 (위치 허용이 없으면 앱이 죽어요)');
});

test('모두 지우기는 실제로 쓰는 사진 폴더와 위젯에 남은 수입까지 지운다', () => {
  const m = src('MainActivity.java'), w = body(m, 'public String wipe()');
  assert.match(m, /new File\(getCacheDir\(\), "cam"\);\s*dir\.mkdirs/);
  assert.match(w, /new File\(getCacheDir\(\), "cam"\)/);
  for (const x of ['RiderWidget.PREF', '"inbox"', 'StairCounter.PREF', 'remove("perKm")', 'RecService.clearState(']) assert.ok(w.includes(x), x);
});

test('알림과 위젯은 서로 다른 번호를 써서 누르면 갈 곳이 섞이지 않는다', () => {
  const codes = ['GoalAlert.java', 'MoveWatch.java', 'RecService.java', 'RecOverlay.java'].flatMap(f => [...src(f).matchAll(/PendingIntent\.getActivity\([^,]+, (\d+),/g)].map(x => +x[1]))
    .concat([...src('RiderWidget.java').matchAll(/open\(c, .*?, (\d)\)\);/g)].map(x => +x[1]));
  assert.ok(codes.length >= 7, codes.join());
  assert.equal(new Set(codes).size, codes.length, codes.join());
});

test('출시용 앱에는 실제 폰 부품만, 시험용에는 가상 폰 부품도 넣는다', () => {
  assert.match(src('android/app/build.gradle'), /RP_ABIS/);
  assert.match(fs.readFileSync(path.join(root, '.github/workflows/apk.yml'), 'utf8'), /RP_ABIS: \$\{\{ github\.ref == 'refs\/heads\/main' && github\.event_name == 'push' && 'arm64-v8a,armeabi-v7a' \|\| '' \}\}/);
});

test('기록 중에는 늘 일시정지할 수 있고, 멈춘 채 달리면 알려 준다', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), paint = app.slice(app.indexOf('function paintPause()'), app.indexOf('function resetPause()'));
  assert.match(paint, /pb\.hidden = !S\.rec;/); assert.match(paint, /'일시정지'/); assert.match(paint, /이어서 기록하기/);
  assert.match(app, /nativeOpenRec = \(\) => \{ if \(S\.rec && !S\.paused\) return;/);
  const mv = src('MoveWatch.java'); assert.match(mv, /boolean paused = RecService\.running && RecService\.paused;\s+if \(RecService\.running && !paused\) return;/);
});

test('일시정지한 시간은 운행 시간과 시간당 수입에서 뺀다', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const line = app.match(/^const rideMs = .*$/m)[0];
  const mk = (S, act) => new Function('S', 'activeMs', line + ' return rideMs;')(S, () => act);
  const H = 36e5, t = { id: 1, t: 1000, end: 1000 + 4 * H, pauses: [[1000 + H, 1000 + 3 * H]] };
  assert.equal(mk({ rec: false }, 0)(t), 2 * H);
  assert.equal(mk({ rec: false }, 0)({ id: 1, t: 0, end: H }), H);
  assert.equal(mk({ rec: true, trip: 1, t0: 1000 }, 5000)({ id: 1, t: 1000, end: null }), 5000);
  assert.ok(!/\(t\.end \|\| Date\.now\(\)\) - t\.t(?! - \(t\.pauses)/.test(app), '운행 시간은 rideMs 로 세요');
});
