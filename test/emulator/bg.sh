#!/usr/bin/env bash
# 안드로이드 13 가상 폰: (1) 앱을 안 연 채 폰이 기록을 혼자 다시 켰을 때 위치를 받는지 (위치 '앱 사용 중에만')
#                       (2) 옛 판과 새 판을 같은 가상 폰에서 번갈아 재는 사용량.  사용: bg.sh <새 apk> <결과 폴더>
set -u
NEW="$1"; OUT="$2"; mkdir -p "$OUT"; PKG=kr.roadpixel.riderwallet; L="$OUT/audit.txt"; : > "$L"; OLD=/tmp/old.apk
pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
curl -sSL -o $OLD https://github.com/tlsaud741-byte/rider-log/releases/download/app/golmok.apk
say(){ echo "$*" | tee -a "$L"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
js(){ timeout 60 python3 test/emulator/cdp.py eval "$1" 2>&1 | tail -1; }
open_app(){ adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep "${1:-9}"; }
tab(){ js "document.querySelector('#nav [data-t=$1]').click(); 1" >/dev/null; sleep 2; }
pids(){ adb shell ps -A -o PID,NAME | grep -E "$PKG|sandboxed_process" | awk '{print $1}' | tr -d '\r'; }
ticks(){ local s=0 v; for p in $(pids); do v=$(adb shell cat /proc/$p/stat 2>/dev/null | awk '{print $14+$15}'); s=$((s+${v:-0})); done; echo $s; }
cpu(){ local a b; a=$(ticks); sleep "$2"; b=$(ticks); say "CPU $1: $(python3 -c "print(round(($b-$a)/100/$2*100,1))")%"; }
lines(){ adb shell "cat /data/data/$PKG/files/pending.jsonl 2>/dev/null" | grep -c '"k":"p"'; }
fgs(){ adb shell dumpsys activity services $PKG | grep -iE "ServiceRecord.*RecService|isForeground|whileInUse|crashCount|restart" | tr -s ' ' | tr '\n' ' ' | cut -c1-600; }
note(){ adb shell dumpsys notification --noredact | grep -E "android.(title|text)=.*(기록|위치)" | tr -s ' ' | sort -u | tr '\n' '|'; }
drive(){ python3 - "$1" "$2" <<'PY'
import subprocess, sys, time
n, i0 = int(sys.argv[1]), int(sys.argv[2])
for i in range(n):
    subprocess.run(['adb', 'emu', 'geo', 'fix', '126.9019', '%.6f' % (37.5663 + (i0 + i) * 0.00009)], capture_output=True)
    time.sleep(1)
PY
}
setup(){ # apk: 새로 깔고 첫 화면까지
  adb uninstall $PKG >/dev/null 2>&1; adb install -r "$1" >/dev/null 2>&1 && say "설치 $2 ($(adb shell dumpsys package $PKG | grep -m1 versionName | tr -d ' \r'))" || { say "설치 실패 $2"; return 1; }
  for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p; done
  adb shell dumpsys deviceidle whitelist +$PKG >/dev/null; adb emu geo fix 126.9019 37.5663 >/dev/null
  open_app 15
  js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbLoc').click();document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 2; js "document.querySelector('#tourSkip').click();1"; sleep 3
}
killapp(){ for p in $(adb shell pidof $PKG); do adb shell kill -9 $p; done; }
adb wait-for-device; adb root >/dev/null 2>&1; sleep 3; adb wait-for-device; adb shell settings put global hide_error_dialogs 1
say "안드로이드 $(adb shell getprop ro.build.version.release | tr -d '\r') · 화면 $(adb shell wm size | tr -d '\r')"
adb logcat -c; adb logcat -v time -b main,system,crash > "$OUT/.lc" 2>&1 & LC=$!
trap 'kill $LC 2>/dev/null; grep -E "AndroidRuntime|FATAL|RecService|ActivityManager.*riderwallet" "$OUT/.lc" | tail -300 > "$OUT/logcat.txt"; rm -f "$OUT/.lc"' EXIT
one(){ # apk 이름: 앱을 안 연 채 폰이 혼자 다시 켠 기록
  setup "$1" "$2" || return; say "== [$2] 앱이 안 보일 때 강제 종료 → 폰이 혼자 다시 켬"
  adb shell cmd activity service-restart-backoff disable $PKG | tr -d '\r'
  tab rec; js "document.querySelector('#recBtn').click();1"; sleep 5; drive 12 0; say "시작하고 12초 $(js "Android.status()" | cut -c1-260)"
  adb shell input keyevent KEYCODE_HOME; sleep 3; drive 10 12; say "앱 내려 두고 10초: 위치 줄 $(lines)"; killapp
  local i; for i in $(seq 1 60); do adb shell pidof $PKG >/dev/null && break; sleep 2; done; say "$((i*2))초쯤 뒤 다시 살아남: $(adb shell pidof $PKG | tr -d '\r')"; sleep 4; say "서비스 $(fgs)"
  local a; a=$(lines); drive 25 22; say "혼자 켜진 채 25초 달림: 위치 줄 $a → $(lines)"; sleep 45; say "알림 $(note)"; a=$(lines)
  open_app 8; say "앱 열고 바로 $(js "Android.status()" | cut -c1-260)"; drive 10 50; say "10초 달림 $(js "Android.status()" | cut -c1-260)"; say "알림 $(note)"; say "서비스 $(fgs)"
  adb shell input keyevent KEYCODE_HOME; sleep 6; a=$(lines); drive 20 60; say "다시 내려 두고 20초 달림: 위치 줄 $a → $(lines)"
}
one $OLD old; one "$NEW" new; shot b1-after
use(){ setup "$1" "$2" || return; say "== [$2] 사용량"; sleep 25; shot "c-$2-$3-home"; cpu "[$2 $3] 홈 켜 둠" 20; tab rec; sleep 2; shot "c-$2-$3-rec"; cpu "[$2 $3] 운행 탭 켜 둠" 20
  js "document.querySelector('#recBtn').click();1"; sleep 5; drive 5 0; shot "c-$2-$3-on"; cpu "[$2 $3] 기록 + 화면 켜 둠" 20; tab home; cpu "[$2 $3] 기록 + 홈 화면" 20; adb shell input keyevent KEYCODE_HOME; sleep 4; cpu "[$2 $3] 기록 + 다른 앱" 20; }
for r in 1 2; do use $OLD old $r; use "$NEW" new $r; done; say 끝
