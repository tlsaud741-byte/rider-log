#!/usr/bin/env python3
"""이미 쌓인 원본의 중복 점검 도구. 기본은 '보고만' 한다 (아무것도 지우지 않음).

사용 (서버에서 root 로):
  sudo -u roadpixel python3 -I /opt/roadpixel/dedupe_tool.py report [<데이터 폴더>]
  sudo -u roadpixel python3 -I /opt/roadpixel/dedupe_tool.py apply  [<데이터 폴더>]   # 사용자 확인 뒤에만!

report: 기기별로 '파일 안에서 이미 다른(먼저 받은) 파일에 있던 기록'이 몇 개인지 센다.
apply : 중복 기록만 뺀 새 파일로 바꾸고, 원래 파일은 <데이터 폴더>/dup-trash/<날짜>/ 로 옮겨 둔다 (지우지 않음, 되돌릴 수 있음).
        기록이 모두 중복인 파일은 dup-trash 로만 옮긴다. 순서는 파일 수정 시각 순 — 먼저 받은 쪽이 남는다.
지문은 서버(roadpixel_server.py)와 같은 규칙이다.
"""
import json, os, shutil, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roadpixel_server as S  # 같은 지문 규칙을 쓴다 (서버를 켜지는 않는다)


def scan(root):
    files = []
    for d, _, fs in os.walk(os.path.join(root, 'live')):
        for f in fs:
            if f.endswith('.json'):
                fp = os.path.join(d, f)
                files.append((os.path.getmtime(fp), fp))
    files.sort()
    seen, out = set(), []
    for _, fp in files:
        try: o = json.load(open(fp))
        except Exception: out.append((fp, None, 0, 0)); continue
        if not isinstance(o, dict): continue
        total = dup = 0
        for lst, kindof in S.iter_records(o):
            keep = []
            for r in lst:
                total += 1
                k = S.rec_key(kindof(r), r)
                if k is not None and k in seen: dup += 1; continue
                if k is not None: seen.add(k)
                keep.append(r)
            lst[:] = keep
        out.append((fp, o, total, dup))
    return out


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ('report', 'apply'): sys.exit(__doc__)
    root = sys.argv[2] if len(sys.argv) > 2 else S.ROOT
    res = scan(root)
    per = {}
    for fp, o, total, dup in res:
        dev = os.path.relpath(fp, os.path.join(root, 'live')).split(os.sep)[0]
        a = per.setdefault(dev, [0, 0, 0, 0]); a[0] += 1; a[1] += total; a[2] += dup; a[3] += (1 if total and dup == total else 0)
    print('기기          파일  기록  중복  전부중복파일')
    for dev, a in sorted(per.items()): print('%s…  %5d %6d %5d %5d' % (dev[:6], *a))
    T = [sum(a[i] for a in per.values()) for i in range(4)]
    print('합계: 파일 %d, 기록 %d, 중복 %d (%.1f%%), 전부 중복인 파일 %d' % (T[0], T[1], T[2], 100.0 * T[2] / max(1, T[1]), T[3]))
    if sys.argv[1] != 'apply': print('(보고만 했어요. 아무것도 바꾸지 않았어요.)'); return
    trash = os.path.join(root, 'dup-trash', time.strftime('%Y%m%d-%H%M%S'))
    n = 0
    for fp, o, total, dup in res:
        if not dup or o is None: continue
        dst = os.path.join(trash, os.path.relpath(fp, root)); os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(fp, dst)
        if dup == total: os.unlink(fp)
        else:
            tmp = fp + '.tmp'
            with open(tmp, 'w') as f: json.dump(o, f, ensure_ascii=False, separators=(',', ':'))
            os.replace(tmp, fp)
        n += 1
    print('바꾼 파일 %d개. 원래 파일은 %s 에 있어요.' % (n, trash))


if __name__ == '__main__':
    main()
