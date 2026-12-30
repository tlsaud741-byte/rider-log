#!/bin/bash
# 드라이브 백업만 더한다 (받는 서버·가공·SSH 설정은 건드리지 않음). 여러 번 실행해도 안전.
# 사용: curl -fsSL <이 파일 주소> | sudo bash
# 타이머는 구글 연결(drive-token.json)과 기기 목록(drive-devices.json)이 있을 때만 켠다.
set -euo pipefail
BASE="${RP_BASE:-https://raw.githubusercontent.com/tlsaud741-byte/rider-log/server-drive/server}"
id roadpixel >/dev/null
curl -fsSL "$BASE/drive.py" -o /opt/roadpixel/drive.py.new
python3 -c "import ast,sys;ast.parse(open(sys.argv[1]).read())" /opt/roadpixel/drive.py.new
mv /opt/roadpixel/drive.py.new /opt/roadpixel/drive.py
chown root:root /opt/roadpixel/drive.py; chmod 644 /opt/roadpixel/drive.py
install -d -o roadpixel -g roadpixel -m 700 /var/lib/roadpixel/drive
for f in client token devices; do
  p=/etc/roadpixel/drive-$f.json; if [ -f "$p" ]; then chown root:roadpixel "$p"; chmod 640 "$p"; fi
done
unit() { cat >/etc/systemd/system/roadpixel-drive-$1.service <<UNIT
[Unit]
Description=RoadPixel $2
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
User=roadpixel
Group=roadpixel
ExecStart=/usr/bin/python3 -I /opt/roadpixel/drive.py --$1
Nice=15
IOSchedulingClass=idle
CPUQuota=50%
MemoryMax=512M
TimeoutStartSec=6h
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
ReadWritePaths=/var/lib/roadpixel
UNIT
cat >/etc/systemd/system/roadpixel-drive-$1.timer <<UNIT
[Unit]
Description=RoadPixel $2 timer
[Timer]
OnCalendar=$3 Asia/Seoul
Persistent=true
[Install]
WantedBy=timers.target
UNIT
}
unit backup "daily backup to Google Drive" "*-*-* 05:10:00"
unit raw "weekly raw vibration to Google Drive" "Mon *-*-* 05:40:00"
systemd-analyze calendar "Mon *-*-* 05:40:00 Asia/Seoul" >/dev/null
systemctl daemon-reload
if [ -f /etc/roadpixel/drive-token.json ] && [ -f /etc/roadpixel/drive-devices.json ]; then
  systemctl enable --now roadpixel-drive-backup.timer roadpixel-drive-raw.timer >/dev/null 2>&1
  echo "드라이브 백업: 켜짐 (매일 05:10, 진동 원본은 월요일 05:40)"
else echo "설치됨. 구글 연결과 기기 정하기가 끝나면 이 줄을 한 번 더 실행하세요 (아직 꺼져 있음)"; fi
