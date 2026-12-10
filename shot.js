/* 스크린샷으로 수입 입력. 글자 읽기(OCR)는 폰 안에서 하고, 읽은 글자를 숫자로 바꾸는 식은 테스트가 같이 쓴다.
   쿠팡이츠 "내 수입"(주간)과 배민커넥트 홈(하루) 화면을 안다. 읽은 값은 저장 전에 사용자가 고친다. */
(function (g) {
  'use strict';

  var AMT = /(\d{1,3}(?:,\d{3})+|\d+)\s*원/;
  var DATE = /(?:^|[^\d])(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/;
  var CNT = /(\d{1,3})\s*건/;

  function toNum(s) { return Number(String(s).replace(/,/g, '')) || 0; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // 화면에는 연도가 없다. 오늘보다 미래 날짜면 작년으로 본다.
  function dayOf(m, d, now) {
    var y = now.getFullYear();
    if (new Date(y, m - 1, d).getTime() > now.getTime() + 864e5) y -= 1;
    return y + '-' + pad(m) + '-' + pad(d);
  }

  function kind(text) {
    if (/일별\s*배달\s*수수료|미션\s*보너스|내\s*수입/.test(text)) return 'coupang';
    if (/완료\s*건수|정산\s*내역|배달\s*미션/.test(text)) return 'baemin';
    return '';
  }

  function parseCoupang(text, now) {
    var lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var sec = '', days = [], bonus = [], total = 0, totalCnt = 0;
    for (var i = 0; i < lines.length; i++) {
      var L = lines[i];
      if (/일별/.test(L)) { sec = 'day'; continue; }
      if (/미션\s*보너스/.test(L)) { sec = 'bonus'; continue; }
      if (/추가\s*수입|친구\s*초대/.test(L)) { sec = 'end'; continue; }
      var d = DATE.exec(L), a = AMT.exec(L);
      if (!sec) {
        // 맨 위 카드: 총 수입 금액과 배달 건수
        if (a && !d && !total) total = toNum(a[1]);
        var c0 = /배달\s*(\d+)\s*건/.exec(L);
        if (c0 && !d && !totalCnt) totalCnt = Number(c0[1]);
        continue;
      }
      if (!d || !a) continue;
      var m = Number(d[1]), dd = Number(d[2]);
      if (m < 1 || m > 12 || dd < 1 || dd > 31) continue;
      // 줄 끝의 금액이 그 줄의 금액이다 ("3건에 12,0..." 처럼 잘린 글자 뒤)
      var all = L.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*원/g) || [];
      var amt = toNum(AMT.exec(all[all.length - 1])[1]);
      var day = dayOf(m, dd, now);
      if (sec === 'day') {
        var c = /(\d+)\s*건/.exec(L);
        days.push({ day: day, cnt: c ? Number(c[1]) : null, amt: amt });
      } else if (sec === 'bonus') {
        bonus.push({ day: day, amt: amt });
      }
    }
    return { kind: 'coupang', total: total, totalCnt: totalCnt, days: days, bonus: bonus };
  }

  function parseBaemin(text, now) {
    var i = text.search(/완료\s*건수/), t = i >= 0 ? text.slice(i) : text;
    var c = CNT.exec(t), a = AMT.exec(t);
    return { kind: 'baemin', cnt: c ? Number(c[1]) : 0, amt: a ? toNum(a[1]) : 0, day: dayOf(now.getMonth() + 1, now.getDate(), now), dayKnown: false };
  }

  function parse(text, now) {
    now = now || new Date();
    var k = kind(text);
    if (k === 'coupang') return parseCoupang(text, now);
    if (k === 'baemin') return parseBaemin(text, now);
    return null;
  }

  // 여러 장을 하나로. 날짜별 줄은 합치고, 보너스는 줄이 가장 많이 읽힌 한 장만 쓴다
  // (같은 보너스가 두 화면에 겹쳐 찍히기 때문에 더하면 두 번 센다).
  function mergeCoupang(list) {
    var map = {}, total = 0, totalCnt = 0, best = [];
    list.forEach(function (r) {
      if (r.total) total = r.total;
      if (r.totalCnt) totalCnt = r.totalCnt;
      r.days.forEach(function (x) { if (!map[x.day] || (map[x.day].cnt == null && x.cnt != null)) map[x.day] = x; });
      if (r.bonus.length > best.length) best = r.bonus;
    });
    var days = Object.keys(map).sort().map(function (k) { return map[k]; });
    // 건수 한 곳만 못 읽었으면 총 건수에서 뺀다
    var miss = days.filter(function (x) { return x.cnt == null; });
    if (miss.length === 1 && totalCnt) {
      var known = days.reduce(function (a, x) { return a + (x.cnt || 0); }, 0);
      if (totalCnt - known >= 0) miss[0].cnt = totalCnt - known;
    }
    days.forEach(function (x) { if (x.cnt == null) x.cnt = 0; });
    var rows = days.map(function (x) { return { day: x.day, plat: '쿠팡이츠', cnt: x.cnt, amt: x.amt, promo: 0 }; });
    best.forEach(function (b) {
      var r = rows.filter(function (x) { return x.day === b.day; })[0];
      if (!r) { r = { day: b.day, plat: '쿠팡이츠', cnt: 0, amt: 0, promo: 0 }; rows.push(r); }
      r.promo += b.amt;
    });
    rows.sort(function (a, b) { return a.day < b.day ? -1 : 1; });
    var sum = rows.reduce(function (a, x) { return a + x.amt + x.promo; }, 0);
    var cnt = rows.reduce(function (a, x) { return a + x.cnt; }, 0);
    return { rows: rows, total: total, sum: sum, totalOk: !!total && sum === total, cntOk: !totalCnt || cnt === totalCnt };
  }

  // 여러 화면의 읽은 결과를 저장용 줄로 만든다.
  function build(results) {
    var cp = results.filter(function (r) { return r && r.kind === 'coupang'; });
    var bm = results.filter(function (r) { return r && r.kind === 'baemin'; });
    var rows = [], notes = [], ok = true;
    if (cp.length) {
      var m = mergeCoupang(cp);
      rows = rows.concat(m.rows);
      if (!m.total) { notes.push('쿠팡 총 수입을 못 읽어서 합계를 확인하지 못했어요. 숫자를 눈으로 확인해 주세요.'); ok = false; }
      else if (m.totalOk) notes.push('쿠팡 합계 ' + m.total.toLocaleString('ko-KR') + '원이 날짜별 합과 맞아요.');
      else { notes.push('쿠팡 총 수입 ' + m.total.toLocaleString('ko-KR') + '원과 읽은 합 ' + m.sum.toLocaleString('ko-KR') + '원이 달라요. 빠진 줄이 있을 수 있으니 미션 보너스 화면도 같이 올려 보세요.'); ok = false; }
      if (!m.cntOk) { notes.push('건수 합이 총 건수와 달라요.'); ok = false; }
    }
    bm.forEach(function (r) {
      if (!r.amt) { notes.push('배민 수입을 못 읽었어요.'); ok = false; return; }
      rows.push({ day: r.day, plat: '배민', cnt: r.cnt, amt: r.amt, promo: 0, dayKnown: false });
      notes.push('배민 화면에는 날짜가 없어서 오늘로 넣었어요. 어제 탭이면 날짜를 고쳐 주세요.');
    });
    return { rows: rows, notes: notes, ok: ok };
  }

  // ---- 브라우저에서만: 사진을 선명하게 하고 글자 읽기 ----
  // 회색 작은 글씨(건수)가 흰 바탕에서 잘 안 읽히므로, 밝은 회색 이하를 검정으로 끌어내린다.
  function prep(file) {
    return createImageBitmap(file).then(function (bmp) {
      var s = Math.min(1, 1600 / bmp.width), w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, w, h);
      var im = cx.getImageData(0, 0, w, h), p = im.data;
      for (var i = 0; i < p.length; i += 4) {
        var v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
        v = v < 190 ? 0 : v > 235 ? 255 : (v - 190) * 255 / 45;
        p[i] = p[i + 1] = p[i + 2] = v;
      }
      cx.putImageData(im, 0, 0);
      return new Promise(function (ok) { cv.toBlob(ok, 'image/png'); });
    });
  }

  var worker = null;
  function loadLib() {
    if (g.Tesseract) return Promise.resolve();
    return new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = ok; s.onerror = function () { no(new Error('lib')); };
      document.head.appendChild(s);
    });
  }
  function getWorker(onProg) {
    if (worker) return worker;
    worker = loadLib().then(function () {
      return g.Tesseract.createWorker('kor', 1, { logger: function (m) { if (onProg) onProg(m); } });
    }).catch(function (e) { worker = null; throw e; });
    return worker;
  }
  function read(file, onProg) {
    return Promise.all([prep(file), getWorker(onProg)]).then(function (a) {
      return a[1].recognize(a[0]);
    }).then(function (r) { return r.data.text; });
  }

  g.GolmokShot = { parse: parse, build: build, read: read, kind: kind };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.GolmokShot;
})(typeof globalThis !== 'undefined' ? globalThis : this);
