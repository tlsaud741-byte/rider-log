/* 기록 계산. app.js에 있던 식을 그대로 옮겼다. 화면·문구·지도는 여기 없다.
   충격은 기본 12m/s²보다 엄격히 클 때만 (12 자체는 아님). 정차·급감속·방문 추정·zip 내용. */
var GolmokLogic = (function () {
  'use strict';

  /** 객체 저장소 이름 → 키. 버전 1부터 이 구성이다. */
  const STORES = { trips: 'id', points: 'id', bumps: 'id', stops: 'id', income: 'id', gaps: 'id', raw: 'id' };
  /** @type {number} 선형 가속도 기준 (m/s²). localStorage sens2 가 없을 때의 값. */
  const DEFAULT_BUMP_MS2 = 12;
  /** @type {number} 같은 충격으로 다시 세지 않는 간격 (ms). */
  const BUMP_COOLDOWN_MS = 1500;

  /**
   * @param {number} n
   * @returns {string}
   */
  function pad(n) { return String(n).padStart(2, '0'); }

  /**
   * @param {number} t
   * @returns {string}
   */
  function dayKey(t) { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /**
   * @param {number} t
   * @returns {string}
   */
  function iso(t) { const d = new Date(t), o = -d.getTimezoneOffset(); return dayKey(t) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0') + (o >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(o) / 60)) + ':' + pad(Math.abs(o) % 60); }

  /**
   * @param {{ lat: number, lon: number }} a
   * @param {{ lat: number, lon: number }} b
   * @returns {number}
   */
  function hav(a, b) { const R = 6371000, r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r; const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }

  /**
   * @param {Record<string, unknown>[]} rows
   * @param {string[]} cols
   * @returns {string}
   */
  function csv(rows, cols) { return '\uFEFF' + cols.join(',') + '\n' + rows.map(r => cols.map(c => { const v = r[c]; if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n'); }

  /**
   * 중력 뺀 가속도 벡터의 크기 (m/s²).
   * @param {{ x: number, y: number, z: number }} a
   * @returns {number}
   */
  function motionMagnitude(a) { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }

  /**
   * 기록 중이고, 세기가 sens보다 크고, 이전 충격에서 1500ms가 지났으면 충격.
   * sens 기본값은 12. 12와 같으면 충격이 아니다 (m > sens).
   * @param {number} m
   * @param {number} sens
   * @param {number} now
   * @param {number} lastBump
   * @param {boolean} recording
   * @returns {boolean}
   */
  function isBump(m, sens, now, lastBump, recording) {
    return !!(recording && m > sens && now - lastBump > BUMP_COOLDOWN_MS);
  }

  /**
   * GPS 점을 달린 거리에 더할지. 이동이 max(3m, 오차의 절반)보다 크고 초속이 45보다 작을 때.
   * dt가 0이면 더하지 않는다. app.js의 식과 같다.
   * @param {number} d
   * @param {number} dt
   * @param {number} acc
   * @returns {boolean}
   */
  function countsTowardDistance(d, dt, acc) {
    return d > Math.max(3, acc * 0.5) && d / dt < 45;
  }

  /**
   * @param {number} m
   * @param {number} now
   * @param {number|null} trip
   * @param {{ lat?: number|null, lon?: number|null, acc?: number|null, spd?: number|null }|null|undefined} fix
   */
  function bumpRecord(m, now, trip, fix) {
    const f = fix;
    return { t: now, trip: trip, g: +(m / 9.81).toFixed(2), lat: f?.lat ?? null, lon: f?.lon ?? null, acc: f?.acc ?? null, spd: f?.spd ?? null };
  }

  /**
   * 정차(속도 0.5m/s 미만이 8초 이상)와 급감속(3초 안에 초당 3m/s 이상, 시작 속도 4.2m/s 이상).
   * @param {any[]} pts
   */
  function analyze(pts) {
    const halts = [], decels = []; let vmax = 0, run = null, lastDec = 0;
    const end = () => { if (run && run.end - run.t >= 8000) halts.push({ t: run.t, end: run.end, sec: Math.round((run.end - run.t) / 1000), lat: run.la / run.n, lon: run.lo / run.n, trip: run.trip }); run = null; };
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[i - 1];
      if (p.spd != null && p.acc <= 30 && p.spd < 42 && p.spd > vmax) vmax = p.spd; // 150km/h 넘는 값은 GPS 튐으로 보고 제외
      if (q && (p.trip !== q.trip || p.t - q.t > 20000)) end();
      if (p.spd != null && p.spd < 0.5) { if (!run) run = { t: p.t, end: p.t, la: 0, lo: 0, n: 0, trip: p.trip }; run.end = p.t; run.la += p.lat; run.lo += p.lon; run.n++; } else end();
      // 3초 안에서 속도가 초당 3m/s 이상 줄면 급감속
      for (let j = i - 1; j >= 0 && p.t - pts[j].t <= 3000; j--) {
        const o = pts[j]; if (o.trip !== p.trip || o.spd == null || p.spd == null) continue;
        const dt = (p.t - o.t) / 1000; if (dt < 0.8) continue;
        const r = (o.spd - p.spd) / dt;
        if (o.spd >= 4.2 && r >= 3 && p.t - lastDec > 5000) { decels.push({ t: p.t, lat: p.lat, lon: p.lon, from: +(o.spd * 3.6).toFixed(1), to: +(p.spd * 3.6).toFixed(1), rate: +r.toFixed(2), trip: p.trip }); lastDec = p.t; break; }
      }
    }
    end();
    return { halts, decels, vmax: +(vmax * 3.6).toFixed(1) };
  }

  /**
   * 달리다가 멈춘 곳 = 주차 위치, 그 뒤 걸어서 가장 멀리 간 곳 = 입구 추정.
   * @param {any[]} pts
   * @param {any[]} [gaps]
   */
  function findVisits(pts, gaps = []) {
    const out = []; const D = (a, b) => hav(a, b);
    const byTrip = {}; for (const p of pts) if (p.acc == null || p.acc <= 60) (byTrip[p.trip] ||= []).push(p);
    for (const a of Object.values(byTrip)) {
      let lastRide = -1e15, i = 0;
      while (i < a.length) {
        const p = a[i];
        if (p.spd != null && p.spd >= 4) lastRide = p.t;
        if (!(p.spd != null && p.spd < 1 && p.t - lastRide < 60000)) { i++; continue; }
        // 방문 시작
        // 다시 출발 = 3번 연속 시속 11km 이상 + 30초 안에 멈춘 곳에서 60m 넘게 멀어짐 (건물 옆 GPS 튐은 출발로 안 봄)
        const P0 = a[i]; let j = i + 1, run = 0;
        for (; j < a.length; j++) {
          if (a[j].spd != null && a[j].spd >= 3) run++; else { run = 0; continue; }
          if (run < 3) continue;
          let far = false; for (let k = j; k < a.length && a[k].t - a[j].t <= 30000; k++) if (D(P0, a[k]) >= 60) { far = true; break; }
          if (far) { j -= 2; break; }
        }
        const endIdx = Math.min(j, a.length) - 1, ep = a.slice(i, endIdx + 1), last = ep[ep.length - 1];
        const tripEnd = j >= a.length;
        const t0 = p.t, t1 = tripEnd ? last.t : a[Math.min(j, a.length - 1)].t, sec = Math.round((t1 - t0) / 1000);
        const head = ep.filter(q => q.t - t0 <= 5000);
        const P = { lat: head.reduce((s, q) => s + q.lat, 0) / head.length, lon: head.reduce((s, q) => s + q.lon, 0) / head.length, acc: p.acc };
        let E = null, dE = 0; for (const q of ep) if (q.acc == null || q.acc <= 20) { const d = D(P, q); if (d > dE) { dE = d; E = q; } }
        const accs = ep.map(q => q.acc).filter(x => x != null).sort((x, y) => x - y), medAcc = accs.length ? accs[accs.length >> 1] : null;
        const why = [];
        if (dE >= 12) why.push('걸어서 ' + Math.round(dE) + 'm 이동');
        if (medAcc != null && p.acc != null && medAcc >= Math.max(15, p.acc * 1.8)) why.push('GPS 약해짐(건물 근처)');
        if (gaps.some(g => g.t < t1 && (g.to || g.t) > t0)) why.push('앱이 잠시 꺼짐');
        if (sec >= 180) why.push(Math.round(sec / 60) + '분 머묾');
        if (tripEnd) why.push('운행 끝');
        const ok = (sec >= 60 && why.length) || (sec >= 45 && why.length >= 2) || (tripEnd && sec >= 15);
        if (ok) out.push({ t: t0, end: t1, sec, trip: p.trip, plat: +P.lat.toFixed(7), plon: +P.lon.toFixed(7), elat: +(dE >= 12 ? E.lat : P.lat).toFixed(7), elon: +(dE >= 12 ? E.lon : P.lon).toFixed(7), walk: Math.round(dE >= 12 ? dE : 0), sure: why.filter(w => w !== '운행 끝').length >= 2 ? '높음' : '보통', why: why.join(', ') });
        i = Math.max(endIdx + 1, i + 1); lastRide = -1e15;
      }
    }
    return out;
  }

  /**
   * @param {IDBFactory} idb
   * @returns {Promise<IDBDatabase>}
   */
  function openDatabase(idb) {
    return new Promise((res, rej) => {
      const r = idb.open('golmok', 1);
      r.onupgradeneeded = () => { const d = r.result; for (const [n, k] of Object.entries(STORES)) { const s = d.createObjectStore(n, { keyPath: k, autoIncrement: true }); s.createIndex('t', 't'); } };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }

  /**
   * @param {IDBDatabase} d
   * @param {string} store
   * @param {number} [from]
   * @param {number} [to]
   */
  function readRange(d, store, from = 0, to = 9e15) {
    const Range = globalThis.IDBKeyRange;
    return new Promise((res, rej) => {
      const q = d.transaction(store).objectStore(store).index('t').getAll(Range.bound(from, to));
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  }

  /**
   * @param {string} isoNow
   * @param {number} vmax
   */
  function readme(isoNow, vmax) {
    return ['골목기록 내보내기 ' + isoNow, '', 'points.csv: GPS 위치 (약 1초마다)', '  acc=GPS 오차(m), alt=고도(m), spd=속도(m/s), hdg=진행 방향(도)', '  vib=직전 구간 흔들림 세기(RMS, m/s²), vmax=최대 흔들림(m/s²)', '  gx,gy,gz=중력 방향 평균(휴대폰 기울기·경사 추정용), ns=센서 측정 횟수', 'bumps.csv: 큰 충격(방지턱·포트홀 추정). g=충격 세기(1g=9.81m/s²)', 'gaps.csv: 화면 꺼짐 등으로 기록이 빠진 구간', 'trips.csv: src=app(골목기록으로 기록) / gpx(다른 앱에서 불러옴, 흔들림 값 없음)', 'halts.csv: 정차 구간 (속도 0.5m/s 미만이 8초 이상). 신호 대기·정체 분석용', 'visits.csv: 배달 방문 자동 추정. plat/plon=오토바이 세운 곳, elat/elon=걸어서 간 끝(입구 추정), walk=걸은 거리(m), sure=확실도, why=근거', 'decels.csv: 급감속 지점 (15km/h 이상에서 3초 안에 초당 3m/s 이상 감속). from/to=km/h, rate=m/s²', 'sensor_raw.csv: 가속도 원시값 20회/초. time_ms=유닉스 밀리초, ax~az=중력 뺀 가속도(m/s²), gx~gz=중력 포함', '  축은 휴대폰 기준(x=화면 가로, y=화면 세로, z=화면 수직). 거치대에 고정하면 노면 분석이 정확해요', '최고 속도: ' + vmax + 'km/h', 'stops.csv + photos/: 도착 기록(출입구·주차 위치 등)', 'income.csv: 수입·비용 기록 (plat=앱 또는 비용 항목, amt=배달료, promo=프로모션·할증·팁)', 'map.geojson, route.gpx: 지도 프로그램(QGIS, geojson.io 등)에서 바로 열 수 있는 형식', '', '시간은 한국 시간(+09:00) 기준. 모든 자료는 휴대폰 안에서만 만들어졌어요.'].join('\n');
  }

  /**
   * zip에 들어가는 파일 목록과 내용. 넣는 순서와 글자 형식은 기존 내보내기와 같다.
   * @param {{ trips: any[], pts: any[], bumps: any[], stops: any[], inc: any[], gaps: any[], raw: any[], now: number }} bag
   */
  function buildExport(bag) {
    const trips = bag.trips, pts = bag.pts, bumps = bag.bumps, stops = bag.stops, inc = bag.inc, gaps = bag.gaps, raw = bag.raw;
    const A = analyze(pts), V = findVisits(pts, gaps);
    /** @type {{ name: string, data: any }[]} */
    const files = [];
    const P = pts.map(p => ({ time: iso(p.t), ...p, speed_kmh: p.spd == null ? null : +(p.spd * 3.6).toFixed(1) }));
    files.push({ name: 'points.csv', data: csv(P, ['time', 'trip', 'lat', 'lon', 'acc', 'alt', 'spd', 'speed_kmh', 'hdg', 'vib', 'vmax', 'gx', 'gy', 'gz', 'ns']) });
    files.push({ name: 'bumps.csv', data: csv(bumps.map(b => ({ time: iso(b.t), ...b })), ['time', 'trip', 'lat', 'lon', 'acc', 'spd', 'g']) });
    files.push({ name: 'gaps.csv', data: csv(gaps.map(g => ({ from: iso(g.t), to: iso(g.to), ...g })), ['from', 'to', 'trip', 'min']) });
    files.push({ name: 'halts.csv', data: csv(A.halts.map(h => ({ from: iso(h.t), to: iso(h.end), ...h, lat: +h.lat.toFixed(7), lon: +h.lon.toFixed(7) })), ['from', 'to', 'trip', 'sec', 'lat', 'lon']) });
    files.push({ name: 'visits.csv', data: csv(V.map(v => ({ from: iso(v.t), to: iso(v.end), ...v })), ['from', 'to', 'trip', 'sec', 'plat', 'plon', 'elat', 'elon', 'walk', 'sure', 'why']) });
    files.push({ name: 'decels.csv', data: csv(A.decels.map(d => ({ time: iso(d.t), ...d })), ['time', 'trip', 'lat', 'lon', 'from', 'to', 'rate']) });
    if (raw.length) {
      const lines = ['time_ms,trip,ax,ay,az,gx,gy,gz'];
      for (const c of raw) { const n = c.x.length, step = (c.end - c.t) / Math.max(1, n); for (let i = 0; i < n; i++) lines.push([Math.round(c.t + i * step), c.trip, c.x[i], c.y[i], c.z[i], c.gx[i] ?? '', c.gy[i] ?? '', c.gz[i] ?? ''].join(',')); }
      files.push({ name: 'sensor_raw.csv', data: lines.join('\n') });
    }
    files.push({ name: 'trips.csv', data: csv(trips.map(t => ({ start: iso(t.t), end: t.end ? iso(t.end) : '', ...t, src: t.src || 'app' })), ['id', 'start', 'end', 'dist', 'src', 'file']) });
    files.push({ name: 'income.csv', data: csv(inc.map(i => ({ ...i, kind: i.kind === 'cost' ? '비용' : '수입', promo: i.promo || 0 })), ['day', 'kind', 'plat', 'cnt', 'amt', 'promo', 'memo']) });
    const S2 = stops.map(s => ({ time: iso(s.t), ...s, tags: s.tags.join('|'), photo_file: s.photo ? 'photos/stop_' + s.id + '.jpg' : '' }));
    files.push({ name: 'stops.csv', data: csv(S2, ['id', 'time', 'trip', 'lat', 'lon', 'acc', 'tags', 'memo', 'photo_file']) });
    for (const s of stops) if (s.photo) files.push({ name: 'photos/stop_' + s.id + '.jpg', data: s.photo });
    // GeoJSON (경로 + 충격 + 도착)
    const byTrip = {}; for (const p of pts) if (p.acc <= 50) (byTrip[p.trip] ||= []).push(p);
    /** @type {any[]} */
    const feats = Object.entries(byTrip).map(([id, a]) => ({ type: 'Feature', properties: { kind: 'route', trip: Number(id), start: iso(a[0].t), end: iso(a[a.length - 1].t) }, geometry: { type: 'LineString', coordinates: a.map(p => [p.lon, p.lat]) } }));
    for (const h of A.halts) feats.push({ type: 'Feature', properties: { kind: 'halt', from: iso(h.t), to: iso(h.end), sec: h.sec }, geometry: { type: 'Point', coordinates: [h.lon, h.lat] } });
    for (const v of V) { feats.push({ type: 'Feature', properties: { kind: 'parking_est', from: iso(v.t), sec: v.sec, sure: v.sure, why: v.why }, geometry: { type: 'Point', coordinates: [v.plon, v.plat] } }); if (v.walk) feats.push({ type: 'Feature', properties: { kind: 'entrance_est', from: iso(v.t), walk_m: v.walk, sure: v.sure }, geometry: { type: 'Point', coordinates: [v.elon, v.elat] } }); }
    for (const d of A.decels) feats.push({ type: 'Feature', properties: { kind: 'decel', time: iso(d.t), from_kmh: d.from, to_kmh: d.to, rate: d.rate }, geometry: { type: 'Point', coordinates: [d.lon, d.lat] } });
    for (const b of bumps) if (b.lat != null) feats.push({ type: 'Feature', properties: { kind: 'bump', time: iso(b.t), g: b.g }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } });
    for (const s of S2) if (s.lat != null) feats.push({ type: 'Feature', properties: { kind: 'stop', time: s.time, tags: s.tags, memo: s.memo, photo: s.photo_file }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    files.push({ name: 'map.geojson', data: JSON.stringify({ type: 'FeatureCollection', features: feats }) });
    const gpx = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="golmok" xmlns="http://www.topografix.com/GPX/1/1">\n' + Object.entries(byTrip).map(([id, a]) => '<trk><name>trip ' + id + '</name><trkseg>\n' + a.map(p => '<trkpt lat="' + p.lat + '" lon="' + p.lon + '">' + (p.alt != null ? '<ele>' + p.alt + '</ele>' : '') + '<time>' + new Date(p.t).toISOString() + '</time></trkpt>').join('\n') + '\n</trkseg></trk>').join('\n') + '\n</gpx>';
    files.push({ name: 'route.gpx', data: gpx });
    files.push({ name: 'README.txt', data: readme(iso(bag.now), A.vmax) });
    return { files, analysis: A, visits: V };
  }

  return {
    STORES, DEFAULT_BUMP_MS2, BUMP_COOLDOWN_MS, pad, dayKey, iso, hav, csv,
    motionMagnitude, isBump, countsTowardDistance, bumpRecord, analyze, findVisits,
    openDatabase, readRange, buildExport
  };
})();

if (typeof module === 'object' && module.exports) module.exports = GolmokLogic;
