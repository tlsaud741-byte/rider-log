import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkStorage, readRef, readSources } from './check-storage-keys.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENAME = 'fd7d9d068899951f8233e56a64b0466950a7a6e5';

test('a quote inside a regex class does not drop the next storage key', () => {
  const keys = ['dFee', 'dIns', 'dTax', 'gMon', 'interT', 'openTrip', 'plat', 'rawOn', 'sens2', 'tipDone'];
  const stores = ['bumps', 'gaps', 'income', 'points', 'raw', 'stops', 'trips'];
  const src = [
    "const esc = v => String(v ?? '').replace(/[&<>\"']/g, c => c);",
    ...keys.map(key => `localStorage.getItem('${key}');`),
    "idb.open('golmok', 1);",
    `const STORES = { ${stores.map(name => `${name}: 'id'`).join(', ')} };`,
    "db.createIndex('t', 't');"
  ].join('\n');
  const naive = [...src.matchAll(/'([^']*)'/g)].map(match => match[1]);
  assert.equal(naive.includes('sens2'), false);
  const result = checkStorage(src);
  assert.equal(result.ok, true, result.message);
  const renamed = src.replaceAll("'sens2'", "'sens'");
  const broken = checkStorage(renamed);
  assert.equal(broken.ok, false);
  assert.match(broken.message, /sens2/);
});

test('current sources keep the on-phone names', () => {
  const result = checkStorage(readSources(root));
  assert.equal(result.ok, true, result.message);
});

test('renaming sens2 the way fd7d9d0 renamed sens fails', () => {
  const src = readSources(root).replaceAll("'sens2'", "'sens'");
  const result = checkStorage(src);
  assert.equal(result.ok, false);
  assert.match(result.message, /sens2/);
  assert.match(result.message, /getItem\('sens2'\)/);
});

test('fd7d9d0 renamed sens to sens2 and the parent file fails this pin', () => {
  const beforeSrc = readRef(`${RENAME}^`);
  assert.match(beforeSrc, /localStorage\.getItem\('sens'\)/);
  assert.doesNotMatch(beforeSrc, /sens2/);
  const before = checkStorage(beforeSrc);
  assert.equal(before.ok, false, before.message);
  assert.match(before.message, /sens2/);
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const now = checkStorage(readRef(head));
  assert.equal(now.ok, true, now.message);
});
