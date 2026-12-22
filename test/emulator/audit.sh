#!/usr/bin/env bash
# 점검용: 배터리·큰 글씨·작은 화면·일시정지·강제 종료·권한 취소를 가상 폰에서 확인한다. 사용: audit.sh <apk> <결과 폴더>
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"; PKG=kr.roadpixel.riderwallet; L="$OUT/audit.txt"; : > "$L"
pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
say(){ echo "$*" | tee -a "$L"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
js(){ timeout 60 python3 test/emulator/cdp.py eval "$1" 2>&1 | tail -1; }
open_app(){ adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep "${1:-9}"; }
tab(){ js "document.querySelector('#nav [data-t=$1]').click(); 1" >/dev/null; sleep 2; }
pids(){ adb shell ps -A -o PID,NAME | grep -E "$PKG|sandboxed_process" | awk '{print $1}' | tr -d '\r'; }
ticks(){ local s=0 v; for p in $(pids); do v=$(adb shell cat /proc/$p/stat 2>/dev/null | awk '{print $14+$15}'); s=$((s+${v:-0})); done; echo $s; }
cpu(){ local a b; a=$(ticks); sleep "$2"; b=$(ticks); say "CPU $1: $(python3 -c "print(round(($b-$a)/100/$2*100,1))")% (한 코어 기준, $2초)"; }
st(){ js "Android.status()"; }
drive(){ python3 - "$1" "$2" <<'PY'
import subprocess, sys, time
n, i0 = int(sys.argv[1]), int(sys.argv[2])
for i in range(n):
    subprocess.run(['adb', 'emu', 'geo', 'fix', '126.9019', '%.6f' % (37.5663 + (i0 + i) * 0.00009)], capture_output=True)
    time.sleep(1)
PY
}
adb wait-for-device; adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
adb shell settings put global hide_error_dialogs 1
adb install -r "$APK" >/dev/null 2>&1 && say "설치 됨" || { say "설치 실패"; exit 1; }
adb logcat -c; adb logcat -v time -b main,system,crash > "$OUT/.lc" 2>&1 & LC=$!
trap 'kill $LC 2>/dev/null; grep -E "AndroidRuntime|FATAL|RecService|ActivityManager.*(riderwallet|Scheduling restart)" "$OUT/.lc" | tail -400 > "$OUT/logcat.txt"; rm -f "$OUT/.lc"' EXIT
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p; done
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null; adb emu geo fix 126.9019 37.5663 >/dev/null
open_app 15
say "웹뷰 연결: $(js "location.href+' '+innerWidth+'x'+innerHeight+' dpr'+devicePixelRatio")"
js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbLoc').click();document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 2; js "document.querySelector('#tourSkip').click();1"; sleep 2
shot a01-home; say "글자 기본: $(js "getComputedStyle(document.querySelector('nav span')).fontSize+' 너비 '+document.querySelector('nav span').getBoundingClientRect().width.toFixed(1)")"
# 1. 쉬는 중 사용량
say "== 사용량(기록 안 함)"; say "홈 화면코드: $(timeout 60 python3 test/emulator/cdp.py metrics 15 | tail -1)"; cpu "홈 화면 켜 둠" 20
tab rec; say "운행 화면코드: $(timeout 60 python3 test/emulator/cdp.py metrics 15 | tail -1)"; cpu "운행 화면 켜 둠" 20
adb shell input keyevent KEYCODE_HOME; sleep 5; cpu "앱 내려 둠" 30
# 2. 기록 중
open_app 5; tab rec; js "document.querySelector('#recBtn').click();1"; sleep 6; shot a02-rec; say "== 기록 중"; say "상태 $(st)"
drive 40 0; say "40초 달린 뒤 $(st)"; shot a03-rec-moved
say "기록 화면코드: $(timeout 60 python3 test/emulator/cdp.py metrics 15 | tail -1)"; cpu "기록 + 화면 켜 둠" 20
adb shell input keyevent KEYCODE_HOME; sleep 4; cpu "기록 + 다른 앱 쓰는 중" 30
adb shell input keyevent KEYCODE_SLEEP; sleep 4; cpu "기록 + 화면 꺼짐" 45; adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard; sleep 2
# 3. 일시정지
open_app 5; js "document.querySelector('#pauseBtn').click();1"; sleep 4; shot a04-paused; say "== 일시정지 중 $(st)"
adb shell dumpsys location | grep -iE "$PKG" | head -12 >> "$L"
say "-- 센서"; adb shell dumpsys sensorservice | grep -iE "$PKG|RecService|active connections" | head -12 >> "$L"
say "-- 깨워 둠(wakelock)"; adb shell dumpsys power | grep -iE "golmok" | head -5 >> "$L"
adb shell input keyevent KEYCODE_SLEEP; sleep 4; cpu "일시정지 + 화면 꺼짐" 45; adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard; sleep 2
open_app 4; js "document.querySelector('#pauseBtn').click();1"; sleep 2
# 4. 기록 중 큰 글씨로 바꾸기
say "== 큰 글씨 1.3 (기록 중에 바꿈)"; adb shell settings put system font_scale 1.3; sleep 8; open_app 6; say "상태 $(st) / 앱 화면 기록 중? $(js "document.body.classList.contains('is-rec')")"
say "글자 1.3: $(js "getComputedStyle(document.querySelector('nav span')).fontSize+' 너비 '+document.querySelector('nav span').getBoundingClientRect().width.toFixed(1)")"; shot a05-big-rec; tab home; shot a06-big-home; tab inc; shot a07-big-inc; tab all; shot a08-big-set
adb shell settings put system font_scale 1.0; sleep 6; open_app 6
# 5. 앱이 강제로 죽었을 때
say "== 기록 중 강제 종료"; say "전 $(st)"; for p in $(adb shell pidof $PKG); do adb shell kill -9 $p; done; sleep 12
say "서비스 $(adb shell dumpsys activity services $PKG | grep -cE 'ServiceRecord.*RecService')개"; drive 15 45; open_app 10; tab rec; say "다시 연 뒤 $(st) / 화면 $(js "document.querySelector('#nDist').textContent+'km '+document.querySelector('#nTime').textContent")"; shot a09-after-kill
say "원본 머리글 줄 수: $(adb shell "grep -c time_ms /sdcard/Android/data/$PKG/files/raw/*.csv" | tr '\n' ' ')"
# 6. 작은 화면 (720x1600, 320dpi)
say "== 작은 화면"; adb shell wm size 720x1600; adb shell wm density 320; sleep 6; open_app 9; say "$(js "innerWidth+'x'+innerHeight+' dpr'+devicePixelRatio+' 공 '+[...document.querySelectorAll('canvas')].map(c=>c.width+'x'+c.height+'@'+Math.round(c.getBoundingClientRect().width)).join(' ')")"; tab rec; shot a10-small-rec; tab home; shot a11-small-home; tab inc; shot a12-small-inc
adb shell wm size reset; adb shell wm density reset; sleep 6
# 7. 기록 중 위치 허용 취소
say "== 기록 중 위치 허용 취소"; N0=$(grep -c "FATAL EXCEPTION" "$OUT/.lc"); adb shell pm revoke $PKG android.permission.ACCESS_FINE_LOCATION; adb shell pm revoke $PKG android.permission.ACCESS_COARSE_LOCATION; sleep 45
say "오류로 멈춘 횟수 $(( $(grep -c "FATAL EXCEPTION" "$OUT/.lc") - N0 ))"; adb logcat -d -b crash | grep -E "Exception|at kr\." | tail -8 >> "$L"
open_app 10; shot a13-revoked; say "다시 연 뒤 $(st)"
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION; do adb shell pm grant $PKG android.permission.$p; done
# 8. 지우기 뒤 남는 것
say "== 모두 지우기 뒤 남는 파일"; adb shell am force-stop $PKG; sleep 2; adb shell "mkdir -p /data/data/$PKG/cache/cam; touch /data/data/$PKG/cache/cam/t.jpg"; open_app 9; say "지우기 $(js "Android.wipe()")"
adb shell "ls /data/data/$PKG/cache/cam /data/data/$PKG/shared_prefs" >> "$L" 2>&1
say "끝"
