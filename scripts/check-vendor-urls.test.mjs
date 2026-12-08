import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkVendor, checkVendorRef } from './check-vendor-urls.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the page, the service worker, and the APK workflow list the same cdnjs urls', () => {
  const result = checkVendor(root);
  assert.equal(result.ok, true, result.message);
});

test('a leaflet version that exists in only one file fails', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vendor-'));
  try {
    mkdirSync(path.join(dir, '.github/workflows'), { recursive: true });
    cpSync(path.join(root, 'index.html'), path.join(dir, 'index.html'));
    cpSync(path.join(root, 'sw.js'), path.join(dir, 'sw.js'));
    cpSync(path.join(root, '.github/workflows/apk.yml'), path.join(dir, '.github/workflows/apk.yml'));
    const html = readFileSync(path.join(dir, 'index.html'), 'utf8').replaceAll('leaflet/1.9.4', 'leaflet/1.9.3');
    writeFileSync(path.join(dir, 'index.html'), html);
    const result = checkVendor(dir);
    assert.equal(result.ok, false);
    assert.match(result.message, /index\.html/);
    assert.match(result.message, /sw\.js/);
    assert.match(result.message, /apk\.yml/);
    assert.match(result.message, /1\.9\.3/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('historical commits kept the cdnjs lists together', () => {
  const commits = execFileSync('git', ['rev-list', '--reverse', 'HEAD'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
  let seen = 0;
  for (const commit of commits) {
    const result = checkVendorRef(commit);
    if (result.message === 'nothing to compare') continue;
    seen += 1;
    assert.equal(result.ok, true, `${commit}\n${result.message}`);
  }
  assert.ok(seen >= 4, `expected several commits with vendor urls, saw ${seen}`);
});
