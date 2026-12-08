import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Names already stored on phones. fd7d9d0 renamed sens → sens2 and dropped the saved value.
const PIN = ['dFee', 'dIns', 'dTax', 'gMon', 'interT', 'openTrip', 'plat', 'rawOn', 'sens2', 'tipDone'];
const STORES = ['bumps', 'gaps', 'income', 'points', 'raw', 'stops', 'trips'];

function quoted(src) {
  return new Set([...src.matchAll(/'([^']*)'/g)].map(match => match[1]));
}

function apiKeys(src) {
  return [...src.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*'([^']*)'/g)].map(match => match[1]);
}

export function checkStorage(src) {
  const keys = apiKeys(src);
  const literals = quoted(src);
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
