// 앱 안 음성 인식이 읽은 글(한 줄에 "이름<탭>글")이 정산에 맞게 적히는지 본다. 사용: node test/voice/check.js <결과 파일>
// 소리 파일은 컴퓨터가 만든 목소리(Supertonic 3)라 사람 말의 정확도를 재는 것은 아니고, 폰마다 똑같이 도는지 보는 것이다.
'use strict';
const fs = require('fs'), path = require('path');
const R = require(path.join(__dirname, '../../rules.js')), want = require('./expect.json');
let bad = 0; const seen = {};
for (const l of fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) {
  const m = l.match(/^([a-z])(?:\.wav)?\t(.*)$/); if (!m || !want[m[1]]) continue;
  const [said, cat, cnt, amt, promo] = want[m[1]], r = R.parseVoice(m[2], '2026-12-29');
  const ok = r.length === 1 && r[0].cat === cat && r[0].cnt === cnt && r[0].amt === amt && r[0].promo === promo && !r[0].unclear && !r[0].guess;
  seen[m[1]] = 1; if (!ok) bad++;
  console.log((ok ? 'OK   ' : 'BAD  ') + said + ' → ' + m[2] + (ok ? '' : ' ' + JSON.stringify(r)));
}
for (const k in want) if (!seen[k]) { bad++; console.log('BAD  ' + want[k][0] + ' → 결과 없음'); }
process.exit(bad ? 1 : 0);
