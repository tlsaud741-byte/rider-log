#!/bin/bash
# RoadPixel 서버 설치 (우분투). 여러 번 실행해도 안전. 사용: curl -fsSL <이 파일 주소> | sudo bash
# 받는 프로그램 + https(Caddy) + 서버 잠그기(SSH 열쇠만, 비밀번호 로그인 금지, 공격 IP 자동 차단, 보안 업데이트 자동)
set -euo pipefail
BASE="${RP_BASE:-https://raw.githubusercontent.com/tlsaud741-byte/rider-log/raw-rate-server/server}"
DOMAIN=api.roadpixel.co.kr
export DEBIAN_FRONTEND=noninteractive

echo "---- 1/5 필요한 것 설치 ----"
apt-get update -qq
apt-get install -y -qq python3 unattended-upgrades fail2ban python3-systemd >/dev/null

echo "---- 2/5 받는 프로그램 ----"
id roadpixel >/dev/null 2>&1 || useradd --system --home /var/lib/roadpixel --shell /usr/sbin/nologin roadpixel
install -d -o roadpixel -g roadpixel -m 700 /var/lib/roadpixel
chmod 700 /var/lib/roadpixel
install -d -m 755 /opt/roadpixel /etc/roadpixel
curl -fsSL "$BASE/roadpixel_server.py" -o /opt/roadpixel/roadpixel_server.py.new
python3 -c "import ast,sys;ast.parse(open(sys.argv[1]).read())" /opt/roadpixel/roadpixel_server.py.new
mv /opt/roadpixel/roadpixel_server.py.new /opt/roadpixel/roadpixel_server.py
chown root:root /opt/roadpixel/roadpixel_server.py
chmod 644 /opt/roadpixel/roadpixel_server.py
# 가공: 원본이 올라오면 서버가 process.py 를 돌리고, 그것이 tools/avprep.py(같은 가공 규칙)를 불러 쓴다
curl -fsSL "$BASE/process.py" -o /opt/roadpixel/process.py.new
curl -fsSL "${BASE%/server}/tools/avprep.py" -o /opt/roadpixel/avprep.py.new
curl -fsSL "$BASE/dedupe_tool.py" -o /opt/roadpixel/dedupe_tool.py.new
for f in process avprep dedupe_tool; do
  python3 -c "import ast,sys;ast.parse(open(sys.argv[1]).read())" /opt/roadpixel/$f.py.new
  mv /opt/roadpixel/$f.py.new /opt/roadpixel/$f.py
  chown root:root /opt/roadpixel/$f.py; chmod 644 /opt/roadpixel/$f.py
done
cat >/etc/systemd/system/roadpixel.service <<'UNIT'
[Unit]
Description=RoadPixel data receiver
After=network.target
[Service]
User=roadpixel
Group=roadpixel
Environment=RP_WORKER=off
ExecStart=/usr/bin/python3 -I /opt/roadpixel/roadpixel_server.py
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
ProtectProc=invisible
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryDenyWriteExecute=true
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged
CapabilityBoundingSet=
AmbientCapabilities=
MemoryMax=512M
TasksMax=200
ReadWritePaths=/var/lib/roadpixel
[Install]
WantedBy=multi-user.target
UNIT
# 가공은 받는 프로그램과 따로 돈다: 가공이 메모리를 넘치거나 멈춰도 기록 받기는 계속된다
cat >/etc/systemd/system/roadpixel-process.service <<'UNIT'
[Unit]
Description=RoadPixel turn new raw data into processed data
[Service]
Type=oneshot
User=roadpixel
Group=roadpixel
ExecStart=/usr/bin/python3 -I /opt/roadpixel/roadpixel_server.py --process-due
Nice=15
IOSchedulingClass=idle
CPUQuota=100%
MemoryMax=1G
OOMPolicy=continue
TimeoutStartSec=3h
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
ProtectClock=true
ProtectHostname=true
RestrictAddressFamilies=AF_UNIX
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryDenyWriteExecute=true
SystemCallArchitectures=native
CapabilityBoundingSet=
ReadWritePaths=/var/lib/roadpixel
UNIT
cat >/etc/systemd/system/roadpixel-process.timer <<'UNIT'
[Unit]
Description=RoadPixel check for data to process every minute
[Timer]
OnBootSec=2min
OnUnitInactiveSec=1min
AccuracySec=10s
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now roadpixel >/dev/null 2>&1
systemctl restart roadpixel
systemctl enable --now roadpixel-process.timer >/dev/null 2>&1

# 보관 기간 2년: 올린 지 2년(730일) 지난 기록·영상은 매일 새벽 자동 삭제 (개인정보처리방침과 같음)
cat >/opt/roadpixel/retention.sh <<'SH'
#!/bin/sh
# 올린 지 730일 지난 기록·영상 삭제, 빈 폴더 정리, 자료 없는 2년 넘은 기기 키 삭제
# 진동 원본(raw)은 올린 지 90일 뒤 삭제 (1초 요약은 processed/vib 에 남고 2년 규칙을 따름)
[ -d /var/lib/roadpixel/raw ] && find /var/lib/roadpixel/raw -type f -mtime +90 -print -delete | wc -l | sed "s#^#deleted raw: #"; [ -d /var/lib/roadpixel/raw ] && find /var/lib/roadpixel/raw -mindepth 1 -type d -empty -delete
for d in /var/lib/roadpixel/processed/vib /var/lib/roadpixel/processed/cache; do [ -d "$d" ] && find "$d" -type f -mtime +730 -delete; done
for d in /var/lib/roadpixel/live /var/lib/roadpixel/clips; do
  [ -d "$d" ] && find "$d" -type f -mtime +730 -print -delete | wc -l | sed "s#^#deleted in $d: #"; [ -d "$d" ] && find "$d" -mindepth 1 -type d -empty -delete; done
for k in /var/lib/roadpixel/devices/*.key; do [ -e "$k" ] || continue; n=$(basename "$k" .key); if [ ! -d /var/lib/roadpixel/live/$n ] && [ ! -d /var/lib/roadpixel/clips/$n ] && [ -n "$(find "$k" -mtime +730)" ]; then rm -f "$k"; fi; done
SH
chmod 755 /opt/roadpixel/retention.sh

# 읽기 전용 열쇠 도구: 익명 가공본(processed/shareable)만 읽을 수 있는 열쇠. 서버엔 해시만 저장, 해시 파일을 지우면 즉시 끊김
mkdir -p /etc/roadpixel
cat >/opt/roadpixel/reader-key.sh <<'SH'
#!/bin/sh
# 사용: sudo sh /opt/roadpixel/reader-key.sh new | revoke | status
F=/etc/roadpixel/reader.sha256
case "$1" in
  new) K=$(head -c 36 /dev/urandom | base64 | tr "+/" "-_" | tr -d "=\n"); printf "%s" "$K" | sha256sum | cut -d" " -f1 > $F; chmod 644 $F
       echo "새 읽기 열쇠 (지금 한 번만 보임, 어디에도 적어 두지 말고 환경 비밀 값에만 넣기):"; echo "$K";;
  revoke) rm -f $F; echo "읽기 열쇠를 끊었어요";;
  *) [ -f $F ] && echo "읽기 열쇠: 켜짐" || echo "읽기 열쇠: 없음(닫힘)";;
esac
SH
chmod 755 /opt/roadpixel/reader-key.sh
cat >/etc/systemd/system/roadpixel-retention.service <<'UNIT'
[Unit]
Description=RoadPixel delete data older than 2 years
[Service]
Type=oneshot
User=roadpixel
Group=roadpixel
ExecStart=/bin/sh /opt/roadpixel/retention.sh
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
PrivateNetwork=true
ReadWritePaths=/var/lib/roadpixel
UNIT
cat >/etc/systemd/system/roadpixel-retention.timer <<'UNIT'
[Unit]
Description=RoadPixel daily 2-year retention cleanup
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now roadpixel-retention.timer >/dev/null 2>&1

echo "---- 3/5 https 문 (Caddy) ----"
[ -f /etc/caddy/Caddyfile ] && [ ! -f /etc/caddy/Caddyfile.bak-roadpixel ] && cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-roadpixel
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.prev 2>/dev/null || true
cat >/etc/caddy/Caddyfile <<CADDY
{
	servers {
		timeouts {
			read_header 10s
			read_body 10m
			write 10m
			idle 2m
		}
	}
}
$DOMAIN {
	request_body {
		max_size 130MB
	}
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		X-Frame-Options DENY
		Referrer-Policy no-referrer
		-Server
		defer
	}
	handle /v1/* {
		reverse_proxy 127.0.0.1:8080 {
			transport http {
				keepalive 30s
			}
		}
	}
	handle {
		respond 404
	}
}
CADDY
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  echo "Caddy 설정 확인 실패 → 이전 설정으로 되돌려요"; cp /etc/caddy/Caddyfile.prev /etc/caddy/Caddyfile; fi
systemctl reload caddy

echo "---- 4/5 서버 잠그기 ----"
# SSH: 열쇠 파일로만 들어오기. 비밀번호·root 로그인 금지. 틀리면 금방 끊기
cat >/etc/ssh/sshd_config.d/00-roadpixel.conf <<'SSH'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PermitEmptyPasswords no
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 20
X11Forwarding no
AllowAgentForwarding no
ClientAliveInterval 300
ClientAliveCountMax 2
SSH
install -d -m 755 /run/sshd  # 우분투 24.04 는 이 폴더가 없으면 설정 검사가 실패함
if sshd -t; then
  systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
else
  echo "SSH 설정 확인 실패 → 잠금 설정 빼고 그대로 둬요 (위 오류 줄을 보여 주세요)"; rm -f /etc/ssh/sshd_config.d/00-roadpixel.conf
fi
# 같은 곳에서 SSH 를 자꾸 틀리면 1시간 차단 (다시 그러면 하루)
cat >/etc/fail2ban/jail.d/roadpixel.local <<'F2B'
[DEFAULT]
bantime = 1h
bantime.increment = true
bantime.maxtime = 1d
findtime = 10m
maxretry = 5
[sshd]
enabled = true
backend = systemd
F2B
systemctl enable --now fail2ban >/dev/null 2>&1
systemctl restart fail2ban
# 보안 업데이트 매일 자동 설치, 필요하면 새벽 4시 30분에 다시 켜기
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
cat >/etc/apt/apt.conf.d/52roadpixel-upgrades <<'APT'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
APT
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
# 네트워크 기본 방어 (가짜 주소·우회 경로 거부)
cat >/etc/sysctl.d/90-roadpixel.conf <<'SYS'
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
SYS
sysctl -q --system >/dev/null 2>&1 || true

echo "---- 5/5 확인 ----"
sleep 2
OK=1
curl -fsS "https://$DOMAIN/v1/health" >/dev/null && echo "받는 서버: 켜짐" || { echo "받는 서버: 응답 없음"; OK=0; }
systemctl is-active --quiet fail2ban && echo "공격 IP 자동 차단: 켜짐" || { echo "공격 IP 자동 차단: 꺼짐"; OK=0; }
SSHT=$(sshd -T 2>&1 || true)
if [ -f /etc/ssh/sshd_config.d/00-roadpixel.conf ] && grep -qi '^passwordauthentication no' <<<"$SSHT"; then echo "SSH 비밀번호 로그인: 막힘"
else echo "SSH 비밀번호 로그인: 확인 필요"; ls /etc/ssh/sshd_config.d/; grep -iE '^(passwordauthentication|permitrootlogin)|error|bad' <<<"$SSHT" | head -5; OK=0; fi
systemctl is-active --quiet roadpixel-process.timer && echo "기록 가공(따로 돌기): 켜짐" || { echo "기록 가공(따로 돌기): 확인 필요"; OK=0; }
systemctl is-active --quiet roadpixel-retention.timer && echo "2년 지난 기록 자동 삭제: 켜짐" || { echo "2년 지난 기록 자동 삭제: 확인 필요"; OK=0; }
[ "$(apt-config dump | grep -c 'Unattended-Upgrade "1"')" -ge 1 ] && echo "보안 업데이트 자동: 켜짐" || { echo "보안 업데이트 자동: 확인 필요"; OK=0; }
[ $OK = 1 ] && echo "성공: 서버가 켜지고 잠겼어요." || echo "일부 확인 실패: 위 줄을 그대로 보여 주세요."
