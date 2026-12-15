// 오늘 오른 계단 수: 계산(StairCore)을 javac 로 시험하고, 기록 이미지·서비스 연결과 '위치 안 남김'을 확인한다
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const J = 'android/app/src/main/java/kr/golmok/rider/';
const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };

test('StairCore: 걸어서 오른 높이만 층으로 센다', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stairs-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, J + 'StairCore.java']);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, J, 'StairCore.java'), path.join(__dirname, 'java/StairCoreTest.java')], { env });
  const r = spawnSync('java', ['-cp', out, 'kr.golmok.rider.StairCoreTest'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!/FAIL/.test(r.stdout) && (r.stdout.match(/PASS/g) || []).length >= 6, r.stdout);
});

test('계단 수는 합계 숫자만 저장하고 내보내기·서버 전송에 안 들어간다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stairs2-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const rd = f => fs.readFileSync(path.join(tmp, J, f), 'utf8');
  assert.match(rd('RecService.java'), /new StairCounter\(this\)/);
  assert.match(rd('MainActivity.java'), /StairCounter\.floors\(/);
  const sc = rd('StairCounter.java');
  assert.ok(!/\b(Location|lat|lon|lng)\b/i.test(sc.replace(/\/\*[\s\S]*?\*\//g, '')), 'StairCounter 가 위치를 쓰면 안 돼요');
  assert.ok(!/stairs|StairCounter/.test(rd('LiveSender.java') + rd('ClipUpload.java')), '서버로 보내면 안 돼요');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const i = app.indexOf('const makeExport = async');
  assert.ok(i > 0, 'makeExport 없음');
  assert.ok(!/stairs/.test(app.slice(i, i + 12000)), '내보내기에 계단 수가 들어가면 안 돼요');
  assert.match(app, /d\.stairs > 0/);
});
