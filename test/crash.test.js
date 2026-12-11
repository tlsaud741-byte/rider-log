// 넘어짐(사고 의심) 감지: 순수 계산 클래스를 javac 로 컴파일해 가짜 센서 값으로 시험한다
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');

test('CrashDetector 시나리오 시험 (실제 넘어짐 감지, 구멍·코너·정차 낙하는 무시)', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, 'android/app/src/main/java/kr/golmok/rider/CrashDetector.java']);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/CrashDetector.java'), path.join(__dirname, 'java/CrashDetectorTest.java')], { env: { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' } });
  const r = spawnSync('java', ['-cp', out, 'kr.golmok.rider.CrashDetectorTest'], { encoding: 'utf8', env: { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!/FAIL/.test(r.stdout), r.stdout);
  assert.ok((r.stdout.match(/PASS/g) || []).length >= 10, r.stdout);
});

test('RecService 가 CrashDetector 를 부르고 사고 의심을 k:h kind:crash 로 남긴다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crash2-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const rs = fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/RecService.java'), 'utf8');
  assert.match(rs, /crash\.feed\(now, m, gx, gy, gz, gpsSpd, gpsSpdT\)/);
  assert.match(rs, /\\"kind\\":\\"crash\\"/);
});

test('안드로이드 급핸들 기준(HazardWatch)이 hazard.js 와 같은 숫자다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crash3-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const hw = fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/HazardWatch.java'), 'utf8');
  const hz = fs.readFileSync(path.join(root, 'hazard.js'), 'utf8');
  for (const k of ['SWERVE_DPS', 'SWERVE_MIN_KMH', 'SWERVE_HEADING_DEG', 'SWERVE_COOLDOWN_MS']) {
    const j = Number((hw.match(new RegExp(k + ' = ([0-9.]+)')) || [])[1]);
    const w = Number((hz.match(new RegExp('var ' + k + ' = ([0-9.]+)')) || [])[1]);
    assert.ok(j > 0 && j === w, k + ' 안드로이드 ' + j + ' ≠ 웹 ' + w);
  }
});
