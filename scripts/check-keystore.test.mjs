import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PIN, checkKeystore } from './check-keystore.mjs';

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

function aliasOverPin(payload) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ks-alias-'));
  const out = path.join(dir, 'alias.tar.gz');
  const blob = path.join(dir, 'payload.bin');
  writeFileSync(blob, payload);
  const py = `
import io, sys, tarfile
src, dst, blob = sys.argv[1:]
payload = open(blob, 'rb').read()
with tarfile.open(src, 'r:gz') as inn, tarfile.open(dst, 'w:gz') as out:
    for member in inn.getmembers():
        if member.isfile():
            out.addfile(member, inn.extractfile(member))
        else:
            out.addfile(member)
    info = tarfile.TarInfo('./android/app/golmok-pilot.keystore')
    info.size = len(payload)
    out.addfile(info, io.BytesIO(payload))
`;
  execFileSync('python3', ['-c', py, realTar, out, blob]);
  return { dir, out };
}

test('a ./ member that tar xzf extracts over the pinned name fails', () => {
  const { dir, out } = aliasOverPin(Buffer.from('not-the-release-key'));
  try {
    const exact = execFileSync('tar', ['-xOzf', out, 'android/app/golmok-pilot.keystore']);
    assert.equal(createHash('sha256').update(exact).digest('hex'), PIN);
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /tar xzf/);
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

test('a later storeFile assignment beats a commented copy of the string', () => {
  const { dir, out } = repack(dir => {
    const gradle = path.join(dir, 'android/app/build.gradle');
    const text = readFileSync(gradle, 'utf8').replace(
      "storeFile file('golmok-pilot.keystore')",
      "// storeFile file('golmok-pilot.keystore')\n            storeFile file('other.keystore')"
    );
    writeFileSync(gradle, text);
  });
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /other\.keystore/);
    assert.match(result.message, /golmok-pilot\.keystore/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release uses the last signingConfig, not a string left in a comment', () => {
  const { dir, out } = repack(dir => {
    const gradle = path.join(dir, 'android/app/build.gradle');
    const text = readFileSync(gradle, 'utf8').replace(
      /release\s*\{[^}]*\}/,
      'release { minifyEnabled false; /* signingConfig signingConfigs.pilot */ signingConfig signingConfigs.other }'
    );
    writeFileSync(gradle, text);
  });
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /signingConfigs\.other/);
    assert.match(result.message, /golmok-pilot\.keystore/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function appendGradle(extra) {
  return repack(dir => {
    const gradle = path.join(dir, 'android/app/build.gradle');
    writeFileSync(gradle, `${readFileSync(gradle, 'utf8')}\n${extra}\n`);
  });
}

test('a storeFile call must end at the closing parenthesis', () => {
  const cases = [
    "storeFile file('golmok-pilot.keystore').replace('golmok-pilot', 'other')",
    "storeFile file('golmok-pilot.keystore') + '.bak'",
    "storeFile file('golmok-pilot.keystore' + '.bak')"
  ];
  for (const line of cases) {
    const { dir, out } = repack(dir => {
      const gradle = path.join(dir, 'android/app/build.gradle');
      const text = readFileSync(gradle, 'utf8').replace("storeFile file('golmok-pilot.keystore')", line);
      writeFileSync(gradle, text);
    });
    try {
      const result = checkKeystore(out);
      assert.equal(result.ok, false, line);
      assert.match(result.message, /file\('golmok-pilot\.keystore'\)/);
      assert.match(result.message, /\.replace|\+/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('a dotted storeFile assignment after the block fails', () => {
  const { dir, out } = appendGradle("android.signingConfigs.pilot.storeFile = file('other.keystore')");
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /블록 밖 storeFile/);
    assert.match(result.message, /golmok-pilot\.keystore/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getByName signing assignment fails', () => {
  const { dir, out } = appendGradle("android.signingConfigs.getByName('pilot').storeFile = file('other.keystore')");
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /getByName/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('apply from fails because the imported script can retarget release signing', () => {
  const { dir, out } = appendGradle("apply from: 'other-signing.gradle'");
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /apply from/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a signingConfig assignment outside the release block fails', () => {
  const { dir, out } = appendGradle('android.buildTypes.release.signingConfig = android.signingConfigs.other');
  try {
    const result = checkKeystore(out);
    assert.equal(result.ok, false);
    assert.match(result.message, /블록 밖 signingConfig/);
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
