import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkStorage, readRef, readSources } from './check-storage-keys.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENAME = 'fd7d9d068899951f8233e56a64b0466950a7a6e5';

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
