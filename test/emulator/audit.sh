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
sense(){ say "-- 위치 요청 $(adb shell dumpsys location | sed -n '/gps provider/,/provider:/p' | grep -cE "Request\\[.*|$PKG.*@\\+1s") · 켜진 센서 $(adb shell dumpsys sensorservice | sed -n '/active connections/,/direct connections/p' | grep -cE "kr\\.golmok") · 깨워 둠 $(adb shell dumpsys power | sed -n '/Wake Locks: size/,/^$/p' | grep -c 'golmok:rec')"; adb shell dumpsys location | grep -iE "$PKG" | head -4 >> "$L"; adb shell dumpsys sensorservice | sed -n '/active connections/,/direct connections/p' | grep -iE "$PKG|golmok" | head -6 >> "$L"; }
say "== 쉬기 전"; sense
open_app 5; js "document.querySelector('#pauseBtn').click();1"; sleep 4; shot a04-paused; say "== 일시정지 중 $(st)"; sense
adb shell dumpsys notification --noredact | grep -E "android.text=.*(일시정지|기록 중)" | head -2 >> "$L"
adb shell input keyevent KEYCODE_SLEEP; sleep 4; cpu "일시정지 + 화면 꺼짐" 45; adb shell input keyevent KEYCODE_WAKEUP; adb shell wm dismiss-keyguard; sleep 2
open_app 4; say "쉬는 동안 화면 시간 $(js "document.querySelector('#nTime').textContent")"; js "document.querySelector('#pauseBtn').click();1"; sleep 3; say "== 다시 시작 $(st)"; sense
drive 25 45; say "다시 시작하고 25초 달린 뒤 $(st)"
# 4. 기록 중 큰 글씨로 바꾸기
say "== 큰 글씨 1.3 (기록 중에 바꿈)"; adb shell settings put system font_scale 1.3; sleep 8; open_app 6; say "상태 $(st) / 앱 화면 기록 중? $(js "document.body.classList.contains('is-rec')")"
say "글자 1.3: $(js "getComputedStyle(document.querySelector('nav span')).fontSize+' 너비 '+document.querySelector('nav span').getBoundingClientRect().width.toFixed(1)")"; shot a05-big-rec; tab home; shot a06-big-home; tab inc; shot a07-big-inc; tab all; shot a08-big-set
adb shell settings put system font_scale 1.0; sleep 6; open_app 6
# 5. 앱이 강제로 죽었을 때
killapp(){ for p in $(adb shell pidof $PKG); do adb shell kill -9 $p; done; }
say "== 기록 중 강제 종료"; say "전 $(st) / 화면 $(js "document.querySelector('#nTime').textContent")"; killapp; sleep 12
say "서비스 $(adb shell dumpsys activity services $PKG | grep -cE 'ServiceRecord.*RecService')개"; drive 10 70; open_app 7; shot a09-after-kill; tab rec; say "다시 연 뒤 $(st) / 화면 $(js "document.querySelector('#nDist').textContent+'km '+document.querySelector('#nTime').textContent+' 기록 중 '+document.body.classList.contains('is-rec')")"
drive 15 80; say "이어서 15초 달린 뒤 $(st)"; shot a09b-after-kill-rec
say "운행 줄 $(js "(async()=>JSON.stringify(await new Promise(r=>{const q=indexedDB.open('golmok');q.onsuccess=()=>{q.result.transaction('trips').objectStore('trips').getAll().onsuccess=e=>r(e.target.result)}})))()")"
say "원본 머리글 줄 수: $(adb shell "grep -c raw2 /sdcard/Android/data/$PKG/files/raw/*.csv" | tr '\n' ' ')"
say "== 쉬는 중 강제 종료"; js "document.querySelector('#pauseBtn').click();1"; sleep 3; killapp; sleep 5; open_app 9; say "다시 연 뒤 $(st)"; sense; js "document.querySelector('#pauseBtn').click();1"; sleep 2
# 6. 작은 화면 (720x1600, 320dpi)
say "== 작은 화면"; adb shell wm size 720x1600; adb shell wm density 320; sleep 6; open_app 9; say "$(js "innerWidth+'x'+innerHeight+' dpr'+devicePixelRatio+' 공 '+[...document.querySelectorAll('canvas')].map(c=>c.width+'x'+c.height+'@'+Math.round(c.getBoundingClientRect().width)).join(' ')")"; tab rec; shot a10-small-rec; tab home; shot a11-small-home; tab inc; shot a12-small-inc
adb shell wm size reset; adb shell wm density reset; sleep 6
# 6.5 정지한 운행은 되살아나지 않는다
say "== 정지"; tab rec; TOP=$(adb shell dumpsys activity top | grep -E "1020002 android:id/content" | tail -1 | grep -oE '[0-9]+,[0-9]+-' | head -1 | cut -d, -f2 | tr -d -)
P=$(js "(()=>{const r=document.querySelector('#recBtn').getBoundingClientRect();return Math.round((r.left+r.width/2)*devicePixelRatio)+' '+Math.round((r.top+r.height/2)*devicePixelRatio)})()" | tr -d '"'); set -- $P; Y=$(( $2 + ${TOP:-0} )); say "(길게 누름: $1 $Y, 위 여백 ${TOP:-?})"; adb shell input swipe $1 $Y $1 $Y 2500; sleep 5; shot a14-stopped; say "정지 뒤 $(st)"
say "운행 줄 $(js "(async()=>JSON.stringify(await new Promise(r=>{const q=indexedDB.open('golmok');q.onsuccess=()=>{q.result.transaction('trips').objectStore('trips').getAll().onsuccess=e=>r(e.target.result)}})))()")"
killapp; sleep 3; open_app 9; say "정지하고 다시 연 뒤 $(st)"; sense
say "== 다시 기록"; tab rec; js "document.querySelector('#recBtn').click();1"; sleep 5; drive 12 100; say "$(st)"
# 7. 기록 중 위치 허용 취소
say "== 기록 중 위치 허용 취소"; N0=$(grep -c "FATAL EXCEPTION" "$OUT/.lc"); adb shell pm revoke $PKG android.permission.ACCESS_FINE_LOCATION; adb shell pm revoke $PKG android.permission.ACCESS_COARSE_LOCATION; sleep 45
say "오류로 멈춘 횟수 $(( $(grep -c "FATAL EXCEPTION" "$OUT/.lc") - N0 ))"; adb logcat -d -b crash | grep -E "Exception|at kr\." | tail -8 >> "$L"
adb shell dumpsys notification --noredact | grep -E "android.title=|android.text=" | head -8 >> "$L"; open_app 10; shot a13-revoked; say "다시 연 뒤 $(st)"
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION; do adb shell pm grant $PKG android.permission.$p; done
# 8. 지우기 뒤 남는 것
say "== 모두 지우기 뒤 남는 파일"; adb shell am force-stop $PKG; sleep 2; adb shell "mkdir -p /data/data/$PKG/cache/cam; touch /data/data/$PKG/cache/cam/t.jpg /data/data/$PKG/cache/export_1.part"; open_app 9; say "지우기 $(js "Android.wipe()")"
sleep 2; adb shell "ls /data/data/$PKG/cache/cam /data/data/$PKG/cache /data/data/$PKG/shared_prefs" >> "$L" 2>&1
for f in widget inbox stairs goal recstate; do say "[$f] $(adb shell cat /data/data/$PKG/shared_prefs/$f.xml 2>&1 | tr -d '\r\n' | cut -c1-300)"; done
say "끝"
