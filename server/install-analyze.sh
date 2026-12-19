#!/bin/bash
# RoadPixel 영상 분석 설치 (우분투). 여러 번 실행해도 안전. 사용: curl -fsSL <이 파일 주소> | sudo bash
# 올라온 모자이크 영상에서 차·사람·신호등 등을 찾는 프로그램. 모델 YOLOX(Apache-2.0, 상업 이용 가능) + OpenCV(Apache-2.0).
# 서버 보안 설정(SSH·Caddy·fail2ban 등)은 건드리지 않아요.
set -euo pipefail
BASE="${RP_BASE:-https://raw.githubusercontent.com/tlsaud741-byte/rider-log/server-analyze/server}"
MODEL_URL="https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx"
MODEL_SHA="c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063"
export DEBIAN_FRONTEND=noninteractive

echo "---- 1/4 필요한 것 설치 ----"
apt-get update -qq
apt-get install -y -qq python3-venv python3-pip libgl1 libglib2.0-0t64 >/dev/null 2>&1 || apt-get install -y -qq python3-venv python3-pip >/dev/null
install -d -m 755 /opt/roadpixel /opt/roadpixel/models
[ -x /opt/roadpixel/venv/bin/python ] || python3 -m venv /opt/roadpixel/venv
/opt/roadpixel/venv/bin/pip install -q --disable-pip-version-check "numpy<3" "opencv-python-headless<5"
/opt/roadpixel/venv/bin/python -c "import cv2,numpy;print('OpenCV',cv2.__version__)"

echo "---- 2/4 모델 받기 (35MB) ----"
if [ ! -f /opt/roadpixel/models/yolox_s.onnx ] || ! echo "$MODEL_SHA  /opt/roadpixel/models/yolox_s.onnx" | sha256sum -c --quiet 2>/dev/null; then
  curl -fsSL "$MODEL_URL" -o /opt/roadpixel/models/yolox_s.onnx.new
  echo "$MODEL_SHA  /opt/roadpixel/models/yolox_s.onnx.new" | sha256sum -c --quiet
  mv /opt/roadpixel/models/yolox_s.onnx.new /opt/roadpixel/models/yolox_s.onnx
fi
chmod 644 /opt/roadpixel/models/yolox_s.onnx

echo "---- 3/4 분석 프로그램 ----"
curl -fsSL "$BASE/analyze.py" -o /opt/roadpixel/analyze.py.new
/opt/roadpixel/venv/bin/python -c "import ast,sys;ast.parse(open(sys.argv[1]).read())" /opt/roadpixel/analyze.py.new
mv /opt/roadpixel/analyze.py.new /opt/roadpixel/analyze.py
chmod 644 /opt/roadpixel/analyze.py
cat >/etc/systemd/system/roadpixel-analyze.service <<'UNIT'
[Unit]
Description=RoadPixel find cars/people in uploaded clips
[Service]
Type=oneshot
User=roadpixel
Group=roadpixel
ExecStart=/opt/roadpixel/venv/bin/python -I /opt/roadpixel/analyze.py --root /var/lib/roadpixel
Nice=19
IOSchedulingClass=idle
CPUQuota=200%
MemoryMax=1500M
TimeoutStartSec=50min
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
PrivateNetwork=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_UNIX
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
ReadWritePaths=/var/lib/roadpixel
UNIT
cat >/etc/systemd/system/roadpixel-analyze.timer <<'UNIT'
[Unit]
Description=RoadPixel clip analysis every 10 minutes
[Timer]
OnBootSec=3min
OnUnitInactiveSec=10min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now roadpixel-analyze.timer >/dev/null 2>&1

echo "---- 4/4 확인 ----"
OK=1
systemctl is-active --quiet roadpixel-analyze.timer && echo "영상 분석 타이머: 켜짐 (10분마다)" || { echo "영상 분석 타이머: 확인 필요"; OK=0; }
systemctl is-active --quiet roadpixel && echo "받는 서버: 켜짐" || { echo "받는 서버: 확인 필요"; OK=0; }
# 시험: 모델이 열리는지
/opt/roadpixel/venv/bin/python -I -c "import sys;sys.path.insert(0,'/opt/roadpixel');import analyze;analyze.Detector('/opt/roadpixel/models/yolox_s.onnx');print('모델 열기: 성공')" || OK=0
[ $OK = 1 ] && echo "성공: 올라온 영상을 10분마다 분석해요." || echo "일부 확인 실패: 위 줄을 그대로 보여 주세요."
