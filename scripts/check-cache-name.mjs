import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function gitShow(ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { maxBuffer: 30_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

export function parseSw(text) {
  const version = text.match(/const V = '([^']*)'/);
  const files = text.match(/const FILES = \[([^\]]*)\]/);
  if (!version || !files) {
    return {
      error: "sw.js 는 `const V = '...'` 와 `const FILES = [...]` 를 유지해야 합니다. 휴대폰이 받는 캐시 이름은 const V 입니다."
    };
  }
  const list = [...files[1].matchAll(/'([^']*)'/g)].map(match => match[1]).filter(name => name !== './');
  return { v: version[1], files: list };
}

function hashBuffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function snapshotFromText(swText, readFile) {
  const parsed = parseSw(swText);
  if (parsed.error) return parsed;
  const hashes = {};
  for (const name of parsed.files) {
    const buf = readFile(name);
    hashes[name] = buf ? hashBuffer(buf) : null;
  }
  return { v: parsed.v, files: parsed.files, hashes };
}

function listed(snap, name) {
  if (!snap.files.includes(name)) return null;
  return snap.hashes[name];
}

export function comparePrecache(base, head) {
  if (base.error) return { ok: false, message: base.error };
  if (head.error) return { ok: false, message: head.error };
  const missing = head.files.filter(name => head.hashes[name] == null);
  if (missing.length) {
    return {
      ok: false,
      message: `sw.js FILES 에 '${missing.join("', '")}' 가 있지만 그 파일이 없습니다. caches.addAll 은 하나라도 없으면 설치가 통째로 실패합니다. 파일을 두거나 FILES 에서 빼세요.`
    };
  }
  const names = new Set([...base.files, ...head.files]);
  const changed = [...names].filter(name => listed(base, name) !== listed(head, name));
  if (changed.length && base.v === head.v) {
    return {
      ok: false,
      message: [
        `미리 저장하는 파일이 바뀌었는데 캐시 이름이 그대로입니다 (${base.v}).`,
        `바뀐 파일: ${changed.join(', ')}.`,
        '휴대폰은 예전 index.html·app.js 를 계속 씁니다.',
        "sw.js 맨 위의 const V 를 아직 배포하지 않은 이름으로 바꾸세요.",
        'golmok-v6 처럼 이미 쓴 번호는 다시 쓰지 마세요. 손잡이 번호 대신 파일 내용 해시를 이름에 넣는 편이 충돌이 없습니다.'
      ].join(' ')
    };
  }
  return { ok: true, message: head.v };
}

export function compareRefs(baseRef, headRef) {
  const headSw = gitShow(headRef, 'sw.js');
  const baseSw = gitShow(baseRef, 'sw.js');
  if (!headSw) return { ok: false, message: `${headRef} 에 sw.js 가 없습니다.` };
  if (!baseSw) return { ok: true, message: 'no base sw.js' };
  const head = snapshotFromText(headSw.toString('utf8'), name => gitShow(headRef, name));
  const base = snapshotFromText(baseSw.toString('utf8'), name => gitShow(baseRef, name));
  return comparePrecache(base, head);
}

export function compareDirs(baseDir, headDir) {
  const read = dir => name => {
    const file = path.join(dir, name);
    return existsSync(file) ? readFileSync(file) : null;
  };
  const headSw = read(headDir)('sw.js');
  const baseSw = read(baseDir)('sw.js');
  if (!headSw || !baseSw) return { ok: false, message: 'both dirs need sw.js' };
  return comparePrecache(
    snapshotFromText(baseSw.toString('utf8'), read(baseDir)),
    snapshotFromText(headSw.toString('utf8'), read(headDir))
  );
}

function resolveBase() {
  if (process.env.CACHE_BASE_REF) {
    const ref = `origin/${process.env.CACHE_BASE_REF}`;
    return execFileSync('git', ['merge-base', ref, 'HEAD'], { encoding: 'utf8' }).trim();
  }
  if (process.env.CACHE_BASE && !/^0+$/.test(process.env.CACHE_BASE)) return process.env.CACHE_BASE;
  return 'HEAD^';
}

function main() {
  const baseArg = process.argv.indexOf('--base');
  const headArg = process.argv.indexOf('--head');
  const base = baseArg === -1 ? resolveBase() : process.argv[baseArg + 1];
  const head = headArg === -1 ? 'HEAD' : process.argv[headArg + 1];
  const result = compareRefs(base, head);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(`cache name ok (${result.message}) against ${base}`);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) main();
