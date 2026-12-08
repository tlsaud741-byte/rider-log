const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const { cacheName } = require('./cache-name');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('the page, worker, and APK copy all load logic.js', () => {
  const html = read('index.html');
  const sw = read('sw.js');
  const yml = read('.github/workflows/apk.yml');
  const expected = cacheName(root, sw);
  assert.match(html, /<script src="logic\.js"><\/script>\s*<script src="app\.js"><\/script>/);
  assert.match(sw, /logic\.js/);
  assert.match(sw, new RegExp("const V = '" + expected + "';"), 'set const V to ' + expected);
  assert.match(yml, /logic\.js/);
});

test('app.js calls the shared recording functions', () => {
  const app = read('app.js');
  for (const name of ['analyze', 'findVisits', 'isBump', 'countsTowardDistance', 'bumpRecord', 'motionMagnitude', 'buildExport', 'openDatabase', 'readRange', 'hav', 'DEFAULT_BUMP_MS2', 'STORES']) {
    assert.match(app, new RegExp('GolmokLogic\\.' + name));
  }
  assert.equal(app.includes('hiddenAt'), false);
  assert.equal(app.includes('stops: 0'), false);
});

test('CI runs typecheck, lint, and tests before the APK build and release', () => {
  const yml = read('.github/workflows/apk.yml');
  assert.match(yml, /push:[\s\S]*branches: \[main\]/);
  assert.match(yml, /pull_request:/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /needs: check/);
  assert.match(yml, /npm run typecheck/);
  assert.match(yml, /npm run lint/);
  assert.match(yml, /npm test/);
  assert.match(yml, /github\.ref == 'refs\/heads\/main'/);
  assert.match(yml, /github\.ref != 'refs\/heads\/main'/);
});
