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
  assert.match(rd('RecService.java'), /stairs\.fix\(l\.getSpeed\(\)\)/, '달리는 동안 세지 않으려면 GPS 속도를 넘겨야 해요');
  assert.match(rd('StairCounter.java'), /MAX_DAY_M = 2500/);
  assert.match(rd('MainActivity.java'), /StairCounter\.meters\(/);
  const sc = rd('StairCounter.java');
  assert.ok(!/\b(Location|lat|lon|lng)\b/i.test(sc.replace(/\/\*[\s\S]*?\*\//g, '')), 'StairCounter 가 위치를 쓰면 안 돼요');
  assert.ok(!/stairs|StairCounter/.test(rd('LiveSender.java') + rd('ClipUpload.java')), '서버로 보내면 안 돼요');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const i = app.indexOf('const makeExport = async');
  assert.ok(i > 0, 'makeExport 없음');
  assert.ok(!/stairs/.test(app.slice(i, i + 12000)), '내보내기에 계단 수가 들어가면 안 돼요');
  assert.match(app, /GolmokRules\.stairInfo\(d\.stairM, d\.k\)/);
});

test('stairInfo: 계단 수와 건물 비교 문구', () => {
  const { stairInfo } = require('../rules.js');
  assert.equal(stairInfo(0), null); assert.equal(stairInfo(2.9), null);
  assert.equal(stairInfo(3.5).steps, 20);
  assert.equal(stairInfo(12).cmp, '아파트 4층 높이');
  assert.equal(stairInfo(249, 'a').cmp, '63빌딩(249m)');          // 92% 안에 다른 건물이 없는 높이
  assert.ok(/^(오스탄키노 타워\(540m\)|원 월드 트레이드 센터\(541m\)|CN 타워\(553m\)|롯데월드타워\(555m\))$/.test(stairInfo(570, 'a').cmp), stairInfo(570, 'a').cmp);
  assert.ok(/^(부르즈 할리파\(828m\)|북한산 백운대\(836m\))$/.test(stairInfo(900, 'a').cmp));
  assert.equal(stairInfo(9000, 'a').cmp, '에베레스트(8,849m)'.replace('(8,849m)', '(8,849m) 1.0배').replace(' 1.0배', ''));
  assert.deepEqual(stairInfo(260, 'a').next, { name: '해운대 두산위브더제니스', left: 40 });
  assert.equal(stairInfo(9000, 'a').next, null);
});

test('비슷한 높이 건물은 날짜마다 돌아가며 나오고, 같은 날엔 늘 같다', () => {
  const { stairInfo } = require('../rules.js');
  const seen = new Set();
  for (let d = 1; d <= 60; d++) seen.add(stairInfo(340, '2026-12-' + d).name);
  assert.ok(seen.size >= 3, '330~340m 근처 건물이 3개 이상 나와야 해요: ' + [...seen]);
  for (const n of seen) assert.ok(['에펠탑', '도쿄타워', '버즈 알 아랍', '크라이슬러 빌딩', '시드니 타워', '더 샤드'].includes(n), n);
  assert.equal(stairInfo(340, '2026-12-19').cmp, stairInfo(340, '2026-12-19').cmp);
  const { LAND } = require('../rules.js');
  for (let m = 15; m < 9000; m += 7) {
    const r = stairInfo(m, 'x'), h = (LAND.find(l => l[1] === r.name) || [])[0];
    assert.ok(h && h <= m, m + 'm 인데 더 높은 건물 ' + r.name);
    const top = Math.max(...LAND.filter(l => l[0] <= m).map(l => l[0]));
    assert.ok(h >= top * 0.92, m + 'm 인데 너무 낮은 건물 ' + r.name);
  }
});

test('건물 목록: 낮은 것부터, 이름 겹침 없음, 한국·세계가 섞여 있음', () => {
  const { LAND } = require('../rules.js');
  assert.ok(LAND.length >= 50, '건물이 너무 적어요');
  for (let i = 1; i < LAND.length; i++) assert.ok(LAND[i][0] >= LAND[i - 1][0], '높이 순서: ' + LAND[i][1]);
  assert.equal(new Set(LAND.map(l => l[1])).size, LAND.length);
  const names = LAND.map(l => l[1]).join();
  assert.ok(!names.includes('타지마할'), '확인 못 한 높이는 넣지 않아요');
  for (const n of ['63빌딩', '롯데월드타워', '에펠탑', '부르즈 할리파', '엠파이어 스테이트 빌딩', 'N서울타워', '한라산']) assert.ok(names.includes(n), n);
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(JSON.stringify(LAND)), '이모지 금지(DESIGN.md 4)');
});
