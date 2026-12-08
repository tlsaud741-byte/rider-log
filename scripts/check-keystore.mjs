import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const PIN = 'e49a058f03353fcd6f4ea72c4a333f89875b41d5af2c8db31580ea305789716e';
const KEY_FILE = 'android/app/golmok-pilot.keystore';
const STORE_FILE = 'golmok-pilot.keystore';
const KEY_ALIAS = 'golmok';

const KEEP_KEY = [
  'android.tar.gz 안의 golmok-pilot.keystore 를 바꾸지 마세요.',
  '새 키로 서명한 앱은 설치된 골목기록 위에 올라가지 않고, 지웠다 다시 깔면 휴대폰 안 기록이 사라집니다.',
  'scripts/check-keystore.mjs 의 PIN 을 새 해시에 맞추지 마세요. PIN 은 이미 배포된 키입니다.'
].join(' ');

function endOfString(src, i) {
  const q = src[i];
  i += 1;
  while (i < src.length) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] === q) return i + 1;
    i += 1;
  }
  return src.length;
}

function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "'" || c === '"') {
      const end = endOfString(src, i);
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (c === '/' && n === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i = Math.min(src.length, i + 2);
      out += ' ';
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function tokens(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      const end = endOfString(src, i);
      out.push({ t: 'str', v: src.slice(i + 1, Math.max(i + 1, end - 1)) });
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /\w/.test(src[j])) j += 1;
      out.push({ t: 'id', v: src.slice(i, j) });
      i = j;
      continue;
    }
    out.push({ t: 'op', v: c });
    i += 1;
  }
  return out;
}

function afterEq(toks, i) {
  let j = i + 1;
  if (toks[j]?.t === 'op' && toks[j].v === '=') j += 1;
  return j;
}

function fileCall(toks, at) {
  const call = toks[at]?.t === 'id' && toks[at].v === 'file'
    && toks[at + 1]?.v === '(' && toks[at + 2]?.t === 'str' && toks[at + 3]?.v === ')';
  if (!call) return { exact: false, value: null };
  const next = toks[at + 4];
  const ends = !next || next.t === 'id' || (next.t === 'op' && (next.v === '}' || next.v === ';'));
  if (!ends) return { exact: false, value: null };
  return { exact: true, value: toks[at + 2].v };
}

function lastProps(toks) {
  const props = { storeFile: undefined, keyAlias: undefined, signingConfig: undefined, exactStoreFile: undefined };
  for (let i = 0; i < toks.length; i += 1) {
    const tok = toks[i];
    if (tok.t !== 'id') continue;
    if (tok.v === 'storeFile') {
      const call = fileCall(toks, afterEq(toks, i));
      props.storeFile = call.exact ? call.value : null;
      props.exactStoreFile = call.exact;
    } else if (tok.v === 'keyAlias') {
      const j = afterEq(toks, i);
      props.keyAlias = toks[j]?.t === 'str' ? toks[j].v : null;
    } else if (tok.v === 'signingConfig') {
      const j = afterEq(toks, i);
      const ref = toks[j]?.t === 'id' && toks[j].v === 'signingConfigs'
        && toks[j + 1]?.v === '.' && toks[j + 2]?.t === 'id';
      props.signingConfig = ref ? toks[j + 2].v : null;
    }
  }
  return props;
}

function matchBrace(src, open) {
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      i = endOfString(src, i);
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function walk(src, parent, visit) {
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      i = endOfString(src, i);
      continue;
    }
    const ident = i === 0 || !/[\w.]/.test(src[i - 1]);
    if (ident && /[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /\w/.test(src[j])) j += 1;
      const name = src.slice(i, j);
      let k = j;
      while (k < src.length && /\s/.test(src[k])) k += 1;
      if (src[k] === '{') {
        const end = matchBrace(src, k);
        if (end < 0) return;
        const body = src.slice(k + 1, end);
        visit(name, body, parent);
        walk(body, name, visit);
        i = end + 1;
        continue;
      }
      i = j;
      continue;
    }
    i += 1;
  }
}

function upcomingFrom(toks, index) {
  const end = Math.min(toks.length, index + 8);
  for (let j = index + 1; j < end; j += 1) {
    const tok = toks[j];
    if (tok.t === 'id' && tok.v === 'from') return true;
    if (tok.t === 'op' && (tok.v === '{' || tok.v === ';')) return false;
  }
  return false;
}

function unknownSigning(kind) {
  return {
    ok: false,
    message: [
      `이 검사가 이해하지 못하는 서명 대입이 있습니다 (${kind}).`,
      '중괄호 블록 안의 storeFile, keyAlias, signingConfig 만 확인합니다.',
      '점 대입, getByName, apply from, 블록 밖의 signingConfig 대입이 있으면 assembleRelease 가 타르볼 안 다른 키로 서명할 수 있어 실패합니다.',
      `release 의 storeFile 은 file('${STORE_FILE}'), keyAlias 는 '${KEY_ALIAS}' 여야 합니다.`,
      KEEP_KEY
    ].join('\n')
  };
}

function unhandledSigning(toks) {
  const stack = [];
  for (let i = 0; i < toks.length; i += 1) {
    const tok = toks[i];
    if (tok.t === 'op' && tok.v === '{') {
      const prev = toks[i - 1];
      stack.push(prev?.t === 'id' ? prev.v : null);
      continue;
    }
    if (tok.t === 'op' && tok.v === '}') {
      stack.pop();
      continue;
    }
    if (tok.t !== 'id') continue;
    if (tok.v === 'apply' && upcomingFrom(toks, i)) return unknownSigning('apply from');
    if (tok.v === 'getByName') return unknownSigning('getByName');
    const parent = stack.length >= 2 ? stack[stack.length - 2] : null;
    if ((tok.v === 'storeFile' || tok.v === 'keyAlias') && parent !== 'signingConfigs') {
      return unknownSigning(`블록 밖 ${tok.v}`);
    }
    if (tok.v === 'signingConfig' && parent !== 'buildTypes') {
      return unknownSigning('블록 밖 signingConfig');
    }
  }
  return null;
}

function signingFailure(name, cfg) {
  const store = cfg?.storeFile == null ? '(없음)' : cfg.storeFile;
  const alias = cfg?.keyAlias == null ? '(없음)' : cfg.keyAlias;
  return {
    ok: false,
    message: [
      `assembleRelease 는 buildTypes.release 에 마지막으로 대입된 signingConfigs.${name} 을 씁니다.`,
      `그 설정의 마지막 storeFile 은 '${store}', keyAlias 는 '${alias}' 입니다.`,
      `storeFile 은 file('${STORE_FILE}'), keyAlias 는 '${KEY_ALIAS}' 여야 합니다.`,
      '주석이나 그보다 앞선 대입에 같은 문자열이 남아 있어도 통과하지 않습니다.',
      KEEP_KEY
    ].join('\n')
  };
}

export function releaseSigning(gradle) {
  const src = stripComments(gradle);
  const unknown = unhandledSigning(tokens(src));
  if (unknown) return unknown;
  const configs = {};
  const releaseToks = [];
  walk(src, null, (name, body, parent) => {
    if (parent === 'signingConfigs') {
      const props = lastProps(tokens(body));
      const cfg = configs[name] || {};
      if (props.exactStoreFile !== undefined) {
        cfg.storeFile = props.storeFile;
        cfg.exactStoreFile = props.exactStoreFile;
      }
      if (props.keyAlias !== undefined) cfg.keyAlias = props.keyAlias;
      configs[name] = cfg;
    }
    if (parent === 'buildTypes' && name === 'release') {
      releaseToks.push(...tokens(body));
    }
  });
  const used = lastProps(releaseToks).signingConfig;
  if (used === undefined) {
    return {
      ok: false,
      message: [
        'buildTypes.release 에 signingConfig 대입이 없습니다.',
        `assembleRelease 는 storeFile file('${STORE_FILE}'), keyAlias '${KEY_ALIAS}' 인 설정을 써야 합니다.`,
        '주석 속 signingConfigs.pilot 문자열은 설정이 아닙니다.',
        KEEP_KEY
      ].join('\n')
    };
  }
  const cfg = configs[used];
  if (cfg?.exactStoreFile === false) {
    return {
      ok: false,
      message: [
        `storeFile 은 file('${STORE_FILE}') 이고, 닫는 괄호 뒤에서 식이 끝나야 합니다.`,
        'file(...) 안의 첫 문자열만 핀 이름과 같고 그 뒤에 .replace(...) 나 + 가 붙으면 Gradle 은 다른 파일을 엽니다.',
        KEEP_KEY
      ].join('\n')
    };
  }
  if (!cfg || cfg.storeFile !== STORE_FILE || cfg.keyAlias !== KEY_ALIAS) return signingFailure(used, cfg);
  return { ok: true, name: used, storeFile: cfg.storeFile, keyAlias: cfg.keyAlias };
}

export function checkKeystore(tarPath) {
  const dir = mkdtempSync(path.join(tmpdir(), 'golmok-ks-'));
  try {
    try {
      execFileSync('tar', ['-xzf', tarPath, '-C', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return { ok: false, message: `tar xzf 가 ${tarPath} 를 풀지 못했습니다. APK 잡은 tar xzf 로 푼 파일을 씁니다. ${KEEP_KEY}` };
    }
    const keyPath = path.join(dir, KEY_FILE);
    if (!existsSync(keyPath)) {
      return { ok: false, message: `tar xzf 가 ${KEY_FILE} 를 남기지 않았습니다. ${KEEP_KEY}` };
    }
    const hash = createHash('sha256').update(readFileSync(keyPath)).digest('hex');
    if (hash !== PIN) {
      return {
        ok: false,
        message: [
          `tar xzf 가 풀어 쓰는 ${KEY_FILE} 의 sha256 이 핀과 다릅니다.`,
          `지금: ${hash}`,
          `핀:   ${PIN}`,
          '정확한 이름만 tar -xO 로 해시하면, 같은 경로로 풀리는 ./android/app/golmok-pilot.keystore 가 덮어쓴 파일을 놓칩니다.',
          KEEP_KEY
        ].join('\n')
      };
    }
    const gradlePath = path.join(dir, 'android/app/build.gradle');
    if (!existsSync(gradlePath)) {
      return { ok: false, message: `tar xzf 가 android/app/build.gradle 을 남기지 않았습니다. ${KEEP_KEY}` };
    }
    const signing = releaseSigning(readFileSync(gradlePath, 'utf8'));
    if (!signing.ok) return { ok: false, message: signing.message };
    return { ok: true, message: hash };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
