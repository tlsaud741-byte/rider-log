import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkKeystore } from './check-keystore.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const realTar = path.join(root, 'android.tar.gz');

function repack(edit) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ks-'));
  execFileSync('tar', ['-xzf', realTar, '-C', dir]);
  edit(dir);
  const out = path.join(dir, 'repack.tar.gz');
  execFileSync('tar', ['-czf', out, '-C', dir, 'android']);
  return { dir, out };
}

test('shipped keystore matches the pin', () => {
  const result = checkKeystore(realTar);
  assert.equal(result.ok, true, result.message);
});

test('a flipped keystore byte fails and names the key file', () => {
  const { dir, out } = repack(dir => {
    const ks = path.join(dir, 'android/app/golmok-pilot.keystore');
    const bytes = readFileSync(ks);
    bytes[0] ^= 0xff;
    writeFileSync(ks, bytes);
  });
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /golmok-pilot\.keystore/);
    assert.match(result.message, /PIN 을 새 해시에 맞추지 마세요/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pointing storeFile at another key fails', () => {
  const { dir, out } = repack(dir => {
    const gradle = path.join(dir, 'android/app/build.gradle');
    const text = readFileSync(gradle, 'utf8').replace(
      "storeFile file('golmok-pilot.keystore')",
      "storeFile file('other.keystore')"
    );
    writeFileSync(gradle, text);
  });
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /storeFile/);
    assert.match(result.message, /golmok-pilot\.keystore/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every historical tarball still has this key', () => {
  const commits = execFileSync('git', ['rev-list', '--reverse', 'HEAD'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
  let seen = 0;
  for (const commit of commits) {
    const packed = path.join(tmpdir(), `ks-${commit}.tar.gz`);
    try {
      const bytes = execFileSync('git', ['show', `${commit}:android.tar.gz`], { cwd: root, maxBuffer: 20_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
      writeFileSync(packed, bytes);
    } catch {
      continue;
    }
    seen += 1;
    try {
      const result = checkKeystore(packed);
      assert.equal(result.ok, true, `${commit} ${result.message}`);
    } finally {
      rmSync(packed, { force: true });
    }
  }
  assert.ok(seen >= 4, `expected the keystore in several commits, saw ${seen}`);
});
