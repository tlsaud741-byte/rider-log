'use strict';
// 가짜 기록 → 앱과 같은 내보내기 파일 (rules.js exportFiles) → avprep 가공까지
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const G = require('./gen.js'), P = require('./props.js'), { rng } = G;
const H = P.H, R = P.R;
const SENT = 777777; // 수입 표시용 가짜 금액: 어디에도 새어 나가면 안 되는 숫자
const iso = t => new Date(t).toISOString().replace('Z', '+09:00').replace(/^(\d{4}-\d\d-\d\dT)(\d\d)/, (m, a, hh) => a + hh); // 시각 변환은 아래 isoKst 사용
const isoKst = t => { const d = new Date(t + 9 * 3600e3); return d.toISOString().replace('Z', '+09:00'); };

function makeData(sc, seed, drive) {
  const r = rng(seed ^ 0x5eed);
  const pts = G.sorted(sc.pts).filter(p => p.acc != null ? true : true);
  const visits = H.classifyStops(H.findVisits(pts, sc.gaps), H.findWaits(pts, H.findVisits(pts, sc.gaps)), {});
  const halts = [];
  for (let i = 0; i < pts.length; i++) {
    if (!(pts[i].spd != null && pts[i].spd < 0.5)) continue;
    let j = i; while (j + 1 < pts.length && pts[j + 1].trip === pts[i].trip && pts[j + 1].spd != null && pts[j + 1].spd < 0.5 && pts[j + 1].t - pts[j].t < 5000) j++;
    const sec = Math.round((pts[j].t - pts[i].t) / 1000);
    if (sec >= 8) halts.push({ t: pts[i].t, end: pts[j].t, trip: pts[i].trip, sec, lat: pts[i].lat, lon: pts[i].lon });
    i = j;
  }
  const bumps = [];
  for (const p of pts) if (p.spd != null && p.spd > 3 && r.chance(0.01)) bumps.push({ t: p.t, trip: p.trip, lat: p.lat, lon: p.lon, acc: p.acc, spd: p.spd, g: 2.2, ms2: r.range(18, 60), kind: 'bump' });
  const book = H.doorBook(null, visits);
  return {
    pts, bumps, gaps: sc.gaps, halts, decels: [], vmax: 55, visits, doors: book.doors, raw: [],
    trips: sc.trips.map(t => ({ id: t.id, t: t.t, end: t.end, dist: 1000, src: 'app' })),
    wl: [], wd: {}, inc: [{ day: '2026-12-12', kind: 'inc', plat: '배민', cnt: 5, amt: SENT, promo: SENT + 1, memo: '수입' + SENT }],
    stops: [{ id: 1, t: pts[0] ? pts[0].t : 0, trip: 1, lat: 37.5, lon: 126.9, acc: 5, tags: ['출입구'], memo: '쪽문, "따옴표"\n줄바꿈 =SUM(1)' }],
    drive: !!drive, now: 1e12
  };
}
const hh = { iso: isoKst, hzKind: b => b.kind || 'bump', wxName: c => '' };

function writeDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-in-'));
  for (const [n, c] of files) fs.writeFileSync(path.join(dir, n), c);
  return dir;
}
function runAvprep(dir) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-out-'));
  const r = spawnSync('python3', ['-I', path.join(__dirname, '..', '..', 'tools', 'avprep.py'), out, dir], { encoding: 'utf8' });
  return { out, r };
}
function readCsv(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim().split('\n');
  const head = txt[0].split(',');
  return txt.slice(1).map(l => { const v = l.split(','); const o = {}; head.forEach((h, i) => o[h] = v[i]); return o; });
}
const hv = H.hav;
/* 남에게 줘도 되는 층(shareable)이 지켜야 할 것 */
function checkAv(sc, data, label) {
  const errs = [];
  const files = R.exportFiles({ ...data, drive: true }, hh);
  const dir = writeDir(files);
  const { out, r } = runAvprep(dir);
  if (r.status !== 0) { if (/점이 없어요/.test(r.stderr + r.stdout) && !data.pts.length) return errs; return [label + ' avprep 실패: ' + (r.stderr || r.stdout).split('\n').slice(-3).join(' | ')]; }
  const sh = path.join(out, 'shareable');
  const all = [];
  for (const f of fs.readdirSync(sh)) {
    const txt = fs.readFileSync(path.join(sh, f), 'utf8');
    if (txt.includes(String(SENT))) errs.push(label + ' ' + f + ' 에 수입 숫자가 샘');
    if (/\b(nan|inf|None|undefined)\b/i.test(txt)) errs.push(label + ' ' + f + ' 에 NaN/None');
    if (f.endsWith('.csv')) for (const row of readCsv(path.join(sh, f))) if ('la' in row) all.push({ f, lat: +row.la, lon: +row.lo });
  }
  for (const f of fs.readdirSync(path.join(out, 'private'))) if (fs.readFileSync(path.join(out, 'private', f), 'utf8').includes(String(SENT))) errs.push(label + ' private/' + f + ' 에 수입 숫자가 샘');
  // 운행 처음·끝(집·기지) 100m 안에 shareable 점이 없어야 한다 (정상: 200m 안은 뺌)
  // 진짜 집·기지 위치 = 가짜 기록을 만들 때 정한 운행 시작·끝. 단, 그 자리에서 찍힌 쓸 만한 GPS 점이 한 개도 없으면(처음부터 GPS가 튄 운행) 가공 도구가 알 방법이 없어 뺀다.
  const ends = [];
  for (const tr of sc.trips) {
    const a = data.pts.filter(p => p.trip === tr.id && (p.acc == null || p.acc <= 50));
    if (!a.length || tr.ex == null) continue;
    const s = G.toLL(tr.x, tr.y), e = G.toLL(tr.ex, tr.ey);
    if (hv(a[0], s) < 150) ends.push(s);
    if (hv(a[a.length - 1], e) < 150) ends.push(e);
  }
  const leak = {};
  for (const q of all) for (const e of ends) if (hv(q, e) < 100) { leak[q.f] = (leak[q.f] || 0) + 1; break; }
  for (const f of Object.keys(leak)) errs.push(label + ' ' + f + ' 에서 운행 시작·끝 100m 안 점 ' + leak[f] + '개 (집·기지 노출)');
  // 손님 집(문) 30m 안
  const doors = [];
  for (const v of data.visits) { if (v.elat != null && v.walk >= H.WALK_MIN_M) doors.push({ lat: v.elat, lon: v.elon }); if (v.dlat != null && v.walk >= H.WALK_MIN_M) doors.push({ lat: v.dlat, lon: v.dlon }); }
  const dl = {};
  for (const q of all) for (const e of doors) if (hv(q, e) < 25) { dl[q.f] = (dl[q.f] || 0) + 1; break; }
  for (const f of Object.keys(dl)) errs.push(label + ' ' + f + ' 에서 손님 집 문 25m 안 점 ' + dl[f] + '개');
  return errs;
}
module.exports = { makeData, checkAv, SENT, hh };
