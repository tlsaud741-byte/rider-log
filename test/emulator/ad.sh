#!/usr/bin/env bash
# 광고 띠가 쓰는 CPU: 같은 앱, 같은 광고에서 보임 / 보이되 쉼 / 숨김을 번갈아 잰다.  사용: ad.sh <apk> <결과 폴더>
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"; PKG=kr.roadpixel.riderwallet; L="$OUT/audit.txt"; : > "$L"
pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
say(){ echo "$*" | tee -a "$L"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
js(){ timeout 60 python3 test/emulator/cdp.py eval "$1" 2>&1 | tail -1; }
pids(){ adb shell ps -A -o PID,NAME | grep -E "$PKG|sandboxed_process" | awk '{print $1}' | tr -d '\r'; }
ticks(){ local s=0 v; for p in $(pids); do v=$(adb shell cat /proc/$p/stat 2>/dev/null | awk '{print $14+$15}'); s=$((s+${v:-0})); done; echo $s; }
frames(){ adb shell dumpsys gfxinfo $PKG | awk -F: '/Total frames rendered/{print $2+0; exit}'; }
cpu(){ local a b f g; f=$(frames); a=$(ticks); sleep "$2"; b=$(ticks); g=$(frames); say "$1: CPU $(python3 -c "print(round(($b-$a)/100/$2*100,1))")% · 그린 화면 1초에 $(python3 -c "print(round(($g-$f)/$2,1))")장"; }
threads(){ adb shell top -H -b -n 2 -d 6 -m 12 | tr -d '\r' | awk '/Threads:/{n++} n==2' | grep -E "riderwallet|kr.road|Render|Chrome|Viz|sandbox" | head -10 | sed 's/^/   /' | tee -a "$L"; }
adb wait-for-device; adb root >/dev/null 2>&1; sleep 3; adb wait-for-device; adb shell settings put global hide_error_dialogs 1; adb shell svc power stayon true
for k in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $k 1; done
adb install -r "$APK" >/dev/null && say "설치 $(adb shell dumpsys package $PKG | grep -m1 versionName | tr -d ' \r')"
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p; done
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 15
js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbLoc').click();document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 1; js "document.querySelector('#onbNext').click();1"; sleep 2; js "document.querySelector('#tourSkip').click();1"; sleep 3
js "document.querySelector('#nav [data-t=home]').click(); 1" >/dev/null
say "움직임 줄이기 $(js "matchMedia('(prefers-reduced-motion:reduce)').matches") · 광고 자리 $(js "getComputedStyle(document.documentElement).getPropertyValue('--adh')")"
sleep 36 # 점 공이 멈출 때까지
set_mode(){ case $1 in 켬) js "Android.adShow(true);Android.adTest('resume');1";; 쉼) js "Android.adShow(true);Android.adTest('pause');1";; 숨김) js "Android.adShow(false);1";; esac >/dev/null; sleep 4; }
for ad in 1 2 3; do
  [ $ad = 1 ] || { set_mode 켬; js "Android.adTest('load');1" >/dev/null; sleep 9; }
  for r in 1 2; do for m in 켬 쉼 숨김; do set_mode $m; cpu "[광고 $ad, $r번째] $m" 12; shot "ad$ad-$r-$(case $m in 켬) echo on;; 쉼) echo pause;; *) echo off;; esac)"; done; done
  [ $ad = 1 ] && { set_mode 켬; say "바쁜 일꾼(광고 켬)"; threads; }
done
# 쉬게 한 광고는 멈춘 채 그대로인가, 깨우면 다시 움직이나
set_mode 쉼; shot "z-pause-a"; sleep 5; shot "z-pause-b"; set_mode 켬; shot "z-on-a"; sleep 2; shot "z-on-b"
say 끝
