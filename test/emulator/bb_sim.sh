#!/usr/bin/env bash
# 블랙박스 칩별 자동 연결을 가상 폰에서 시험한다. 사용: bb_sim.sh <결과 폴더>
# - 이 컴퓨터에 칩 회사별 가짜 블랙박스를 띄우고(fake_dashcams.py, 10.0.2.2:1808x)
# - 가상 폰 안에서 블랙박스 주소(192.72.1.1 등)로 가는 연결을 그 가짜로 돌린다 (iptables, 한 번에 한 칩만)
# - 앱의 '블랙박스 연결 테스트'를 시험 신호로 누르고, 와이파이 고르기·허락 창을 눌러 준 뒤
# - 앱이 남긴 BBPROTO 로그(고른 방식·영상 수)와 화면 사진으로 확인한다.
# 가상 폰의 와이파이 이름은 AndroidWifi (진짜 블랙박스 와이파이 대신 이것을 고른다).
set -u
OUT="$1"; mkdir -p "$OUT"
PKG=kr.roadpixel.riderwallet
LOG="$OUT/checks.txt"; touch "$LOG"
R="$OUT/bb-result.txt"; : > "$R"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
HERE="$(cd "$(dirname "$0")" && pwd)"

# 60초짜리 진짜 영상 (1초마다 키프레임) — 앞뒤 15초 자르기 시험용
VID="$(mktemp -d)/bbsim.mp4"
ffmpeg -loglevel error -f lavfi -i testsrc=size=320x240:rate=15 -t 60 -c:v libx264 -pix_fmt yuv420p -g 15 -movflags +faststart "$VID" && ok "시험 영상 60초 만듦" || bad "시험 영상 못 만듦"
# 3분짜리 TS (진짜 D7 처럼 파일이 길 때 필요한 부분만 받는지 시험용. 화면에 초가 적힌다)
TSV="$(dirname "$VID")/bbsim.ts"
ffmpeg -loglevel error -f lavfi -i testsrc=size=640x360:rate=30 -f lavfi -i sine=440:sample_rate=16000 -t 180 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 30 -bf 0 -b:v 3M -minrate 3M -maxrate 3M -bufsize 3M -x264-params nal-hrd=cbr -c:a aac -b:a 32k -f mpegts "$TSV" && ok "시험 영상 TS 3분 $(($(stat -c %s "$TSV") / 1000000))MB 만듦" || bad "시험 TS 못 만듦"
BBSIM_VIDEO="$VID" BBSIM_TS="$TSV" python3 "$HERE/fake_dashcams.py" > "$OUT/bb-fake-server.txt" 2>&1 &
FAKE=$!
trap 'kill $FAKE 2>/dev/null' EXIT
sleep 2

adb root >/dev/null 2>&1; sleep 3; timeout 90 adb wait-for-device || { bad "가상 폰이 꺼져 블랙박스 시험 못 함"; exit 0; }
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION NEARBY_WIFI_DEVICES; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
adb shell settings put secure location_mode 3 2>/dev/null
adb shell cmd wifi status 2>/dev/null | head -5 >> "$R"
adb shell ip addr show wlan0 2>/dev/null | grep inet >> "$R"
adb shell iptables -t nat -N BBSIM 2>/dev/null
adb shell iptables -t nat -C OUTPUT -j BBSIM 2>/dev/null || adb shell iptables -t nat -I OUTPUT -j BBSIM

# 화면 구조(네이티브 창)에서 글자를 찾아 누른다. 찾으면 0
tapText(){ python3 - "$1" "$OUT/ui.xml" <<'PY'
import re, subprocess, sys
want, path = sys.argv[1], sys.argv[2]
try: x = open(path, encoding='utf8').read()
except Exception: sys.exit(1)
for m in re.finditer(r'<node [^>]*>', x):
    n = m.group(0)
    t = re.search(r' text="([^"]*)"', n); b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n)
    if t and b and re.search(want, t.group(1)):
        x1, y1, x2, y2 = map(int, b.groups())
        subprocess.run(['adb', 'shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2)])
        print('tapped', t.group(1)); sys.exit(0)
sys.exit(1)
PY
}

adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 12
declare -A IP=([ait]=192.72.1.1 [novatek]=192.168.1.254 [hisi]=192.168.0.1 [yizhi]=192.168.169.1 [amba]=192.168.42.1 [blackvue]=10.99.77.1 [amba7878]=192.168.42.1)
declare -A PORT=([ait]=18081 [novatek]=18082 [hisi]=18083 [yizhi]=18084 [amba]=18085 [blackvue]=18086)
declare -A WANT=([ait]=21 [novatek]=3 [hisi]=3 [yizhi]=2 [amba]=2 [blackvue]=3 [amba7878]=3)
# 그 칩의 블랙박스 주소로 가는 연결만 가짜 서버로 돌린다 (앰바렐라 7878 은 제어 7878 + 내용 8787 두 포트)
nat(){ adb shell iptables -t nat -F BBSIM
  if [ "$1" = amba7878 ]; then
    adb shell iptables -t nat -A BBSIM -d ${IP[$1]} -p tcp --dport 7878 -j DNAT --to-destination 10.0.2.2:18087
    adb shell iptables -t nat -A BBSIM -d ${IP[$1]} -p tcp --dport 8787 -j DNAT --to-destination 10.0.2.2:18088
  else
    adb shell iptables -t nat -A BBSIM -d ${IP[$1]} -p tcp --dport 80 -j DNAT --to-destination 10.0.2.2:${PORT[$1]}
  fi; }
# 단추 없이 알아서 가져오기 (v64). 위험 순간을 기록에 넣어 두고(cdp.py 로 화면 저장소에 직접), 아무것도 누르지 않고 받아지는지 본다
D=/data/data/$PKG/shared_prefs
js(){ python3 "$HERE/cdp.py" eval "$1" 2>&1 | tail -1; }
IDB="const d=await new Promise(r=>{const q=indexedDB.open('golmok',1);q.onsuccess=()=>r(q.result)});"
seed(){ js "(async()=>{$IDB const x=d.transaction('bumps','readwrite',{durability:'strict'});for(const [off,dps] of $1)x.objectStore('bumps').put({t:$T0+off*1000,kind:'swerve',dps,lat:37.5663,lon:126.9019,sim:off});await new Promise(r=>x.oncomplete=r);d.close();return 'seeded'})()"; }
rows(){ js "(async()=>{$IDB const q=d.transaction('bumps').objectStore('bumps').getAll();await new Promise(r=>q.onsuccess=r);d.close();return q.result.filter(b=>b.sim).map(b=>b.sim+':'+(b.clips||[]).length+(b.noClip?'x':'')).join(' ')})()"; }
rbb(){ js "(e=>e&&!e.hidden?e.textContent:'')(document.querySelector('#nowBb'))"; }
trims(){ adb logcat -d -s BBPULL:I 2>/dev/null | grep -c "trim .*ok=true"; }
dlg(){ adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 && grep -qE 'text="(Connect|연결|Cancel|취소)"' "$OUT/ui.xml"; }
# 앱이 기억한 블랙박스 이름을 바꾼다 (앱이 꺼진 동안). 파일 주인·이름표가 바뀌면 앱이 못 읽으니 되돌린다
known(){ u=$(adb shell stat -c %u /data/data/$PKG | tr -d '\r'); adb shell "sed -i 's/>$1</>$2</' $D/bb.xml"; adb shell chown $u:$u $D/bb.xml; adb shell chmod 660 $D/bb.xml; adb shell restorecon $D/bb.xml; }
auto(){
  pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
  T0=$(sed -n 's/^T0 //p' "$OUT/bb-fake-server.txt" | head -1)
  # 폰이 저절로 붙지 않게 지우고, 블랙박스도 잊은 채로 처음 연결 (여기까지만 손으로)
  adb shell am force-stop $PKG; adb shell rm -f $D/bb.xml
  id=$(adb shell cmd wifi list-networks 2>/dev/null | awk '/AndroidWifi/{print $1; exit}'); [ -n "$id" ] && adb shell cmd wifi forget-network $id >/dev/null; sleep 3
  nat ait; adb logcat -c; adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 12
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez bbTest true >/dev/null
  got=""; for i in $(seq 1 40); do sleep 2
    got=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'gw=.*' | tail -1); [ -n "$got" ] && break
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || continue
    if grep -q '블랙박스 와이파이를 골라' "$OUT/ui.xml"; then tapText 'AndroidWifi' >> "$R"; else tapText '^(Connect|연결)$' >> "$R"; fi
  done; sleep 6
  adb shell cat $D/bb.xml | tr -d '\r' | grep -oE 'name="(ssid|bssid)">[^<]*' | tr '\n' ' ' >> "$R"; echo " / 처음 연결: $got" >> "$R"
  adb shell cat $D/bb.xml | grep -q 'name="bssid"' && ok "처음 연결한 블랙박스의 고유 주소를 기억함" || bad "블랙박스 고유 주소를 기억하지 못함 ($got)"

  # 1) 못 가져온 순간이 있는 채로 앱을 열면: 창도 누르기도 없이 받는다
  echo "seed: $(seed '[[-2430,150]]')" >> "$R"; sleep 2; adb shell am force-stop $PKG; sleep 2; adb logcat -c
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null
  asked=0; for i in $(seq 1 30); do sleep 2; [ "$(trims)" -ge 1 ] && break; [ $((i % 3)) = 0 ] && dlg && { asked=1; cp "$OUT/ui.xml" "$OUT/bb-auto-ui.xml"; shot 25-bb-auto-dialog; break; }; done
  sleep 3; shot 25-bb-auto-open; w=$(rows)
  echo "auto open: $((i*2))초 asked=$asked rows=$w near=$(adb logcat -d -s BBPROTO:I | grep -o 'near .*' | tail -1) $(adb logcat -d -s BBPROTO:I | grep -o 'joined=.*' | tail -1) $(adb logcat -d -s BBPULL:I | grep -o 'trim .*' | tail -1)" >> "$R"
  [ "$asked" = 0 ] && echo "$w" | grep -q -- "-2430:1" && ok "앱을 열기만 했는데 못 가져온 영상을 알아서 받음 (허락 창 없음, 폰은 다른 와이파이에 안 붙어 있음)" || bad "앱을 열어도 알아서 못 받음 (asked=$asked $w)"

  # 기록을 16초 켰다가 길게 눌러 끝내고, 오늘 화면의 블랙박스 줄이 나올 때까지 기다린다 ($1 = 기대하는 말)
  ride(){ js "document.querySelector('nav [data-t=home]').click()" >/dev/null; js "document.querySelector('#recBtn').click()" >/dev/null; sleep 16
    adb shell dumpsys activity services $PKG 2>/dev/null | grep -q RecService && ok "자동 가져오기 시험: 기록 시작됨" || bad "자동 가져오기 시험: 기록이 안 켜짐"
    js "document.querySelector('#recBtn').dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,button:0,bubbles:true}))" >/dev/null
    b=""; for i in $(seq 1 15); do sleep 2; b=$(rbb); echo "$b" | grep -q "$1" && break; done; }
  # 2) 시동을 끄고 기록을 끝낸 경우 (친구 상황): 기다리게 하지 않고 오늘 화면에 한 줄. 가상 폰은 공유기를 못 끄므로 기억한 이름을 없는 것으로 바꿔 흉내 낸다
  echo "seed: $(seed '[[-630,180],[-18000,140]]')" >> "$R"; sleep 2; adb shell am force-stop $PKG; sleep 1
  known AndroidWifi MotoDV_OFF
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 14
  ride "꺼져"; shot 26-bb-auto-off; echo "off: $((i*2))초 $b $(adb logcat -d -s BBPROTO:I | grep -o 'near .*' | tail -1)" >> "$R"
  echo "$b" | grep -q "블랙박스가 꺼져 있어.*2개" && ok "블랙박스가 꺼져 있으면 $((i*2))초 안에 한 줄로 알림" || bad "꺼져 있다는 안내가 없음 ($b)"
  adb shell am force-stop $PKG; sleep 1
  known MotoDV_OFF AndroidWifi; adb shell svc wifi disable; sleep 2
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 14
  ride "와이파이가 꺼져"; shot 26-bb-auto-wifioff; echo "wifi off: $((i*2))초 $b" >> "$R"
  echo "$b" | grep -q "폰 와이파이가 꺼져.*2개" && ok "폰 와이파이가 꺼져 있으면 그렇게 알림" || bad "폰 와이파이가 꺼져 있다는 안내가 없음 ($b)"

  # 3) 다시 켜져서 폰이 블랙박스 와이파이에 붙으면: 아무것도 안 눌러도 저절로 받는다. 이미 없는 순간은 그만 찾는다
  adb shell svc wifi enable; sleep 4; adb shell cmd wifi connect-network AndroidWifi open >/dev/null 2>&1
  for i in $(seq 1 45); do sleep 2; b=$(rbb); echo "$b" | grep -q "개를 가져왔어요" && break; done
  sleep 1; shot 27-bb-auto-back; w=$(rows)
  echo "back: $((i*2))초 $b rows=$w" >> "$R"
  echo "$w" | grep -q -- "-630:1" && echo "$w" | grep -q -- "-18000:0x" && ok "블랙박스가 다시 켜지자 저절로 받음, 이미 덮어쓴 순간은 그만 찾음" || bad "다시 켜져도 저절로 못 받음 ($w / $b)"
  # 가져온 영상은 내 기록 → 블랙박스 영상에서 바로 보고 꺼낼 수 있다 (언제 무슨 일이었는지까지)
  js "document.querySelector('nav [data-t=inc]').click()" >/dev/null; sleep 2; js "document.querySelector('#outVid').click()" >/dev/null; sleep 3; shot 28-bb-clips
  v=$(js "[...document.querySelectorAll('.vLs .clip')].map(e=>e.querySelector('b').textContent+(e.querySelector('img')&&e.querySelector('img').naturalWidth?'+':'-')).join(' ')"); echo "clips: $v" >> "$R"
  echo "$v" | grep -q "급핸들+ 급핸들+" && ok "가져온 영상 두 개가 내 기록에 장면 그림과 함께 보임" || bad "가져온 영상이 내 기록에 안 보임 ($v)"
  # 4) 받을 것이 없으면 앱을 다시 열어도 블랙박스에 붙지 않는다
  adb logcat -c; adb shell input keyevent KEYCODE_HOME; sleep 2; adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 10
  adb logcat -d -s BBPROTO:I 2>/dev/null | grep -q "joined=" && bad "받을 것이 없는데도 블랙박스에 붙음" || ok "받을 것이 없으면 블랙박스를 건드리지 않음"
}
crash(){ adb logcat -d -b crash 2>/dev/null | grep -A20 "$PKG" | head -30 > "$OUT/bb-crash.txt"; [ -s "$OUT/bb-crash.txt" ] && bad "블랙박스 시험 중 앱 오류" || ok "블랙박스 시험 중 앱 오류 없음"; }
if [ "${EMU_ONLY:-}" = bbauto ]; then auto; crash; exit 0; fi

# 처음 쓰는 라이더인데 폰이 이미 블랙박스 와이파이에 붙어 있는 경우 (12/21 MotoDV_D7 에서 45초 멈춤):
# 기억한 블랙박스가 없고, 비밀번호 칸도 비었고, 묻는 창 하나 없이 바로 목록까지 가야 한다.
# 가상 폰 와이파이 이름(AndroidWifi)을 블랙박스 이름으로 치게 설정 파일에 넣고, 서버 설정이 덮어쓰지 못하게 인터넷(443)을 막는다.
U=$(adb shell stat -c %u /data/data/$PKG 2>/dev/null | tr -d '\r')
adb shell iptables -I OUTPUT -p tcp --dport 443 -j REJECT; adb shell ip6tables -I OUTPUT -p tcp --dport 443 -j REJECT
adb shell am force-stop $PKG; sleep 1
printf '<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<map>\n    <string name="bbHints">[&quot;AndroidWifi&quot;]</string>\n</map>\n' > "$OUT/.rcfg.xml"
adb push "$OUT/.rcfg.xml" $D/rcfg.xml >/dev/null 2>&1; adb shell chown $U:$U $D/rcfg.xml; adb shell chmod 660 $D/rcfg.xml; adb shell restorecon $D/rcfg.xml; adb shell rm -f $D/bb.xml
nat ait; adb logcat -c
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 12
adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez bbTest true >/dev/null
f=""; for i in $(seq 1 25); do sleep 2; f=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'gw=.*' | tail -1); [ -n "$f" ] && break; done
J=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'joined=[a-z]*' | tail -1)
sleep 4; shot 18-bb-first-joined; adb shell input swipe 540 1700 540 1100 600; sleep 1; shot 18-bb-first-joined2
echo "first: $J ($((i*2))초) $f" >> "$R"
[ "$J" = "joined=true" ] && echo "$f" | grep -q "picked=ait files=21" && ok "처음 연결 + 이미 붙은 와이파이: 비밀번호·허락 창 없이 $((i*2))초 만에 목록 21개" || bad "처음 연결 + 이미 붙은 와이파이: $J $f"
adb shell iptables -D OUTPUT -p tcp --dport 443 -j REJECT; adb shell ip6tables -D OUTPUT -p tcp --dport 443 -j REJECT
if [ "${EMU_ONLY:-}" = bbfirst ]; then
  adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/bb-crash.txt"
  [ -s "$OUT/bb-crash.txt" ] && bad "블랙박스 시험 중 앱 오류" || ok "블랙박스 시험 중 앱 오류 없음"
  exit 0
fi
# 다음은 새 연결을 청하는 길부터 보도록 기억을 지운다
adb shell am force-stop $PKG; adb shell rm -f $D/bb.xml $D/rcfg.xml; adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 12

n=0; reuse=""
for fam in ait novatek hisi yizhi amba blackvue amba7878; do
  n=$((n+1))
  nat $fam
  adb logcat -c
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez bbTest true >/dev/null
  got=""
  for i in $(seq 1 45); do
    sleep 2
    got=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'gw=.*' | tail -1)
    adb logcat -d -s BBPROTO:I 2>/dev/null | grep -q 'joined=true' && reuse="$reuse $fam"
    [ -n "$got" ] && break
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || continue
    if grep -q '블랙박스 와이파이를 골라' "$OUT/ui.xml"; then cp "$OUT/ui.xml" "$OUT/bb-pick-ui.xml"; shot 20-bb-pick; tapText 'AndroidWifi' >> "$R" && continue; fi
    # 시스템의 '이 기기에 연결' 허락 창
    tapText '^(Connect|연결)$' >> "$R" && { shot 20-bb-allow-$fam; continue; }
  done
  sleep 4; shot 21-bb-$n-$fam
  echo "$fam: ${got:-로그 없음}" >> "$R"
  # 길 상태 (요청이 안 나갈 때 원인 찾기용)
  { echo "-- $fam route/nat"; adb shell ip route show table all 2>/dev/null | grep -E "wlan|10\.0\.2" | head -8; adb shell iptables -t nat -L BBSIM -n -v 2>/dev/null | tail -2; adb shell dumpsys connectivity 2>/dev/null | grep -E "NetworkAgentInfo.*WIFI" | cut -c1-220 | head -4; } >> "$OUT/bb-net.txt"
  picked=$(echo "$got" | grep -oE 'picked=[a-z0-9]+' | cut -d= -f2); files=$(echo "$got" | grep -oE 'files=[0-9]+' | cut -d= -f2)
  if [ "$picked" = "$fam" ] && [ "${files:-0}" = "${WANT[$fam]}" ]; then ok "블랙박스 $fam: 방식 맞춤, 영상 $files개"; else bad "블랙박스 $fam: picked=${picked:-?} files=${files:-?} (기대 $fam ${WANT[$fam]})"; fi
  adb shell input swipe 540 1600 540 900 600; sleep 1; shot 22-bb-$n-$fam-steps
  # 녹화를 멈추는 칩은 끝나면 다시 켜져 있어야 한다
  if [ "$fam" = novatek ] || [ "$fam" = hisi ]; then
    last=$(grep "^STATE $fam " "$OUT/bb-fake-server.txt" | tail -1)
    echo "$fam state: $last" >> "$R"
    echo "$last" | grep -q "rec=1" && ok "블랙박스 $fam: 목록 읽은 뒤 녹화 다시 켜짐" || bad "블랙박스 $fam: 녹화가 꺼진 채 ($last)"
  fi
done

# 첫 연결 뒤에는 가상 폰이 같은 와이파이에 스스로 붙어 있으므로, 새로 청하지 않고 그 연결을 써야 한다
R2=$(echo $reuse | tr ' ' '\n' | sort -u | tr '\n' ' ')
echo "reuse: $R2" >> "$R"
[ -n "${R2// /}" ] && ok "이미 붙은 와이파이를 그대로 씀: $R2" || bad "이미 붙은 와이파이를 한 번도 안 씀"
adb shell dumpsys wifi 2>/dev/null | grep -m1 "Wi-Fi is" >> "$R"
adb shell cmd wifi status 2>/dev/null | grep -q "connected to" && ok "블랙박스 연결을 끝낸 뒤에도 폰 와이파이는 그대로 붙어 있음" || bad "블랙박스 연결을 끝내니 폰 와이파이가 끊김"

# 실제로 받아 앞뒤 15초 자르기 (녹화를 멈추는 두 칩): 목록의 첫 영상 20초 지점을 위험 순간으로 친다
for fam in novatek hisi ait blackvue amba7878; do
  nat $fam
  adb logcat -c
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez bbPullTest true >/dev/null
  res=""
  for i in $(seq 1 75); do
    sleep 2
    res=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'resume ok=.*' | tail -1)
    [ -n "$res" ] && break
    adb logcat -d -s BBPROTO:I 2>/dev/null | grep -q 'picked=none' && break
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || continue
    tapText '^(Connect|연결)$' >> "$R" && continue
  done
  sleep 3; shot 23-bb-pull-$fam
  trim=$(adb logcat -d -s BBPULL:I 2>/dev/null | grep -o 'trim .*' | tail -2 | tr '\n' ' ')
  echo "pull $fam: $trim | ${res:-재개 로그 없음}" >> "$R"
  echo "$trim" | grep -q "ok=true" && ok "블랙박스 $fam: 받아서 앞뒤 15초 잘라 냄 ($trim)" || bad "블랙박스 $fam: 자르기 실패 ($trim)"
  if [ "$fam" = ait ]; then
    echo "$trim" | grep -q "part=true.*ok=true" && ok "블랙박스 ait: 3분 TS 에서 필요한 부분만 받음 ($(echo "$trim" | grep -o 'got=[0-9]*' | tail -1) / 전체 $(stat -c %s "$TSV"))" || bad "블랙박스 ait: 통째로 받음 ($trim)"
    c=$(adb logcat -d -s BBPROTO:I 2>/dev/null | grep -o 'clock cam=.*' | tail -1); echo "clock: $c" >> "$R"
    d=$(echo "$c" | sed -nE 's/.*cam=([0-9]+) phone=([0-9]+).*/\1 \2/p' | awk '{print int(($1-$2)/1000)}')
    [ -n "$d" ] && [ "$d" -ge 80 ] && [ "$d" -le 100 ] && ok "블랙박스 시계를 읽음 (90초 빠른 시계를 ${d}초로 잼)" || bad "블랙박스 시계 못 읽음 ($c)"
  fi
  if [ "$fam" = ait ] || [ "$fam" = blackvue ] || [ "$fam" = amba7878 ]; then
    echo "$res" | grep -qE "ok=skip" && ok "블랙박스 $fam: 녹화를 멈추지 않는 칩 (재개할 것 없음)" || bad "블랙박스 $fam: $res"
  else
    last=$(grep "^STATE $fam " "$OUT/bb-fake-server.txt" | tail -1)
    echo "$res" | grep -q "ok=true" && echo "$last" | grep -q "rec=1" && ok "블랙박스 $fam: 받은 뒤 녹화 재개 확인 ($last)" || bad "블랙박스 $fam: 녹화 재개 실패 ($res / $last)"
  fi
done
# '30초만 받아 보기' 단추: 운행 없이 받기·자르기 확인. 받는 동안 화면이 살아 있는지도 사진으로 본다
nat ait; adb logcat -c
adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez bbTry true >/dev/null
t=""; for i in $(seq 1 60); do
  sleep 1; t=$(adb logcat -d -s BBPULL:I 2>/dev/null | grep -oE 'try (dur|fail).*' | tail -1); [ -n "$t" ] && break
  [ $((i % 4)) = 0 ] && adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 && tapText '^(Connect|연결)$' >> "$R"
done
sleep 4; shot 24-bb-try; adb shell input swipe 540 1600 540 1000 600; sleep 1; shot 24-bb-try2
echo "try: $t" >> "$R"
d=$(echo "$t" | sed -nE 's/try dur=([0-9]+).*/\1/p')
[ -n "$d" ] && [ "$d" -ge 28000 ] && [ "$d" -le 34000 ] && echo "$t" | grep -q "shot=true" && ok "30초만 받아 보기: $((d/1000))초 영상과 장면 사진 ($t)" || bad "30초만 받아 보기: $t"
adb shell run-as $PKG ls cache/bbtry cache/bbtry-full 2>/dev/null | grep -i "ts\|mp4" >> "$R" && bad "시험 영상이 안 지워짐" || ok "시험 영상은 확인 뒤 지움"
adb shell ls -l /sdcard/Android/data/$PKG/files/blackbox/*/ 2>/dev/null >> "$R"
adb shell ls -l /sdcard/Android/data/$PKG/files/bbfull/*/ 2>/dev/null | head -5 >> "$R"
auto
adb shell iptables -t nat -F BBSIM
grep -E "^(ait|novatek|hisi|yizhi|amba|blackvue|amba7878) " "$OUT/bb-fake-server.txt" | head -80 > "$OUT/bb-fake-hits.txt"
adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/bb-crash.txt"
[ -s "$OUT/bb-crash.txt" ] && bad "블랙박스 시험 중 앱 오류" || ok "블랙박스 시험 중 앱 오류 없음"
