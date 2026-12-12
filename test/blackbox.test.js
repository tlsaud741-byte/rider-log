// 블랙박스 연결의 HTTP 부분을 가짜 블랙박스 서버로 시험한다 (정상 + 응답 없음·끊김·느림·엉뚱한 목록·500 등)
// 와이파이에 붙는 일(WifiNetworkSpecifier)과 진짜 카메라의 주소·응답 모양은 실기기에서만 확인할 수 있다.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');

test('가짜 블랙박스 서버로 BlackboxHttp 시험', { timeout: 120000 }, t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbhttp-'));
  const rel = 'android/app/src/main/java/kr/golmok/rider/BlackboxHttp.java';
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, rel]);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, rel), path.join(__dirname, 'java', 'BlackboxHttpTest.java')], { env });
  const r = spawnSync('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.BlackboxHttpTest'], { encoding: 'utf8', env, timeout: 100000 });
  assert.equal(r.status, 0, r.stdout.split('\n').filter(l => l.startsWith('FAIL')).join('\n') || r.stderr);
  assert.ok((r.stdout.match(/PASS/g) || []).length >= 18, r.stdout);
});

test('Blackbox.java 는 BlackboxHttp 를 통해서만 주소를 열고, 없는 날짜 시계를 믿지 않는다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbsrc-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const j = fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/Blackbox.java'), 'utf8');
  assert.match(j, /http\(net\)\.get\(LIST_NORMAL\)/);
  assert.match(j, /setLenient\(false\)/);
  assert.doesNotMatch(j, /openConnection\(url\)\s*;\s*\n\s*c\.setConnectTimeout/);
});
