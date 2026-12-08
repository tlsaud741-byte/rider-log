/* 위험 순간 판정. 화면과 테스트가 같은 식을 쓴다.
   충격은 기존과 같다. 12m/s²를 넘을 때만, 직전 충격 후 1500ms가 지나야 한다.
   급제동·급핸들은 기록 중에만 호출한다. 블랙박스 없이 동작한다. */
(function (g) {
  'use strict';
  var BUMP_MS2 = 12;
  var BUMP_QUIET_MS = 1500;
  var EVENT_QUIET_MS = 1500;
  var BRAKE_MIN_KMH = 10;
  var BRAKE_DECEL_MS2 = 6;
  var SWERVE_DPS = 80;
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

  function parseClipName(name) {
    if (!name) return null;
    var base = String(name).split(/[/\\]/).pop();
    var m = /^(REC|GSR)_(\d{2})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})([FR])\.TS$/i.exec(base);
    if (!m) return null;
    var year = 2000 + Number(m[2]);
    return {
      name: base,
      prefix: m[1].toUpperCase(),
      cam: m[8].toUpperCase(),
      start: seoulMs(year, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7]))
    };
  }

  function clipRanges(files) {
    var parsed = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i] || {};
      var p = parseClipName(f.name);
      if (!p) continue;
      parsed.push({
        name: p.name,
        folder: f.folder || (p.prefix === 'GSR' ? 'GSR' : 'Normal'),
        cam: p.cam,
        prefix: p.prefix,
        start: p.start
      });
    }
    parsed.sort(function (a, b) {
      if (a.cam !== b.cam) return a.cam < b.cam ? -1 : 1;
      if (a.folder !== b.folder) return a.folder < b.folder ? -1 : 1;
      return a.start - b.start;
    });
    for (var j = 0; j < parsed.length; j++) {
      var cur = parsed[j];
      var nxt = parsed[j + 1];
      var chained = nxt && nxt.cam === cur.cam && nxt.folder === cur.folder && nxt.start > cur.start && nxt.start - cur.start <= CLIP_CHAIN_MS;
      cur.end = chained ? nxt.start : cur.start + CLIP_DEFAULT_MS;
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
            picked.push({ name: c.name, folder: c.folder, cam: c.cam, start: c.start, end: c.end });
          }
        }
      }
    }
    return picked;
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
    return when + ' 위험 순간 ' + count + '개 블랙박스에서 가져올까요?';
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

  function failedRetryDays(trips) {
    var days = [];
    var seen = {};
    var list = trips || [];
    function add(day) {
      if (!day || seen[day]) return;
      seen[day] = true;
      days.push(day);
    }
    for (var i = 0; i < list.length; i++) {
      var trip = list[i];
      if (!trip) continue;
      var listed = askedDays(trip.bbFailDays);
      if (listed.length) {
        for (var j = 0; j < listed.length; j++) add(listed[j]);
        continue;
      }
      if (trip.bbFail && !trip.bbDone) {
        var asked = askedDays(trip.bbAsked);
        if (asked.length) add(asked[asked.length - 1]);
      }
    }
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

  function cameraClock(raw, files) {
    var xml = null;
    var text = raw == null ? '' : String(raw);
    var tagged = /<(?:time|datetime|date|clock)[^>]*>\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/i.exec(text);
    if (tagged) xml = seoulMs(+tagged[1], +tagged[2], +tagged[3], +tagged[4], +tagged[5], +tagged[6]);
    var newest = null;
    var ranges = clipRanges(files || []);
    for (var i = 0; i < ranges.length; i++) if (!newest || ranges[i].start > newest.start) newest = ranges[i];
    if (xml != null) return { camera: xml, source: '목록의 시각', name: newest ? newest.name : '' };
    if (newest) return { camera: newest.start, source: '파일 이름 ' + newest.name, name: newest.name };
    return { camera: null, source: '응답에 시각 없음', name: '' };
  }

  g.GolmokHazard = {
    BUMP_MS2: BUMP_MS2,
    BUMP_QUIET_MS: BUMP_QUIET_MS,
    EVENT_QUIET_MS: EVENT_QUIET_MS,
    BRAKE_MIN_KMH: BRAKE_MIN_KMH,
    BRAKE_DECEL_MS2: BRAKE_DECEL_MS2,
    SWERVE_DPS: SWERVE_DPS,
    BRAKE_DT_MIN: BRAKE_DT_MIN,
    BRAKE_DT_MAX: BRAKE_DT_MAX,
    GPS_ACC_MAX: GPS_ACC_MAX,
    isBump: isBump,
    quietOpen: quietOpen,
    isHardBrake: isHardBrake,
    isHardSwerve: isHardSwerve,
    rotationDps: rotationDps,
    brakeFromFixes: brakeFromFixes,
    seoulMs: seoulMs,
    parseClipName: parseClipName,
    clipRanges: clipRanges,
    clipsForEvents: clipsForEvents,
    askedOnDay: askedOnDay,
    markAsked: markAsked,
    dropAsked: dropAsked,
    offerLine: offerLine,
    trackSpeed: trackSpeed,
    shouldOfferClips: shouldOfferClips,
    closeOfferAt: closeOfferAt,
    closeOfferDays: closeOfferDays,
    failedRetryDays: failedRetryDays,
    cameraClock: cameraClock
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
