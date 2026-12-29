// 앱을 만들기 전에 자주 깨지는 곳을 잡는 검사 (화면 파일 목록, 라이브러리 주소, 서명 키)
'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('index.html이 부르는 같은 폴더 파일은 모두 있고, 서비스워커와 앱 빌드에 들어간다', () => {
  const html = read('index.html'), sw = read('sw.js'), yml = read('.github/workflows/apk.yml');
  const files = [...html.matchAll(/(?:src|href)="([^":#?]+\.(?:js|css|webmanifest|png))"/g)].map(m => m[1]);
  assert.ok(files.includes('app.js'));
  for (const f of new Set(files)) {
    assert.ok(fs.existsSync(path.join(root, f)), f + ' 파일이 없어요');
    assert.ok(sw.includes("'" + f + "'"), f + ' 가 sw.js FILES에 없어요');
    assert.ok(yml.includes(f), f + ' 가 apk.yml 복사 목록에 없어요 (앱 안에서 404가 나요)');
  }
});

test('Leaflet·JSZip 주소가 index.html, sw.js, apk.yml에서 같다', () => {
  const html = read('index.html'), sw = read('sw.js'), yml = read('.github/workflows/apk.yml');
  const urls = [...html.matchAll(/https:\/\/cdnjs\.cloudflare\.com\/[^"']+/g)].map(m => m[0]);
  assert.ok(urls.length >= 3);
  for (const u of urls) {
    assert.ok(sw.includes(u), u + ' 가 sw.js에 없어요');
    assert.ok(yml.includes(u), u + ' 가 apk.yml에 없어요');
  }
});

test('서비스워커 캐시 이름은 화면 파일이 바뀔 때 같이 바뀌어야 한다 (파일 해시를 기록해 둔다)', () => {
  const crypto = require('node:crypto');
  const sw = read('sw.js');
  const h = crypto.createHash('sha256');
  for (const f of ['index.html', 'app.js', 'hazard.js', 'shot.js', 'rules.js', 'h3.js', 'orb.js']) h.update(f).update(read(f));
  const pin = (sw.match(/\/\/ 화면 해시: ([0-9a-f]{12})/) || [])[1];
  const V = (sw.match(/const V = '([^']+)'/) || [])[1];
  assert.ok(pin && V, 'sw.js 맨 위에 "// 화면 해시: <12자>" 와 const V 가 있어야 해요');
  assert.equal(pin, h.digest('hex').slice(0, 12),
    '화면 파일이 바뀌었어요. sw.js 의 const V 이름을 올리고(예: v16→v17) "// 화면 해시" 를 이 테스트가 알려 주는 값으로 고치세요. app.js 의 APP_VER 와 sw.js 의 "// 앱 버전" 도 1 올리세요.');
});

test('앱 버전은 sw.js 와 app.js 가 같다 (화면을 바꿔 내놓을 때마다 같이 올린다)', () => {
  const sw = read('sw.js'), app = read('app.js');
  const a = (app.match(/^const APP_VER = (\d+), APP_BUILD = 0;/m) || [])[1];
  const s = (sw.match(/^\/\/ 앱 버전: (\d+)$/m) || [])[1];
  assert.ok(a, 'app.js 에 "const APP_VER = 숫자, APP_BUILD = 0;" 이 있어야 해요 (빌드 번호는 앱 파일을 만들 때 넣어요)');
  assert.equal(s, a, 'sw.js 의 "// 앱 버전" 과 app.js 의 APP_VER 가 달라요');
});

test('서명 키 파일은 저장소에 없다 (GitHub 비밀값에서만 꺼냄)', () => {
  const list = execFileSync('tar', ['-tzf', path.join(root, 'android.tar.gz')], { encoding: 'utf8' });
  assert.ok(!/\.(keystore|jks|p12|pfx)$/m.test(list), '앱 묶음 안에 서명 키 파일이 있으면 안 돼요.');
  const gradle = execFileSync('tar', ['-xOzf', path.join(root, 'android.tar.gz'), 'android/app/build.gradle'], { encoding: 'utf8' });
  assert.ok(!/storePassword '(?!android')/.test(gradle), '서명 비밀번호를 코드에 적으면 안 돼요.');
  assert.match(gradle, /System\.getenv\('RP_KS'\)/);
  assert.match(gradle, /applicationId 'kr\.roadpixel\.riderwallet'/);
});

test('빌드가 만든 APK의 서명 인증서 확인 단계가 workflow에 있다', () => {
  const yml = read('.github/workflows/apk.yml');
  assert.ok(yml.includes('6cba9e98dbb90982d914686f594e5684fcb850e76a5bbedac788bd5f145571b0'));
  assert.ok(yml.includes('verify --print-certs'));
});

test('지도·날씨 키는 저장소 코드에 넣지 않는다 (앱 만들 때 GitHub 비밀값으로만)', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /^const VW_KEY_BUILTIN = '';$/m);
  assert.match(app, /^const WX_KEY_BUILTIN = '';$/m);
  assert.equal(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/.test(app), false);
  const wf = fs.readFileSync(path.join(root, '.github/workflows/apk.yml'), 'utf8');
  assert.match(wf, /secrets\.VW_KEY/);
  assert.match(wf, /secrets\.WX_KEY/);
});

test('동의 도우미(consentOk/consentLive)는 전송 코드가 로드 중에 부르기 전에 만들어진다', () => {
  // 전송 설정이 저장된 폰에서 consentLive 를 나중에 만들어 앱 전체가 멈추고 REC 가 "초기화 전 접근" 오류를 냈다.
  const app = read('app.js');
  const at = n => app.indexOf('const ' + n + ' =');
  assert.ok(at('consentLive') > 0 && at('consentOk') > 0);
  assert.ok(at('consentLive') < at('liveOn'), 'consentLive 가 liveOn 보다 먼저 만들어져야 해요');
  assert.ok(at('consentOk') < app.indexOf('liveSet(liveOn()'), 'consentOk 가 로드 중 실행되는 전송 코드보다 먼저여야 해요');
});

test('앱 안 음성 인식은 Apache 2.0 으로 바뀐 정해 둔 커밋에서만 만들고, 사용 허락 글이 앱에 들어간다', () => {
  const sh = read('voice/build.sh'), yml = read('.github/workflows/apk.yml'), html = read('index.html');
  const commit = (sh.match(/^COMMIT=([0-9a-f]{40})$/m) || [])[1];
  assert.equal(commit, 'ded454fb883c967cbb970a866170ada4b7f85fc9', '커밋을 바꾸면 라이선스와 모델 지문도 다시 확인하세요');
  assert.match(sh, /^KO_SHA=[0-9a-f]{64} /m); assert.match(sh, /^VAD_SHA=[0-9a-f]{64} /m);
  assert.match(yml, /voice\/build\.sh/);
  assert.match(read('voice/NOTICE.txt'), /Apache License 2\.0[\s\S]*CC BY 3\.0[\s\S]*MIT License/);
  for (const w of ['TinyASR', 'YODAS', 'Silero']) assert.ok(html.includes(w), '앱 정보에 ' + w + ' 출처가 없어요');
});
