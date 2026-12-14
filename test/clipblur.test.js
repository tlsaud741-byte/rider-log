// 블랙박스 영상 모자이크·올리기 규칙 (원본은 폰에만, 올리기는 개발자 계정 + 이 폰 스위치 + 서버 설정 + 와이파이 일 때만)
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-'));
execFileSync('tar', ['xzf', path.join(root, 'android.tar.gz'), '-C', tmp]);
const J = n => fs.readFileSync(path.join(tmp, 'android/app/src/main/java/kr/golmok/rider', n), 'utf8');

test('서버 설정 config.json: 올리기는 기본 꺼짐, 블랙박스 주소는 사설 IP', () => {
  const c = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  assert.equal(c.clipUpload, false, '올리기 기본값은 꺼짐(false)이어야 해요');
  // 블랙박스 말투 표: 주소는 앱이 허락한 후보 중 하나, 목록 주소는 '/' 로 시작하는 경로만
  const rc = J('RemoteConfig.java');
  const hosts = [...rc.slice(rc.indexOf('HOSTS = '), rc.indexOf(';', rc.indexOf('HOSTS = '))).matchAll(/"([\d.]+)"/g)].map(m => m[1]);
  assert.ok(Array.isArray(c.blackbox.protocols), 'blackbox.protocols 는 목록');
  for (const p of [...c.blackbox.protocols, c.blackbox._예시]) {
    assert.ok(hosts.includes(p.host), p.id + ': 블랙박스 주소는 앱이 허락한 후보 중 하나');
    assert.match(p.id, /^[a-z0-9_-]{1,24}$/);
    for (const l of p.lists) assert.ok(l.url.startsWith('/') && !l.url.includes('..') && !l.url.includes('//'), p.id + ' ' + l.url);
  }
});

test('올리기: 원본 폴더는 안 보고, 네 조건을 모두 확인한다', () => {
  const u = J('ClipUpload.java');
  assert.match(u, /ClipBlur\.outDir\(c\)/);
  assert.doesNotMatch(u, /srcDir|"blackbox"/, '올리기 코드가 원본 폴더를 보면 안 돼요');
  assert.match(u, /endsWith\("\.mp4"\)/);
  for (const re of [/dev\(\)/, /localOn\(c\)/, /RemoteConfig\.refresh\(c\)/, /RemoteConfig\.clipUpload\(c\)/, /onFreeWifi\(c\)/, /NET_CAPABILITY_NOT_METERED/, /TRANSPORT_WIFI/])
    assert.match(u, re);
  assert.match(u, /getBoolean\("up", false\)/, '이 폰 스위치 기본값은 꺼짐');
  const r = J('RemoteConfig.java');
  assert.match(r, /optBoolean\("clipUpload", false\)/);
  assert.match(r, /getBoolean\("clipUpload", false\)/);
});

test('모자이크: 원본은 읽기만, 소리 트랙은 안 넣고, 결과는 blurred 폴더', () => {
  const b = J('ClipBlur.java');
  assert.doesNotMatch(b, /src\.delete\(\)/, "원본은 지우지 않아요");
  assert.match(b, /new File\(root\(c\), "blurred"\)/);
  assert.match(b, /startsWith\("video\/"\)/);
  assert.doesNotMatch(b, /audio\//, '소리(목소리)는 넣지 않아요');
  assert.match(b, /RecService\.running/, '운행 중에는 쉬어야 해요');
  const m = J('MainActivity.java');
  assert.match(m, /if \(on && !ClipUpload\.dev\(\)\) return "notdev"/);
});

test('블랙박스: 처음 성공한 와이파이 이름만 기억해서 그 블랙박스에만 붙는다', () => {
  const j = J('Blackbox.java');
  assert.match(j, /if \(!known\.isEmpty\(\)\) exact = known;/);
  assert.match(j, /putString\("ssid", remember\)/);
  assert.match(j, /RemoteConfig\.protosFrom\(/); // 서버 설정 표도 허용 주소만 (protosFrom 안에서 validHost)
  // 블랙박스 말투로 대답한 와이파이만 기억 (실수로 고른 집 와이파이는 기억하지 않음)
  assert.ok(j.indexOf('putString("ssid", remember)') > j.indexOf('proto = sc.proto;'));
  const rc = J('RemoteConfig.java');
  assert.match(rc, /if \(!validHost\(host\)\) continue;/);
});
