/* 앱이 쓰는 규칙 중 화면과 상관없는 것: 내보내기 파일 만들기, 입금 예정일. 테스트(test/rules.test.js)가 같은 식을 쓴다.
   드라이브용(drive)에는 수입 파일과 수입 설명 줄을 절대 넣지 않는다. */
(function (g) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const kOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const dayStart = k => { const [y, m, dd] = k.split('-').map(Number); return new Date(y, m - 1, dd).getTime(); };
  const csv = (rows, cols) => '\ufeff' + cols.join(',') + '\n' + rows.map(r => cols.map(c => { const v = r[c]; if (v == null) return ''; let s = String(v); if (typeof v === 'string' && /^[=+@\t\r]|^-(?![\d.]+$)/.test(s)) s = "'" + s; /* 엑셀이 수식으로 실행하지 않게 */ return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n');

  /* 내보내기 zip 안에 들어갈 글자 파일들 [이름, 내용]. 사진은 앱이 따로 넣는다.
     d: { pts, bumps, gaps, halts, decels, vmax, visits, doors(꺼져 있으면 null), raw, trips, wl, wd, inc, stops, drive, now }
     h: { iso, hzKind, wxName } */
  function exportFiles(d, h) {
    const out = [];
    const add = (n, c) => out.push([n, c]);
    const { pts, bumps, gaps, raw, trips, inc, stops, drive } = d;
    const P = pts.map(p => ({ time: h.iso(p.t), ...p, speed_kmh: p.spd == null ? null : +(p.spd * 3.6).toFixed(1) }));
    add('points.csv', csv(P, ['time', 'trip', 'lat', 'lon', 'acc', 'alt', 'spd', 'speed_kmh', 'hdg', 'vib', 'vmax', 'gx', 'gy', 'gz', 'ns']));
    add('bumps.csv', csv(bumps.map(b => ({ time: h.iso(b.t), ...b, kind: h.hzKind(b), clips: (b.clips || []).map(c => c.name).join('|') })), ['time', 'trip', 'kind', 'lat', 'lon', 'acc', 'spd', 'g', 'ms2', 'decel', 'dps', 'rra', 'rrb', 'rrg', 'net', 'clips']));
    add('gaps.csv', csv(gaps.map(g => ({ from: h.iso(g.t), to: h.iso(g.to), ...g })), ['from', 'to', 'trip', 'min']));
    add('halts.csv', csv(d.halts.map(x => ({ from: h.iso(x.t), to: h.iso(x.end), ...x, lat: +x.lat.toFixed(7), lon: +x.lon.toFixed(7) })), ['from', 'to', 'trip', 'sec', 'lat', 'lon']));
    if (d.doors) add('doors.csv', csv(d.doors.map(d => ({ ...d, first: h.iso(d.first), last: h.iso(d.last), path: (d.path || []).map(q => q.join(' ')).join(';') })), ['id', 'lat', 'lon', 'plat', 'plon', 'n', 'lost', 'first', 'last', 'sec', 'ratio', 'path']));
    add('visits.csv', csv(d.visits.map(v => ({ from: h.iso(v.t), to: h.iso(v.end), ...v })), ['from', 'to', 'trip', 'sec', 'plat', 'plon', 'elat', 'elon', 'walk', 'dlat', 'dlon', 'wlen', 'lost', 'kind', 'pair', 'sure', 'why', 'src', 'conf', 'pscore', 'wsec', 'vibm', 'ev', 'kwhy']));
    add('decels.csv', csv(d.decels.map(d => ({ time: h.iso(d.t), ...d })), ['time', 'trip', 'lat', 'lon', 'from', 'to', 'rate']));
    if (raw.length) { const lines = ['time_ms,trip,ax,ay,az,gx,gy,gz']; for (const c of raw) { const n = c.x.length, step = (c.end - c.t) / Math.max(1, n); for (let i = 0; i < n; i++) lines.push([Math.round(c.t + i * step), c.trip, c.x[i], c.y[i], c.z[i], c.gx[i] ?? '', c.gy[i] ?? '', c.gz[i] ?? ''].join(',')); } add('sensor_raw.csv', lines.join('\n')); }
    add('trips.csv', csv(trips.map(t => ({ ...t, start: h.iso(t.t), end: t.end ? h.iso(t.end) : '', src: t.src || 'app' })), ['id', 'start', 'end', 'dist', 'src', 'file', 'appVer', 'sens', 'rawOn', 'bumpKmh', 'passKmh', 'accMax', 'model', 'mount', 'bike']));
    // 날짜별 개수 목록: 나중에 내보낸 파일에서 점이 빠졌는지(avprep 가 points.csv 와 맞춰 봄) 알아내는 용도
    const cnt = {}, day = t => h.iso(t).slice(0, 10), C = t => (cnt[day(t)] ||= { day: day(t), trips: 0, points: 0, bumps: 0, gaps: 0, raw_samples: 0 });
    for (const t of trips) C(t.t).trips++;
    for (const p of pts) C(p.t).points++;
    for (const b of bumps) C(b.t).bumps++;
    for (const g of gaps) C(g.t).gaps++;
    for (const c of raw) C(c.t).raw_samples += c.x ? c.x.length : 0;
    add('counts.csv', csv(Object.keys(cnt).sort().map(k => cnt[k]), ['day', 'trips', 'points', 'bumps', 'gaps', 'raw_samples']));
    // 운행 뒤 '맞다/아니다' 답 (a: y 맞다 / n 아니다 / ? 모름). 라이더가 자기 길을 두고 한 답이며 현장 확인과는 별개
    if (d.labels) add('labels.csv', csv(Object.keys(d.labels).map(k => d.labels[k]).sort((x, y) => x.t - y.t).map(l => ({ time: h.iso(l.t), lat: l.lat, lon: l.lon, answer: l.a === 'y' ? 'yes' : l.a === 'n' ? 'no' : 'unsure', passes: l.passes, hits: l.hits })), ['time', 'lat', 'lon', 'answer', 'passes', 'hits']));
    const wl = d.wl, wd = d.wd;
    add('weather.csv', csv(wl.map(x => ({ time: h.iso(x.t), ...x, name: h.wxName(x.code) })), ['time', 'trip', 'lat', 'lon', 'temp', 'prec', 'rain', 'snow', 'wind', 'code', 'name', 'wet']));
    add('weather_daily.csv', csv(Object.keys(wd).sort().map(k => ({ day: k, ...wd[k], name: h.wxName(wd[k].code) })), ['day', 'code', 'name', 'tmax', 'tmin', 'prec', 'snow', 'lat', 'lon']));
    if (!drive) add('income.csv', csv(inc.map(i => ({ ...i, kind: i.kind === 'cost' ? '비용' : '수입', promo: i.promo || 0 })), ['day', 'kind', 'plat', 'cnt', 'amt', 'promo', 'memo']));
    const S2 = stops.map(s => ({ time: h.iso(s.t), ...s, tags: s.tags.join('|'), photo_file: s.photo ? 'photos/stop_' + s.id + '.jpg' : '' }));
    add('stops.csv', csv(S2, ['id', 'time', 'trip', 'lat', 'lon', 'acc', 'tags', 'memo', 'photo_file']));
    // GeoJSON (경로 + 충격 + 도착)
    const byTrip = {}; for (const p of pts) if (p.acc <= 50) (byTrip[p.trip] ||= []).push(p);
    const feats = Object.entries(byTrip).map(([id, a]) => ({ type: 'Feature', properties: { kind: 'route', trip: Number(id), start: h.iso(a[0].t), end: h.iso(a[a.length - 1].t) }, geometry: { type: 'LineString', coordinates: a.map(p => [p.lon, p.lat]) } }));
    for (const x of d.halts) feats.push({ type: 'Feature', properties: { kind: 'halt', from: h.iso(x.t), to: h.iso(x.end), sec: x.sec }, geometry: { type: 'Point', coordinates: [x.lon, x.lat] } });
    for (const v of d.visits) { feats.push({ type: 'Feature', properties: { kind: 'parking_est', from: h.iso(v.t), sec: v.sec, sure: v.sure, why: v.why }, geometry: { type: 'Point', coordinates: [v.plon, v.plat] } }); if (v.walk) feats.push({ type: 'Feature', properties: { kind: 'entrance_est', from: h.iso(v.t), walk_m: v.walk, sure: v.sure }, geometry: { type: 'Point', coordinates: [v.elon, v.elat] } }); }
    for (const q of d.decels) feats.push({ type: "Feature", properties: { kind: "decel", time: h.iso(q.t), from_kmh: q.from, to_kmh: q.to, rate: q.rate }, geometry: { type: "Point", coordinates: [q.lon, q.lat] } });
    for (const b of bumps) if (b.lat != null) feats.push({ type: 'Feature', properties: { kind: h.hzKind(b), time: h.iso(b.t), g: b.g, decel: b.decel, dps: b.dps }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } });
    for (const s of S2) if (s.lat != null) feats.push({ type: 'Feature', properties: { kind: 'stop', time: s.time, tags: s.tags, memo: s.memo, photo: s.photo_file }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    add('map.geojson', JSON.stringify({ type: 'FeatureCollection', features: feats }));
    const gpx = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="golmok" xmlns="http://www.topografix.com/GPX/1/1">\n' + Object.entries(byTrip).map(([id, a]) => '<trk><name>trip ' + id + '</name><trkseg>\n' + a.map(p => '<trkpt lat="' + p.lat + '" lon="' + p.lon + '">' + (p.alt != null ? '<ele>' + p.alt + '</ele>' : '') + '<time>' + new Date(p.t).toISOString() + '</time></trkpt>').join('\n') + '\n</trkseg></trk>').join('\n') + '\n</gpx>';
    add('route.gpx', gpx);
    add('README.txt', ['라이더월렛 내보내기 ' + h.iso(d.now), '', 'points.csv: GPS 위치 (약 1초마다)', '  acc=GPS 오차(m), alt=고도(m), spd=속도(m/s), hdg=진행 방향(도)', '  vib=직전 구간 흔들림 세기(RMS, m/s²), vmax=최대 흔들림(m/s²)', '  gx,gy,gz=중력 방향 평균(휴대폰 기울기·경사 추정용), ns=센서 측정 횟수', 'bumps.csv: 위험 순간. kind=bump 충격(18m/s² 초과, 시속 10km 이상, 거치 직후 4초는 제외, 1500ms 잠잠)·brake 급제동(시속 10km 이상에서 6m/s² 초과)·swerve 급핸들(시속 25km 초과에서 초당 110도 초과, 직전 2초 진행 방향이 한쪽으로 10도 이상, 8초 잠잠). g=충격 세기(1g=9.81m/s²), decel=m/s², dps=°/s(세 축을 합친 회전 속도), rra·rrb·rrg=급핸들 순간의 축별 회전 속도(°/s. 안드로이드 앱은 휴대폰 x 화면 가로·y 화면 세로·z 화면 수직, 브라우저 기록은 alpha·beta·gamma), net=직전 2초 진행 방향 변화(°, 브라우저 기록만), clips=받아 둔 블랙박스 파일', 'gaps.csv: 화면 꺼짐 등으로 기록이 빠진 구간', 'trips.csv: src=app(라이더월렛으로 기록) / gpx(다른 앱에서 불러옴, 흔들림 값 없음)', '  appVer=앱 버전, sens=충격 감도(m/s², 작을수록 민감), rawOn=진동 원본 저장(1/0), bumpKmh=충격을 세는 최소 속도(km/h), passKmh=통과를 세는 최소 속도, accMax=이 GPS 오차(m)를 넘는 점은 안 씀, model=폰 기종, mount=거치 위치(handle 핸들·chest 가슴·bag 가방·other 기타), bike=오토바이. 비어 있으면 꼬리표가 생기기 전 기록', 'counts.csv: 날짜별 개수(운행·점·충격·끊김·진동 원본 측정 수). 가공 도구가 points.csv 와 맞춰 보고 빠진 점이 있으면 경고해요', 'labels.csv: 운행 뒤 이 길이 덜컹거리는 길이 맞나요? 에 한 답. answer=yes 맞다·no 아니다·unsure 모름, passes=지나간 횟수, hits=그중 덜컹한 횟수. 라이더 본인 답이라 현장 확인과는 별개예요', 'halts.csv: 정차 구간 (속도 0.5m/s 미만이 8초 이상). 신호 대기·정체 분석용', 'visits.csv: 정차 방문 자동 추정(v2). 12m 이상 걸어 나간 곳(src=walk) + 걷지 않고 110초 넘게 기다린 곳(src=wait). kind=pickup 픽업·delivery 배달·unknown 모름·creep 걸은 흔적 없음(신호 앞 기어감 또는 폰 두고 간 픽업). 머문 시간은 픽업 증거가 아님. conf=확신, pscore=픽업 점수(2 이상 픽업), wsec=걷는 속도로 간 초, vibm=폰 흔들림 중앙값, ev=걸은 증거 0~3, kwhy=판단 이유. pair=묶인 픽업 번호. plat/plon=오토바이 세운 곳, elat/elon=걸어서 간 끝, walk=걸은 거리(m)', 'doors.csv: 입구 노트. 같은 집(문 위치 25m 안) 배달을 묶음. lat/lon=문 평균, plat/plon=세운 곳 평균, n=방문 수, lost=헤맨 횟수(곧장 거리의 2.2배 이상, 40m 넘게 더 걸음), path=가장 곧게 걸은 길(위도 경도;…). 고객 집 위치라 남에게 줄 때 조심하세요', 'decels.csv: 급감속 지점 (15km/h 이상에서 3초 안에 초당 3m/s 이상 감속). from/to=km/h, rate=m/s²', 'sensor_raw.csv 또는 sensor_raw_<운행번호>.csv(안드로이드 앱은 운행마다 한 파일, zip 안에 같이 들어요): 가속도 원시값. 안드로이드 앱은 1초 약 100회이고 첫 줄이 # raw2 예요: t0=첫 줄 시각(유닉스 밀리초), d=앞 줄과의 시간 차(밀리초), x·y·z=중력이 든 가속도(0.01 m/s²). 예전 파일과 브라우저 기록은 1초 약 20회: time_ms=유닉스 밀리초, ax~az=중력 뺀 가속도(m/s²), gx~gz=중력', '  축은 휴대폰 기준(x=화면 가로, y=화면 세로, z=화면 수직). 거치대에 고정하면 노면 분석이 정확해요', '최고 속도: ' + d.vmax + 'km/h', 'stops.csv + photos/: 도착 기록(출입구·주차 위치 등)', 'weather.csv: 운행 중 자동 날씨 표본(마른 날 15분, 눈·비 날 2분마다). 기상청 초단기실황(5km 격자, 1시간 단위 관측). temp=기온℃, prec=강수 mm/시간, rain=비, snow=눈(강수량 기준 mm), wind=풍속 m/s, code=비슷한 WMO 코드(61비 68진눈깨비 71눈 51이슬비 -1강수 없음), wet=1이면 눈·비. 출처: 기상청', 'weather_daily.csv: 날짜별 날씨 요약(수입 정보 없음). 기상청 종관기상관측(가까운 관측소). tmax/tmin=최고·최저 기온, prec=강수량 mm, snow=일 신적설 cm. 출처: 기상청', 'income.csv: 수입·비용 기록 (plat=앱 또는 비용 항목, amt=배달료, promo=프로모션·할증·팁)', 'map.geojson, route.gpx: 지도 프로그램(QGIS, geojson.io 등)에서 바로 열 수 있는 형식', '', '시간은 한국 시간(+09:00) 기준. 모든 자료는 휴대폰 안에서만 만들어졌어요.'].filter(l => !(drive && l.startsWith('income.csv:'))).join('\n'));
    if (drive) {
      for (const [n, c] of out) if (n === 'income.csv' || /(^|,)(amt|promo)(,|$)/.test(String(c).split('\n')[0])) throw new Error('드라이브용에 수입이 섞였어요: ' + n);
    }
    return out;
  }

  /* ===== 입금 예정: 앱마다 정해진 지급 규칙으로 날짜를 계산한다 (휴일·주말이면 다음 영업일) ===== */
  // 공휴일은 해마다 넣어야 한다. test/rules.test.js 가 내년 것이 없으면 실패해서 알려 준다.
  const HOLI = new Set(['2026-12-25', '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-06-06', '2027-07-17', '2027-07-19', '2027-08-15', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27']);
  const isBiz = d => d.getDay() !== 0 && d.getDay() !== 6 && !HOLI.has(kOf(d));
  function payDate(plat, k) {
    if (plat !== '배민' && plat !== '쿠팡이츠') return '';
    if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return ''; // 날짜가 깨졌으면 'NaN-NaN-NaN' 대신 빈 값 (가짜 기록 시험에서 발견)
    const d = new Date(dayStart(k)), wd = d.getDay();
    if (kOf(d) !== k) return ''; // 2026-13-45 같은 없는 날
    let add;
    if (plat === '배민') add = [3, 3, 3, 5, 5, 5, 4][wd]; // 일(+3)→수, 월→목, 화→금, 수→다음 월, 목→다음 화, 금→다음 수, 토→수 (사용자가 알려 준 규칙, 12/12). 휴일이면 아래에서 다음 영업일로
    else if (plat === '쿠팡이츠') add = (2 - wd + 7) % 7 + 3; // 수~화 한 주 → 그 다음 금요일
    else return '';
    d.setDate(d.getDate() + add);
    while (!isBiz(d)) d.setDate(d.getDate() + 1);
    return kOf(d);
  }

  /* 오른 높이(미터) → 계단 수와 '○○만큼' 비교. 계단 한 칸 17.5cm. 3m 아래는 null(칸 숨김).
     높이는 아래 출처의 공식 수치를 미터로 반올림. 낮은 것부터 순서대로 둔다(test/stairs.test.js 가 확인). */
  const STAIR_M = 0.175;
  // [높이 m, 이름]. 출처는 건물마다 적는다(2026-12 확인, 건축 높이 기준이고 안테나까지 포함한 것만 따로 적음). 낮은 것부터.
  const LAND = [
    [15, '동네 빌라 5층'],            // 층당 3m 가정
    [30, '아파트 10층'],              // 층당 3m 가정
    [38, '코르코바도 예수상'],        // 받침 포함 38m (위키백과)
    [48, '콜로세움'],                 // 바깥 벽 48m (위키백과)
    [56, '피사의 사탑'],              // 55.86~56.67m (위키백과)
    [93, '자유의 여신상'],            // 받침 포함 93m (미국 국립공원청 NPS)
    [96, '빅벤'],                     // 엘리자베스 타워 96m (위키백과)
    [120, '부산타워'],                // 120m (위키백과)
    [135, '런던 아이'],               // 135m (위키백과)
    [137, '성 베드로 대성당'],        // 돔 136.57m (위키백과)
    [139, '기자 대피라미드'],         // 현재 138.5m, 원래 146.6m (위키백과)
    [157, '쾰른 대성당'],             // 남탑 157.31m (위키백과)
    [162, '울름 대성당'],             // 첨탑 161.53m (위키백과)
    [165, '싱가포르 플라이어'],       // 165m (위키백과)
    [169, '워싱턴 기념탑'],           // 169m (NPS)
    [180, '런던 거킨 빌딩'],          // 180m (위키백과)
    [182, '통일의 상(인도)'],         // 182m (위키백과)
    [184, '스페이스 니들'],           // 184.4m (위키백과)
    [192, '게이트웨이 아치'],         // 192m (NPS)
    [208, '중국 봄사원 대불'],        // 208m (위키백과)
    [210, '몽파르나스 타워'],         // 210m (위키백과)
    [221, '후버 댐'],                 // 221.4m (위키백과)
    [227, '금문교 주탑'],             // 227m (위키백과)
    [237, 'N서울타워'],               // 236.8m (CTBUH)
    [247, '파크원 타워 2'],           // 247.1m (CTBUH)
    [249, '63빌딩'],                  // 249m (위키백과)
    [300, '해운대 두산위브더제니스'], // 300m (위키백과)
    [305, '동북아무역센터'],          // 305m (위키백과)
    [309, '시드니 타워'],             // 309m 안테나 포함 (위키백과)
    [310, '더 샤드'],                 // 309.6m (위키백과)
    [319, '크라이슬러 빌딩'],         // 318.9m (위키백과)
    [321, '버즈 알 아랍'],            // 321m (위키백과)
    [330, '에펠탑'],                  // 330m 안테나 포함 (CTBUH, 건축 높이는 300m)
    [333, '도쿄타워'],                // 333m (위키백과)
    [368, '베를린 TV 타워'],          // 368m (위키백과)
    [381, '엠파이어 스테이트 빌딩'],  // 381m 건축 높이 (CTBUH)
    [412, '부산 엘시티'],             // LCT 랜드마크타워 411.6m (위키백과)
    [421, '쿠알라룸푸르 타워'],       // 421m 안테나 포함 (위키백과)
    [442, '윌리스 타워'],             // 442m (NPS)
    [452, '페트로나스 타워'],         // 451.9m (위키백과)
    [468, '동방명주'],                // 468m 안테나 포함 (위키백과)
    [508, '타이베이 101'],            // 508m (위키백과)
    [540, '오스탄키노 타워'],         // 540m (위키백과)
    [541, '원 월드 트레이드 센터'],   // 541m (NPS)
    [553, 'CN 타워'],                 // 553.3m (위키백과)
    [555, '롯데월드타워'],            // 555m (공식), CTBUH 554.5m
    [602, '광저우 타워'],             // 602m (위키백과)
    [632, '상하이 타워'],             // 632m (위키백과)
    [634, '도쿄 스카이트리'],         // 634m 안테나 포함 (위키백과)
    [679, '메르데카 118'],            // 678.9m (위키백과)
    [828, '부르즈 할리파'],           // 828m (CTBUH)
    [836, '북한산 백운대'],           // 836.5m (위키백과)
    [1708, '설악산 대청봉'],          // 1,708m (위키백과)
    [1915, '지리산 천왕봉'],          // 1,915m (위키백과)
    [1947, '한라산'],                 // 1,947m (위키백과)
    [2744, '백두산'],                 // 2,744m (위키백과)
    [3776, '후지산'],                 // 3,776m (위키백과)
    [4807, '몽블랑'],                 // 4,807.3m 2025년 측정 (위키백과)
    [8849, '에베레스트']              // 8,848.86m (2020 중국·네팔 발표)
  ];
  /* 비슷한 높이가 여럿이면(가장 가까운 건물의 92% 이상) 그중 하나를 날짜(seed)마다 고르게 뽑는다. 같은 날 이미지를 다시 만들어도 같은 건물이 나온다. */
  function pickSeed(seed) { let h = 7; for (const c of String(seed == null ? '' : seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
  function stairInfo(m, seed) {
    if (!(m >= 3)) return null;
    const steps = Math.round(m / STAIR_M);
    let top = null, next = null; for (const l of LAND) { if (m >= l[0]) top = l; else if (!next) next = l; }
    const rise = m < 100 ? Math.round(m) + 'm' : Math.round(m / 10) * 10 + 'm';
    let hit = top, cmp;
    if (top) { const near = LAND.filter(l => l[0] <= m && l[0] >= top[0] * 0.92); hit = near[pickSeed(seed) % near.length]; }
    if (!hit) cmp = '아파트 ' + Math.max(1, Math.round(m / 3)) + '층 높이';
    else { const x = m / hit[0]; cmp = hit[1] + '(' + hit[0].toLocaleString('ko-KR') + 'm)' + (x >= 1.5 ? ' ' + x.toFixed(1) + '배' : ''); }
    return { steps: steps, m: m, rise: rise, cmp: cmp, name: hit ? hit[1] : null, next: next ? { name: next[1], left: Math.ceil(next[0] - m) } : null };
  }

  /* 옛 앱 내보내기 zip 의 CSV 를 다시 읽기 (옛 앱 → 새 앱 옮기기). csv() 의 반대: 따옴표·쉼표·줄바꿈, 엑셀 방지용 ' 를 되돌린다 */
  function parseCsv(text) {
    const t = String(text || '').replace(/^\ufeff/, ''); const rows = []; let row = [], cell = '', q = false, quoted = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"' && cell === '') { q = true; quoted = true; continue; }
      if (ch === ',') { row.push(unq(cell, quoted)); cell = ''; quoted = false; continue; }
      if (ch === '\n') { row.push(unq(cell, quoted)); rows.push(row); row = []; cell = ''; quoted = false; continue; }
      if (ch === '\r') continue;
      cell += ch;
    }
    if (cell !== '' || row.length) { row.push(unq(cell, quoted)); rows.push(row); }
    if (!rows.length) return [];
    const head = rows[0];
    return rows.slice(1).filter(r => r.length > 1 || r[0] !== '').map(r => { const o = {}; head.forEach((h, i) => { o[h] = r[i] == null ? '' : r[i]; }); return o; });
  }
  function unq(s, quoted) { return /^'([=+@\t\r]|-(?![\d.]+$))/.test(s) ? s.slice(1) : s; }
  /* CSV 줄 → 앱 저장 모양. 숫자 칸은 숫자로, 빈 칸은 null. 시각(time·from·start)은 밀리초로 */
  const num = v => (v === '' || v == null ? null : (isFinite(+v) ? +v : null));
  const ms = v => { const x = Date.parse(v); return isFinite(x) ? x : null; };
  function importRows(files) {
    const rd = n => (files[n] ? parseCsv(files[n]) : []);
    const N = (o, ks) => { const r = {}; for (const k of ks) { const v = num(o[k]); if (v != null) r[k] = v; } return r; };
    const tm = v => (/^\d{12,}$/.test(String(v)) ? +v : ms(v)); // 옛 내보내기는 끝 시각을 밀리초 숫자로 적었다
    const trips = rd('trips.csv').map(o => ({ old: num(o.id), t: ms(o.start), end: o.end ? tm(o.end) : null, dist: num(o.dist) || 0, src: o.src || 'app', ...(o.appVer ? { appVer: o.appVer } : {}), ...(o.model ? { model: o.model } : {}), ...(o.mount ? { mount: o.mount } : {}) })).filter(x => x.t != null);
    const pts = rd('points.csv').map(o => ({ t: ms(o.time), trip: num(o.trip), ...N(o, ['lat', 'lon', 'acc', 'alt', 'spd', 'hdg', 'vib', 'vmax', 'gx', 'gy', 'gz', 'ns']) })).filter(x => x.t != null && x.lat != null && x.lon != null);
    const bumps = rd('bumps.csv').map(o => ({ t: ms(o.time), trip: num(o.trip), kind: o.kind || 'bump', ...N(o, ['lat', 'lon', 'acc', 'spd', 'g', 'ms2', 'decel', 'dps', 'rra', 'rrb', 'rrg', 'net']) })).filter(x => x.t != null);
    const gaps = rd('gaps.csv').map(o => ({ t: tm(o.from), to: tm(o.to), trip: num(o.trip), min: num(o.min) || 0 })).filter(x => x.t != null && x.to != null);
    const stops = rd('stops.csv').map(o => ({ old: num(o.id), t: ms(o.time), trip: num(o.trip), lat: num(o.lat), lon: num(o.lon), acc: num(o.acc), tags: o.tags ? o.tags.split('|') : [], memo: o.memo || '', photo_file: o.photo_file || '' })).filter(x => x.t != null);
    const inc = rd('income.csv').map(o => ({ day: o.day, kind: o.kind === '비용' ? 'cost' : 'inc', plat: o.plat || '', cnt: num(o.cnt) || 0, amt: num(o.amt) || 0, promo: num(o.promo) || 0, memo: o.memo || '' })).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.day || ''));
    const doors = rd('doors.csv').map(o => ({ id: num(o.id), lat: num(o.lat), lon: num(o.lon), plat: num(o.plat), plon: num(o.plon), n: num(o.n) || 1, lost: num(o.lost) || 0, first: tm(o.first), last: tm(o.last), sec: num(o.sec) || 0, ratio: num(o.ratio) || 1, path: String(o.path || '').split(';').map(q => q.trim().split(/\s+/).map(Number)).filter(q => q.length === 2 && isFinite(q[0]) && isFinite(q[1])) })).filter(x => x.id != null && x.lat != null && x.lon != null && x.plat != null && x.plon != null);
    return { trips, pts, bumps, gaps, stops, inc, doors };
  }


  /* ===== 정산 음성 입력: 말한 글을 플랫폼·건수·금액·미션·비용으로 나눈다 (폰 음성 인식 결과 글만 받음, 서버 안 씀) ===== */
  var V_PLATS = [
    ['배민', /배달\s*의\s*민족|배민\s*커넥트|배민\s*원|배민|배달의민족/],
    ['쿠팡이츠', /쿠팡\s*이츠|쿠팡\s*잇츠|쿠팡이\s*츠|쿠팡/],
    ['요기요', /요기요|요기/],
    ['땡겨요', /땡겨\s*요|땡겨/]
  ];
  var V_COSTS = [
    ['기름값', /주유|기름|휘발유|연료/],
    ['오토바이 렌트·리스', /렌트|리스/],
    ['보험(유상운송 등)', /보험/],
    ['수리·정비', /수리|정비|엔진오일|오일|타이어|펑크/],
    ['통신비', /통신|핸드폰|휴대폰|데이터\s*요금|요금제/],
    ['식비', /식비|점심|저녁|아침|식사|커피|밥값|밥/],
    ['기타', /주차|세차|통행|비용|지출/]
  ];
  var V_PROMO = /미션|프로모션|인센티브|보너스|팁|할증/;
  var V_DAY = [[/그저께|그제|엊그제|이틀\s*전/, 2], [/어제|어저께/, 1], [/오늘/, 0]];
  var KD = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
  var KU = { 십: 10, 백: 100, 천: 1000 };
  // "1만 5천", "15,000", "만오천", "십삼" → 숫자. 읽을 수 없으면 NaN
  function koNum(s) {
    var total = 0, sec = 0, num = 0, hasNum = false, i = 0, c;
    s = String(s).replace(/[,\s]/g, '');
    if (!s) return NaN;
    while (i < s.length) {
      c = s[i];
      if (c >= '0' && c <= '9') { var j = i; while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++; num = parseFloat(s.slice(i, j)); hasNum = true; i = j; continue; }
      if (c in KD) { num = KD[c]; hasNum = true; }
      else if (c in KU) { sec += (hasNum ? num : 1) * KU[c]; num = 0; hasNum = false; }
      else if (c === '만') { total += ((sec + num) || 1) * 10000; sec = 0; num = 0; hasNum = false; }
      else return NaN;
      i++;
    }
    return total + sec + num;
  }
  function addDays(k, n) { var d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); }
  function parseVoice(text, todayKey) {
    var t = String(text || '').replace(/[.!?]/g, ' ').replace(/(\d)\s*,\s*(\d{3})(?!\d)/g, '$1$2').replace(/(\d)\s*,\s*(\d{3})(?!\d)/g, '$1$2');
    // 폰이 ‘육만육천 사 원’을 ‘66,4원’으로 적는 일이 있어(가운데 0이 빠짐), 앞이 두 자리 이상이면 66,004원으로 읽고 ‘짐작’ 표시를 붙인다. 만·천·백·건이 붙으면 짐작하지 않는다
    t = t.replace(/(\d+),\s*(\d{1,2})(?!\d)((?:\s*(?:만|천|백))*)(\s*(?:원|건|개|콜|번|회))?/g, function (all, a, b, big, u) {
      if (/,\s/.test(all) && (big || (u && u.trim() !== '원') || a.length < 2)) return all.replace(',', ' §끝 '); // ‘5, 3건’처럼 띄어 말한 쉼표는 그냥 끊어 읽기
      if (big || a.length < 2 || (u && u.trim() !== '원')) return ' §뭉 ';
      return ' §추 ' + a + ('00' + b).slice(-3) + '원 ';
    });
    // 단위 없이 띄어 쓴 숫자는 한 숫자로 붙이지 않는다: ‘배민 5 13,500원’이 513,500원이 되던 것. ‘66 004원’처럼 0으로 시작하는 세 자리만 붙인다
    t = t.replace(/(\d)\s+(0\d{2})(?!\d)/g, '$1$2').replace(/(\d)\s+(?=\d)/g, '$1 §끝 ');
    // 음성 인식이 자주 틀리는 말 보정: 열세→열쇠·열셋, 건→권·견·껀 (숫자 뒤에서만)
    t = t.replace(/열\s*(쇠|쉐|쎄|셋|세)/g, '열세').replace(/열\s*(둘|두|뚜)/g, '열두').replace(/열\s*(하나|한)/g, '열한').replace(/열\s*(넷|네)/g, '열네')
      .replace(/(스물|서른|마흔|쉰|예순|일흔|여든|아흔)\s*(하나|둘|셋|넷)(?=\s*(?:건|권|개|콜|번|회))/g, function (x, a, b) { return a + { 하나: '한', 둘: '두', 셋: '세', 넷: '네' }[b]; })
      .replace(/(\d|열|스물|스무|서른|마흔|쉰|예순|일흔|여든|아흔|한|두|세|네|다섯|여섯|일곱|여덟|아홉|십|백|천|만|하나|둘|셋|넷)\s*(권|견|껀|겅|컨)(?![가-힣])/g, '$1건')
      .replace(/(\d|열|스물|스무|서른|마흔|쉰|예순|일흔|여든|아흔|한|두|세|네|다섯|여섯|일곱|여덟|아홉|십|백|천|하나|둘|셋|넷)\s*(개|콜|번|회)(?![가-힣])/g, '$1건')
      .replace(/배달\s*의\s*민족|베\s*민|배\s*만|배\s*미인|뱀\s*(?:인|이)(?![가-힣])|(^|\s)[대예페]민(?=\s*(?:[0-9한두세네열]|다섯|여섯|일곱|여덟|아홉|스물|서른|마흔|쉰|예순|일흔|여든|아흔))/g, '$1배민')
      .replace(/(^|\s)여기요/g, '$1요기요').replace(/(^|\s)(?:주요|중유|주위)(?=\s*[0-9일이삼사오육칠팔구십]+[0-9천만\s]*(?:원|만|천|00))/g, '$1주유')
      .replace(/(^|\s)고만(?=\s*[0-9])/g, '$1구만').replace(/망(?:한\s*)?건(?![가-힣])/g, '마흔 건');
    // ‘팔만 삼천오백 원’을 ‘83000억 원’으로 적는 일이 있다(오백 → 억). 하루 정산에 억은 없으니 500을 더해 읽고 ‘짐작’ 표시를 붙인다
    t = t.replace(/(\d+000)\s*억\s*원/g, function (all, a) { return ' §추 ' + (+a + 500) + '원'; });
    t = t.replace(/(스물|스무|서른|마흔|쉰|예순|일흔|여든|아흔|열)?\s*(한|두|세|네|다섯|여섯|일곱|여덟|아홉)?\s*건/g, function (all, a, b) {
      if (!a && !b) return all;
      var tens = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60, 일흔: 70, 여든: 80, 아흔: 90 }[a] || 0, ones = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 }[b] || 0;
      return ' ' + (tens + ones) + '건';
    });
    // 토큰: 수량(숫자+건/원) 또는 낱말
    var re = /([0-9일이삼사오육칠팔구십백천만영공.\s]*[0-9일이삼사오육칠팔구십백천만])\s*(건|원)/g;
    var toks = [], last = 0, m;
    function words(str) { str.split(/[,，、\s]+|그리고|하고|랑|이랑|\s와\s/).forEach(function (w) { if (w) toks.push({ w: w }); }); }
    while ((m = re.exec(t))) {
      // 수량 앞에 붙은 낱말("배민13건")은 따로 떼어 둔다
      var head = t.slice(last, m.index), q = m[1], lead = '';
      var mm = /^(.*?)([0-9일이삼사오육칠팔구십백천만영공.\s]*)$/.exec(q);
      words(head);
      var v = koNum(q);
      if (isNaN(v)) { words(q + m[2]); last = re.lastIndex; continue; }
      toks.push({ q: v, u: m[2] });
      last = re.lastIndex;
    }
    words(t.slice(last));
    // 단위(원·건) 없이 말한 숫자: "배민 15000", "쿠팡 11만", "1만 5천" (붙어 있는 숫자말은 하나로 합친다). 100 이상이면 금액, 아니면 건수
    var NUMW = /^(?:[0-9][0-9.]*|[0-9일이삼사오육칠팔구십백천만.]*[십백천만][0-9일이삼사오육칠팔구십백천만.]*)$/;
    var merged = [];
    for (var ti = 0; ti < toks.length; ti++) {
      var tk = toks[ti];
      if (tk.w && NUMW.test(tk.w)) {
        var run = tk.w;
        while (ti + 1 < toks.length && toks[ti + 1].w && NUMW.test(toks[ti + 1].w) && /[만천백십]/.test(toks[ti + 1].w) && /[만천백십]/.test(run)) { ti++; run += toks[ti].w; }
        var nv = koNum(run);
        if (!isNaN(nv)) { merged.push({ q: nv, u: nv >= 100 ? '원' : '건', bare: true }); continue; }
      }
      merged.push(tk);
    }
    toks = merged;
    var items = [], cur = null, promoFlag = false, guess = false, day = todayKey, heard = [];
    function flush() { if (cur && (cur.amt || cur.promo || cur.cnt || cur.unclear)) items.push(cur); cur = null; }
    function mk(cat, type) { flush(); cur = { type: type || 'inc', cat: cat || '', day: day, cnt: 0, amt: 0, promo: 0 }; return cur; }
    toks.forEach(function (k) {
      if (k.q != null) {
        // 말이 안 되는 값(100원 미만 금액, 300건 넘는 건수)은 채우지 않고 ‘못 알아들음’ 표시만 한다
        // 단위 없이 나온 작은 숫자가 이미 말한 건수를 덮지도 않는다
        if (k.u === '건' ? k.q > 300 || (k.bare && cur && (cur.cnt || cur.amt)) : k.q < 100) { if (!cur) mk(''); cur.unclear = true; promoFlag = false; return; }
        if (k.u === '건') { if (!cur) mk(''); else if (cur.cnt && cur.amt) mk(cur.cat, cur.type); cur.cnt = k.q; }
        else {
          if (!cur) mk('');
          if (promoFlag && cur.type === 'inc') { if (cur.promo) mk(cur.cat); cur.promo = k.q; promoFlag = false; }
          else if (cur.amt) { mk(''); cur.amt = k.q; }
          else cur.amt = k.q;
          if (guess) { cur.guess = true; guess = false; }
        }
        return;
      }
      var w = k.w, hit = false, i;
      if (w === '§끝') return;
      if (w === '§추') { guess = true; return; }
      if (w === '§뭉') { if (!cur) mk(''); cur.unclear = true; promoFlag = false; return; }
      for (i = 0; i < V_DAY.length; i++) if (V_DAY[i][0].test(w)) { day = addDays(todayKey, V_DAY[i][1]); if (cur && !cur.amt && !cur.promo) cur.day = day; hit = true; break; }
      if (hit) return;
      for (i = 0; i < V_PLATS.length; i++) if (V_PLATS[i][1].test(w)) { if (cur && !cur.cat && cur.type === 'inc') cur.cat = V_PLATS[i][0]; else mk(V_PLATS[i][0]); promoFlag = false; hit = true; break; }
      if (hit) return;
      if (V_PROMO.test(w)) { promoFlag = true; if (!cur || cur.type === 'cost') mk(cur && cur.type === 'inc' ? cur.cat : ''); return; }
      for (i = 0; i < V_COSTS.length; i++) if (V_COSTS[i][1].test(w)) { mk(V_COSTS[i][0], 'cost'); promoFlag = false; return; }
    });
    flush();
    return items;
  }

  const api = { parseVoice: parseVoice, koNum: koNum, stairInfo: stairInfo, LAND: LAND, csv: csv, parseCsv: parseCsv, importRows: importRows, exportFiles: exportFiles, payDate: payDate, isBiz: isBiz, HOLI: HOLI };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  g.GolmokRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
