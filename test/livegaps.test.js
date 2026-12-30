// 1분 전송 빈 구간 찾기: 줄 번호가 건너뛴 곳을 알려 준다
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const py = spawnSync('python3', ['--version']);
test('livegaps: 번호가 건너뛴 곳을 빈 구간으로 센다', { skip: py.status !== 0 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-')), s = path.join(dir, 'n2026-12-10-01-00');
  fs.mkdirSync(s);
  const w = (n, from, to, dropped = 0) => fs.writeFileSync(path.join(s, n + '.json'), JSON.stringify({ native: true, from, to, dropped, lines: [] }));
  w('0001', 1, 60); w('0002', 61, 120); w('0003', 131, 190); // 121~130 빠짐(앱이 꺼졌다 켜짐)
  const r = spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'livegaps.py'), dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /못 올린 구간 1곳, 빠진 줄 약 10개/);
  assert.match(r.stdout, /120 와 131 사이 10줄/);

  // 다른 세션 폴더와 옛날 시각(ms) 기반 번호가 섞여도 가짜 빈 구간을 만들지 않는다
  const s2 = path.join(dir, 'n2026-12-11-01-00'), sOld = path.join(dir, '1970-01-01-00-00');
  fs.mkdirSync(s2); fs.mkdirSync(sOld);
  fs.writeFileSync(path.join(s2, '0001.json'), JSON.stringify({ native: true, from: 500, to: 550, dropped: 0, lines: [] }));
  fs.writeFileSync(path.join(sOld, '0001.json'), JSON.stringify({ native: true, from: 1797068117029, to: 1797069083424, dropped: 0, lines: [] }));
  const r2 = spawnSync('python3', ['-I', path.join(__dirname, '..', 'tools', 'livegaps.py'), dir], { encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /못 올린 구간 1곳, 빠진 줄 약 10개/);
});
