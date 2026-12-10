"""화면 사진에서 라임색 큰 REC 원의 가운데를 찾아 'x y' 로 출력한다. 못 찾으면 아무것도 출력하지 않는다."""
import sys, struct, zlib


def read_png(path):
    data = open(path, 'rb').read()
    pos, chunks = 8, {}
    idat = b''
    while pos < len(data):
        n = struct.unpack('>I', data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + n]
        if typ == b'IHDR':
            w, h, depth, ctype = struct.unpack('>IIBB', body[:10])
        elif typ == b'IDAT':
            idat += body
        pos += 12 + n
    bpp = {2: 3, 6: 4}[ctype]
    raw = zlib.decompress(idat)
    stride = w * bpp
    rows, prev = [], bytearray(stride)
    i = 0
    for _ in range(h):
        f = raw[i]; i += 1
        line = bytearray(raw[i:i + stride]); i += stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            if f == 1: line[x] = (line[x] + a) & 255
            elif f == 2: line[x] = (line[x] + b) & 255
            elif f == 3: line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line); prev = line
    return w, h, bpp, rows


w, h, bpp, rows = read_png(sys.argv[1])
cx = w // 2
wide = []
for y in range(int(h * 0.1), int(h * 0.8)):
    r = rows[y]
    n = 0
    for x in range(int(w * 0.27), int(w * 0.73), 2):
        R, G, B = r[x * bpp], r[x * bpp + 1], r[x * bpp + 2]
        if G > 200 and R > 150 and B < 120:
            n += 1
    wide.append((y, n > w * 0.11))
best, cur = None, None
for y, on in wide:
    if on:
        cur = [y, y] if cur is None else [cur[0], y]
    elif cur and y - cur[1] > 300:
        if best is None or cur[1] - cur[0] > best[1] - best[0]: best = cur
        cur = None
if cur and (best is None or cur[1] - cur[0] > best[1] - best[0]): best = cur
if best and best[1] - best[0] > 150:
    print(cx, (best[0] + best[1]) // 2)
