#!/usr/bin/env python3
"""1분 전송(live/<세션>/NNNN.json)에서 못 올린 빈 구간을 찾는다.

사용: python3 tools/livegaps.py <live 폴더 또는 그 안의 세션 폴더>
앱(안드로이드)은 올리는 파일마다 줄 번호 범위 from~to 를 적는다. 번호는 앱이 꺼졌다 켜져도 이어서 세기 때문에,
앞 파일의 to 와 다음 파일의 from 사이가 건너뛰면 그 줄들은 폰 안에는 있어도 서버에는 못 올라간 것이다(대기 줄은 메모리에만 있음).
dropped>0 이면 대기 줄이 가득 차서 버린 줄 수다. 표준 라이브러리만 쓴다.
"""
import glob, json, os, sys


def load(root):
    files = sorted(glob.glob(os.path.join(root, '**', '*.json'), recursive=True))
    out = []
    for f in files:
        try:
            d = json.load(open(f, encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if isinstance(d, dict) and 'from' in d and 'to' in d:
            a, b = int(d['from']), int(d['to'])
            if a > 10**11 or b > 10**11:
                continue  # 옛 시험판의 시각(ms) 기반 번호는 줄 번호가 아니므로 제외
            out.append((f, a, b, int(d.get('dropped', 0))))
    return out


def gaps(items):
    """items: (파일, from, to, dropped) → [(앞 to, 다음 from, 빠진 줄 수)]. 세션 폴더별로 번호 순으로 본다."""
    by_sess = {}
    for it in items:
        by_sess.setdefault(os.path.dirname(it[0]), []).append(it)
    out = []
    for _, sitems in sorted(by_sess.items()):
        rows = sorted(sitems, key=lambda x: x[1])
        top = None
        for _, a, b, drop in rows:
            if top is not None and a > top + 1:
                out.append((top, a, a - top - 1))
            if drop:
                out.append((a, b, drop))
            top = b if top is None else max(top, b)
    return out


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    items = load(sys.argv[1])
    if not items:
        sys.exit('줄 번호(from/to)가 적힌 파일이 없어요. 이 기능이 들어간 앱(v12 이후)으로 올린 것만 볼 수 있어요')
    g = gaps(items)
    print('파일 %d개, 줄 번호 %d~%d' % (len(items), min(i[1] for i in items), max(i[2] for i in items)))
    print('못 올린 구간 %d곳, 빠진 줄 약 %d개' % (len(g), sum(x[2] for x in g)))
    for a, b, n in g:
        print('  %d 와 %d 사이 %d줄' % (a, b, n))
