#!/usr/bin/env bash
# 폴드 접기·펼치기·분할 화면 크기 점검 (앱은 고치지 않음)
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"; L="$OUT/log.txt"; : > "$L"
PKG=kr.roadpixel.riderwallet
say(){ echo "$*" | tee -a "$L"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
js(){ python3 test/emulator/cdp.py eval "$1" 2>&1 | tail -1; }
state(){ say "onb=$(js "String(document.querySelector('#onb').classList.contains('show'))")"; say "[$1] pid=$(adb shell pidof $PKG | tr -d '\r') $(js "JSON.stringify({w:innerWidth,h:innerHeight,tab:(document.querySelector('nav button.sel')||{dataset:{}}).dataset.t,cls:document.body.className,sheet:[...document.querySelectorAll('.sheet.show')].map(e=>e.id),typed:[...document.querySelectorAll('.sheet.show input')].map(e=>e.value).filter(Boolean),loadedSecAgo:Math.round(performance.now()/1000),adh:getComputedStyle(document.documentElement).getPropertyValue('--adh'),st:JSON.parse(Android.status()).rec})")"
  say "[$1] activity events: $(adb logcat -b events -d | grep -E 'wm_(destroy_activity|relaunch[_a-z]*|on_create_called)' | grep -i golmok | grep -oE 'wm_[a-z_]+' | tr '\n' ' ')"
  say "[$1] service: $(adb shell dumpsys activity services $PKG | grep -c 'ServiceRecord.*RecService')"; }
sz(){ adb logcat -b events -c; adb shell wm size "$1"; sleep "${2:-8}"; }
adb wait-for-device
adb shell settings put global hide_error_dialogs 1
for k in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $k 0; done
adb shell wm density 420
adb shell wm size 969x2376
adb install -r "$APK" >/dev/null && say "설치됨"
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null 2>&1
adb emu geo fix 126.9019 37.5663
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 15
say "setup: $(js "localStorage.setItem('onbDone','1');localStorage.setItem('tourDone','1');localStorage.setItem('consent',JSON.stringify({loc:true}));localStorage.setItem('battAsked','1'); location.href")"
sleep 12; adb shell am force-stop $PKG; sleep 2
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 25
# 1) 광고: 접은 화면에서 켠 뒤 펼치기, 펼친 채로 켠 뒤 접기
state A-cover; shot A1-cover-home
sz 1856x2160 15; state A-unfold; shot A2-unfold-home
sz 969x2376 15; state A-fold; shot A3-refold-home
adb shell am force-stop $PKG; adb shell wm size 1856x2160; sleep 3
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 30; state B-inner; shot B1-inner-start
sz 969x2376 15; state B-fold; shot B2-inner-then-fold
# 2) 수입 적는 중에 화면 크기 바뀜
js "document.querySelector('#hAdd').click()"; sleep 3
say "typed: $(js "(()=>{const i=[...document.querySelectorAll('.sheet.show input')].find(e=>e.offsetParent&&e.type!=='checkbox'&&e.type!=='date');if(!i)return 'noinput';i.value='12345';return i.id})()")"
state C-typing; shot C1-typing
sz 1856x2160; state C-unfold; shot C2-typing-after-unfold
sz 969x2376; state C-fold; shot C3-typing-after-fold
js "document.querySelectorAll('.sheet.show').forEach(e=>e.classList.remove('show'))"
# 3) 기록 중
js "document.querySelector('nav button[data-t=rec]').click()"; sleep 3
XY=$(js "(()=>{const r=document.querySelector('#recBtn').getBoundingClientRect();return Math.round((r.left+r.width/2)*devicePixelRatio)+' '+Math.round((r.top+r.height/2)*devicePixelRatio)})()" | tr -d '"')
TOP=$(adb shell dumpsys window | grep -oE 'type=statusBars frame=\[0,0\]\[[0-9]+,[0-9]+\]' | head -1 | grep -oE '[0-9]+\]$' | tr -d ']')
say "REC at $XY top=$TOP"; set -- $XY; adb shell input tap $1 $(($2 + ${TOP:-0})); sleep 10
state D-rec-cover; shot D1-rec-cover
for p in "1856x2160 D2-rec-unfold" "1856x1080 D3-rec-top-half" "920x2160 D4-rec-side-half" "969x1188 D5-rec-cover-half" "969x2376 D6-rec-cover-again"; do set -- $p; adb emu geo fix 126.903 37.567; sz $1 10; state $2; shot $2; done
state D-before-map; js "document.querySelector('nav button[data-t=map]').click()"; sleep 6; shot E1-map-cover; sz 1856x2160; state E-map-unfold; shot E2-map-after-unfold
# 4) 진짜 여러 창(팝업 화면과 같은 방식)
sz 1856x2160
adb shell settings put global enable_freeform_support 1; adb shell settings put global force_resizable_activities 1
TID=$(adb shell am stack list | grep $PKG | grep -oE 'taskId=[0-9]+' | head -1 | cut -d= -f2)
say "task $TID"; adb shell am task resizeable $TID 2; adb shell am start --windowingMode 5 -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 5; adb shell am task resize $TID 100 200 1100 1100; sleep 8; state F-popup; shot F1-popup
say "REC still on: $(adb shell dumpsys activity services $PKG | grep -c 'ServiceRecord.*RecService')"
adb logcat -d -s AndroidRuntime:E | head -30 > "$OUT/crash.txt"; say "crash lines: $(wc -l < $OUT/crash.txt)"
