/* 위험 순간 판정. 화면과 테스트가 같은 식을 쓴다.
   충격은 기존과 같다. 12m/s²를 넘을 때만, 직전 충격 후 1500ms가 지나야 한다.
   급제동·급핸들은 기록 중에만 호출한다. 블랙박스 없이 동작한다. */
(function (g) {
  'use strict';
  var BUMP_MS2 = 18;
  var BUMP_QUIET_MS = 1500;
  var EVENT_QUIET_MS = 1500;
  var BRAKE_MIN_KMH = 10;
  var BRAKE_DECEL_MS2 = 6;
  var SWERVE_DPS = 110;
  var SWERVE_MIN_KMH = 25;
  var SWERVE_HEADING_DEG = 10;
  var SWERVE_HEADING_MS = 2000;
  var SWERVE_COHERENCE = 0.55;
  var SWERVE_COOLDOWN_MS = 8000;
  var BUMP_MIN_KMH = 10;
  // 통과 세기(가공 쪽 avprep): 시속 5km 이상으로 지나간 점만 '통과'로 센다. 충격 기준(위)과 같은 자리에 모아 둔다 (test/avprep.test.js 가 avprep.py 와 같은지 확인)
  var PASS_MIN_KMH = 5;
  var HANDLE_DEG = 35;
  var HANDLE_HOLD_MS = 4000;
  var HANDLE_GAP_MS = 400;
  var BUMP_CONFIRM_MS = 1000;
  var WALK_MIN_M = 12;
  var PICKUP_DWELL_SEC = 240;
  var BRAKE_DT_MIN = 0.4;
  var BRAKE_DT_MAX = 3;
  var GPS_ACC_MAX = 35;
  var CLIP_DEFAULT_MS = 60000;
  var CLIP_CHAIN_MS = 600000;
  var SEOUL_MS = 9 * 3600000;

  function isBump(ms2, sens) {
    var limit = sens == null || sens !== sens ? BUMP_MS2 : sens;
    return ms2 > limit;
  }

  function quietOpen(now, last, quietMs) {
    var q = quietMs == null ? BUMP_QUIET_MS : quietMs;
    if (last == null || last !== last) return true;
    return now - last > q;
  }

  function isHardBrake(speedKmh, decelMs2) {
    return speedKmh >= BRAKE_MIN_KMH && decelMs2 > BRAKE_DECEL_MS2;
  }

  function isHardSwerve(dps) {
    return dps > SWERVE_DPS;
  }

  function headingDelta(from, to) {
    var d = to - from;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  /* 직전 2초 진행 방향. 같은 방향으로 쌓인 각이 흔들림을 이긴다. */
  function headingTurn(samples, t, windowMs) {
    var win = windowMs == null ? SWERVE_HEADING_MS : windowMs;
    var a = t - win;
    var seg = [];
    var list = samples || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p || typeof p.t !== 'number' || p.t < a || p.t > t) continue;
      if (typeof p.hdg !== 'number' || !isFinite(p.hdg)) continue;
      if (typeof p.acc === 'number' && p.acc > GPS_ACC_MAX) continue;
      seg.push(p);
    }
    seg.sort(function (p, q) { return p.t - q.t; });
    var net = 0, mag = 0, n = 0;
    for (var j = 1; j < seg.length; j++) {
      var dt = (seg[j].t - seg[j - 1].t) / 1000;
      if (!(dt > 0 && dt <= 2.5)) continue;
      var d = headingDelta(seg[j - 1].hdg, seg[j].hdg);
      net += d;
      mag += Math.abs(d);
      n++;
    }
    return { net: net, mag: mag, n: n };
  }

  /* 시속 15km 초과, 자이로 80°/s 초과, 직전 2초에 진행 방향이 한쪽으로 10° 이상, 8초 잠잠. */
  function keepSwerve(dps, speedMps, heading, sinceMs) {
    if (!(typeof dps === 'number' && dps > SWERVE_DPS)) return false;
    if (!(typeof speedMps === 'number' && isFinite(speedMps) && speedMps * 3.6 > SWERVE_MIN_KMH)) return false;
    if (!heading || !(heading.n >= 1) || !(heading.mag > 0)) return false;
    if (!(Math.abs(heading.net) >= SWERVE_HEADING_DEG)) return false;
    if (!(Math.abs(heading.net) / heading.mag >= SWERVE_COHERENCE)) return false;
    if (!(sinceMs > SWERVE_COOLDOWN_MS)) return false;
    return true;
  }

  function noteSwerve(state, sample, bearings) {
    var head = headingTurn(bearings || [], sample.t, SWERVE_HEADING_MS);
    var since = state && state.last ? sample.t - state.last : 1e15;
    if (!keepSwerve(sample.dps, sample.speedMps, head, since)) return null;
    state.last = sample.t;
    return { t: sample.t, dps: sample.dps, net: +head.net.toFixed(1), kind: 'swerve' };
  }

  function gravAngle(a, b) {
    var na = Math.hypot(a.gx, a.gy, a.gz), nb = Math.hypot(b.gx, b.gy, b.gz);
    if (!(na > 1 && nb > 1)) return 0;
    var d = (a.gx * b.gx + a.gy * b.gy + a.gz * b.gz) / (na * nb);
    if (d > 1) d = 1;
    if (d < -1) d = -1;
    return Math.acos(d) * 180 / Math.PI;
  }

  /* 시속 8km 미만은 뺀다. 중력이 35° 이상 돌면 그 직전 1초의 충격도 거치로 보고, 이후 4초는 잠잠하다. */
  function noteBump(state, sample, sens) {
    var handling = false;
    if (!state.prev) state.prev = { t: sample.t, gx: sample.gx, gy: sample.gy, gz: sample.gz };
    else if (sample.t - state.prev.t >= HANDLE_GAP_MS) {
      if (sample.t - state.prev.t <= 1500 && sample.gx != null && state.prev.gx != null) {
        if (gravAngle(state.prev, sample) >= HANDLE_DEG) handling = true;
      }
      state.prev = { t: sample.t, gx: sample.gx, gy: sample.gy, gz: sample.gz };
    }
    if (handling) {
      state.holdUntil = sample.t + HANDLE_HOLD_MS;
      state.pending = null;
    }
    var ready = null;
    if (state.pending && sample.t - state.pending.t >= BUMP_CONFIRM_MS) {
      if (!(state.holdUntil && state.pending.t < state.holdUntil)) {
        ready = state.pending;
        state.last = state.pending.t;
      }
      state.pending = null;
    }
    var limit = sens == null || sens !== sens ? BUMP_MS2 : sens;
    var fast = typeof sample.speedMps === 'number' && isFinite(sample.speedMps) && sample.speedMps * 3.6 >= BUMP_MIN_KMH;
    var quiet = !state.last || sample.t - state.last > BUMP_QUIET_MS;
    var held = state.holdUntil && sample.t < state.holdUntil;
    if (!state.pending && sample.ms2 > limit && fast && !held && quiet) {
      state.pending = { t: sample.t, ms2: sample.ms2, g: +(sample.ms2 / 9.81).toFixed(2), spd: sample.speedMps, kind: 'bump' };
    }
    return ready;
  }

  function rotationDps(alpha, beta, gamma) {
    if (typeof alpha !== 'number' || typeof beta !== 'number' || typeof gamma !== 'number') return null;
    if (!isFinite(alpha) || !isFinite(beta) || !isFinite(gamma)) return null;
    return Math.hypot(alpha, beta, gamma);
  }

  function brakeFromFixes(prev, next) {
    if (!prev || !next) return null;
    if (typeof prev.spd !== 'number' || typeof next.spd !== 'number') return null;
    if (typeof prev.t !== 'number' || typeof next.t !== 'number') return null;
    if (!isFinite(prev.spd) || !isFinite(next.spd) || prev.spd < 0 || next.spd < 0) return null;
    if (prev.gps === false || next.gps === false) return null;
    if (typeof prev.acc === 'number' && prev.acc > GPS_ACC_MAX) return null;
    if (typeof next.acc === 'number' && next.acc > GPS_ACC_MAX) return null;
    var dt = (next.t - prev.t) / 1000;
    if (!(dt >= BRAKE_DT_MIN && dt <= BRAKE_DT_MAX)) return null;
    var decel = (prev.spd - next.spd) / dt;
    var speedKmh = prev.spd * 3.6;
    if (!isHardBrake(speedKmh, decel)) return null;
    return {
      t: next.t,
      lat: next.lat,
      lon: next.lon,
      acc: next.acc == null ? null : next.acc,
      spd: next.spd,
      decel: +decel.toFixed(2),
      speedKmh: +speedKmh.toFixed(1),
      kind: 'brake'
    };
  }

  function seoulMs(year, month, day, hour, min, sec) {
    return Date.UTC(year, month - 1, day, hour, min, sec) - SEOUL_MS;
  }

  /* 달력에 있는 날짜·시각인지 (13월·45일·99시 같은 건 Date.UTC 가 조용히 다음 달로 넘겨서 엉뚱한 영상을 고르게 된다) */
  function validStamp(y, mo, d, h, mi, s) {
    var t = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d && t.getUTCHours() === h && t.getUTCMinutes() === mi && t.getUTCSeconds() === s;
  }

  /* 블랙박스 영상 이름에서 시작 시각·앞뒤 카메라를 읽는다. 칩 회사마다 이름 모양이 달라서 몇 가지를 본다:
     REC_261212-101010F.TS · REC_270523-134938R.MOV (AIT/MotoDV) · 2026_1212_101010_001F.MP4 (노바텍)
     NO20261212-101010-000001F.MP4 (70mai) · 20261212_101010_f.ts · EMR_261212-100530F.MOV 등 */
  var VIDEO_RE = /\.(ts|mp4|mov|avi|mkv)$/i;
  function parseClipName(name) {
    if (!name) return null;
    var base = String(name).split(/[/\\]/).pop();
    if (!VIDEO_RE.test(base)) return null;
    var stem = base.replace(VIDEO_RE, '');
    var y, mo, d, h, mi, s, rest;
    var m = /(?:^|[^0-9])(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_]?(\d{2})(?![0-9])/.exec(stem);
    if (m && !validStamp(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6])) m = null;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; h = +m[4]; mi = +m[5]; s = +m[6]; rest = stem.slice(m.index + m[0].length); }
    else {
      m = /(?:^|[^0-9])(\d{2})(\d{2})(\d{2})[-_](\d{2})(\d{2})(\d{2})(?![0-9])/.exec(stem);
      if (!m) return null;
      y = 2000 + Number(m[1]); mo = +m[2]; d = +m[3]; h = +m[4]; mi = +m[5]; s = +m[6]; rest = stem.slice(m.index + m[0].length);
    }
    if (!validStamp(y, mo, d, h, mi, s)) return null;
    var head = stem.slice(0, m.index + (/^[^0-9]/.test(m[0]) ? 1 : 0)).toUpperCase();
    var ev = /^(GSR|EV|EMR|EVT|EVENT|LOCK|RO|PROTECT)(?:[_-]|$)/.test(head) || /^(GSR|EV|EMR|EVT|LOCK)/.test(head);
    var camM = /([FRB])$/i.exec(rest.replace(/[-_]?\d*$/, '')) || /[-_]([FRB])(?:[-_]|$)/i.exec(rest) || /([FRB])$/i.exec(rest);
    var cam = camM ? camM[1].toUpperCase() : 'F';
    if (cam === 'B') cam = 'R';
    return {
      name: base,
      prefix: ev ? 'GSR' : (head.replace(/[-_]+$/, '') || 'REC'),
      cam: cam,
      start: seoulMs(y, mo, d, h, mi, s)
    };
  }

  function clipRanges(files) {
    var parsed = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i] || {};
      var p = parseClipName(f.name);
      if (!p && typeof f.t === 'number' && isFinite(f.t) && f.name && VIDEO_RE.test(String(f.name))) {
        // 이름에 시각이 없으면 블랙박스 목록이 알려 준 시각을 쓴다
        p = { name: String(f.name).split(/[/\\]/).pop(), prefix: 'REC', cam: /[_-]?([FRB])\.[a-z0-9]+$/i.test(f.name) ? String(/([FRB])\.[a-z0-9]+$/i.exec(f.name)[1]).toUpperCase().replace('B', 'R') : 'F', start: f.t };
      }
      if (!p) continue;
      var srcCam = f.src && /\/(R|B|Rear|REAR|back|video_back)\//.test(f.src) ? 'R' : null;
      var item = {
        name: p.name,
        folder: f.folder || (p.prefix === 'GSR' ? 'GSR' : 'Normal'),
        cam: srcCam || p.cam,
        prefix: p.prefix,
        start: p.start
      };
      if (f.src) item.src = f.src;
      parsed.push(item);
    }
    parsed.sort(function (a, b) {
      if (a.cam !== b.cam) return a.cam < b.cam ? -1 : 1;
      if (a.folder !== b.folder) return a.folder < b.folder ? -1 : 1;
      return a.start - b.start;
    });
    /* 뒤가 안 이어진 파일(시동을 끈 마지막 파일)의 길이는 모르니, 이 블랙박스의 보통 길이(D7 은 3분)로 본다 */
    var gaps = [];
    for (var g = 0; g + 1 < parsed.length; g++) {
      var d = parsed[g + 1].start - parsed[g].start;
      if (parsed[g + 1].cam === parsed[g].cam && parsed[g + 1].folder === parsed[g].folder && parsed[g].folder !== 'GSR' && d > 0 && d <= CLIP_CHAIN_MS) gaps.push(d);
    }
    gaps.sort(function (a, b) { return a - b; });
    var usual = Math.max(CLIP_DEFAULT_MS, gaps.length ? gaps[gaps.length >> 1] : 0);
    for (var j = 0; j < parsed.length; j++) {
      var cur = parsed[j];
      var nxt = parsed[j + 1];
      var chained = nxt && nxt.cam === cur.cam && nxt.folder === cur.folder && nxt.start > cur.start && nxt.start - cur.start <= CLIP_CHAIN_MS;
      cur.end = chained ? nxt.start : cur.start + (cur.folder === 'GSR' ? CLIP_DEFAULT_MS : usual);
    }
    return parsed;
  }

  function clipsForEvents(files, events, skewMs) {
    var skew = typeof skewMs === 'number' && isFinite(skewMs) ? skewMs : 0;
    var ranges = clipRanges(files || []);
    var picked = [];
    var seen = {};
    for (var i = 0; i < (events || []).length; i++) {
      var ev = events[i];
      if (!ev || typeof ev.t !== 'number') continue;
      var when = ev.t + skew;
      for (var j = 0; j < ranges.length; j++) {
        var c = ranges[j];
        if (when >= c.start && when < c.end) {
          var key = c.folder + '/' + c.name;
          if (!seen[key]) {
            seen[key] = true;
            var pk = { name: c.name, folder: c.folder, cam: c.cam, start: c.start, end: c.end };
            if (c.src) pk.src = c.src;
            picked.push(pk);
          }
        }
      }
    }
    return picked;
  }

  /* 위험 순간 앞뒤 padMs(기본 15초) 구간이 걸치는 블랙박스 파일과, 그 파일 안에서 자를 구간(ms).
     블랙박스 파일은 보통 1분짜리라 위험 순간이 파일 경계 근처면 앞뒤 두 파일이 같이 나온다.
     skewMs = 블랙박스 시계 − 휴대폰 시계. */
  function clipCutsForEvents(files, events, skewMs, padMs) {
    var skew = typeof skewMs === 'number' && isFinite(skewMs) ? skewMs : 0;
    var pad = typeof padMs === 'number' && padMs > 0 ? padMs : 15000;
    var ranges = clipRanges(files || []);
    var out = [];
    var seen = {};
    for (var i = 0; i < (events || []).length; i++) {
      var ev = events[i];
      if (!ev || typeof ev.t !== 'number') continue;
      var when = ev.t + skew;
      var a = when - pad, b = when + pad;
      for (var j = 0; j < ranges.length; j++) {
        var c = ranges[j];
        if (b <= c.start || a >= c.end) continue;
        var from = Math.max(0, a - c.start), to = Math.max(from + 1000, Math.min(b, c.end) - c.start);
        var key = c.folder + '/' + c.name + '/' + (ev.id == null ? i : ev.id);
        if (seen[key]) continue;
        seen[key] = true;
        var o = { name: c.name, folder: c.folder, cam: c.cam, start: c.start, end: c.end, ev: ev.id == null ? null : ev.id, from: Math.round(from), to: Math.round(to) };
        if (c.src) o.src = c.src;
        out.push(o);
      }
    }
    return out;
  }

  /* 영상을 가져올 위험 순간 고르기 (명환 12/23: 하루 3개쯤). 사고 의심 → 급제동 → 급핸들 순서, 같은 종류면 센 것부터 max 개.
     노면 충격(bump)은 하루 수백 개라 영상은 받지 않고 노면 기록으로만 쓴다. 모자라도 채우지 않는다.
     30초 안에 붙은 순간은 한 영상(앞뒤 15초)으로 친다. 돌려주는 순서는 시각순. */
  function topEvents(events, max) {
    var rank = { crash: 0, brake: 1, swerve: 2 };
    function size(e) { var v = e.kind === 'brake' ? e.decel : e.kind === 'swerve' ? e.dps : e.ms2; return typeof v === 'number' && isFinite(v) ? v : typeof e.ms2 === 'number' && isFinite(e.ms2) ? e.ms2 : 0; }
    var list = (events || []).filter(function (e) { return e && typeof e.t === 'number' && isFinite(e.t) && Object.prototype.hasOwnProperty.call(rank, e.kind); });
    list.sort(function (a, b) { return rank[a.kind] - rank[b.kind] || size(b) - size(a) || a.t - b.t; });
    var out = [];
    for (var j = 0; j < list.length && out.length < max; j++) {
      var near = out.some(function (o) { return Math.abs(o.t - list[j].t) < 30000; });
      if (!near) out.push(list[j]);
    }
    return out.sort(function (a, b) { return a.t - b.t; });
  }

  /* 아직 영상이 없는 위험 순간 (날마다 topEvents 로 고른 것 중 영상도 없고 '블랙박스에 없음'으로 확인되지도 않은 것), 시각순 */
  function pendingClips(events, dayOf, max) {
    var days = {}, out = [];
    (events || []).forEach(function (e) {
      if (!e || typeof e.t !== 'number' || !isFinite(e.t)) return;
      var k = dayOf(e.t); (days[k] = days[k] || []).push(e);
    });
    Object.keys(days).sort().forEach(function (k) {
      topEvents(days[k], max).forEach(function (e) { if (!(e.clips && e.clips.length) && !e.noClip) out.push(e); });
    });
    return out;
  }

  /* 블랙박스에 그 시각 영상이 없고 그 뒤에 찍은 파일은 있으면 (이미 덮어썼거나 꺼져 있던 때) 기다려도 안 생긴다 */
  function goneClips(files, events, skewMs) {
    var skew = typeof skewMs === 'number' && isFinite(skewMs) ? skewMs : 0;
    var r = clipRanges(files || []);
    return (events || []).filter(function (e) {
      if (!e || typeof e.t !== 'number') return false;
      var t = e.t + skew;
      return !r.some(function (c) { return t >= c.start - 15000 && t < c.end + 15000; }) && r.some(function (c) { return c.start > t; });
    });
  }

  /* 한 번에 받을 묶음: 같은 순간이거나 같은 파일을 쓰는 구간끼리. 묶음마다 저장해 두면 중간에 끊겨도 받은 것은 남는다 */
  function clipLots(cuts) {
    var lots = [];
    (cuts || []).forEach(function (c) {
      var mine = [c];
      lots = lots.filter(function (l) {
        var hit = l.some(function (x) { return (x.ev != null && x.ev === c.ev) || (x.name === c.name && x.folder === c.folder); });
        if (hit) mine = l.concat(mine);
        return !hit;
      });
      lots.push(mine);
    });
    return lots;
  }

  /* '30초만 받아 보기' 에 쓸 파일과 구간: 다 찍힌(뒤에 새 파일이 있는) 가장 최근 앞 카메라 파일의 가운데 30초 */
  function tryCut(files) {
    var r = clipRanges(files || []);
    if (!r.length) return null;
    var front = r.filter(function (c) { return c.cam === 'F'; });
    if (front.length) r = front;
    r.sort(function (a, b) { return b.start - a.start; });
    var pick = null;
    for (var i = 1; i < r.length && !pick; i++) if (r[i].end - r[i].start >= 40000 && r.some(function (c) { return c.start === r[i].end; })) pick = r[i];
    if (!pick) pick = r[1] || r[0];
    var len = pick.end - pick.start, from = len > 60000 && len <= 600000 ? Math.round(len / 2) - 15000 : Math.max(0, Math.min(10000, len - 31000));
    return { name: pick.name, folder: pick.folder, src: pick.src, from: from, to: from + 30000 };
  }

  function askedDays(value) {
    if (Array.isArray(value)) {
      var out = [];
      for (var i = 0; i < value.length; i++) if (typeof value[i] === 'string' && value[i]) out.push(value[i]);
      return out;
    }
    if (typeof value !== 'string' || !value) return [];
    return value.split(',').filter(function (d) { return !!d; });
  }

  function askedOnDay(trips, day) {
    if (typeof day !== 'string' || !day) return false;
    var list = trips || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && askedDays(list[i].bbAsked).indexOf(day) >= 0) return true;
    }
    return false;
  }

  function markAsked(prev, day) {
    if (typeof day !== 'string' || !day) return prev || '';
    var days = askedDays(prev);
    if (days.indexOf(day) < 0) days.push(day);
    return days.length === 1 ? days[0] : days.join(',');
  }

  function dropAsked(prev, day) {
    if (typeof day !== 'string' || !day) return askedDays(prev).join(',');
    return askedDays(prev).filter(function (d) { return d !== day; }).join(',');
  }

  function offerLine(day, count, todayKey) {
    var when = '오늘';
    if (day && day !== todayKey) {
      var p = String(day).split('-');
      when = p.length === 3 ? (Number(p[1]) + '월 ' + Number(p[2]) + '일') : String(day);
    }
    return when + ' 위험했던 순간 ' + count + '개, 블랙박스 영상을 가져올까요?';
  }

  function closeOfferDays(hazardTimes, dayOf) {
    if (typeof dayOf !== 'function') return [];
    var seen = {};
    var days = [];
    var list = hazardTimes || [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (typeof t !== 'number' || t !== t) continue;
      var day = dayOf(t);
      if (typeof day !== 'string' || !day || seen[day]) continue;
      seen[day] = true;
      days.push(day);
    }
    days.sort();
    return days;
  }


  function trackSpeed(gpsSpd, fallback) {
    if (typeof gpsSpd === 'number' && gpsSpd === gpsSpd && gpsSpd >= 0) return { spd: gpsSpd, gps: true };
    if (typeof fallback === 'number' && fallback === fallback && fallback >= 0) return { spd: fallback, gps: false };
    return { spd: null, gps: true };
  }

  function shouldOfferClips(native, recording, hazardCount, asked) {
    if (!native || recording) return false;
    if (!(typeof hazardCount === 'number' && hazardCount > 0)) return false;
    if (asked) return false;
    return true;
  }

  function closeOfferAt(endT, hazardTimes) {
    var latest = null;
    var list = hazardTimes || [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (typeof t === 'number' && t === t && (latest == null || t > latest)) latest = t;
    }
    if (latest != null) return latest;
    if (typeof endT === 'number' && endT === endT) return endT;
    return null;
  }

  function hav(a, b) {
    var R = 6371000, r = Math.PI / 180;
    var dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r;
    var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  /* 정차 구간 안에서 '사람이 걸었다'는 증거: 걷는 속도(0.7~2.8m/s)로 간 초, 폰 흔들림 중앙값 */
  function walkEvidence(ep) {
    var ws = 0, vs = [];
    for (var i = 0; i < ep.length; i++) {
      var q = ep[i];
      if (q.spd != null && q.spd >= 0.7 && q.spd <= 2.8) ws++;
      if (q.vib != null) vs.push(q.vib);
    }
    vs.sort(function (x, y) { return x - y; });
    return { wsec: ws, vibm: vs.length ? +vs[vs.length >> 1].toFixed(2) : null };
  }

  /* 오토바이를 세운 뒤 12m 이상 걸어 나가야 방문이다. 4분 이상 머문 방문은 픽업, 그 뒤 방문은 그 픽업의 배달. */
  function findVisits(pts, gaps) {
    var out = [];
    var gapList = gaps || [];
    var byTrip = {};
    for (var n = 0; n < (pts || []).length; n++) {
      var pt = pts[n];
      if (pt.acc != null && pt.acc > 60) continue;
      var key = pt.trip == null ? '' : String(pt.trip);
      (byTrip[key] || (byTrip[key] = [])).push(pt);
    }
    var trips = Object.keys(byTrip);
    for (var ti = 0; ti < trips.length; ti++) {
      var a = byTrip[trips[ti]];
      var lastRide = -1e15, i = 0;
      while (i < a.length) {
        var p = a[i];
        if (p.spd != null && p.spd >= 4) lastRide = p.t;
        if (!(p.spd != null && p.spd < 1 && p.t - lastRide < 60000)) { i++; continue; }
        var P0 = a[i], j = i + 1, run = 0, left = false;
        for (; j < a.length; j++) {
          if (a[j].spd != null && a[j].spd >= 3) run++; else { run = 0; continue; }
          if (run < 3) continue;
          var far = false;
          for (var k = j; k < a.length && a[k].t - a[j].t <= 30000; k++) if (hav(P0, a[k]) >= 60) { far = true; break; }
          if (far) { j -= 2; left = true; break; }
        }
        var endIdx = Math.min(j, a.length) - 1;
        var ep = a.slice(i, endIdx + 1);
        var last = ep[ep.length - 1];
        var tripEnd = !left && j >= a.length;
        var t0 = p.t;
        var t1 = tripEnd ? last.t : a[Math.min(j, a.length - 1)].t;
        var sec = Math.round((t1 - t0) / 1000);
        var head = [];
        for (var h = 0; h < ep.length; h++) if (ep[h].t - t0 <= 5000) head.push(ep[h]);
        if (!head.length) head = [p];
        var slat = 0, slon = 0;
        for (var hs = 0; hs < head.length; hs++) { slat += head[hs].lat; slon += head[hs].lon; }
        var P = { lat: slat / head.length, lon: slon / head.length };
        var E = null, dE = 0, eIdx = -1;
        for (var qn = 0; qn < ep.length; qn++) {
          var q = ep[qn];
          if (!(q.acc == null || q.acc <= 20)) continue;
          var d = hav(P, q);
          if (d > dE) { dE = d; E = q; eIdx = qn; }
        }
        var dw = dwellDoor(P, ep);
        var D = dw ? dw.at : (E || P), dIdx = dw ? dw.idx : eIdx;
        var dD = hav(P, D);
        var wk = walkPath(P, ep, dIdx);
        var accs = [];
        for (var an = 0; an < ep.length; an++) if (ep[an].acc != null) accs.push(ep[an].acc);
        accs.sort(function (x, y) { return x - y; });
        var medAcc = accs.length ? accs[accs.length >> 1] : null;
        var why = [];
        if (dE >= WALK_MIN_M) why.push('걸어서 ' + Math.round(dE) + 'm 이동');
        if (medAcc != null && p.acc != null && medAcc >= Math.max(15, p.acc * 1.8)) why.push('GPS 약해짐(건물 근처)');
        for (var gn = 0; gn < gapList.length; gn++) {
          var g = gapList[gn];
          if (g.t < t1 && (g.to || g.t) > t0) { why.push('앱이 잠시 꺼짐'); break; }
        }
        if (sec >= 180) why.push(Math.round(sec / 60) + '분 머묾');
        if (tripEnd) why.push('운행 끝');
        var walked = dE >= WALK_MIN_M;
        var ok = walked && ((sec >= 60 && why.length) || (sec >= 45 && why.length >= 2) || (tripEnd && sec >= 15));
        if (ok) out.push({
          t: t0, end: t1, sec: sec, trip: p.trip,
          plat: +P.lat.toFixed(7), plon: +P.lon.toFixed(7),
          elat: +(E ? E.lat : P.lat).toFixed(7), elon: +(E ? E.lon : P.lon).toFixed(7),
          walk: Math.round(dE), wsec: walkEvidence(ep).wsec, vibm: walkEvidence(ep).vibm,
          dlat: +D.lat.toFixed(7), dlon: +D.lon.toFixed(7),
          wlen: wk.len,
          lost: isLost(dD, wk.len),
          path: wk.path,
          sure: why.filter(function (w) { return w !== '운행 끝'; }).length >= 2 ? '높음' : '보통',
          why: why.join(', ')
        });
        i = Math.max(endIdx + 1, i + 1);
        lastRide = -1e15;
      }
    }
    return labelVisits(out);
  }

  /* 오토바이 세운 곳(P)에서 문(E)까지 실제로 걸은 길. GPS 흔들림을 줄이려고 4m 이상 움직인 점만 잇는다. */
  var PATH_STEP_M = 4, PATH_MAX = 30;
  function walkPath(P, ep, eIdx) {
    var path = [[+P.lat.toFixed(6), +P.lon.toFixed(6)]], len = 0, last = P;
    for (var i = 0; i <= eIdx && i < ep.length; i++) {
      var q = ep[i];
      if (!(q.acc == null || q.acc <= 25)) continue;
      var d = hav(last, q);
      if (d < PATH_STEP_M && i !== eIdx) continue;
      len += d; last = q;
      path.push([+q.lat.toFixed(6), +q.lon.toFixed(6)]);
    }
    if (path.length > PATH_MAX) {
      var keep = [], stp = (path.length - 1) / (PATH_MAX - 1);
      for (var k = 0; k < PATH_MAX; k++) keep.push(path[Math.round(k * stp)]);
      path = keep;
    }
    return { path: path, len: Math.round(len) };
  }
  /* 문 위치: 걸어 나간 뒤 가장 오래 서 있던 곳 (8초 이상). 헤맬 때는 '가장 먼 곳'이 막다른 골목 끝일 수 있어서 */
  function dwellDoor(P, ep) {
    var best = null, i = 0;
    while (i < ep.length) {
      var q = ep[i];
      var still = (q.spd == null || q.spd < 0.6) && (q.acc == null || q.acc <= 25) && hav(P, q) >= WALK_MIN_M;
      if (!still) { i++; continue; }
      var j = i, sl = 0, sn = 0, n = 0;
      while (j < ep.length && (ep[j].spd == null || ep[j].spd < 0.6) && hav(ep[i], ep[j]) <= 10) {
        if (ep[j].acc == null || ep[j].acc <= 25) { sl += ep[j].lat; sn += ep[j].lon; n++; }
        j++;
      }
      var dur = ep[j - 1].t - q.t;
      if (n && dur >= 8000 && (!best || dur > best.dur)) best = { dur: dur, idx: j - 1, at: { lat: sl / n, lon: sn / n } };
      i = Math.max(j, i + 1);
    }
    return best;
  }
  /* 헤맨 방문: 곧장 가면 dE m인데 그보다 훨씬 많이 걸었다 (2.2배 이상, 40m 넘게 더) */
  var LOST_RATIO = 2.2, LOST_EXTRA_M = 40;
  function isLost(dE, wlen) { return dE >= WALK_MIN_M && wlen >= dE * LOST_RATIO && wlen - dE >= LOST_EXTRA_M; }

  /* 입구 노트: 배달 방문을 문 위치끼리 묶는다 (문이 25m 안이면 같은 집). 휴대폰 안에서만 쓴다. */
  var DOOR_SAME_M = 25, NEAR_P_M = 35;
  function doorBook(book, visits) {
    var b = book && book.doors ? book : { v: 1, seen: {}, doors: [] };
    var list = visits || [], added = 0;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      /* 픽업(4분 이상)은 식당이라 뺀다. 다만 헤맨 방문은 오래 걸린 배달일 수 있어 넣는다 */
      if (!(v.kind === 'delivery' || (v.kind === 'pickup' && v.lost)) || !(v.walk >= WALK_MIN_M)) continue;
      var key = String(v.t);
      if (b.seen[key]) continue;
      b.seen[key] = 1; added++;
      var dla = v.dlat != null ? v.dlat : v.elat, dlo = v.dlon != null ? v.dlon : v.elon;
      var E = { lat: dla, lon: dlo }, best = null, bd = 1e9;
      for (var j = 0; j < b.doors.length; j++) {
        var d = hav(E, b.doors[j]);
        if (d < bd) { bd = d; best = b.doors[j]; }
      }
      var straight = hav({ lat: v.plat, lon: v.plon }, E) || v.walk;
      var ratio = straight ? (v.wlen || straight) / straight : 1;
      if (!best || bd > DOOR_SAME_M) {
        b.doors.push({ id: v.t, lat: dla, lon: dlo, plat: v.plat, plon: v.plon, n: 1, lost: v.lost ? 1 : 0, first: v.t, last: v.t, sec: v.sec, path: v.path || [], ratio: +ratio.toFixed(2) });
        continue;
      }
      var n = best.n;
      best.lat = +((best.lat * n + dla) / (n + 1)).toFixed(7); best.lon = +((best.lon * n + dlo) / (n + 1)).toFixed(7);
      best.plat = +((best.plat * n + v.plat) / (n + 1)).toFixed(7); best.plon = +((best.plon * n + v.plon) / (n + 1)).toFixed(7);
      best.n = n + 1; best.last = Math.max(best.last, v.t); best.first = Math.min(best.first, v.t);
      best.sec = Math.round((best.sec * n + v.sec) / (n + 1));
      if (v.lost) best.lost++;
      if (v.path && v.path.length > 1 && !v.lost && (ratio < best.ratio || !best.path.length || best.ratio >= LOST_RATIO)) { best.path = v.path; best.ratio = +ratio.toFixed(2); }
    }
    b.added = added;
    return b;
  }
  function nearDoor(book, fix, maxM) {
    if (!book || !book.doors || !fix) return null;
    var r = maxM || NEAR_P_M, hit = null, hd = 1e9;
    for (var i = 0; i < book.doors.length; i++) {
      var dr = book.doors[i];
      var d = Math.min(hav(fix, { lat: dr.plat, lon: dr.plon }), hav(fix, dr));
      if (d <= r && d < hd) { hd = d; hit = dr; }
    }
    return hit;
  }

  /* 입구 노트 알림 규칙 (처음 값, 며칠 타 보고 맞춘다): 시속 5km 아래로 3초 넘게 서 있고, 노트에서 30m 안이고, GPS 오차 20m 이하일 때만.
     같은 집은 10분에 한 번. 화면이 꺼져 있다 몰려 들어온 지난 위치로는 울리지 않는다(batchNewest 가 아닌 것, 너무 오래된 것). */
  var DOOR_ALERT = { speedMps: 5 / 3.6, dwellMs: 3000, nearM: 30, accMax: 20, repeatMs: 10 * 60000, staleMs: 2 * 60000 };
  function doorAlert(st, book, pt, ctx) {
    ctx = ctx || {};
    var C = DOOR_ALERT;
    if (!pt || typeof pt.t !== 'number') return null;
    if (typeof pt.spd !== 'number' || !(pt.spd >= 0) || pt.spd >= C.speedMps) { st.stopSince = 0; return null; }
    if (!st.stopSince) st.stopSince = pt.t;
    if (pt.t - st.stopSince < C.dwellMs) return null;
    if (ctx.batchNewest && pt.t < ctx.batchNewest) return null; // 몰려 들어온 묶음에서는 가장 새 위치만 본다
    if (ctx.now && ctx.now - pt.t > C.staleMs) return null;
    if (typeof pt.acc === 'number' && pt.acc > C.accMax) return null;
    var d = nearDoor(book, pt, C.nearM);
    if (!d) return null;
    st.at = st.at || {};
    if (ctx.now && ctx.now - (st.at[d.id] || 0) < C.repeatMs) return null;
    if (pt.t - d.last < 5 * 60000) return null; // 방금 다녀온 집
    st.at[d.id] = ctx.now || pt.t;
    return d;
  }
  /* 공유용 한 줄 (서버가 생기면 그대로 보낸다). 문 위치·헤맨 정도만. 내 오토바이 세운 곳, 걸은 길, 정확한 때, 비밀번호는 넣지 않는다 */
  var SECRET_RE = /(비밀?번호|비번|공동현관|도어락|현관\s*번호|pw|password|[*#]\s*\d{3,}|\d{4,}\s*[*#]|(^|[^\d])\d{4,8}([^\d]|$))/i;
  function hasSecret(s) { return SECRET_RE.test(String(s || '')); }
  function doorShare(d) {
    if (!d || d.lat == null || d.lon == null) return null;
    var dist = d.plat != null ? Math.round(hav({ lat: d.plat, lon: d.plon }, d)) : null;
    return {
      v: 1,
      lat: +d.lat.toFixed(5), lon: +d.lon.toFixed(5), // 약 1m
      dir: d.plat != null ? bearingWord({ lat: d.plat, lon: d.plon }, d) : '',
      walkM: dist,
      lost: d.lost ? 1 : 0,
      n: d.n || 1,
      lostMin: d.lost ? Math.max(1, Math.round((d.sec || 0) / 60)) : 0,
      month: d.last ? new Date(d.last + 9 * 3600000).toISOString().slice(0, 7) : ''
    };
  }
  function bearingWord(a, b) {
    var r = Math.PI / 180;
    var y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
    var x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
    var deg = (Math.atan2(y, x) / r + 360) % 360;
    return ['북쪽', '북동쪽', '동쪽', '남동쪽', '남쪽', '남서쪽', '서쪽', '북서쪽'][Math.round(deg / 45) % 8];
  }

  function labelVisits(visits) {
    var pair = 0;
    var list = visits || [];
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (!(v.walk >= WALK_MIN_M)) { v.kind = ''; v.pair = null; continue; }
      if (v.sec >= PICKUP_DWELL_SEC) { pair++; v.kind = 'pickup'; v.pair = pair; }
      else { v.kind = 'delivery'; v.pair = pair || null; }
    }
    return list;
  }


  /* ---- 방문 감지 v2: 걷지 않고 오래 서 있던 곳(문 앞 대기)까지 후보로 잡고, 픽업/배달을 점수로 가린다 ---- */
  var WAIT_MIN_SEC = 110, WAIT_RADIUS_M = 15;
  /* 오토바이를 세운 채 110초 넘게 거의 안 움직인 곳. 신호 대기는 보통 그보다 짧다. 이미 방문으로 잡힌 곳은 뺀다. */
  function findWaits(pts, visits) {
    var out = [], vs = visits || [], byTrip = {};
    for (var n = 0; n < (pts || []).length; n++) {
      var pt = pts[n];
      if (pt.acc != null && pt.acc > 60) continue;
      var key = pt.trip == null ? '' : String(pt.trip);
      (byTrip[key] || (byTrip[key] = [])).push(pt);
    }
    var trips = Object.keys(byTrip);
    for (var ti = 0; ti < trips.length; ti++) {
      var a = byTrip[trips[ti]], i = 0;
      while (i < a.length) {
        if (!(a[i].spd != null && a[i].spd < 1)) { i++; continue; }
        var P = a[i], j = i, bad = 0, lastOk = i;
        while (j + 1 < a.length) {
          var q = a[j + 1];
          var still = (q.spd == null || q.spd < 1.5) && hav(P, q) <= WAIT_RADIUS_M;
          if (still) { bad = 0; lastOk = j + 1; } else { bad++; if (bad >= 3) break; }
          j++;
        }
        var t0 = a[i].t, t1 = a[lastOk].t, sec = Math.round((t1 - t0) / 1000);
        if (sec >= WAIT_MIN_SEC) {
          var clash = false;
          for (var vn = 0; vn < vs.length; vn++) if (vs[vn].t < t1 && vs[vn].end > t0) { clash = true; break; }
          if (!clash) {
            var sl = 0, sn = 0, c = 0;
            for (var k = i; k <= lastOk; k++) { sl += a[k].lat; sn += a[k].lon; c++; }
            out.push({ t: t0, end: t1, sec: sec, trip: P.trip, plat: +(sl / c).toFixed(7), plon: +(sn / c).toFixed(7), elat: +(sl / c).toFixed(7), elon: +(sn / c).toFixed(7), walk: 0, wlen: 0, lost: false, src: 'wait', wsec: walkEvidence(a.slice(i, lastOk + 1)).wsec, vibm: walkEvidence(a.slice(i, lastOk + 1)).vibm, sure: '낮음', why: '오래 서 있음 ' + Math.round(sec / 60 * 10) / 10 + '분(신호 아님 추정)' });
          }
        }
        i = Math.max(lastOk + 1, i + 1);
      }
    }
    return out;
  }

  /* 식당 장부: 픽업으로 본 곳을 30m 묶음으로 날짜별로 센다. 다른 날에도 선 곳이면 식당일 가능성이 크다. 휴대폰 안에서만. */
  var PLACE_SAME_M = 30;
  function dayOf(t) { return Math.floor((t + SEOUL_MS) / 86400000); }
  function placeBook(book, stops) {
    var b = book && book.places ? book : { v: 1, seen: {}, places: [] };
    var list = stops || [], added = 0;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (v.kind !== 'pickup' || v.conf === '낮음') continue;
      var key = String(v.t);
      if (b.seen[key]) continue;
      b.seen[key] = 1; added++;
      var d = dayOf(v.t), best = null, bd = 1e9;
      for (var j = 0; j < b.places.length; j++) { var h = hav({ lat: v.plat, lon: v.plon }, b.places[j]); if (h < bd) { bd = h; best = b.places[j]; } }
      if (!best || bd > PLACE_SAME_M) b.places.push({ lat: v.plat, lon: v.plon, n: 1, days: [d] });
      else { best.lat = +((best.lat * best.n + v.plat) / (best.n + 1)).toFixed(7); best.lon = +((best.lon * best.n + v.plon) / (best.n + 1)).toFixed(7); best.n++; if (best.days.indexOf(d) < 0) best.days.push(d); }
    }
    b.added = added;
    return b;
  }
  /* 이 방문과 같은 곳(30m)을 '다른 날' 픽업으로 본 적이 있으면 그 날짜 수 */
  function placeRepeat(book, v) {
    if (!book || !book.places) return 0;
    var d = dayOf(v.t), n = 0;
    for (var j = 0; j < book.places.length; j++) {
      var p = book.places[j];
      if (hav({ lat: v.plat, lon: v.plon }, p) > PLACE_SAME_M) continue;
      for (var k = 0; k < p.days.length; k++) if (p.days[k] !== d) n++;
    }
    return n;
  }

  /* 픽업 점수: 오래 머묾·다른 날에도 선 곳·운행 첫 정차는 +, 이미 아는 손님 집 문 근처·짧고 곧장 걸은 방문은 -.
     2점 이상 픽업, 0점 이하 배달, 그 사이는 '모름'. ctx={places:식당 장부, doors:입구 노트} */
  function classifyStops(visits, waits, ctx) {
    var all = (visits || []).concat(waits || []);
    all.sort(function (x, y) { return x.t - y.t; });
    var c = ctx || {}, firstOf = {};
    for (var i = 0; i < all.length; i++) {
      var v = all[i], sc = 0, why = [];
      var tkey = String(v.trip);
      if (!(tkey in firstOf)) { firstOf[tkey] = v.t; sc += 0.5; why.push('운행 첫 정차'); }
      /* 12/10 실제 주문 시각과 맞춰 보니 걸어서 다녀온 방문은 4~5분 머문 배달도 많았다(머문 시간은 픽업 증거가 아님).
         걷지 않고 오래 기다린 곳만 픽업 쪽으로 본다. */
      if (v.src === 'wait') { sc += 1.5; why.push('걷지 않고 기다림'); if (v.sec >= 150) { sc += 1; why.push('2분 반 넘게'); } }
      else if (v.vibm != null && v.vibm < 0.35 && v.wsec != null && v.wsec >= 0.5 * v.walk / 1.3) { sc += 1; why.push('폰을 오토바이에 두고 다녀옴'); }
      /* 걸은 증거: 걷는 속도로 간 초가 충분한가·폰이 사람과 같이 흔들렸나. 0이면 신호 앞에서 기어간 것일 수 있다 */
      var ev = 0;
      if (v.src !== 'wait' && v.wsec != null) {
        if (v.wsec >= 8) ev++;
        if (v.wsec >= 0.5 * v.walk / 1.3) ev++;
        if (v.vibm != null && v.vibm >= 0.6) ev++;
        v.ev = ev;
        if (ev === 0 && v.sec < 150) { v.kind = 'creep'; v.pscore = 0; v.conf = '보통'; v.kwhy = '걸은 흔적 없음(신호 앞에서 기어간 것, 또는 폰을 두고 다녀온 픽업)'; v.src = v.src || 'walk'; continue; }
        if (ev === 1) { sc -= 0.5; why.push('걸은 흔적 약함'); }
      }
      var rep = placeRepeat(c.places, v);
      if (rep) { sc += 2; why.push('다른 날에도 선 곳 ' + rep + '번'); }
      if (c.doors && c.doors.doors && v.src !== 'wait' && v.walk >= WALK_MIN_M) {
        var near = nearDoor(c.doors, { lat: v.dlat != null ? v.dlat : v.elat, lon: v.dlon != null ? v.dlon : v.elon }, 25);
        if (near && near.n >= 2) { sc -= 2; why.push('아는 손님 집 앞'); }
      }
      v.pscore = Math.round(sc * 10) / 10;
      v.kind = sc >= 2 ? 'pickup' : (sc <= 0 ? 'delivery' : 'unknown');
      v.conf = Math.abs(sc - 1) >= 2.5 ? '높음' : (Math.abs(sc - 1) >= 1 ? '보통' : '낮음');
      if (v.ev === 1 && v.conf === '높음') v.conf = '보통';
      v.kwhy = why.join(', ');
      v.src = v.src || 'walk';
    }
    var pair = 0;
    for (var k = 0; k < all.length; k++) {
      if (all[k].kind === 'creep') { all[k].pair = null; continue; }
      if (all[k].kind === 'pickup') { pair++; all[k].pair = pair; } else all[k].pair = pair || null;
    }
    return all;
  }
  /* 주문 수 추정: 배달로 본 곳 + 모름의 절반. 정산에 넣은 건수가 아니라 자동 추정치. */
  function orderEstimate(stops) {
    var d = 0, u = 0, list = stops || [];
    for (var i = 0; i < list.length; i++) { if (list[i].kind === 'delivery') d++; else if (list[i].kind === 'unknown') u++; }
    return { delivery: d, unknown: u, estimate: Math.round(d + u / 2) };
  }

  function deliveryCount(visits) {
    var n = 0;
    var list = visits || [];
    for (var i = 0; i < list.length; i++) if (list[i].kind === 'delivery') n++;
    return n;
  }

  /* 확정 지점 계산 (tools/avprep.py 의 confirm_points 와 같은 규칙. test/spots.test.js 가 같은 결과가 나오는지 본다).
     pts: [{t,trip,lat,lon,acc,spd(m/s)}], bumps: [{t,trip,lat,lon,spd,ms2|g,kind}], o.dayOf(t)→'YYYY-MM-DD'
     반환: [{key,lat,lon,passes,hits,days,gmax,status}] status = confirmed(3번 이상·절반 넘게 찍힘) | weak | unknown(2번 이하) */
  var SPOT_CELL_M = 15, SPOT_PASS_GAP_MS = 60000, SPOT_HIT_MS = 3000, SPOT_MIN_PASSES = 3, SPOT_HIT_FRAC = 0.5;
  function spotKey(lat, lon) {
    var la = SPOT_CELL_M / 111320, lo = SPOT_CELL_M / (111320 * Math.cos(37.55 * Math.PI / 180));
    return [Math.round(lat / la), Math.round(lon / lo), Math.round(lat / la) * la, Math.round(lon / lo) * lo];
  }
  function spotHav(a, b, c, d) {
    var r = Math.PI / 180, dl = (c - a) * r, dn = (d - b) * r;
    var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 12742000 * Math.asin(Math.sqrt(x));
  }
  function spotStats(pts, bumps, o) {
    o = o || {};
    var dayOf = o.dayOf || function () { return ''; };
    var grid = {}, i, p;
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      if (typeof p.acc === 'number' && p.acc > GPS_ACC_MAX) continue;
      if (typeof p.acc !== 'number' || typeof p.spd !== 'number' || p.spd * 3.6 < PASS_MIN_KMH) continue;
      var k = spotKey(p.lat, p.lon), id = k[0] + '_' + k[1];
      (grid[id] || (grid[id] = [])).push(p);
    }
    var cand = {};
    for (i = 0; i < bumps.length; i++) {
      var b = bumps[i];
      if (b.kind && b.kind !== 'bump') continue;
      if (typeof b.lat !== 'number' || typeof b.lon !== 'number' || typeof b.spd !== 'number') continue;
      var g = b.ms2 || (b.g || 0) * 9.81;
      if (b.spd * 3.6 < BUMP_MIN_KMH || g < BUMP_MS2) continue;
      var kk = spotKey(b.lat, b.lon), cid = kk[0] + '_' + kk[1];
      var e = cand[cid] || (cand[cid] = { i: kk[0], j: kk[1], lat: kk[2], lon: kk[3], hits: [], g: 0 });
      e.hits.push([b.trip, b.t]); e.g = Math.max(e.g, g);
    }
    var out = [];
    Object.keys(cand).forEach(function (cid) {
      var e = cand[cid], near = {};
      for (var di = -1; di <= 1; di++) for (var dj = -1; dj <= 1; dj++) {
        var arr = grid[(e.i + di) + '_' + (e.j + dj)] || [];
        for (var n = 0; n < arr.length; n++) if (spotHav(e.lat, e.lon, arr[n].lat, arr[n].lon) <= SPOT_CELL_M) (near[arr[n].trip] || (near[arr[n].trip] = [])).push(arr[n].t);
      }
      var passes = [];
      Object.keys(near).forEach(function (trip) {
        var ts = near[trip].sort(function (x, y) { return x - y; }), a = ts[0], prev = ts[0];
        for (var m = 1; m < ts.length; m++) { if (ts[m] - prev > SPOT_PASS_GAP_MS) { passes.push([trip, a, prev]); a = ts[m]; } prev = ts[m]; }
        passes.push([trip, a, prev]);
      });
      var hits = 0, days = {};
      passes.forEach(function (ps) {
        var hit = e.hits.some(function (h) { return String(h[0]) === String(ps[0]) && h[1] >= ps[1] - SPOT_HIT_MS && h[1] <= ps[2] + SPOT_HIT_MS; });
        if (hit) hits++;
        days[dayOf(ps[1])] = 1;
      });
      var n2 = passes.length;
      out.push({ key: cid, lat: e.lat, lon: e.lon, passes: n2, hits: hits, days: Object.keys(days).length, gmax: e.g,
        status: n2 < SPOT_MIN_PASSES ? 'unknown' : hits / n2 > SPOT_HIT_FRAC ? 'confirmed' : 'weak' });
    });
    return out;
  }

  g.GolmokHazard = {
    BUMP_MS2: BUMP_MS2,
    BUMP_QUIET_MS: BUMP_QUIET_MS,
    EVENT_QUIET_MS: EVENT_QUIET_MS,
    BRAKE_MIN_KMH: BRAKE_MIN_KMH,
    BRAKE_DECEL_MS2: BRAKE_DECEL_MS2,
    SWERVE_DPS: SWERVE_DPS,
    SWERVE_MIN_KMH: SWERVE_MIN_KMH,
    SWERVE_HEADING_DEG: SWERVE_HEADING_DEG,
    SWERVE_HEADING_MS: SWERVE_HEADING_MS,
    SWERVE_COHERENCE: SWERVE_COHERENCE,
    SWERVE_COOLDOWN_MS: SWERVE_COOLDOWN_MS,
    BUMP_MIN_KMH: BUMP_MIN_KMH,
    PASS_MIN_KMH: PASS_MIN_KMH,
    HANDLE_DEG: HANDLE_DEG,
    HANDLE_HOLD_MS: HANDLE_HOLD_MS,
    BUMP_CONFIRM_MS: BUMP_CONFIRM_MS,
    WALK_MIN_M: WALK_MIN_M,
    PICKUP_DWELL_SEC: PICKUP_DWELL_SEC,
    BRAKE_DT_MIN: BRAKE_DT_MIN,
    BRAKE_DT_MAX: BRAKE_DT_MAX,
    GPS_ACC_MAX: GPS_ACC_MAX,
    spotStats: spotStats,
    spotKey: spotKey,
    isBump: isBump,
    quietOpen: quietOpen,
    isHardBrake: isHardBrake,
    isHardSwerve: isHardSwerve,
    headingTurn: headingTurn,
    keepSwerve: keepSwerve,
    noteSwerve: noteSwerve,
    noteBump: noteBump,
    findVisits: findVisits,
    labelVisits: labelVisits,
    findWaits: findWaits,
    classifyStops: classifyStops,
    placeBook: placeBook,
    placeRepeat: placeRepeat,
    orderEstimate: orderEstimate,
    WAIT_MIN_SEC: WAIT_MIN_SEC,
    walkPath: walkPath,
    isLost: isLost,
    dwellDoor: dwellDoor,
    doorBook: doorBook,
    nearDoor: nearDoor,
    doorAlert: doorAlert,
    DOOR_ALERT: DOOR_ALERT,
    doorShare: doorShare,
    hasSecret: hasSecret,
    bearingWord: bearingWord,
    DOOR_SAME_M: DOOR_SAME_M,
    hav: hav,
    deliveryCount: deliveryCount,
    rotationDps: rotationDps,
    brakeFromFixes: brakeFromFixes,
    seoulMs: seoulMs,
    parseClipName: parseClipName,
    clipRanges: clipRanges,
    clipsForEvents: clipsForEvents,
    clipCutsForEvents: clipCutsForEvents,
    topEvents: topEvents,
    pendingClips: pendingClips,
    goneClips: goneClips,
    clipLots: clipLots,
    tryCut: tryCut,
    askedOnDay: askedOnDay,
    markAsked: markAsked,
    dropAsked: dropAsked,
    offerLine: offerLine,
    trackSpeed: trackSpeed,
    shouldOfferClips: shouldOfferClips,
    closeOfferAt: closeOfferAt,
    closeOfferDays: closeOfferDays
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
