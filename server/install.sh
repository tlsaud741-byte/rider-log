#!/bin/bash
# RoadPixel 서버 설치 (우분투). 여러 번 실행해도 안전. 사용: curl -fsSL <이 파일 주소> | sudo bash
set -euo pipefail
BASE="${RP_BASE:-https://raw.githubusercontent.com/tlsaud741-byte/rider-log/server-v1/server}"
DOMAIN=api.roadpixel.co.kr
command -v python3 >/dev/null || apt-get install -y python3
id roadpixel >/dev/null 2>&1 || useradd --system --home /var/lib/roadpixel --shell /usr/sbin/nologin roadpixel
install -d -o roadpixel -g roadpixel -m 750 /var/lib/roadpixel
install -d -m 755 /opt/roadpixel
curl -fsSL "$BASE/roadpixel_server.py" -o /opt/roadpixel/roadpixel_server.py
chmod 644 /opt/roadpixel/roadpixel_server.py
cat >/etc/systemd/system/roadpixel.service <<'UNIT'
[Unit]
Description=RoadPixel data receiver
After=network.target
[Service]
User=roadpixel
ExecStart=/usr/bin/python3 /opt/roadpixel/roadpixel_server.py
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/roadpixel
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now roadpixel
systemctl restart roadpixel
[ -f /etc/caddy/Caddyfile ] && [ ! -f /etc/caddy/Caddyfile.bak-roadpixel ] && cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-roadpixel
cat >/etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	request_body {
		max_size 130MB
	}
	handle /v1/* {
		reverse_proxy 127.0.0.1:8080
	}
	handle {
		respond "roadpixel ok"
	}
}
CADDY
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl reload caddy
sleep 2
echo "---- 확인 ----"
curl -fsS "https://$DOMAIN/v1/health" && echo && echo "성공: 서버가 켜졌어요."
