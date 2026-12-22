#!/usr/bin/env bash
# 안드로이드 16 가상 폰 추가 확인: 자판이 올라와도 입력 칸이 보이는지, 떠 있는 창을 누르면 앱이 열리는지. 사용: t36.sh <결과 폴더>
set -u
OUT="$1"; PKG=kr.roadpixel.riderwallet; L="$OUT/t36.txt"; : > "$L"
pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
say(){ echo "$*" | tee -a "$L"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
js(){ timeout 60 python3 test/emulator/cdp.py eval "$1" 2>&1 | tail -1; }
open_app(){ adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep "${1:-9}"; }
focus(){ adb shell dumpsys window | grep -m1 mCurrentFocus | tr -d '\r'; }
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
say "안드로이드 $(adb shell getprop ro.build.version.release | tr -d '\r') sdk $(adb shell getprop ro.build.version.sdk | tr -d '\r') · 앱 $(adb shell dumpsys package $PKG | grep -m1 targetSdk | tr -s ' ' | tr -d '\r')"
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell appops set $PKG SYSTEM_ALERT_WINDOW allow
open_app 12; say "화면 $(js "innerWidth+'x'+innerHeight+' 머리 '+Math.round(document.querySelector('header').getBoundingClientRect().top)+' 메뉴 아래 '+Math.round(document.querySelector('nav').getBoundingClientRect().bottom)")"; shot t01-home
js "document.querySelector('#nav [data-t=inc]').click();1"; sleep 2
js "(()=>{const b=[...document.querySelectorAll('#t-inc button')].find(b=>/수입 넣기/.test(b.textContent));b&&b.click();return !!b})()"; sleep 3; shot t02-sheet
XY=$(js "(()=>{const i=[...document.querySelectorAll('.sheet input')].find(e=>e.offsetParent&&e.type==='number');if(!i)return 'none';const r=i.getBoundingClientRect();return Math.round((r.left+r.width/2)*devicePixelRatio)+' '+Math.round((r.top+r.height/2)*devicePixelRatio)})()" | tr -d '"')
TOP=$(adb shell dumpsys window | grep -m1 -oE "statusBars[^]]*frame=\[0,0\]\[[0-9]+,[0-9]+\]" | grep -oE "[0-9]+\]$" | tr -d ']'); say "입력 칸 $XY 위 여백 ${TOP:-?}"
set -- $XY; [ "$1" != none ] && adb shell input tap "$1" $(( $2 + ${TOP:-132} )); sleep 4; shot t03-keyboard
say "자판 $(adb shell dumpsys input_method | grep -m1 -oE 'mInputShown=[a-z]+') · 화면 $(js "innerHeight+' 입력 칸 '+(()=>{const e=document.activeElement;const r=e.getBoundingClientRect();return e.tagName+' '+Math.round(r.top)+'~'+Math.round(r.bottom)})()")"
adb shell input keyevent KEYCODE_BACK; sleep 2; adb shell input keyevent KEYCODE_BACK; sleep 2; say "뒤로가기 두 번 뒤 $(focus)"; shot t04-back
open_app 6; js "Android.overlaySet?Android.overlaySet(true):0" >/dev/null
adb shell "sed -i 's/name=\"on\" value=\"false\"/name=\"on\" value=\"true\"/' /data/data/$PKG/shared_prefs/overlay.xml" 2>/dev/null
say "떠 있는 창 설정 $(adb shell cat /data/data/$PKG/shared_prefs/overlay.xml | tr -d '\n\r' | cut -c1-300)"
js "document.querySelector('#nav [data-t=rec]').click();document.body.classList.contains('is-rec')||document.querySelector('#recBtn').click();1"; sleep 6; say "기록 $(js "Android.status()" | cut -c1-120)"
adb shell input keyevent KEYCODE_HOME; sleep 5; shot t05-overlay
F=$(adb shell dumpsys window windows | awk '/Window #/{w=$0} /ty=APPLICATION_OVERLAY/{o=1} /package=/{p=$0} /Frames:/{f=$0} o&&/frame=\[/{if(match($0,/frame=\[[0-9-]+,[0-9-]+\]\[[0-9-]+,[0-9-]+\]/)){print substr($0,RSTART+6,RLENGTH-6)} o=0}' | head -1); say "떠 있는 창 자리 $F"
set -- $(echo "$F" | tr '[],' '   '); [ $# -ge 4 ] && adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); sleep 4; say "떠 있는 창 누른 뒤 $(focus)"; shot t06-overlay-tap
js "document.querySelector('#nav [data-t=map]').click();1" >/dev/null; sleep 6; shot t07-map
adb shell cmd overlay enable com.android.internal.systemui.navbar.threebutton >/dev/null 2>&1; sleep 5; open_app 5; shot t08-3button
adb logcat -d -b crash | grep -A12 "$PKG" | head -40 >> "$L"; say 끝
