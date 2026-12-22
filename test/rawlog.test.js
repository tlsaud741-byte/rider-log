// 흔들림 원본을 촘촘히(1초 약 100번) 적는지: 쓰는 코드(RawLog)를 javac 로 시험하고, 쓴 파일을 tools/orient.py 로 다시 읽어 충격이 모두 남았는지 본다
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const J = 'android/app/src/main/java/kr/golmok/rider/';
const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };

test('RawLog: 빠짐없이 적고 다시 읽으면 충격이 모두 있다', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rawlog-')), out = path.join(tmp, 'out'), csv = path.join(tmp, 'sensor_raw_18.csv'); fs.mkdirSync(out);
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, J + 'RawLog.java']);
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, J, 'RawLog.java'), path.join(__dirname, 'java/RawLogTest.java')], { env });
  const r = spawnSync('java', ['-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.RawLogTest', csv], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal((r.stdout.match(/PASS/g) || []).length, 7, r.stdout);
  const big = +r.stdout.match(/BIG (\d+)/)[1];
  fs.appendFileSync(csv, '9,12'); // 폰이 꺼져 잘린 마지막 줄
  const py = "import sys,json; sys.path.insert(0,sys.argv[1]); import orient; r=orient.read_raw(sys.argv[2]); m=[sum(x*x for x in q[2])**.5 for q in r]; print(json.dumps([len(r), sum(v>=30 for v in m), r[-1][0]-r[0][0], r[0][1], sum(abs(q[3][2]-9.81)<4 for q in r)/len(r)]))";
  const p = spawnSync('python3', ['-c', py, path.join(root, 'tools'), csv], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  const [n, hit, span, trip, grav] = JSON.parse(p.stdout);
  assert.equal(n, 107 * 600); assert.equal(hit, big, '충격이 파일에서 사라졌어요'); assert.ok(Math.abs(span - 600000) < 50); assert.equal(trip, '18'); assert.ok(grav > 0.95, '중력 나누기 ' + grav);
});

test('RecService 는 RawLog 로 적고 진동 센서를 1초 100번으로 정해 둔다', () => {
  const s = execFileSync('tar', ['xzOf', path.join(root, 'android.tar.gz'), J + 'RecService.java'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  assert.match(s, /registerListener\(this, acc, RawLog\.PERIOD_US\)/); assert.match(s, /raw\.wall\(e\.timestamp, SystemClock\.elapsedRealtimeNanos\(\), now\)/);
  assert.ok(!/lastRaw/.test(s), '원본을 솎아 내는 코드가 남아 있어요');
});
