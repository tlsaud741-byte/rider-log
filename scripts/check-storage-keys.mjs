import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Names already stored on phones. fd7d9d0 renamed sens → sens2 and dropped the saved value.
const PIN = ['dFee', 'dIns', 'dTax', 'gMon', 'interT', 'openTrip', 'plat', 'rawOn', 'sens2', 'tipDone'];
const STORES = ['bumps', 'gaps', 'income', 'points', 'raw', 'stops', 'trips'];

const KEYWORDS = new Set(['await', 'case', 'delete', 'do', 'else', 'in', 'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield']);

function scanNumber(src, i) {
  let j = i;
  if (src[j] === '.') j += 1;
  while (j < src.length && /[0-9_]/.test(src[j])) j += 1;
  if (src[i] !== '.' && src[j] === '.' && /[0-9]/.test(src[j + 1] || '')) {
    j += 1;
    while (j < src.length && /[0-9_]/.test(src[j])) j += 1;
  }
  if (src[j] === 'e' || src[j] === 'E') {
    let k = j + 1;
    if (src[k] === '+' || src[k] === '-') k += 1;
    if (/[0-9]/.test(src[k] || '')) {
      j = k + 1;
      while (j < src.length && /[0-9_]/.test(src[j])) j += 1;
    }
  }
  return j;
}

function jsStrings(src) {
  const literals = new Set();
  const tokens = [];
  let i = 0;
  let value = false;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f') {
      i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl < 0 ? src.length : nl + 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      i += 1;
      let text = '';
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') {
          text += src[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (src[i] === q) {
          i += 1;
          break;
        }
        text += src[i];
        i += 1;
      }
      literals.add(text);
      tokens.push({ t: 'str', v: text });
      value = true;
      continue;
    }
    if (c === '/' && !value) {
      i += 1;
      let inClass = false;
      while (i < src.length && src[i] !== '\n') {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '[' && !inClass) inClass = true;
        else if (src[i] === ']' && inClass) inClass = false;
        else if (src[i] === '/' && !inClass) {
          i += 1;
          break;
        }
        i += 1;
      }
      while (i < src.length && 'dgimsuvy'.includes(src[i])) i += 1;
      value = true;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      i = scanNumber(src, i);
      value = true;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const start = i;
      i += 1;
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) i += 1;
      const word = src.slice(start, i);
      tokens.push({ t: 'id', v: word });
      value = !KEYWORDS.has(word);
      continue;
    }
    tokens.push({ t: 'op', v: c });
    value = c === ')' || c === ']';
    i += 1;
  }
  const keys = [];
  for (let n = 0; n < tokens.length; n += 1) {
    const call = tokens[n].v === 'localStorage'
      && tokens[n + 1]?.v === '.'
      && (tokens[n + 2]?.v === 'getItem' || tokens[n + 2]?.v === 'setItem' || tokens[n + 2]?.v === 'removeItem')
      && tokens[n + 3]?.v === '('
      && tokens[n + 4]?.t === 'str';
    if (call) keys.push(tokens[n + 4].v);
  }
  return { literals, keys };
}

export function checkStorage(src) {
  const { literals, keys } = jsStrings(src);
  const added = [...new Set(keys.filter(key => !PIN.includes(key)))];
  const missing = PIN.filter(key => !literals.has(key));
  if (missing.length && added.length) {
    return {
      ok: false,
      message: `localStorage 키가 바뀌었습니다. 빠진 키: ${missing.join(', ')}. 새 키: ${added.join(', ')}. getItem('${missing[0]}') 를 남겨 휴대폰에 이미 있는 값을 계속 읽으세요. 이름만 바꾸면 설정이 사라집니다. fd7d9d0 은 sens 를 sens2 로 바꾸면서 저장돼 있던 7 을 버렸습니다.`
    };
  }
  if (missing.length) {
    return {
      ok: false,
      message: `localStorage 키 ${missing.join(', ')} 가 소스에서 빠졌습니다. 휴대폰에 남아 있는 이름입니다. app.js 에서 그 문자열과 getItem 을 유지하세요.`
    };
  }
  if (added.length) {
    return {
      ok: false,
      message: `localStorage 키 ${added.join(', ')} 는 scripts/check-storage-keys.mjs 의 PIN 에 없습니다. 기존 키(${PIN.join(', ')})는 그대로 두고, 정말 새 키일 때만 PIN 에 그 문자열을 추가하세요.`
    };
  }
  const opens = [...src.matchAll(/\.open\(\s*'([^']*)'\s*,\s*(\d+)\s*\)/g)];
  if (opens.length !== 1 || opens[0][1] !== 'golmok' || opens[0][2] !== '1') {
    return {
      ok: false,
      message: "IndexedDB 는 open('golmok', 1) 한 곳이어야 합니다. 이름이나 버전을 바꾸면 이미 쌓인 기록이 열리지 않습니다."
    };
  }
  const blocks = [...src.matchAll(/const STORES = \{([^}]*)\}/g)].map(match => match[1]);
  if (!blocks.length) {
    return {
      ok: false,
      message: `const STORES 객체가 없습니다. 저장소 이름은 ${STORES.join(', ')} 여야 합니다.`
    };
  }
  for (const block of blocks) {
    const found = [...block.matchAll(/(\w+)\s*:\s*'([^']*)'/g)];
    const names = found.map(match => match[1]).sort();
    const badValues = found.filter(match => match[2] !== 'id').map(match => match[1]);
    if (names.join(',') !== [...STORES].sort().join(',') || badValues.length) {
      return {
        ok: false,
        message: `IndexedDB 저장소가 핀과 다릅니다. 기대: ${STORES.join(', ')} (키는 전부 id). 지금: ${names.join(', ') || '(없음)'}. 저장소 이름을 바꾸거나 지우면 예전 기록이 남습니다.`
      };
    }
  }
  if (!src.includes("createIndex('t', 't')")) {
    return {
      ok: false,
      message: "createIndex('t', 't') 를 유지하세요. 하루 범위 읽기는 index('t') 입니다."
    };
  }
  return { ok: true, message: 'storage keys ok' };
}

export function readSources(root) {
  const parts = ['app.js', 'logic.js'].filter(name => existsSync(path.join(root, name)));
  return parts.map(name => readFileSync(path.join(root, name), 'utf8')).join('\n');
}

export function readRef(ref) {
  const parts = [];
  for (const name of ['app.js', 'logic.js']) {
    try {
      parts.push(execFileSync('git', ['show', `${ref}:${name}`], { encoding: 'utf8', maxBuffer: 5_000_000, stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      // logic.js is absent on main.
    }
  }
  return parts.join('\n');
}

function main() {
  const result = checkStorage(readSources(process.argv[2] || '.'));
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) main();
