'use strict';
// 블랙박스(대시캠) 연결 계산 부분 무작위 시험: 파일 이름 읽기, 영상 구간 만들기, 위험 순간에 맞는 영상 고르기, 카메라 시계, '이미 물어봄' 기록
const { H } = require('./props.js');
const { rng } = require('./gen.js');
const pad = n => String(n).padStart(2, '0');
function name(R, o) {
  const y = pad(R.int(20, 30)), mo = pad(o.badDate ? R.int(0, 99) : R.int(1, 12)), d = pad(o.badDate ? R.int(0, 99) : R.int(1, 28));
  const h = pad(o.badDate ? R.int(0, 99) : R.int(0, 23)), mi = pad(R.int(0, 59)), s = pad(R.int(0, 59));
  return R.pick(['REC', 'GSR', 'rec', 'gsr']) + '_' + y + mo + d + '-' + h + mi + s + R.pick(['F', 'R', 'f']) + '.TS';
}
function check(seed) {
  const R = rng(seed), errs = [];
  const E = m => errs.push('seed ' + seed + ': ' + m);
  try {
    // 1) 파일 이름: 날짜가 말이 되는 이름만 받아야 한다
    for (let i = 0; i < 40; i++) {
      const bad = R.chance(0.5), n = name(R, { badDate: bad }), p = H.parseClipName(n);
      if (p) {
        const d = new Date(p.start + 9 * 3600e3), m = /_(\d\d)(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(n);
        const same = d.getUTCFullYear() % 100 === +m[1] && d.getUTCMonth() + 1 === +m[2] && d.getUTCDate() === +m[3] && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5] && d.getUTCSeconds() === +m[6];
        if (!same) E('말이 안 되는 날짜 이름을 받아들여 다른 시각으로 바꿈: ' + n);
      }
    }
    for (const junk of [null, undefined, '', 0, {}, [], 'x', 'REC_.TS', '/a/b/REC_261212-101010F.TS.bak']) if (H.parseClipName(junk) && !/^REC_\d{6}-\d{6}[FR]\.TS$/i.test(String(junk).split('/').pop())) E('쓰레기 이름 받음');
    // 2) 영상 구간
    const files = [];
    for (let i = 0; i < R.int(0, 60); i++) files.push(R.chance(0.1) ? R.pick([null, undefined, {}, { name: 5 }, { name: 'x' }]) : { name: name(R, {}), folder: R.pick([undefined, 'Normal', 'GSR', 'Event']) });
    const ranges = H.clipRanges(files);
    for (const c of ranges) { if (!(c.end > c.start)) E('영상 끝이 시작보다 앞'); if (c.end - c.start > 600000) E('영상이 10분보다 김'); }
    // 3) 위험 순간에 맞는 영상: 정답은 모든 구간을 직접 훑어서 구한다
    const events = []; for (let i = 0; i < R.int(0, 30); i++) events.push(R.chance(0.15) ? R.pick([null, {}, { t: NaN }, { t: 'x' }, { t: Infinity }]) : { t: (ranges.length && R.chance(0.7) ? R.pick(ranges).start + R.int(-5, 90) * 1000 : 1.79e12 + R.int(0, 1e8)) });
    const skew = R.pick([0, 0, 5000, -5000, 60000, NaN, 'x', null, Infinity]);
    const got = H.clipsForEvents(files, events, skew), sk = typeof skew === 'number' && isFinite(skew) ? skew : 0;
    const want = new Set();
    for (const ev of events) if (ev && typeof ev.t === 'number' && isFinite(ev.t)) for (const c of ranges) if (ev.t + sk >= c.start && ev.t + sk < c.end) want.add(c.folder + '/' + c.name);
    const have = got.map(c => c.folder + '/' + c.name);
    if (new Set(have).size !== have.length) E('같은 영상이 두 번 뽑힘');
    for (const w of want) if (!have.includes(w)) E('위험 순간이 든 영상을 놓침 ' + w);
    for (const h of have) if (!want.has(h)) E('위험 순간이 없는 영상을 뽑음 ' + h);
    // 4) 카메라 시계
    const raws = [null, undefined, '', '<time>2026-12-12 10:00:00</time>', '<date>2026-13-45 99:99:99</date>', '<x>2026-12-12T10:00:00', R.pick(['a', 'b']).repeat(R.int(0, 5000))];
    for (const raw of raws) { const c = H.cameraClock(raw, files); if (c.camera != null && !Number.isFinite(c.camera)) E('카메라 시각이 숫자가 아님'); if (/2026-13-45/.test(String(raw)) && c.source === '목록의 시각') E('없는 날짜(13월 45일)를 카메라 시각으로 믿음'); }
    // 5) '이미 물어봄' 기록
    let prev = R.pick(['', undefined, null, 'a', 'a,b', ['a', 'b']]);
    const day = R.pick(['2026-12-12', '2026-12-13', '', null]);
    const once = H.markAsked(prev, day), twice = H.markAsked(once, day);
    if (once !== twice) E('같은 날을 두 번 넣으면 달라짐');
    if (day && !H.askedOnDay([{ bbAsked: once }], day)) E('물어봤다고 적었는데 못 찾음');
    if (day && H.askedOnDay([{ bbAsked: H.dropAsked(once, day) }], day)) E('지웠는데 남아 있음');
    H.failedRetryDays([null, { bbFail: true, bbAsked: once }, {}, { bbFailDays: 'a,b' }]); H.offerLine(day, 3, '2026-12-12'); H.closeOfferDays([1, NaN, 'x', 1.7e12], t => day);
  } catch (e) { E('던짐: ' + e.message); }
  return errs;
}
module.exports = { check };
