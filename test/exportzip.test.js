// 내보내기 zip 에 흔들림 원시값이 같이 들어가는지: 합치는 코드(ExportZip)를 javac 로 시험하고, 앱이 그 코드를 쓰며 원시 파일을 내보내기 때 지우지 않는지 확인한다
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const J = 'android/app/src/main/java/kr/golmok/rider/';
const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };

test('ExportZip: 원시 파일이 같은 zip 안에 들어간다', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ezip-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, J + 'ExportZip.java']);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, J, 'ExportZip.java'), path.join(__dirname, 'java/ExportZipTest.java')], { env });
  const r = spawnSync('java', ['-cp', out, 'kr.golmok.rider.ExportZipTest'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!/FAIL/.test(r.stdout) && (r.stdout.match(/PASS/g) || []).length >= 6, r.stdout);
});

test('앱은 내보낼 때 원시 파일을 zip 에 넣고 지우지 않는다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ezip2-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const m = fs.readFileSync(path.join(tmp, J, 'MainActivity.java'), 'utf8');
  const a = m.indexOf('public String fileEnd('), b = m.indexOf('public String copyRaw(');
  assert.ok(a > 0 && b > a);
  const end = m.slice(a, b);
  assert.match(end, /ExportZip\.merge\(/);
  assert.ok(!/\.delete\(\)\s*;[^}]*\bf\b/.test(end.replace(/tmp\.delete\(\)/g, '').replace(/mergedTmp\.delete\(\)/g, '')) || !/f\.delete\(\)/.test(end), '원시 파일(f)을 내보내기에서 지우면 안 돼요');
  assert.ok(!/f\.delete\(\)/.test(end), '원시 파일을 내보내기에서 지우면 안 돼요');
  assert.match(fs.readFileSync(path.join(tmp, J, 'RecService.java'), 'utf8'), /30L \* 86400000L/);
});
