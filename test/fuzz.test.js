// 가짜 라이더 봇 시험: 씨앗 숫자로 만든 가짜 기록 수천 개를 앱의 계산 부분에 넣어 앞뒤가 맞는지 본다. (AI 아님, 같은 씨앗이면 늘 같은 결과)
// 평소(CI) 는 가볍게, 크게 돌릴 때는: FUZZ_N=10000 node --test test/fuzz.test.js  또는 node test/fuzz/big.js 10000
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { test } = require('node:test');
const G = require('./fuzz/gen.js'), P = require('./fuzz/props.js'), K = require('./fuzz/km.js'), E = require('./fuzz/exp.js');
const { rng } = G;
const N = +process.env.FUZZ_N || 120;       // 방문 감지·센서 시험 횟수
const NAV = Math.max(8, Math.round(N / 8)); // 자율주행 내보내기(파이썬) 시험 횟수: 느려서 적게
const regress = JSON.parse(fs.readFileSync(path.join(__dirname, 'fuzz', 'regress.json'), 'utf8'));
const report = (what, fails, shown) => `${what}: ${fails.length}건 실패\n` + fails.slice(0, shown || 6).join('\n');

test('방문·대기·입구 노트: 어떤 기록이 와도 안 터지고, 숫자가 멀쩡하고, 말이 된다', () => {
  const fails = [];
  for (let s = 1; s <= N; s++) {
    const sc = G.ride(s, { chaos: 0.5 });
    for (const e of P.checkVisits(sc, 'seed ' + s + ' 시간순', G.sorted(sc.pts))) fails.push(e);
    for (const e of P.checkVisits(sc, 'seed ' + s + ' 뒤죽박죽', sc.pts)) fails.push(e);
  }
  assert.equal(fails.length, 0, report('방문 감지', fails));
});

test('충격·급핸들·급제동: 쓰레기 센서 값에도 안 터지고, 기준(속도·잠잠 시간)을 어기지 않는다', () => {
  const fails = [];
  for (let s = 1; s <= N; s++) for (const e of P.checkSensors(s, rng(s * 7919))) fails.push('seed ' + s + ': ' + e);
  assert.equal(fails.length, 0, report('센서', fails));
});

test('입금 예정일: 배민·쿠팡 규칙을 1년치 전부, 서로 다른 시간대(서울·UTC·LA·뉴질랜드)에서도 지킨다', () => {
  for (const tz of ['Asia/Seoul', 'UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'fuzz', 'payout-check.js')], { encoding: 'utf8', env: { ...process.env, TZ: tz } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), [], tz + ' 에서 어긋남');
  }
});

test('내보내기: 이상한 글자(쉼표·따옴표·줄바꿈)에도 표가 안 깨지고, 드라이브용엔 수입이 없다', () => {
  const nasty = ['쪽문, "따옴표"', '줄\n바꿈', '=SUM(1)', '😀 이모지', '\r\n윈도 줄', 'a,b,c,d', '"', ''];
  for (let s = 1; s <= Math.min(N, 40); s++) {
    const sc = G.ride(s, { chaos: 0.4 });
    const d = E.makeData(sc, s, false);
    d.stops = nasty.map((m, i) => ({ id: i + 1, t: 1e12 + i, trip: 1, lat: 37.5, lon: 126.9, acc: 5, tags: ['a|b'], memo: m }));
    for (const drive of [false, true]) {
      const files = P.R.exportFiles({ ...d, drive }, E.hh);
      const names = files.map(f => f[0]);
      assert.equal(names.includes('income.csv'), !drive, 'income.csv 있음 여부 seed ' + s);
      const stops = files.find(f => f[0] === 'stops.csv')[1];
      const rows = parseCsv(stops.replace(/^﻿/, ''));
      assert.equal(rows.length, nasty.length + 1, 'stops.csv 줄 수가 달라요 seed ' + s);
      assert.deepEqual(rows.slice(1).map(r => r[rows[0].indexOf('memo')]), nasty.map(m => (/^[=+@\r\t]/.test(m) ? "'" + m : m)), '메모가 그대로 돌아오지 않음');
      for (const r of rows) assert.equal(r.length, rows[0].length, '열 개수가 줄마다 달라요');
      const pts = parseCsv(files.find(f => f[0] === 'points.csv')[1].replace(/^﻿/, ''));
      assert.equal(pts.length - 1, d.pts.length, 'points.csv 줄 수');
      for (const [n, c] of files) { assert.ok(!/NaN|undefined|Infinity/.test(String(c).replace(/memo.*$/gm, '')) || n === 'README.txt', n + ' 에 NaN/undefined seed ' + s); if (drive) assert.ok(!String(c).includes(String(E.SENT)), n + ' 에 수입 숫자'); }
    }
  }
});

test('자율주행 가공(avprep): 수입이 안 새고, 집·기지(운행 처음·끝 100m)와 손님 집(문 25m)이 shareable 에 없다', { skip: spawnSync('python3', ['--version']).status !== 0 }, () => {
  const fails = [];
  for (let s = 1; s <= NAV; s++) {
    const sc = G.ride(s * 3 + 100, { chaos: 0.4 }); const d = E.makeData(sc, s, true);
    for (const e of E.checkAv(sc, d, 'seed ' + (s * 3 + 100))) fails.push(e);
  }
  assert.equal(fails.length, 0, report('avprep', fails));
});

test('블랙박스 연결 계산: 파일 이름·영상 구간·위험 순간에 맞는 영상·카메라 시계·물어봄 기록', () => {
  const B = require('./fuzz/bb.js'), fails = [];
  for (let s = 1; s <= N * 3; s++) for (const e of B.check(s)) fails.push(e);
  assert.equal(fails.length, 0, report('블랙박스', fails));
});

test('넘어짐 감지 무작위: 진짜 넘어짐은 놓치지 않고, 구멍·정차 후 폰 만지기·코너링은 울리지 않고, 쓰레기 값에 안 터진다', t => {
  if (spawnSync('javac', ['-version']).error) return t.skip('javac 없음');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crashfz-'));
  const root = path.join(__dirname, '..'), java = 'android/app/src/main/java/kr/golmok/rider/CrashDetector.java';
  execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp, java]);
  const out = path.join(tmp, 'out'); fs.mkdirSync(out);
  const env = { ...process.env, JAVA_TOOL_OPTIONS: '', _JAVA_OPTIONS: '' };
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(tmp, java), path.join(__dirname, 'java', 'CrashFuzz.java')], { env });
  const r = spawnSync('java', ['-cp', out, 'kr.golmok.rider.CrashFuzz', '1', String(Math.max(300, N * 5))], { encoding: 'utf8', env });
  assert.equal(r.status, 0, (r.stdout.split('\n').filter(l => l.startsWith('FAIL')).slice(0, 8).join('\n') || r.stderr));
});

/* ---- 아직 안 고친 문제들: todo 로 두면 지금은 통과로 치고, 고치는 순간 알려 준다 (고치면 todo 를 지우세요) ---- */
test('가만히 서 있으면 GPS가 흔들려도 거리(km)가 늘지 않는다', () => {
  for (const acc of [5, 8, 12]) {
    const R = rng(acc), pts = [];
    for (let i = 0; i < 600; i++) { const ll = G.toLL(R.norm() * acc * 0.15, R.norm() * acc * 0.15); pts.push({ t: 1e12 + i * 1000, trip: 1, lat: ll.lat, lon: ll.lon, acc, spd: 0 }); }
    assert.ok(K.liveDist(pts) <= 50, '실시간 거리 acc=' + acc + ': ' + Math.round(K.liveDist(pts)) + 'm');
    assert.ok(K.postDist(pts) <= 50, '지난 기록 거리 acc=' + acc + ': ' + Math.round(K.postDist(pts)) + 'm');
  }
});

test('내보내기 CSV 메모가 = + - @ 로 시작해도 엑셀이 수식으로 실행하지 않는다', () => {
  const files = P.R.exportFiles({ ...E.makeData(G.ride(1, { chaos: 0 }), 1, true), stops: [{ id: 1, t: 1, trip: 1, lat: 37, lon: 126, acc: 5, tags: [], memo: '=1+1' }] }, E.hh);
  assert.doesNotMatch(files.find(f => f[0] === 'stops.csv')[1], /(^|,)=1\+1/m);
  assert.match(P.R.csv([{ a: -1.5, b: '-x', c: '+1', d: '@a' }], ['a', 'b', 'c', 'd']), /\n-1.5,'-x,'\+1,'@a/);
});

test('거리 계산 줄이 app.js 에 그대로 있다 (fuzz 가 옮겨 쓴 식과 어긋나면 알려 줌)', () => {
  const h = K.appHasLines();
  assert.ok(h.live, 'app.js 의 실시간 거리 줄이 바뀌었어요: test/fuzz/km.js 를 같이 고치세요');
  assert.ok(h.post, 'app.js 의 지난 기록 거리 줄이 바뀌었어요: test/fuzz/km.js 를 같이 고치세요');
});

test('거리: 평범한 운행에서는 진짜 거리의 90~115% 안 (정차·튐 없는 직진·좌우 흔들림)', () => {
  for (let s = 1; s <= 30; s++) {
    const R = rng(s), pts = []; let x = 0, y = 0, t = 1e12, truth = 0; const acc = R.pick([5, 8, 10]);
    for (let i = 0; i < 900; i++) { const sp = R.range(5, 12), h = 0.6 * Math.sin(i / 90); x += Math.sin(h) * sp; y += Math.cos(h) * sp; truth += sp; t += 1000; const ll = G.toLL(x + R.norm() * acc * 0.15, y + R.norm() * acc * 0.15); pts.push({ t, trip: 1, lat: ll.lat, lon: ll.lon, acc, spd: sp }); }
    for (const [n, v] of [['실시간', K.liveDist(pts)], ['지난기록', K.postDist(pts)]]) assert.ok(v > truth * 0.9 && v < truth * 1.15, n + ' seed ' + s + ': ' + Math.round(v) + ' / 진짜 ' + Math.round(truth));
  }
});

test('과거에 나왔던 문제 모음(regress.json): 하나하나 다시 돌려 본다', () => {
  for (const c of regress) {
    if (c.kind === 'avprep') { const sc = G.ride(c.seed, c.opts), d = E.makeData(sc, c.seed, true); assert.deepEqual(E.checkAv(sc, d, c.id), [], c.id + ' — ' + c.note); }
    else if (c.kind === 'visits') { const sc = G.ride(c.seed, c.opts); assert.deepEqual(P.checkVisits(sc, c.id, G.sorted(sc.pts)), [], c.id + ' — ' + c.note); }
    else if (c.kind === 'payoutBadDate') { for (const k of ['', 'abc', '2026-13-45', null, undefined, 20261212]) assert.equal(P.R.payDate('배민', k), '', c.note); }
  }
});

test('앞으로의 회귀 방지: 지난 배민 정산일 버그 등 사용자가 알려 준 규칙을 날짜 몇 개로 못 박는다', () => {
  const eq = (p, d, w) => assert.equal(P.R.payDate(p, d), w, p + ' ' + d);
  eq('배민', '2026-12-07', '2026-12-10'); eq('배민', '2026-12-08', '2026-12-11'); eq('배민', '2026-12-09', '2026-12-14');
  eq('배민', '2026-12-10', '2026-12-15'); eq('배민', '2026-12-11', '2026-12-16'); eq('배민', '2026-12-12', '2026-12-16'); eq('배민', '2026-12-13', '2026-12-16');
  eq('배민', '2026-12-22', '2026-12-28'); // 화 → 금(12/25 성탄절) → 다음 월
  eq('쿠팡이츠', '2026-12-09', '2026-12-18'); eq('쿠팡이츠', '2026-12-15', '2026-12-18');
});

/* RFC4180 식 CSV 읽기 (따옴표 안의 쉼표·줄바꿈 처리) */
function parseCsv(s) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
