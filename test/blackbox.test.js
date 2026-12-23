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
  const rel2 = 'android/app/src/main/java/kr/golmok/rider/BlackboxProto.java';
  const rel3 = 'android/app/src/main/java/kr/golmok/rider/AmbaTcp.java';
  const rel4 = 'android/app/src/main/java/kr/golmok/rider/TsCut.java';
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, rel, rel2, rel3, rel4]);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, rel), path.join(tmp, rel2), path.join(tmp, rel3), path.join(tmp, rel4), path.join(__dirname, 'java', 'BlackboxHttpTest.java')], { env });
  const r = spawnSync('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.BlackboxHttpTest'], { encoding: 'utf8', env, timeout: 100000 });
  assert.equal(r.status, 0, r.stdout.split('\n').filter(l => l.startsWith('FAIL')).join('\n') || r.stderr);
  assert.ok((r.stdout.match(/PASS/g) || []).length >= 18, r.stdout);
});

test('Blackbox.java 는 BlackboxHttp 를 통해서만 주소를 열고, 없는 날짜 시계를 믿지 않는다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbsrc-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const j = fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/Blackbox.java'), 'utf8');
  assert.match(j, /BlackboxHttp\.scan\(order, p -> http\(net, p\)/);
  assert.match(j, /LAST\.get\(/); // 받을 때는 지난번 목록에 있던 것만
  assert.match(j, /setLenient\(false\)/);
  // 이미 붙어 있는 블랙박스 와이파이를 먼저 확인하고, 그때는 새 연결을 청하지 않는다
  const bq = j.slice(j.indexOf('private static String beginQ('), j.indexOf('private static String talk('));
  assert.ok(bq.indexOf('joined(ctx, cmgr, known)') > 0 && bq.indexOf('joined(ctx, cmgr, known)') < bq.indexOf('cmgr.requestNetwork('));
  assert.doesNotMatch(j, /openConnection\(url\)\s*;\s*\n\s*c\.setConnectTimeout/);
});

test('칩 회사별 가짜 블랙박스(AIT·노바텍·하이실리콘·이지·블랙뷰·앰바렐라 7878·앰바렐라 웹)로 차례로 두드려 보기 시험', { timeout: 120000 }, t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbproto-'));
  const rels = ['BlackboxHttp', 'BlackboxProto', 'AmbaTcp', 'TsCut'].map(n => 'android/app/src/main/java/kr/golmok/rider/' + n + '.java');
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, ...rels]);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, ...rels.map(r => path.join(tmp, r)), path.join(__dirname, 'java', 'BlackboxProtoTest.java')], { env });
  const r = spawnSync('java', ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'kr.golmok.rider.BlackboxProtoTest'], { encoding: 'utf8', env, timeout: 100000 });
  assert.equal(r.status, 0, r.stdout.split('\n').filter(l => l.startsWith('FAIL')).join('\n') || r.stderr);
  assert.ok((r.stdout.match(/PASS/g) || []).length >= 50, r.stdout);
});

test('블랙박스 주소: 기본 표의 주소 ⊂ 앱 허용 목록(HOSTS) = 안드로이드 암호 없는 http 허용 목록', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbhosts-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const J = 'android/app/src/main/java/kr/golmok/rider/';
  const rc = fs.readFileSync(path.join(tmp, J, 'RemoteConfig.java'), 'utf8');
  const hosts = [...rc.slice(rc.indexOf('HOSTS = '), rc.indexOf(';', rc.indexOf('HOSTS = '))).matchAll(/"([\d.]+)"/g)].map(m => m[1]);
  const nsc = fs.readFileSync(path.join(tmp, 'android/app/src/main/res/xml/network_security_config.xml'), 'utf8');
  const allowed = [...nsc.matchAll(/<domain[^>]*>([\d.]+)<\/domain>/g)].map(m => m[1]);
  assert.deepEqual([...hosts].sort(), [...allowed].sort());
  const proto = fs.readFileSync(path.join(tmp, J, 'BlackboxProto.java'), 'utf8');
  const used = [...proto.matchAll(/new Proto\("[^"]+", "[^"]+", "([\d.]+)"/g), ...proto.matchAll(/hisi\("[^"]+", "([\d.]+)"\)/g)].map(m => m[1]);
  assert.ok(used.length >= 6);
  for (const h of used) assert.ok(hosts.includes(h), h + ' 가 허용 목록에 없어요');
});

test('영상 이름에서 시각 읽기: 칩 회사마다 다른 이름 모양', () => {
  global.window = global; require('../hazard.js');
  const H = global.GolmokHazard;
  const at = (n, f) => { const r = H.clipRanges([{ name: n, ...(f || {}) }])[0]; return r ? [r.folder, r.cam, new Date(r.start + 9 * 3600e3).toISOString().slice(0, 19)].join(' ') : null; };
  assert.equal(at('REC_261212-101010F.TS'), 'Normal F 2026-12-12T10:10:10');
  assert.equal(at('REC_270523-134938R.MOV'), 'Normal R 2027-05-23T13:49:38');
  assert.equal(at('2026_1212_101010_001F.MP4'), 'Normal F 2026-12-12T10:10:10');
  assert.equal(at('NO20261212-101010-000001F.MP4'), 'Normal F 2026-12-12T10:10:10');
  assert.equal(at('EV20261212-101010-000002R.MP4'), 'GSR R 2026-12-12T10:10:10');
  assert.equal(at('EMR_261212-100530F.MOV'), 'GSR F 2026-12-12T10:05:30');
  assert.equal(at('20261212_101010_B.MP4'), 'Normal R 2026-12-12T10:10:10');
  assert.equal(at('2026_1212_101010_0001.MP4', { src: '/SD/DCIM/R/2026_1212_101010_0001.MP4' }), 'Normal R 2026-12-12T10:10:10');
  assert.equal(at('REC_261312-101010F.TS'), null); // 13월
  assert.equal(at('thumb.jpg'), null);
  assert.equal(at('clip.mp4', { t: Date.UTC(2026, 11, 12, 1, 0, 0) }), 'Normal F 2026-12-12T10:00:00'); // 이름에 시각 없으면 목록 시각
  const pick = H.clipsForEvents([{ name: 'REC_261212-101010F.MOV', folder: 'Normal', src: '/SD/DCIM/F/REC_261212-101010F.MOV' }], [{ t: Date.UTC(2026, 11, 12, 1, 10, 30) }], 0);
  assert.equal(pick.length, 1); assert.equal(pick[0].src, '/SD/DCIM/F/REC_261212-101010F.MOV');
});

test('위험 순간 앞뒤 15초: 걸치는 파일과 자를 구간 (1분 파일 경계면 두 파일)', () => {
  global.window = global; require('../hazard.js');
  const H = global.GolmokHazard;
  const files = [
    { name: 'REC_261212-101000F.MOV', folder: 'Normal', src: '/SD/DCIM/F/REC_261212-101000F.MOV' },
    { name: 'REC_261212-101100F.MOV', folder: 'Normal', src: '/SD/DCIM/F/REC_261212-101100F.MOV' },
    { name: 'REC_261212-101200F.MOV', folder: 'Normal', src: '/SD/DCIM/F/REC_261212-101200F.MOV' }
  ];
  const at = (h, m, s) => Date.UTC(2026, 11, 12, h - 9, m, s);
  // 한가운데 (10:10:30): 한 파일, 15~45초
  let c = H.clipCutsForEvents(files, [{ id: 7, t: at(10, 10, 30) }], 0, 15000);
  assert.deepEqual(c.map(x => [x.name, x.from, x.to, x.ev]), [['REC_261212-101000F.MOV', 15000, 45000, 7]]);
  assert.equal(c[0].src, '/SD/DCIM/F/REC_261212-101000F.MOV');
  // 경계 근처 (10:10:55): 앞 파일 40~60초 + 뒤 파일 0~10초
  c = H.clipCutsForEvents(files, [{ id: 8, t: at(10, 10, 55) }], 0, 15000);
  assert.deepEqual(c.map(x => [x.name, x.from, x.to]), [['REC_261212-101000F.MOV', 40000, 60000], ['REC_261212-101100F.MOV', 0, 10000]]);
  // 블랙박스 시계가 30초 빠름 → 블랙박스 기준 10:11:25
  c = H.clipCutsForEvents(files, [{ id: 9, t: at(10, 10, 55) }], 30000, 15000);
  assert.deepEqual(c.map(x => [x.name, x.from, x.to]), [['REC_261212-101100F.MOV', 10000, 40000]]);
  // 목록에 없는 시각
  assert.equal(H.clipCutsForEvents(files, [{ id: 1, t: at(9, 0, 0) }], 0, 15000).length, 0);
});

test('블랙박스 녹화: 멈추면 끝날 때 꼭 재개, 못 켜면 화면에 크게 알림', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbresume-'));
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
  const j = fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider/Blackbox.java'), 'utf8');
  const endFn = j.slice(j.indexOf('public static String end('), j.indexOf('private static String beginQ('));
  assert.ok(endFn.indexOf('BlackboxHttp.resume(') < endFn.indexOf('releaseLocked()'), '연결을 놓기 전에 재개');
  assert.match(endFn, /o\.put\("resumed", rs\.ok\)/);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const fin = app.slice(app.indexOf('async function withBlackbox('), app.indexOf('async function maybeOfferBlackbox('));
  assert.match(fin, /finally \{[\s\S]*Android\.blackboxEnd\(\)[\s\S]*ended\.resumed === false[\s\S]*await ask\(/);
  const priv = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8');
  assert.match(priv, /id="blackbox">9\. 블랙박스 영상/);
});
