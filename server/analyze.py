#!/usr/bin/env python3
"""RoadPixel 영상 분석: 올라온 (모자이크 끝난) 블랙박스 영상에서 차·사람·신호등 등을 찾아 <영상이름>.det.json 으로 저장.
- 모델: YOLOX (Apache-2.0, 상업 이용 가능). 실행: OpenCV(Apache-2.0) dnn. 인터넷 안 씀, 한 번에 영상 1개, 낮은 우선순위.
- 사용: python3 analyze.py [--root /var/lib/roadpixel] [--model /opt/roadpixel/models/yolox_s.onnx] [--once]
"""
import argparse, json, os, sys, time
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
    t0 = time.time()
    while len(frames) < MAX_FRAMES:
        if not cap.grab(): break
        if n % step == 0:
            ok, fr = cap.retrieve()
            if not ok: n += 1; continue
            d = det(fr)
            frames.append({'t': round(n / fps, 2), 'd': d})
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
    return {'v': 1, 'model': 'YOLOX (Apache-2.0)', 'fps': FPS, 'frames': frames, 'peak': peak,
            'secs': round(time.time() - t0, 1), 'analyzed': len(frames)}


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
            tmp = p[:-4] + '.det.json.tmp'
            with open(tmp, 'w') as f: json.dump(r, f, ensure_ascii=False, separators=(',', ':'))
            os.replace(tmp, p[:-4] + '.det.json')
            print('ok', os.path.basename(p), r['analyzed'], 'frames', r['secs'], 's', r['peak'], flush=True)
        except Exception as e:
            open(p[:-4] + '.det.fail', 'w').write(str(e)[:200])
            print('fail', os.path.basename(p), e, flush=True)


if __name__ == '__main__':
    main()
