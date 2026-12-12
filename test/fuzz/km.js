'use strict';
// app.js 의 거리 계산 두 군데를 그대로 옮긴 것. test/fuzz.test.js 가 app.js 에 같은 줄이 있는지 확인한다(어긋나면 실패).
const fs = require('node:fs'), path = require('node:path');
const H = require('./props.js').H;
const hav = H.hav;

// app.js:153  운행 중 실시간 거리 (S.dist). 점은 도착 순서대로.
const LIVE_LINE = 'if (d > Math.max(3, f.acc * 0.5) && d / dt < 45 && !(gpsSpd != null && gpsSpd >= 0 && gpsSpd < 0.5)) { S.dist += d; S.lastGood = { ...f, t }; }';
function liveDist(fixes) {
  let dist = 0, lastGood = null;
  for (const f of fixes) {
    if (f.acc == null) continue; // 앱은 Math.round(accuracy) 라 늘 숫자
    if (lastGood && f.acc <= 35) {
      const d = hav(lastGood, f), dt = (f.t - lastGood.t) / 1000;
      if (d > Math.max(3, f.acc * 0.5) && d / dt < 45 && !(f.spd != null && f.spd >= 0 && f.spd < 0.5)) { dist += d; lastGood = { ...f }; }
    } else if (f.acc <= 35) lastGood = { ...f };
  }
  return dist;
}
// app.js:1048 / 1588  지난 기록의 거리 (같은 운행 안에서 이웃 점끼리, 500m 넘는 건너뜀은 뺌)
const POST_LINE = 'let dist = 0, last = null; for (const p of good) { if (last && p.trip === last.trip) { const d = hav(last, p); if (d < 500 && !(p.spd != null && p.spd >= 0 && p.spd < 0.5)) dist += d; } last = p; }';
function postDist(pts) {
  let dist = 0, last = null;
  for (const p of pts) { if (p.acc > 35 || p.lat == null) continue; if (last && p.trip === last.trip) { const d = hav(last, p); if (d < 500 && !(p.spd != null && p.spd >= 0 && p.spd < 0.5)) dist += d; } last = p; }
  return dist;
}
function appHasLines() {
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
  return { live: js.includes(LIVE_LINE), post: js.includes(POST_LINE) };
}
module.exports = { liveDist, postDist, appHasLines, LIVE_LINE };
