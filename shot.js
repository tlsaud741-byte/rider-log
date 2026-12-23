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

  // 카메라로 찍으면 글자가 깨진다. 비슷한 글자를 같게 보고, 쉼표 자리에 끼는 점·물음표를 정리한다.
  function norm(t) {
    return String(t).replace(/[왼윈]/g, '원').replace(/(\d)\?(?=[,.]\d{3})/g, '$1')
      .replace(/(\d{1,3})\.(\d{3})(?=\s*원)/g, '$1,$2');
  }
  var WON = '(\\d{1,3}(?:,\\d{3})+|\\d+)\\s*원';
  function lastAmt(line) { var all = line.match(new RegExp(WON, 'g')); return all ? toNum(new RegExp(WON).exec(all[all.length - 1])[1]) : 0; }

  function kind(text) {
    if (/일별\s*배달\s*수수료|미션\s*보너스|내\s*수입/.test(text)) return 'coupang';
    if (/완료\s*시\s*최대/.test(text) || (/배달\s*미션/.test(text) && (text.match(/예정|진행|보상|종료/g) || []).length >= 2)) return 'mission';
    if (/전달\s*완료|운행일|[배매베태테]\S?[료로]\s*합/.test(text)) return 'list';
    if (/완료\s*건수|마이\s*페이|정산\s*내역|배달\s*미션/.test(text) || /\d\s*건[^\n]*\d\s*원/.test(text)) return 'baemin';
    return '';
  }

  // 화면 맨 위 "12/9 ~ 12/15". 월·일이 말이 되고 한 주 안팎일 때만 쓴다. 끝이 오늘 뒤여도 작년으로 돌리지 않는다.
  function periodOf(m1, d1, m2, d2, now) {
    if (m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) return null;
    var start = dayOf(m1, d1, now), y = Number(start.slice(0, 4)), end = y + '-' + pad(m2) + '-' + pad(d2);
    if (end < start) end = (y + 1) + '-' + pad(m2) + '-' + pad(d2);
    var span = (new Date(end).getTime() - new Date(start).getTime()) / 864e5;
    return span >= 0 && span <= 31 ? { start: start, end: end } : null;
  }

  function lastWon(L) {
    var re = new RegExp(WON, 'g'), m, last = null;
    while ((m = re.exec(L))) last = m;
    if (!last) return null;
    var prev = L.slice(0, last.index).replace(/\s+$/, '').slice(-1);
    return { amt: toNum(last[1]), minus: /[-−–—]/.test(prev) };
  }

  // 쿠팡이츠 "내 수입": 총 수입 → 일별 배달 수수료 → 미션 보너스 → 조정 내역(원천징수·산재보험, 마이너스).
  // 화면을 아래로 내려 찍으면 제목이 안 보이므로, 줄 내용으로 먼저 종류를 가리고 제목은 보조로 쓴다.
  function parseCoupang(text, now) {
    var lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var sec = '', days = [], bonus = [], adj = [], total = 0, totalCnt = 0, rowSeen = false, period = null;
    for (var i = 0; i < lines.length; i++) {
      var L = lines[i], d = DATE.exec(L), w = lastWon(L);
      if (d && (Number(d[1]) < 1 || Number(d[1]) > 12 || Number(d[2]) < 1 || Number(d[2]) > 31)) d = null;  // 깨진 날짜
      if (!w) {
        var pm = /(\d{1,2})\s*\/\s*(\d{1,2})\s*[~∼\-–]\s*(\d{1,2})\s*\/\s*(\d{1,2})/.exec(L);
        if (pm && !period) period = periodOf(Number(pm[1]), Number(pm[2]), Number(pm[3]), Number(pm[4]), now);
        if (/일별/.test(L)) sec = 'day';
        else if (/미션\s*보너스/.test(L)) sec = 'bonus';
        else if (/조정\s*내역/.test(L)) sec = 'adj';
        else if (/[추주]가\s*수입|친구\s*초대/.test(L)) sec = 'end';
        else if (!sec && !rowSeen) {
          var c0 = /배달\s*(\d+)\s*건/.exec(L);
          if (c0 && !totalCnt) totalCnt = Number(c0[1]);
        }
        continue;
      }
      if (/[추주]가\s*수입|최대\s*[\d, ]+원\s*더|더\s*받기|친구\s*초대/.test(L)) { sec = 'end'; continue; }
      if (sec === 'end') continue;
      if (!d && !sec) {
        // 맨 위 카드: 총 수입 금액
        if (!rowSeen && !total) total = w.amt;
        continue;
      }
      var day = d ? dayOf(Number(d[1]), Number(d[2]), now) : null, rest = d ? L.slice(d.index + d[0].length) : L, type = '';
      if (/원천|징수|산재|고용|보험|조정/.test(L) || /\d{1,2}\s*\/\s*\d{1,2}\s*[-~–]\s*\d{1,2}\s*\/\s*\d{1,2}/.test(rest)) type = 'adj';
      else if (/배달\s*\d+\s*건(?!에)/.test(L) && !/건에|\[/.test(L)) type = 'day';
      else if (/건에|\[|한정|미션/.test(L)) type = 'bonus';
      else type = sec === 'day' || sec === 'bonus' || sec === 'adj' ? sec : '';
      if (!type) continue;
      rowSeen = true;
      if (type === 'day') {
        var c = /(\d+)\s*건/.exec(L);
        days.push({ day: day, cnt: c ? Number(c[1]) : null, amt: w.amt });
      } else if (type === 'bonus') {
        bonus.push({ day: day, amt: w.amt });
      } else {
        var kindAdj = /원천|징수/.test(L) ? 'tax' : /산재|고용|보험/.test(L) ? 'ins' : 'etc';
        adj.push({ day: day, label: kindAdj, amt: (w.minus || kindAdj !== 'etc') ? -w.amt : w.amt });
      }
    }
    return { kind: 'coupang', total: total, totalCnt: totalCnt, days: days, bonus: bonus, adj: adj, period: period };
  }

  function today(now) { return dayOf(now.getMonth() + 1, now.getDate(), now); }

  function parseHome(text, now) {
    var lines = text.split(/\r?\n/), cnt = 0, amt = 0, i, m;
    for (i = 0; i < lines.length; i++) {
      m = /(\d{1,3})\s*건[^\n]*?(\d{1,3}(?:,\d{3})+|\d+)\s*원/.exec(lines[i]);
      if (m && !/최대/.test(lines[i])) { cnt = Number(m[1]); amt = toNum(m[2]); break; }
    }
    if (!amt) { i = text.search(/완료\s*건수/); var t = i >= 0 ? text.slice(i) : text, c = CNT.exec(t), a = AMT.exec(t); cnt = c ? Number(c[1]) : 0; amt = a ? toNum(a[1]) : 0; }
    return { kind: 'baemin', src: 'home', cnt: cnt, amt: amt, day: today(now), dayKnown: false };
  }

  // 배달내역: 운행일(날짜)·배달건·배달료 합계. 어두운 화면 사진은 글자가 많이 깨져서, 건수·날짜가 없으면 비워 둔다.
  function parseList(text, now) {
    var lines = text.split(/\r?\n/), amt = 0, cnt = 0, day = '', i, m;
    for (i = 0; i < lines.length; i++) {
      if (/[배매베태테]\S?[료로]\s*합|합\S?[계게]/.test(lines[i]) && lastAmt(lines[i])) { amt = lastAmt(lines[i]); break; }
    }
    m = /배달\s*건\D{0,8}?(\d{1,3})\s*건/.exec(text); if (m) cnt = Number(m[1]);
    m = /(\d{1,2})\s*월\s*(\d{1,2})\s*[일열]/.exec(text);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && Number(m[2]) >= 1 && Number(m[2]) <= 31) day = dayOf(Number(m[1]), Number(m[2]), now);
    if (!day) {
      // 주문마다 찍힌 시각(2026. 12. 10 19:42)에서 가장 많이 나온 날
      var cntBy = {}, re = /(20\d\d)\s*[.,]\s*(\d{1,2})\s*[.,]\s*(\d{1,2})\s+\d{1,2}[:;]\d{2}/g, best = 0;
      while ((m = re.exec(text))) { var mo = Number(m[2]), d = Number(m[3]); if (mo < 1 || mo > 12 || d < 1 || d > 31) continue; var k = m[1] + '-' + pad(mo) + '-' + pad(d); cntBy[k] = (cntBy[k] || 0) + 1; if (cntBy[k] > best) { best = cntBy[k]; day = k; } }
      if (best < 2) day = '';
    }
    return { kind: 'baemin', src: 'list', cnt: cnt, amt: amt, day: day || today(now), dayKnown: !!day };
  }

  // 배달미션: "11건 18,000원" 줄. "완료 시 최대 18,000원" 안내 줄은 건너뛴다.
  function parseMission(text, now) {
    var lines = text.split(/\r?\n/), rows = [], seen = {};
    for (var i = 0; i < lines.length; i++) {
      var L = lines[i];
      if (/최대/.test(L)) continue;
      var m = /(\d{1,3})\s*건\D{0,60}?(\d{1,3}(?:,\d{3})+|\d+)\s*원/.exec(L);
      if (!m) continue;
      var near = L + ' ' + (lines[i + 1] || '') + ' ' + (lines[i + 2] || ''),
        tm = /(\d{1,2}:\d\d)\s*[~\-]\s*(\d{1,2}:\d\d)/.exec(near),
        key = m[1] + '|' + m[2] + '|' + (tm ? tm[0] : '');
      if (seen[key]) continue; seen[key] = 1;
      rows.push({ cnt: Number(m[1]), amt: toNum(m[2]), time: tm ? tm[0] : '', word: /어제/.test(near) ? '어제' : /오늘/.test(near) ? '오늘' : '' });
    }
    return { kind: 'baemin_mission', rows: rows };
  }

  function parse(text, now) {
    now = now || new Date();
    text = norm(text);
    var k = kind(text);
    if (k === 'coupang') return parseCoupang(text, now);
    if (k === 'mission') return parseMission(text, now);
    if (k === 'list') return parseList(text, now);
    if (k === 'baemin') return parseHome(text, now);
    return null;
  }

  // 여러 장을 하나로. 날짜별 줄은 합치고, 보너스는 줄이 가장 많이 읽힌 한 장만 쓴다
  // (같은 보너스가 두 화면에 겹쳐 찍히기 때문에 더하면 두 번 센다).
  function mergeCoupang(list, now) {
    var map = {}, total = 0, totalCnt = 0, best = [], adj = [], period = null;
    list.forEach(function (r) {
      if (r.total) total = r.total;
      if (r.totalCnt) totalCnt = r.totalCnt;
      if (r.period && !period) period = r.period;
      r.days.forEach(function (x) { var k = x.day || '?'; if (!map[k] || (map[k].cnt == null && x.cnt != null)) map[k] = x; });
      if (r.bonus.length > best.length) best = r.bonus;
      if ((r.adj || []).length > adj.length) adj = r.adj;
    });
    // 날짜를 못 읽은 줄은 사진을 찍은 날(주 범위 안)로 넣고 사용자가 고치게 한다
    var t = today(now || new Date()), fb = !period ? t : t < period.start ? period.start : t > period.end ? period.end : t, undatedDay = false;
    var days = Object.keys(map).sort().map(function (k) { return map[k]; });
    // 건수 한 곳만 못 읽었으면 총 건수에서 뺀다
    var miss = days.filter(function (x) { return x.cnt == null; });
    if (miss.length === 1 && totalCnt) {
      var known = days.reduce(function (a, x) { return a + (x.cnt || 0); }, 0);
      if (totalCnt - known >= 0) miss[0].cnt = totalCnt - known;
    }
    days.forEach(function (x) { if (x.cnt == null) x.cnt = 0; });
    var rows = days.map(function (x) { if (!x.day) undatedDay = true; return { day: x.day || fb, plat: '쿠팡이츠', cnt: x.cnt, amt: x.amt, promo: 0 }; });
    best.forEach(function (b) {
      var r = b.day ? rows.filter(function (x) { return x.day === b.day; })[0] : (rows.length === 1 ? rows[0] : rows.filter(function (x) { return x.day === fb; })[0]);
      if (!r) { r = { day: b.day || fb, plat: '쿠팡이츠', cnt: 0, amt: 0, promo: 0 }; if (!b.day) undatedDay = true; rows.push(r); }
      r.promo += b.amt;
    });
    rows.sort(function (a, b) { return a.day < b.day ? -1 : 1; });
    var sum = rows.reduce(function (a, x) { return a + x.amt + x.promo; }, 0);
    var cnt = rows.reduce(function (a, x) { return a + x.cnt; }, 0);
    var adjSum = adj.reduce(function (a, x) { return a + x.amt; }, 0), net = sum + adjSum;
    // 총 수입은 원천징수·산재보험을 뺀 실수령이다. 날짜별 합 + 조정 = 총 수입이면 맞는 것.
    return { rows: rows, total: total, sum: sum, adj: adj, adjSum: adjSum, undatedDay: undatedDay, fb: fb, totalOk: !!total && (net === total || sum === total), viaAdj: !!total && adj.length > 0 && net === total, cntOk: !totalCnt || cnt === totalCnt };
  }

  // 한 화면을 여러 번(보정·띠) 읽은 coupang 결과를 하나로 합친다. 글자를 이어 붙여 한 번에 풀면
  // 같은 미션 줄이 여러 번 세어지고, 깨진 날짜("02/12")가 따로 줄을 만든다.
  function mode(arr) {
    var cnt = {}, best = 0, val = 0;
    arr.forEach(function (v) { if (!v) return; cnt[v] = (cnt[v] || 0) + 1; if (cnt[v] > best) { best = cnt[v]; val = v; } });
    return val;
  }
  function mergeParsed(list) {
    list = list.filter(Boolean);
    var total = mode(list.map(function (r) { return r.total; })), totalCnt = mode(list.map(function (r) { return r.totalCnt; }));
    var pk = mode(list.map(function (r) { return r.period ? r.period.start + '|' + r.period.end : ''; })), period = pk ? { start: pk.split('|')[0], end: pk.split('|')[1] } : null;
    // 주 범위 밖 날짜는 깨진 읽기이므로 날짜 없음으로 본다 ("2/4" 등).
    function ok(day) { return !!day && (!period || (day >= period.start && day <= period.end)); }
    // 같은 날(일)인데 달이 다르게 읽힌 것은 가장 많이 읽힌 달로 맞춘다. 한 주 안에서 같은 '일'은 같은 날이다.
    var freq = {};
    list.forEach(function (r) { r.days.concat(r.bonus, r.adj || []).forEach(function (x) { if (!ok(x.day)) return; var dd = x.day.slice(8); freq[dd] = freq[dd] || {}; freq[dd][x.day] = (freq[dd][x.day] || 0) + 1; }); });
    var canon = {};
    Object.keys(freq).forEach(function (dd) { var best = 0, key = ''; Object.keys(freq[dd]).forEach(function (k) { if (freq[dd][k] > best) { best = freq[dd][k]; key = k; } }); canon[dd] = key; });
    function fix(x) { return { day: ok(x.day) ? (canon[x.day.slice(8)] || x.day) : null, cnt: x.cnt, amt: x.amt, label: x.label }; }
    var dayMap = {}, undated = {};
    list.forEach(function (r) {
      r.days.forEach(function (x) {
        x = fix(x);
        if (!x.day) { undated[x.amt] = (undated[x.amt] || 0) + 1; return; }
        var cur = dayMap[x.day];
        if (!cur) dayMap[x.day] = { day: x.day, cnt: x.cnt, amts: [x.amt] };
        else { cur.amts.push(x.amt); if (cur.cnt == null && x.cnt != null) cur.cnt = x.cnt; }
      });
    });
    var days = Object.keys(dayMap).sort().map(function (k) { return { day: k, cnt: dayMap[k].cnt, amt: mode(dayMap[k].amts) }; });
    // 날짜를 못 읽은 줄: 이미 읽은 날의 금액이 아니고, 여러 번 읽힌(없으면 가장 많이 읽힌) 금액만 날짜 없는 하루로 둔다
    var known = days.map(function (x) { return String(x.amt); });
    var ua = Object.keys(undated).filter(function (k) { return known.indexOf(k) < 0; }).sort(function (x, y) { return undated[y] - undated[x]; });
    var keepU = ua.filter(function (k) { return undated[k] >= 2; });
    if (!keepU.length && ua.length) keepU = [ua[0]];
    keepU.forEach(function (k) { days.push({ day: null, cnt: null, amt: Number(k) }); });
    var daySum = days.reduce(function (a, x) { return a + x.amt; }, 0);
    var bl = list.map(function (r) { return r.bonus.map(fix); }), al = list.map(function (r) { return (r.adj || []).map(fix); });
    function sumOf(l) { return l.reduce(function (a, x) { return a + x.amt; }, 0); }
    function longest(ls) { var b = []; ls.forEach(function (l) { if (l.length > b.length) b = l; }); return b; }
    var adj = longest(al), adjS = sumOf(adj), bonus = longest(bl);
    // 합계에 맞는 미션 줄 묶음이 있으면 그것을 쓴다 (깨진 읽기를 거른다)
    if (total) {
      var hit = bl.filter(function (l) { return l.length && (daySum + sumOf(l) + adjS === total || daySum + sumOf(l) === total); })[0];
      if (hit) bonus = hit;
    }
    return { kind: 'coupang', total: total, totalCnt: totalCnt, days: days, bonus: bonus, adj: adj, period: period };
  }

  // 여러 화면의 읽은 결과를 저장용 줄로 만든다.
  function build(results, now) {
    var cp = results.filter(function (r) { return r && r.kind === 'coupang'; });
    var bm = results.filter(function (r) { return r && r.kind === 'baemin'; });
    var ms = results.filter(function (r) { return r && r.kind === 'baemin_mission'; });
    var rows = [], notes = [], ok = true;
    if (cp.length) {
      var m = mergeCoupang(cp, now);
      rows = rows.concat(m.rows);
      if (!m.total) { notes.push('쿠팡 총 수입을 못 읽어서 합계를 확인하지 못했어요. 숫자를 눈으로 확인해 주세요.'); ok = false; }
      else if (m.viaAdj) {
        var f = function (k) { return m.adj.filter(function (x) { return x.label === k; }).reduce(function (a, x) { return a + x.amt; }, 0); };
        var parts = [];
        if (f('tax')) parts.push('원천징수 ' + (-f('tax')).toLocaleString('ko-KR') + '원');
        if (f('ins')) parts.push('산재보험 ' + (-f('ins')).toLocaleString('ko-KR') + '원');
        notes.push('쿠팡 총 수입 ' + m.total.toLocaleString('ko-KR') + '원이 날짜별 합(미션 포함) ' + m.sum.toLocaleString('ko-KR') + '원 − 조정(' + (parts.join(', ') || '기타') + ')과 맞아요. 세금·보험은 앱이 따로 빼니 수입에는 그대로(빼기 전 금액) 넣었어요.');
      }
      else if (m.totalOk) notes.push('쿠팡 합계 ' + m.total.toLocaleString('ko-KR') + '원이 날짜별 합과 맞아요.');
      else if (!m.adj.length && m.sum > m.total) { notes.push('쿠팡 총 수입 ' + m.total.toLocaleString('ko-KR') + '원이 날짜별 합 ' + m.sum.toLocaleString('ko-KR') + '원보다 ' + (m.sum - m.total).toLocaleString('ko-KR') + '원 적어요. 원천징수·산재보험 같은 "조정 내역"이 빠진 것 같으니 그 부분이 보이는 화면도 같이 올려 보세요.'); ok = false; }
      else { notes.push('쿠팡 총 수입 ' + m.total.toLocaleString('ko-KR') + '원과 읽은 합 ' + m.sum.toLocaleString('ko-KR') + '원이 달라요. 빠진 줄이 있을 수 있으니 미션 보너스 화면도 같이 올려 보세요.'); ok = false; }
      if (!m.cntOk) { notes.push('건수 합이 총 건수와 달라요.'); ok = false; }
      if (m.undatedDay) { notes.push('쿠팡 날짜를 못 읽은 줄이 있어 ' + m.fb + ' 날짜로 넣었어요. 다른 날이면 되돌리고, 내 기록에서 그날을 눌러 다시 올려 주세요.'); ok = false; }
    }
    if (bm.length || ms.length) {
      var list = bm.filter(function (r) { return r.src === 'list'; })[0], home = bm.filter(function (r) { return r.src === 'home'; })[0] || bm.filter(function (r) { return !r.src; })[0];
      var base = list && list.amt ? list : home && home.amt ? home : null;
      var promo = 0, word = '';
      ms.forEach(function (r) { r.rows.forEach(function (x) { promo += x.amt; if (x.word) word = x.word; }); });
      if (!base && !promo) { notes.push('배민 수입을 못 읽었어요.'); ok = false; }
      else {
        var day = base ? base.day : today(new Date()), dayKnown = !!(base && base.dayKnown);
        if (!base) { var t = new Date(); if (word === '어제') t.setDate(t.getDate() - 1); day = today(t); dayKnown = !!word; }
        var cnt = (list && list.cnt) || (home && home.cnt) || 0;
        rows.push({ day: day, plat: '배민', cnt: cnt, amt: base ? base.amt : 0, promo: promo, dayKnown: dayKnown });
        if (list && home && list.amt && home.amt && list.amt !== home.amt) { notes.push('배민 배달내역 합계 ' + list.amt.toLocaleString('ko-KR') + '원과 홈 수입 ' + home.amt.toLocaleString('ko-KR') + '원이 달라요. 확인해 주세요.'); ok = false; }
        if (base && !dayKnown) notes.push('배민 화면에서 날짜를 못 찾아 ' + (word === '어제' ? '어제' : '오늘') + ' 날짜로 넣었어요. 다른 날이면 되돌리고, 내 기록에서 그날을 눌러 다시 올려 주세요.');
        if (!base) notes.push('배민 배달료(홈·배달내역 화면)는 읽지 못했어요. 미션만 넣었어요.');
        if (promo) notes.push('배민 미션 ' + promo.toLocaleString('ko-KR') + '원은 화면에 보인 금액이에요. 완료한 미션인지 확인해 주세요.');
      }
    }
    return { rows: rows, notes: notes, ok: ok };
  }

  // ---- 브라우저에서만: 사진을 선명하게 하고 글자 읽기 ----
  // 배경 밝기를 기준으로 그보다 꽤 어두운 것은 검정으로 끌어내린다.
  // 흰 바탕 캡처에서는 190~235 구간이 되어, 회색 작은 글씨(건수)도 또렷해진다. 카메라 사진은 배경이 덜 밝아서 구간이 같이 내려간다.
  // 어두운 화면(다크 모드)은 먼저 뒤집는다.
  function gray(bmp, maxw) {
    var s = Math.min(1, maxw / bmp.width), w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, w, h);
    return cv;
  }
  function filt(cv, mode) {
    var cx = cv.getContext('2d', { willReadFrequently: true }), im = cx.getImageData(0, 0, cv.width, cv.height), p = im.data, n = p.length / 4, hist = new Array(256).fill(0), i, v;
    for (i = 0; i < p.length; i += 4) { v = Math.round(0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]); p[i] = v; hist[v]++; }
    function pct(q, h) { var c = 0; for (var k = 0; k < 256; k++) { c += h[k]; if (c >= n * q) return k; } return 255; }
    var inv = pct(0.5, hist) < 100;
    if (inv) { var h2 = new Array(256).fill(0); for (i = 0; i < 256; i++) h2[255 - i] = hist[i]; hist = h2; }
    var lo, hi;
    if (mode === 'auto') { lo = pct(0.02, hist); hi = pct(0.98, hist); } else { hi = pct(0.8, hist) - 20; lo = hi - 45; }
    if (hi <= lo) hi = lo + 1;
    for (i = 0; i < p.length; i += 4) {
      v = p[i]; if (inv) v = 255 - v;
      v = v <= lo ? 0 : v >= hi ? 255 : (v - lo) * 255 / (hi - lo);
      p[i] = p[i + 1] = p[i + 2] = v; p[i + 3] = 255;
    }
    var out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
    out.getContext('2d').putImageData(im, 0, 0);
    return out;
  }
  function band(cv, y, h) {
    var out = document.createElement('canvas'), k = 1.5; out.width = Math.round(cv.width * k); out.height = Math.round(h * k);
    out.getContext('2d').drawImage(cv, 0, y, cv.width, h, 0, 0, out.width, out.height);
    return out;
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
  function ocr(w, cv) { return w.recognize(cv).then(function (r) { return r.data.text; }); }

  function complete(r) {
    if (!r) return false;
    if (r.kind === 'coupang') return !!r.total && r.days.length > 0;
    if (r.kind === 'baemin_mission') return r.rows.length > 0;
    if (r.src === 'list') return !!(r.amt && r.cnt && r.dayKnown);
    return !!(r.amt && r.cnt);
  }

  // 1차: 화면 캡처용 보정으로 한 번 읽는다. 다 읽었으면 끝.
  // 2차(사진이라 덜 읽힌 경우만): 다른 보정으로 한 번 더, 위·중간·아래 띠로 나눠 크게 해서 또 읽고, 글자를 모두 합쳐 다시 푼다.
  // 띠가 겹치므로 같은 줄이 두 번 나올 수 있다. 해석 식이 같은 줄은 한 번만 센다.
  function readParse(file, onProg) {
    return Promise.all([createImageBitmap(file), getWorker(onProg)]).then(function (a) {
      var base = gray(a[0], 1600), w = a[1], texts = [];
      return ocr(w, filt(base, 'stretch')).then(function (t1) {
        texts.push(t1); var r = parse(t1);
        if (complete(r)) return r;
        var auto = filt(base, 'auto'), H = Math.round(base.height / 3) + 150, step = Math.round((base.height - H) / 2), chain = ocr(w, auto).then(function (t) { texts.push(t); });
        [0, 1, 2].forEach(function (i) { chain = chain.then(function () { return ocr(w, band(auto, i * step, Math.min(H, base.height - i * step))); }).then(function (tt) { texts.push(tt); }); });
        return chain.then(function () { return parseMany(texts); });
      });
    });
  }

  // 여러 번 읽은 글자. 쿠팡은 읽을 때마다 따로 풀어 합치고, 배민은 이어 붙여 푼다(첫 줄만 쓰므로 겹쳐도 상관없다).
  function parseMany(texts, now) {
    now = now || new Date();
    var all = norm(texts.join('\n'));
    if (kind(all) === 'coupang') return mergeParsed(texts.map(function (t) { return parseCoupang(norm(t), now); }));
    return parse(all, now);
  }

  g.GolmokShot = { parse: parse, parseMany: parseMany, build: build, readParse: readParse, kind: kind };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.GolmokShot;
})(typeof globalThis !== 'undefined' ? globalThis : this);
