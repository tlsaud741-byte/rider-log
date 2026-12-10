#!/usr/bin/env python3
# 가상 폰에 GPS를 1초마다 넣어 '배달 → 떠남 → 다시 옴'을 흉내 낸다. 사용: door_sim.py <단계>
#  lost  : 달려와 세우고, 막다른 골목 두 번 들어갔다가 문(북쪽 22m)에서 20초 서 있고, 돌아와 떠난다
#  away  : 멀리서 잠깐 서 있는다 (5분 지나기를 기다리는 동안)
#  back  : 같은 곳으로 다시 와서 세운다 (여기서 안내가 떠야 한다)
import math, subprocess, sys, time
LON0, LAT0 = 126.9019, 37.5663
M = 1 / 111320; LON = 1 / (111320 * math.cos(math.radians(LAT0)))
def fix(x, y, mps):
    kn = mps * 1.943844
    subprocess.run(['adb', 'emu', 'geo', 'fix', '%.7f' % (LON0 + x * LON), '%.7f' % (LAT0 + y * M), '20', '8', '%.2f' % kn], capture_output=True)
    time.sleep(1)
def accel(y):
    subprocess.run(['adb', 'emu', 'sensor', 'set', 'acceleration', '0:%.2f:9.81' % y], capture_output=True)
def walk(a, b, v):
    # 걸을 때는 폰이 흔들린다 (가상 폰 센서는 가만히 있으면 0이라 '폰을 오토바이에 두고 감'으로 보인다)
    d = math.hypot(b[0] - a[0], b[1] - a[1]); n = max(1, round(d / v))
    for i in range(1, n + 1):
        accel(3 if i % 2 else -3)
        fix(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, v)
    accel(0)
    return b
step = sys.argv[1]
if step == 'lost':
    # 방문 감지 v2: 운행 첫 정차는 픽업으로 보기 쉬워서, 먼저 식당에서 기다린 정차(150초)를 넣는다
    for i in range(60, 25, -1): fix(-i * 8, 0, 8)
    for _ in range(150): fix(-200, 0, 0)
    for i in range(25, 0, -1): fix(-i * 8, 0, 8)
    for _ in range(4): fix(0, 0, 0)
    c = (0, 0)
    for p in [(-15, 0), (-15, 25), (-15, 0), (15, 0), (15, 25), (15, 0), (0, 0), (0, 22)]: c = walk(c, p, 2)
    for _ in range(20): fix(0, 22, 0)
    c = walk(c, (0, 0), 2)
    for i in range(1, 30): fix(i * 8, 0, 8)
elif step == 'away':
    for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 60): fix(400, 0, 0)
elif step == 'back':
    for i in range(25, 0, -1): fix(i * 8, 3, 8)
    for _ in range(8): fix(1, 2, 0)
