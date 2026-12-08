import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDirs, compareRefs } from './check-cache-name.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRECACHE = ['sw.js', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];

function commits() {
  return execFileSync('git', ['rev-list', '--reverse', 'HEAD'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
}

test('forgetting to bump const V fails the check', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cache-'));
  const base = path.join(dir, 'base');
  const head = path.join(dir, 'head');
  mkdirSync(base);
  mkdirSync(head);
  try {
    for (const name of PRECACHE) {
      cpSync(path.join(root, name), path.join(base, name));
      cpSync(path.join(root, name), path.join(head, name));
    }
    writeFileSync(path.join(head, 'app.js'), readFileSync(path.join(head, 'app.js')) + '\n// changed\n');
    const forgotten = compareDirs(base, head);
    assert.equal(forgotten.ok, false);
    assert.match(forgotten.message, /const V/);
    assert.match(forgotten.message, /app\.js/);
    const sw = readFileSync(path.join(head, 'sw.js'), 'utf8').replace("const V = 'golmok-v6'", "const V = 'golmok-v6-changed'");
    writeFileSync(path.join(head, 'sw.js'), sw);
    const bumped = compareDirs(base, head);
    assert.equal(bumped.ok, true, bumped.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each historical commit that touched the precache also changed const V', () => {
  const list = commits();
  let pairs = 0;
  for (let i = 1; i < list.length; i++) {
    const result = compareRefs(list[i - 1], list[i]);
    if (result.message === 'no base sw.js') continue;
    pairs += 1;
    assert.equal(result.ok, true, `${list[i]} ${result.message}`);
  }
  assert.ok(pairs >= 4, `expected several sw.js commits, saw ${pairs}`);
});
