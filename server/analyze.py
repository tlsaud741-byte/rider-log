#!/usr/bin/env python3
"""RoadPixel 영상 분석: 올라온 (모자이크 끝난) 블랙박스 영상에서 차·사람·신호등 등을 찾아 <영상이름>.det.json 으로 저장.
- 모델: YOLOX (Apache-2.0, 상업 이용 가능). 실행: OpenCV(Apache-2.0) dnn. 인터넷 안 씀, 한 번에 영상 1개, 낮은 우선순위.
- 사용: python3 analyze.py [--root /var/lib/roadpixel] [--model /opt/roadpixel/models/yolox_s.onnx] [--once]
"""
import argparse, json, os, shutil, sys, time
import numpy as np
import cv2

# COCO 80 중 도로에서 쓸 것만
KEEP = {0: 'person', 1: 'bicycle', 2: 'car', 3: 'motorcycle', 5: 'bus', 7: 'truck', 9: 'traffic light', 11: 'stop sign'}
SIZE = 640          # yolox_s 입력 (tiny 는 416)
CONF = 0.35
NMS = 0.45
FPS = 2.0           # 1초에 2장만 본다
MAX_FRAMES = 4000   # 영상 하나 최대 분석 장수 (약 33분)


def grids(size):
    out_g, out_s = [], []
    for s in (8, 16, 32):
        n = size // s
        ys, xs = np.meshgrid(np.arange(n), np.arange(n), indexing='ij')
        out_g.append(np.stack((xs, ys), 2).reshape(-1, 2))
        out_s.append(np.full((n * n, 1), s))
    return np.concatenate(out_g).astype(np.float32), np.concatenate(out_s).astype(np.float32)


class Detector:
    def __init__(self, path, size=SIZE):
        self.size = size
        self.net = cv2.dnn.readNetFromONNX(path)
        self.g, self.s = grids(size)

    def __call__(self, bgr):
        h, w = bgr.shape[:2]
        r = min(self.size / h, self.size / w)
        nw, nh = int(w * r), int(h * r)
        img = np.full((self.size, self.size, 3), 114, np.uint8)
        img[:nh, :nw] = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
        blob = cv2.dnn.blobFromImage(img, 1.0, (self.size, self.size), (0, 0, 0), swapRB=False)  # YOLOX: BGR 0-255
        self.net.setInput(blob)
        o = self.net.forward()[0]
        xy = (o[:, :2] + self.g) * self.s
        wh = np.exp(o[:, 2:4]) * self.s
        cls = o[:, 5:]
        ids = cls.argmax(1)
        sc = o[:, 4] * cls[np.arange(len(ids)), ids]
        m = (sc >= CONF) & np.isin(ids, list(KEEP))
        if not m.any():
            return []
        xy, wh, ids, sc = xy[m], wh[m], ids[m], sc[m]
        x0 = (xy[:, 0] - wh[:, 0] / 2) / r
        y0 = (xy[:, 1] - wh[:, 1] / 2) / r
        bw, bh = wh[:, 0] / r, wh[:, 1] / r
        off = ids * 10000.0   # 같은 종류끼리만 겹침 제거
        keep = cv2.dnn.NMSBoxes([[float(a + o_), float(b), float(c), float(d)] for a, b, c, d, o_ in zip(x0, y0, bw, bh, off)],
                                sc.tolist(), CONF, NMS)
        res = []
        for i in np.array(keep).flatten():
            a = max(0.0, min(1.0, x0[i] / w)); b = max(0.0, min(1.0, y0[i] / h))
            c = max(0.0, min(1.0, (x0[i] + bw[i]) / w)); d = max(0.0, min(1.0, (y0[i] + bh[i]) / h))
            res.append({'c': KEEP[int(ids[i])], 's': round(float(sc[i]), 3), 'b': [round(float(v), 4) for v in (a, b, c, d)]})
        return res


def analyze(det, path):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError('cannot open')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    if fps <= 1 or fps > 240: fps = 30.0
    step = max(1, int(round(fps / FPS)))
    frames, counts, n, k = [], {}, 0, 0
    best, mid = (-1, None), None   # 가장 많이 잡힌 장면 1장 + 가운데 장면 1장은 영상이 지워진 뒤에도 남긴다
    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    t0 = time.time()
    while len(frames) < MAX_FRAMES:
        if not cap.grab(): break
        if n % step == 0:
            ok, fr = cap.retrieve()
            if not ok: n += 1; continue
            d = det(fr)
            frames.append({'t': round(n / fps, 2), 'd': d})
            if len(d) > best[0]: best = (len(d), fr.copy())
            if mid is None and total and n >= total / 2: mid = fr.copy()
            seen = set()
            for x in d:
                counts[x['c']] = counts.get(x['c'], 0) + 1
        n += 1
    cap.release()
    peak = {}
    for f in frames:
        c = {}
        for x in f['d']: c[x['c']] = c.get(x['c'], 0) + 1
        for k_, v in c.items(): peak[k_] = max(peak.get(k_, 0), v)
    snaps = [x for x in (best[1], mid) if x is not None]
    return {'snaps': snaps, 'v': 1, 'model': 'YOLOX (Apache-2.0)', 'fps': FPS, 'frames': frames, 'peak': peak,
            'secs': round(time.time() - t0, 1), 'analyzed': len(frames)}


KEEP_DAYS = 7                  # 분석이 끝난 영상 원본은 이 기간 뒤 지운다 (분석 결과 JSON·대표 장면 사진은 남김)
FAIL_KEEP_DAYS = 14            # 분석에 실패한 영상은 이 기간 뒤 지운다
DEV_CAP = int(2.4 * 1024 ** 3) # 기기 한 대의 영상 원본이 이 크기를 넘으면 분석이 끝난 것 중 오래된 순으로 지운다


def cleanup(root, now=None):
    """분석이 끝난 영상 원본 정리. 반환: 지운 영상 수. 아직 분석 안 된 영상은 지우지 않는다(실패 표시가 14일 넘은 것만 예외)."""
    now = now or time.time(); gone = 0
    base = os.path.join(root, 'clips')
    if not os.path.isdir(base): return 0
    for dev in os.listdir(base):
        dd = os.path.join(base, dev)
        if not os.path.isdir(dd): continue
        vids = []
        for dp, _, fs in os.walk(dd):
            for f in fs:
                if not f.endswith('.mp4'): continue
                p = os.path.join(dp, f); b = p[:-4]
                try: size = os.path.getsize(p)
                except OSError: continue
                if os.path.exists(b + '.det.json'): done = os.path.getmtime(b + '.det.json'); lim = KEEP_DAYS
                elif os.path.exists(b + '.det.fail'): done = os.path.getmtime(b + '.det.fail'); lim = FAIL_KEEP_DAYS
                else: continue
                vids.append([done, p, size, lim])
        vids.sort()
        total = sum(v[2] for v in vids)   # 분석 안 된 영상 크기는 빼고 센다 (지울 수 있는 것만 본다)
        for done, p, size, lim in vids:
            if now - done > lim * 86400 or total > DEV_CAP:
                try: os.unlink(p); gone += 1; total -= size
                except OSError: pass
    return gone


def disk_warn(root, limit=0.8):
    """디스크가 80% 넘게 차면 root/DISK_WARN 파일을 만들고 로그에 크게 남긴다 (분석기가 멈춰 영상이 쌓이는 경우 대비). 내려가면 파일을 지운다. 반환: 사용 비율."""
    try: u = shutil.disk_usage(root)
    except OSError: return None
    r = u.used / u.total; f = os.path.join(root, 'DISK_WARN')
    try:
        if r >= limit:
            open(f, 'w').write('디스크 %d%% 사용 중 (%s)\n' % (round(r * 100), time.strftime('%Y-%m-%d %H:%M')))
            print('!!! 디스크 %d%% — 확인 필요' % round(r * 100), flush=True)
        elif os.path.exists(f): os.unlink(f)
    except OSError: pass
    return round(r, 3)


def todo(root):
    base = os.path.join(root, 'clips')
    out = []
    for dp, _, fs in os.walk(base):
        for f in fs:
            if f.endswith('.mp4') and not f.endswith('.part'):
                p = os.path.join(dp, f)
                j = p[:-4] + '.det.json'
                if os.path.exists(j) or os.path.exists(p[:-4] + '.det.fail'): continue
                if time.time() - os.path.getmtime(p) < 30: continue  # 아직 올리는 중일 수 있음
                out.append(p)
    return sorted(out, key=os.path.getmtime)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='/var/lib/roadpixel')
    ap.add_argument('--model', default='/opt/roadpixel/models/yolox_s.onnx')
    ap.add_argument('--once', action='store_true')
    ap.add_argument('file', nargs='?')
    a = ap.parse_args()
    cv2.setNumThreads(2)
    det = Detector(a.model)
    if a.file:
        print(json.dumps(analyze(det, a.file), ensure_ascii=False)[:2000]); return
    for p in todo(a.root):
        try:
            r = analyze(det, p)
            for i, im in enumerate(r.pop('snaps', [])[:2], 1):
                cv2.imwrite(p[:-4] + '.snap%d.jpg' % i, im, [cv2.IMWRITE_JPEG_QUALITY, 70])
            tmp = p[:-4] + '.det.json.tmp'
            with open(tmp, 'w') as f: json.dump(r, f, ensure_ascii=False, separators=(',', ':'))
            os.replace(tmp, p[:-4] + '.det.json')
            print('ok', os.path.basename(p), r['analyzed'], 'frames', r['secs'], 's', r['peak'], flush=True)
        except Exception as e:
            open(p[:-4] + '.det.fail', 'w').write(str(e)[:200])
            print('fail', os.path.basename(p), e, flush=True)
    print('정리:', cleanup(a.root), disk_warn(a.root), flush=True)


if __name__ == '__main__':
    main()
