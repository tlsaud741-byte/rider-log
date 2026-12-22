"""날마다 기록이 얼마나 도착했는지 보기 (읽기만 함, 서버 자료는 바꾸지 않음).
사용: curl -fsSL <이 파일 주소> | sudo python3 -I - [며칠=3]
위치는 찍지 않는다. 앱이 붙인 줄 번호(from~to)가 이어지는지 보고, 폰에서 못 올라온 줄이 있으면 언제인지 알려 준다."""
import json, os, sys, time
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
SKIP_OK = 10            # 앱이 새로 켜지면 줄 번호를 10줄마다 적어 둔 데서 다시 센다. 그만큼 건너뛴 것은 빠진 것이 아니다


def day_of(t): return datetime.fromtimestamp(t / 1000, KST).strftime('%Y-%m-%d')


def hm(t): return datetime.fromtimestamp(t / 1000, KST).strftime('%H:%M')


def read(base, since):
    """한 기기의 최근 조각들 → (날 → 모은 것, 못 올라온 줄 [(언제부터, 언제까지, 몇 줄)])"""
    days, native = {}, []
    for d, _, fs in os.walk(base):
        for f in fs:
            p = os.path.join(d, f)
            try:
                got = os.path.getmtime(p)
                if not f.endswith('.json') or got < since: continue
                with open(p) as h: o = json.load(h)
            except (OSError, ValueError): continue
            if not isinstance(o, dict): continue
            rec = [('p', r) for r in o.get('pts') or []] + [('b', r) for r in o.get('bumps') or []] + [(r.get('k'), r) for r in o.get('lines') or [] if isinstance(r, dict)]
            ts = []
            for k, r in rec:
                t = r.get('t') if isinstance(r, dict) else None
                if not isinstance(t, (int, float)) or isinstance(t, bool) or not since * 1000 <= t < 4e12: continue
                ts.append(t); x = days.setdefault(day_of(t), dict(p=set(), b=set(), trips=set(), got=0)); x['got'] = max(x['got'], got * 1000)
                if k == 'p': x['p'].add(int(t)); x['trips'].add(str(r.get('trip')))
                elif k == 'b': x['b'].add(int(t))
            if o.get('native') and ts and all(isinstance(o.get(k), int) for k in ('from', 'to')): native.append((min(ts), max(ts), os.path.relpath(d, base), o['from'], o['to'], o.get('dropped') or 0))
    lost, native = [], sorted(native)
    for a, b in zip(native, native[1:]):
        n = b[3] - a[4] - 1
        if n > (0 if a[2] == b[2] else SKIP_OK): lost.append((a[1], b[0], n))
    lost += [(x[0], x[1], x[5]) for x in native if x[5]]
    return days, sorted(lost)


def main(root, n=3, now=None):
    now = now or time.time(); today = day_of(now * 1000); start = datetime.strptime(today, '%Y-%m-%d').replace(tzinfo=KST) - timedelta(days=n - 1); since = start.timestamp()
    try: same = json.load(open(os.path.join(root, 'same.json')))
    except (OSError, ValueError): same = {}
    live = os.path.join(root, 'live'); print('지금 %s (한국 시각)' % datetime.fromtimestamp(now, KST).strftime('%m-%d %H:%M')); any_today = False
    for dev in sorted(os.listdir(live)) if os.path.isdir(live) else []:
        days, lost = read(os.path.join(live, dev), since)
        if not days: continue
        print('\n기기 %s%s' % (dev[:4], ' (옛 번호)' if dev in same else ''))
        for d in sorted(days, reverse=True):
            x = days[d]; p = sorted(x['p']); raw = os.path.join(root, 'raw', dev, d); nr = len([f for f in os.listdir(raw) if f.endswith('.csv.gz')]) if os.path.isdir(raw) else 0
            any_today |= d == today and bool(p)
            print('  %s%s 점 %s개%s, 운행 %d번, 충격 %d, 진동 원본 %d개, 마지막 도착 %s' % (d[5:], ' 오늘' if d == today else '', format(len(p), ','), ' (%s~%s)' % (hm(p[0]), hm(p[-1])) if p else '', len(x['trips']), len(x['b']), nr, hm(x['got'])))
            bad = [q for q in lost if day_of(q[0]) == d]
            print('     ' + ('빠진 줄 없음' if not bad else '빠진 줄 %d: ' % sum(q[2] for q in bad) + ', '.join('%s~%s 에 %d줄' % (hm(a), hm(b), c) for a, b, c in bad[:5])))
    if not any_today: print('\n오늘 도착한 위치 기록이 없습니다.')
    return any_today


if __name__ == '__main__':
    main(os.environ.get('RP_ROOT', '/var/lib/roadpixel'), int(sys.argv[1]) if len(sys.argv) > 1 else 3)
