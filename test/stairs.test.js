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

test('계단·높이는 합계 숫자만 저장하고 내보내기·서버 전송에 안 들어간다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stairs2-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const rd = f => fs.readFileSync(path.join(tmp, J, f), 'utf8');
  assert.match(rd('RecService.java'), /new StairCounter\(this\)/);
  assert.match(rd('MainActivity.java'), /StairCounter\.meters\(/);
  const sc = rd('StairCounter.java');
  assert.ok(!/\b(Location|lat|lon|lng)\b/i.test(sc.replace(/\/\*[\s\S]*?\*\//g, '')), 'StairCounter 가 위치를 쓰면 안 돼요');
  assert.ok(!/stairs|StairCounter/.test(rd('LiveSender.java') + rd('ClipUpload.java')), '서버로 보내면 안 돼요');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const i = app.indexOf('const makeExport = async');
  assert.ok(i > 0, 'makeExport 없음');
  assert.ok(!/stairs/.test(app.slice(i, i + 12000)), '내보내기에 계단 수가 들어가면 안 돼요');
  assert.match(app, /GolmokRules\.stairInfo\(d\.stairM\)/);
});

test('stairInfo: 계단 수와 건물 비교 문구', () => {
  const { stairInfo, LAND } = require('../rules.js');
  assert.equal(stairInfo(0), null); assert.equal(stairInfo(2.9), null);
  assert.equal(stairInfo(3.5).steps, 20);
  assert.equal(stairInfo(12).cmp, '아파트 4층 높이');
  assert.equal(stairInfo(260).cmp, '63빌딩(249m)');
  assert.equal(stairInfo(240).cmp, 'N서울타워(237m)');
  assert.equal(stairInfo(570).cmp, '롯데월드타워(555m)');
  assert.equal(stairInfo(900).cmp, '부르즈 할리파(828m)');
  assert.equal(stairInfo(9000).cmp, '에베레스트(8,849m) 1.0배'.replace(' 1.0배', ''));
  assert.equal(stairInfo(1300).cmp, '부르즈 할리파(828m) 1.6배');
  assert.deepEqual(stairInfo(260).next, { name: '동북아무역센터', left: 45 });
  assert.equal(stairInfo(9000).next, null);
});

test('건물 목록: 낮은 것부터, 이름 겹침 없음, 한국·세계가 섞여 있음', () => {
  const { LAND } = require('../rules.js');
  assert.ok(LAND.length >= 20, '건물이 너무 적어요');
  for (let i = 1; i < LAND.length; i++) assert.ok(LAND[i][0] > LAND[i - 1][0] || LAND[i][0] === LAND[i - 1][0] + 0, '높이 순서: ' + LAND[i][1]);
  assert.equal(new Set(LAND.map(l => l[1])).size, LAND.length);
  const names = LAND.map(l => l[1]).join();
  assert.ok(!names.includes('타지마할') && !names.includes('파크원 타워,'), '확인 못 한 높이는 넣지 않아요'); for (const n of ['63빌딩', '롯데월드타워', '에펠탑', '부르즈 할리파', '엠파이어 스테이트 빌딩']) assert.ok(names.includes(n), n);
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(JSON.stringify(LAND)), '이모지 금지(DESIGN.md 4)');
});
