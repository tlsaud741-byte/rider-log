#!/usr/bin/env node
// 크게 돌리기: node test/fuzz/big.js [횟수=10000] [시작씨앗=1]
// 실패한 씨앗은 test/fuzz/failures.json 에 남긴다. 고칠 때는 그 씨앗을 regress.json 에 옮겨 영구 시험으로 만든다.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const G = require('./gen.js'), P = require('./props.js'), E = require('./exp.js');
const N = +process.argv[2] || 10000, S0 = +process.argv[3] || 1;
const fails = [];
const seen = {};
const t0 = Date.now();
for (let s = S0; s < S0 + N; s++) {
  const sc = G.ride(s, { chaos: 0.5, big: s % 200 === 0 });
  const errs = [...P.checkVisits(sc, 'seed ' + s + ' 시간순', G.sorted(sc.pts)), ...P.checkVisits(sc, 'seed ' + s + ' 뒤죽박죽', sc.pts), ...P.checkSensors(s, G.rng(s * 7919)).map(e => 'seed ' + s + ' ' + e)];
  if (s % 25 === 0) { const d = E.makeData(G.ride(s, { chaos: 0.4 }), s, true); errs.push(...E.checkAv(G.ride(s, { chaos: 0.4 }), d, 'avprep seed ' + s)); }
  for (const e of errs) { const k = e.replace(/seed \d+ ?/, '').replace(/[-\d.]+/g, 'N').slice(0, 80); (seen[k] ||= []).push(s); fails.push({ seed: s, why: e }); }
  if (s % 1000 === 0) console.log(s, '…', ((Date.now() - t0) / 1000).toFixed(0) + '초, 실패 ' + fails.length);
}
fs.writeFileSync(path.join(__dirname, 'failures.json'), JSON.stringify(fails.slice(0, 500), null, 1));
console.log('끝. 기록 ' + N + '개, 실패 ' + fails.length + '건 (' + ((Date.now() - t0) / 1000).toFixed(0) + '초)');
for (const k of Object.keys(seen)) console.log(seen[k].length + '건', k, '예: seed', seen[k].slice(0, 3).join(','));
process.exit(fails.length ? 1 : 0);
