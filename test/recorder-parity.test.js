/* 화면이 꺼진 동안의 기록은 android.tar.gz 안 RecService가 한다.
   JS 기본 감도·거리 필터와 어긋나면 이 테스트가 실패한다. 서명 키 바이트는 고정이다. */
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const L = require('../logic.js');

const root = path.join(__dirname, '..');
const KEYSTORE_SHA256 = 'e49a058f03353fcd6f4ea72c4a333f89875b41d5af2c8db31580ea305789716e';

function tarFile(name) {
  return execFileSync('tar', ['-xOzf', 'android.tar.gz', name], { cwd: root });
}

test('foreground recorder uses the same bump and distance thresholds as logic.js', () => {
  const java = tarFile('android/app/src/main/java/kr/golmok/rider/RecService.java').toString('utf8');
  const sens = L.DEFAULT_BUMP_MS2.toFixed(0);
  assert.match(java, new RegExp('private float sens = ' + sens + 'f;'));
  assert.match(java, new RegExp('getFloatExtra\\("sens", ' + sens + 'f\\)'));
  assert.doesNotMatch(java, /getFloatExtra\("sens", 7f\)|float sens = 7f/);
  assert.match(java, new RegExp('m > sens && now - lastBump > ' + L.BUMP_COOLDOWN_MS));
  assert.match(java, /acc <= 35/);
  assert.match(java, /d > Math\.max\(3, acc \* 0\.5\) && d \/ dt < 45/);
  assert.match(java, /if \(intent == null\) \{[\s\S]*?stopSelf\(\);[\s\S]*?return START_NOT_STICKY;/);
  assert.match(java, /return START_REDELIVER_INTENT;/);
  assert.equal(java.includes('START_STICKY'), false);
});

test('published signing key bytes are unchanged', () => {
  const ks = tarFile('android/app/golmok-pilot.keystore');
  assert.equal(crypto.createHash('sha256').update(ks).digest('hex'), KEYSTORE_SHA256);
});
