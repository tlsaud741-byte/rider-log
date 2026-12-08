/* sw.js의 const V는 미리 담는 파일과 CDN 주소의 sha256 앞 12자다.
   손잡이 번호(golmok-v7, golmok-v9)는 두 PR이 서로 다른 숫자를 골라도 테스트가 통과한다. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function quotedList(swSource, constName) {
  const m = swSource.match(new RegExp('const ' + constName + ' = \\[([\\s\\S]*?)\\];'));
  if (!m) throw new Error(constName + ' list missing');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

function cacheName(root, swSource) {
  const h = crypto.createHash('sha256');
  for (const name of quotedList(swSource, 'FILES')) {
    h.update('file\0');
    h.update(name);
    h.update('\0');
    if (name !== './') h.update(fs.readFileSync(path.join(root, name)));
    h.update('\0');
  }
  for (const url of quotedList(swSource, 'CDN')) {
    h.update('cdn\0');
    h.update(url);
    h.update('\0');
  }
  return 'golmok-' + h.digest('hex').slice(0, 12);
}

module.exports = { cacheName, quotedList };
