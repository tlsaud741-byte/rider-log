#!/usr/bin/env python3
"""폰 방향 보정 시험: 충격 순간의 흔들림을 '땅에 수직인 방향(위아래)'과 '땅과 평행한 방향(앞뒤·옆)'으로 나눠 본다.

사용: python3 tools/orient.py <sensor_raw.csv> <bumps.csv> [<출력 csv>]

sensor_raw.csv: time_ms, trip, ax~az(중력 뺀 가속도), gx~gz(중력 포함)  — 폰 기준 축
  새 모양('# raw2'로 시작)은 1초 약 100줄, d(앞 줄과의 ms 차)·x·y·z(중력이 든 가속도, 0.01 m/s²). 중력은 앱과 같은 방법으로 여기서 나눈다.
방법(Wu 2020 등 스마트폰 노면 측정 논문 방식): 충격 앞뒤 2초 중력 벡터의 평균 방향을 '아래'로 보고,
  가속도를 그 방향(수직)과 직각 방향(수평)으로 나눈다. 폰을 어디에 꽂았든 같은 기준으로 충격 세기를 비교할 수 있다.
출력: 충격마다 vertical(수직 최대, m/s²), horizontal(수평 최대), vert_share(수직 비율). vert_share<0.5 는 노면이 아닌 충격(급제동·손잡이 등) 의심.
      끝에 요약(충격 수, 수직이 큰 수, 폰 각도가 평소와 15° 넘게 다른 시간 비율)을 찍는다.
표준 라이브러리만 쓴다.
"""
import csv, io, math, statistics, sys
from datetime import datetime

WIN_S = 0.25      # 충격 앞뒤로 보는 시간
GRAV_S = 2.0      # 중력 방향을 평균내는 앞뒤 시간
GRAV_TAU_MS = 88  # 앱의 중력 걸러내기(1초 107번일 때 0.9/0.1)와 같은 빠르기
TILT_DEG = 15     # 평소 각도와 이만큼 다르면 '폰을 뺀/움직인' 시간으로 본다


def ms(iso):
    return int(datetime.fromisoformat(iso).timestamp() * 1000)


def rows(path):
    with open(path, encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def read_raw(path):
    """두 가지 모양을 모두 읽어 (시각 ms, 운행, [중력 뺀 가속도 3개], [중력 3개]) 목록으로 돌려준다."""
    out, t, trip, k, g, v2, head = [], 0, '', 0.01, None, False, None
    with open(path, encoding='utf-8-sig') as f:
        for line in f:
            line = line.strip()
            h = line.find('# raw2')                  # 앱이 강제로 꺼지면 잘린 줄 뒤에 다음 머리줄이 붙는다. 앞의 잘린 값은 버린다
            if h >= 0:
                line = line[h:]
                m = dict(x.split('=', 1) for x in line.split() if '=' in x)
                t, trip, k, g, v2 = int(m['t0']), m.get('trip', ''), float(m.get('unit', 0.01)), None, True
                continue
            c = line.split(',')
            if not line or c[0] in ('d', 'time_ms'):
                if c[0] == 'time_ms': head, v2 = c, False
                continue
            try:
                if v2:
                    if len(c) < 4: continue
                    d = int(c[0]); t += d; a = [int(x) * k for x in c[1:4]]
                    if g is None or d > 1000: g = a
                    w = math.exp(-d / GRAV_TAU_MS); g = [w * p + (1 - w) * q for p, q in zip(g, a)]
                    out.append((t, trip, [p - q for p, q in zip(a, g)], g))
                elif head:
                    r = dict(zip(head, c)); out.append((int(r['time_ms']), r['trip'], [float(r[x]) for x in ('ax', 'ay', 'az')], [float(r[x]) for x in ('gx', 'gy', 'gz')]))
            except (ValueError, KeyError, IndexError):
                continue                             # 폰이 꺼져 잘린 마지막 줄
    return out


def unit(v):
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def angle(a, b):
    d = max(-1.0, min(1.0, sum(x * y for x, y in zip(a, b))))
    return math.degrees(math.acos(d))


def analyze(raw_path, bump_path):
    raw = read_raw(raw_path)
    raw.sort(key=lambda x: x[0])
    ts = [x[0] for x in raw]
    import bisect
    def span(t0, t1):
        return raw[bisect.bisect_left(ts, t0):bisect.bisect_right(ts, t1)]
    out = []
    for b in rows(bump_path):
        if (b.get('kind') or 'bump') != 'bump':
            continue
        t = ms(b['time'])
        gs = span(t - GRAV_S * 1000, t + GRAV_S * 1000)
        ws = span(t - WIN_S * 1000, t + WIN_S * 1000)
        if len(gs) < 5 or not ws:
            continue
        g = unit([statistics.mean(x[3][i] for x in gs) for i in range(3)])
        vmax = hmax = 0.0
        for _, _, a, _ in ws:
            v = sum(x * y for x, y in zip(a, g))
            h = math.sqrt(max(0.0, sum(x * x for x in a) - v * v))
            vmax, hmax = max(vmax, abs(v)), max(hmax, h)
        out.append(dict(time=b['time'], trip=b['trip'], vertical=round(vmax, 2), horizontal=round(hmax, 2), vert_share=round(vmax / (vmax + hmax or 1), 2)))
    # 폰 각도: 중력 방향이 전체 중앙 방향과 얼마나 다른가 (5초 간격 표본)
    step = max(1, len(raw) * 1000 // max(1, ts[-1] - ts[0])) if raw else 1      # 1초에 몇 줄인지
    ref = unit([statistics.median(x[3][i] for x in raw[::step]) for i in range(3)]) if raw else None
    off = tot = 0
    for i in range(0, len(raw), 5 * step):
        tot += 1
        if angle(unit(raw[i][3]), ref) > TILT_DEG:
            off += 1
    return out, dict(tilt_off_share=round(off / tot, 2) if tot else None)


def main(argv):
    if len(argv) < 3:
        sys.exit(__doc__)
    res, info = analyze(argv[1], argv[2])
    if len(argv) > 3:
        with open(argv[3], 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.DictWriter(f, ['time', 'trip', 'vertical', 'horizontal', 'vert_share']); w.writeheader(); w.writerows(res)
    n = len(res); vert = sum(1 for r in res if r['vert_share'] >= 0.5)
    print('충격 %d번 중 위아래 흔들림이 더 큰 것 %d번, 앞뒤·옆이 더 큰 것 %d번' % (n, vert, n - vert))
    if info['tilt_off_share'] is not None:
        print('폰 각도가 평소와 %d° 넘게 다른 시간 비율: %d%%' % (TILT_DEG, round(info['tilt_off_share'] * 100)))


if __name__ == '__main__':
    main(sys.argv)
