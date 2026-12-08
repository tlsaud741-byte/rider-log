import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Phones already installed with this key cannot take an update from any other key.
const PIN = 'e49a058f03353fcd6f4ea72c4a333f89875b41d5af2c8db31580ea305789716e';
const MEMBER = 'android/app/golmok-pilot.keystore';

const KEEP_KEY = [
  'android.tar.gz 안의 golmok-pilot.keystore 를 바꾸지 마세요.',
  '새 키로 서명한 앱은 설치된 골목기록 위에 올라가지 않고, 지웠다 다시 깔면 휴대폰 안 기록이 사라집니다.',
  'scripts/check-keystore.mjs 의 PIN 을 새 해시에 맞추지 마세요. PIN 은 이미 배포된 키입니다.'
].join(' ');

function tarMember(tarPath, member) {
  try {
    return execFileSync('tar', ['-xOzf', tarPath, member], { maxBuffer: 20_000_000 });
  } catch {
    return null;
  }
}

export function checkKeystore(tarPath) {
  const bytes = tarMember(tarPath, MEMBER);
  if (!bytes || !bytes.length) {
    return { ok: false, message: `${tarPath} 에 ${MEMBER} 가 없습니다. ${KEEP_KEY}` };
  }
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== PIN) {
    return {
      ok: false,
      message: `${MEMBER} sha256 이 핀과 다릅니다.\n지금: ${hash}\n핀:   ${PIN}\n${KEEP_KEY}`
    };
  }
  const gradle = tarMember(tarPath, 'android/app/build.gradle');
  if (!gradle) {
    return { ok: false, message: `${tarPath} 에 android/app/build.gradle 이 없습니다. ${KEEP_KEY}` };
  }
  const text = gradle.toString('utf8');
  if (!text.includes("storeFile file('golmok-pilot.keystore')")) {
    return {
      ok: false,
      message: "build.gradle 의 storeFile 은 file('golmok-pilot.keystore') 여야 합니다. " + KEEP_KEY
    };
  }
  if (!text.includes("keyAlias 'golmok'")) {
    return { ok: false, message: "build.gradle 의 keyAlias 는 'golmok' 여야 합니다. " + KEEP_KEY };
  }
  const uses = text.split('signingConfig signingConfigs.pilot').length - 1;
  if (uses < 2) {
    return {
      ok: false,
      message: 'release 와 debug 가 둘 다 signingConfigs.pilot 을 써야 합니다. 다른 서명 설정을 만들지 마세요. ' + KEEP_KEY
    };
  }
  return { ok: true, message: hash };
}

function main() {
  const tarPath = process.argv[2] || 'android.tar.gz';
  const result = checkKeystore(tarPath);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(`keystore ok ${result.message}`);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) main();
