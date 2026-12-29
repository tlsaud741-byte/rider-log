#!/usr/bin/env bash
# 화면 셋(오늘·정산·내 기록)짜리 앱을 가상 안드로이드 폰에서 처음 쓰는 사람처럼 써 본다. 사용: run.sh <apk 경로> <결과 폴더>
# 누를 자리는 ui.py 가 화면에 물어보고 진짜 화면 누름(adb input)으로 누른다. 결과는 checks.txt(PASS/FAIL)와 사진.
# 옛 화면 시험은 run-legacy.sh 에 그대로 있다.
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
PKG=kr.roadpixel.riderwallet
LOG="$OUT/checks.txt"; : > "$LOG"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
is(){ if [ "$1" = 1 ]; then ok "$2"; else bad "$2 ${3:-}"; fi; }        # is <1|0> <무엇> <틀렸을 때 덧붙일 말>
has(){ case "$1" in *"$2"*) echo 1;; *) echo 0;; esac; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
U(){ python3 test/emulator/ui.py "$@" 2>&1 | tail -1; }
tap(){ echo "(누름: $(U tap "$1"))" >> "$LOG"; sleep "${2:-2}"; }
rec_on(){ adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "ServiceRecord.*RecService" && echo 1 || echo 0; }
focus_ok(){ adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus" | grep -q "$PKG" && echo 1 || echo 0; }
start(){ adb shell am start -n $PKG/kr.golmok.rider.MainActivity "$@" >/dev/null; }
sysbtn(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 && adb pull /sdcard/u.xml "$OUT/.u.xml" >/dev/null 2>&1 || return 1
  local c; c=$(python3 test/emulator/ui_find.py "$OUT/.u.xml" "$1"); [ -n "$c" ] || return 1; adb shell input tap $(echo $c | cut -d' ' -f1,2); echo "(폰 창 누름: $1 $c)" >> "$LOG"; }
grant(){ for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done; adb shell dumpsys deviceidle whitelist +$PKG >/dev/null 2>&1; }

rm -f /tmp/ui_off.json; pip install -q websocket-client 2>/dev/null || pip install -q --break-system-packages websocket-client
adb wait-for-device
adb shell settings put global hide_error_dialogs 1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
for k in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $k 0; done
adb install -r "$APK" >/dev/null 2>&1 && ok "APK 설치" || { bad "APK 설치"; exit 1; }
adb logcat -c 2>/dev/null; adb logcat -v time -b main,system,crash > "$OUT/.logcat-all.txt" 2>&1 &
LCAT=$!
diag_end(){ kill $LCAT 2>/dev/null; tail -4000 "$OUT/.logcat-all.txt" > "$OUT/logcat-tail.txt" 2>/dev/null; rm -f "$OUT/.logcat-all.txt" "$OUT"/.*.xml; }
trap diag_end EXIT
adb emu geo fix 126.9019 37.5663 2>/dev/null

# 음성만 볼 때 (수동 실행 only=voice)
voice(){ bash test/emulator/voice_sim.sh "$OUT" $PKG >> "$LOG"; tail -9 "$LOG"
  # 앱에서 진짜로 꾹 누르기: 가상 폰은 마이크에 소리가 없으니 '못 들었어요'까지 가면 녹음·모델 열기·읽기가 다 돈 것
  adb logcat -c 2>/dev/null; echo "(누름: $(U hold '#vHold' 4000))" >> "$LOG"; sleep 4; local m; m=$(U text '#vMsg'); shot 09c-voice
  is "$(has "$m" '못 들었어요')" "꾹 눌러 말하기: 듣고 끝까지 돎" "$m"
  is "$(adb shell pidof $PKG >/dev/null && echo 1 || echo 0)" "말한 뒤에도 앱이 살아 있음"; }
case "${EMU_ONLY:-}" in voice)
  grant; start; sleep 30; tap '#onbYes' 4; voice; exit 0;;
esac
# 블랙박스만 볼 때 (수동 실행 only=bb · bbfirst · bbauto): 처음 화면만 넘기고 넘긴다
case "${EMU_ONLY:-}" in bb|bbfirst|bbauto)
  grant; start; sleep 30; tap '#onbYes' 4; shot 19-bb-home; bash test/emulator/bb_sim.sh "$OUT"; exit 0;;
esac

# 1. 처음 켜서 기록이 시작될 때까지: 앱 화면 1장 + 폰이 묻는 창, 앱에서 누르는 것은 2번
adb shell input keyevent KEYCODE_HOME; sleep 2; shot 00-launcher
start; sleep 0.5; shot 01-splash
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 3; [ "$(U eval "!!document.querySelector('#onb.show')")" = true ] && break; done; sleep 2; shot 02-first
is "$(has "$(U text '#onbYes')" 동의)" "처음 화면이 한 장으로 뜸"
tap '#onbYes' 3; shot 03-perm-1
n=0; seen=""
for i in $(seq 1 12); do
  if sysbtn 'permission_allow_foreground_only_button'; then n=$((n+1)); seen="$seen 위치"; sleep 2; shot 03-perm-after-loc
  elif sysbtn 'permission_allow_button'; then n=$((n+1)); seen="$seen 알림"; sleep 2
  elif grep -q "com.android.settings" "$OUT/.u.xml" 2>/dev/null && sysbtn 'android:id/button1'; then n=$((n+1)); seen="$seen 배터리"; sleep 2; break
  else sleep 1; fi
done
echo "(폰이 물은 창: $n개 $seen)" >> "$LOG"; is $([ $n -le 3 ] && [ $n -ge 1 ] && echo 1 || echo 0) "폰이 묻는 창은 3개까지 (예전 4개):$seen"
grant; sleep 2; shot 04-today
is "$(has "$(U see '#recBtn')" yes)" "시작 공이 화면에 다 보임" "$(U see '#recBtn')"
tap '#recBtn' 7; shot 05-rec-on
is "$(rec_on)" "공을 누르면 기록이 시작됨"
is "$(U eval "document.querySelectorAll('.sheet.show').length?0:1")" "기록을 시작해도 뜨는 창이 없음"
if adb logcat -d 2>/dev/null | grep -iE "before initialization|시작 실패|is not defined" | grep -qiE "chromium|console"; then bad "앱 화면 코드 오류(초기화 전 접근 등)"; else ok "앱 화면 코드 오류 없음"; fi

# 2. 달리는 동안: 길을 조금 움직이고, 다른 화면·홈 단추·접기와 펼치기에도 기록과 보던 화면이 그대로인지
for i in $(seq 1 12); do adb emu geo fix $(python3 -c "print(round(126.9019+$i*0.0002,6), round(37.5663+$i*0.00012,6))") >/dev/null 2>&1; sleep 1; done
tap 'nav [data-t=inc]' 2; shot 06-log-rec; is "$(has "$(U text '#recBadge')" '기록 중')" "내 기록을 봐도 위에 '기록 중'이 보임"
tap '#recBadge' 2; is "$(U eval "document.querySelector('#t-home').classList.contains('show')?1:0")" "'기록 중'을 누르면 오늘로 돌아옴"
adb shell input keyevent KEYCODE_HOME; sleep 3; start; sleep 3; is "$(rec_on)" "다른 앱을 보다 와도 기록이 이어짐"
SZ=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); DN=$(adb shell wm density | grep -oE '[0-9]+' | tail -1)
U eval "window.__same='yes'" >/dev/null; adb shell wm density 420
for p in "969x2376 접음 07-fold-closed" "1856x2160 펼침 07-fold-open" "1856x1080 위아래분할 07-split-low" "920x2160 좌우분할 07-split-side" "969x1188 접고분할 07-split-cover"; do set -- $p
  adb shell wm size $1; sleep 6; shot $3; s=$(U see '#recBtn')
  is "$( [ "$(U eval "window.__same==='yes'?1:0")" = 1 ] && [ "$(has "$s" yes)" = 1 ] && [ "$(rec_on)" = 1 ] && echo 1 || echo 0)" "$2($1): 화면이 새로 안 켜지고 공이 다 보이고 기록이 이어짐" "$s"
done
adb shell wm density $DN; adb shell wm size $SZ; sleep 5

# 2-2. 일시정지: 멈춘 동안은 시간도 거리도 안 늘고, 잊고 달리면 알려 주고, 앱이 꺼졌다 켜져도 멈춘 채로 있다가 이어진다
st(){ U eval "(s=>s.$1)(JSON.parse(Android.status()))"; }; ride(){ for i in $(seq $1 $2); do adb emu geo fix $(python3 -c "print(round(126.9019+$i*0.0002,6), round(37.5663+$i*0.00012,6))") >/dev/null 2>&1; sleep 1; done; }
noti(){ adb shell dumpsys notification --noredact 2>/dev/null | grep -A60 "pkg=$PKG" | grep -E "android.(title|text)="; }
is "$(has "$(U see '#pauseBtn')" yes)" "기록 중에 일시정지 단추가 다 보임"
now(){ echo $(( $(adb shell date +%s | tr -d '\r') * 1000 )); }; P0=$(now); tap '#pauseBtn' 3; shot 07b-paused; is "$(st paused | grep -q true && echo 1 || echo 0)" "일시정지를 누르면 멈춤"; T1=$(U text '#nTime'); D1=$(st dist)
is "$(noti | grep -q '일시정지 중' && echo 1 || echo 0)" "위쪽 알림에도 일시정지라고 나옴"
ride 13 30; T2=$(U text '#nTime'); D2=$(st dist); is "$([ -n "$T1" ] && [ "$T1" = "$T2" ] && [ "$D1" = "$D2" ] && echo 1 || echo 0)" "멈춘 동안 시간과 거리가 그대로" "$T1 $D1 → $T2 $D2"
adb shell input keyevent KEYCODE_HOME; sleep 1; start --ez moveTest true; sleep 3; is "$(noti | grep -q '일시정지한 채 달리고' && echo 1 || echo 0)" "일시정지한 채 달리면 알려 줌" "$(noti | head -4)"; adb shell cmd statusbar expand-notifications; sleep 2; shot 07c-paused-noti; adb shell cmd statusbar collapse; sleep 1
adb shell am kill $PKG; adb shell am start -S -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 12; shot 07d-paused-again; echo "(다시 연 뒤: $(st rec) $(st paused) $(U text '#pauseBtn'))" >> "$LOG"
is "$([ "$(st paused)" = true ] && [ "$(has "$(U text '#pauseBtn')" 이어서)" = 1 ] && echo 1 || echo 0)" "앱이 강제로 꺼졌다 켜져도 멈춘 채로 있음"
P1=$(now); tap '#pauseBtn' 3; is "$(st paused | grep -q false && echo 1 || echo 0)" "이어서 기록하기를 누르면 이어짐"; ride 31 42; sleep 4; T3=$(U text '#nTime'); D3=$(st dist); shot 07e-resumed
is "$(python3 -c "print(1 if '$T3'>'$T2' and float('$D3')>float('$D2')+50 else 0)")" "이어서 달리면 같은 기록에 더해짐" "$T2 $D2 → $T3 $D3"

# 3. 끝내기: 짧게 누르면 안 끝나고, 길게 누르면 창 없이 결과가 보인다
tap '#recBtn' 1; is "$(rec_on)" "짧게 누르면 안 끝남"
sleep 3; echo "(길게 누름: $(U hold '#recBtn' 1300))" >> "$LOG"; sleep 2; shot 08-ride-end; sleep 5; shot 08b-ride-end-later
is "$([ "$(rec_on)" = 0 ] && echo 1 || echo 0)" "길게 누르면 끝남"
is "$(U eval "document.querySelectorAll('.sheet.show').length?0:1")" "끝낸 뒤에 뜨는 창이 없음"
is "$(U eval "document.querySelector('#nowDay .rMap')&&document.querySelector('#nowDay').offsetParent?1:0")" "달린 길과 거리가 오늘 화면에 바로 보임" "$(U text '#nowDay')"
echo "(결과: $(U text '#nowDay'))" >> "$LOG"

# 4. 돈 적기: 앱 이름을 누르면 자판이 올라오고, 적는 대로 저장되고, 되돌릴 수 있다
tap '#nowMoney [data-m="i:배민"]' 3
is "$(adb shell dumpsys input_method 2>/dev/null | grep -q 'mInputShown=true' && echo 1 || echo 0)" "앱 이름을 누르면 자판이 바로 올라옴"
adb shell input text 48000; sleep 2; shot 09-money
is "$(has "$(U text '#nowMoney [data-m="i:배민"]')" 48,000)" "적는 대로 저장됨" "$(U text '#nowMoney')"
is "$(U eval "(()=>{const r=document.querySelector('.ed input').getBoundingClientRect();return r.top>40&&r.bottom<=(window.visualViewport?visualViewport.height:innerHeight)?1:0})()")" "적는 칸이 자판에 안 가려짐"
adb shell input keyevent KEYCODE_BACK; sleep 2; is "$(focus_ok)" "뒤로가기로 자판만 닫힘"
tap '[data-ma=memo]' 3; adb shell input text rain; sleep 2; shot 09a-memo; is "$(has "$(U text '#nowMoney [data-m="i:배민"]')" rain)" "메모를 적으면 그 줄에 보임" "$(U text '#nowMoney [data-m="i:배민"]')"; adb shell input keyevent KEYCODE_BACK; sleep 2
tap '[data-ma=undo]' 2; is "$(has "$(U text '#nowMoney [data-m="i:배민"]')" 적기)" "되돌리기"; shot 09b-undo
voice
echo "(말하기: $(U hold '#vHold' 1500))" >> "$LOG"; sleep 4; shot 10-voice # 가상 폰엔 마이크 소리가 없어 '못 들었어요'류 안내가 뜨면 정상
V=$(U text '#vMsg'); is "$([ -n "$V" ] && [ "$(has "$V" 잠깐만요)" = 0 ] && echo 1 || echo 0)" "말하기 단추: 누르고 떼면 안내가 끝까지 나옴" "$V"; echo "(말하기 안내: $V)" >> "$LOG"
U eval "onVoice" >/dev/null; U eval "Android.voiceHold?1:0" >/dev/null

# 5. 큰 지도, 다시 시작
tap '#nowDay .dMap' 6; shot 11-map; is "$(U eval "document.querySelector('#nowDay .dBig #map')?1:0")" "길 그림을 누르면 그 자리에서 큰 지도"
adb shell input keyevent KEYCODE_BACK; sleep 2; is "$(U eval "document.querySelector('.day.big')?0:1")" "뒤로가기 = 지도만 닫힘"
tap '.recSay' 7; is "$(rec_on)" "다시 시작을 누르면 이어서 기록"; shot 12-again; sleep 5; U hold '#recBtn' 1300 >/dev/null; sleep 4; is "$([ "$(rec_on)" = 0 ] && echo 1 || echo 0)" "다시 끝내기"; shot 12b-again-end

# 5-2. 정산: 열자마자 일·주·월·년이 한 줄에 다 보이고 주간 목표가 보인다. 목표를 정하고, 하루 칸에서 적은 돈이 주·달에 바로 더해진다
tile(){ U text ".tiles [data-p=$1] b" | tr -d '\r\n"'; }; press(){ U eval "document.querySelector('.tiles [data-p=$1]').getAttribute('aria-pressed')==='true'?1:0"; }
tap 'nav [data-t=stl]' 3; shot 12c-settle; is "$([ "$(U eval "document.querySelectorAll('.tiles button').length")" = 4 ] && [ "$(has "$(U see '.tiles')" yes)" = 1 ] && [ "$(press week)" = 1 ] && echo 1 || echo 0)" "정산을 열면 오늘·이번 주·이번 달·올해가 함께 보이고 이번 주가 펼쳐져 있음" "$(U text '#stlTop')"
is "$([ "$(has "$(U see '#stlGoal')" yes)" = 1 ] && [ "$(has "$(U text '#stlGoal')" '주간 목표')" = 1 ] && echo 1 || echo 0)" "주간 목표가 누르지 않아도 보임" "$(U text '#stlGoal')"
tap '#gEdit' 3; adb shell input text 600000; sleep 1; shot 12d-goal-edit; adb shell input keyevent KEYCODE_ENTER; sleep 3; shot 12e-goal; is "$(has "$(U text '#gTit')" 600,000)" "주간 목표를 그 자리에서 정함" "$(U text '#stlGoal')"
tap '.tiles [data-p=day]' 2; tap '#stlMoney [data-m="i:배민"]' 3; adb shell input text 45000; sleep 2; adb shell input keyevent KEYCODE_BACK; sleep 2; shot 12f-settle-day
is "$([ "$(tile day)" = "$(tile week)" ] && [ "$(has "$(tile week)" 4.3)" = 1 ] && [ "$(has "$(tile month)" 4.3)" = 1 ] && echo 1 || echo 0)" "하루에 적은 돈이 주·달에 바로 더해짐" "$(tile day) $(tile week) $(tile month)"
tap '.tiles [data-p=week]' 2; shot 12g-settle-week; is "$([ "$(has "$(U text '#gTit')" '7%')" = 1 ] && [ "$(U eval "document.querySelectorAll('.bars button').length")" = 7 ] && echo 1 || echo 0)" "주간 목표가 얼마나 찼는지와 날마다 막대가 보임" "$(U text '#stlGoal')"
for q in month year; do tap ".tiles [data-p=$q]" 2; shot "12h-settle-$q"; is "$([ "$(press $q)" = 1 ] && [ "$(has "$(U text '#stlTop .mHero')" 43,)" = 1 ] && echo 1 || echo 0)" "정산 $q" "$(U text '#stlTop')"; done
adb shell am force-stop $PKG; start; sleep 12; tap 'nav [data-t=stl]' 3; is "$([ "$(press week)" = 1 ] && [ "$(has "$(U text '#gTit')" 600,000)" = 1 ] && echo 1 || echo 0)" "앱을 껐다 켜도 주간 목표가 남아 있음" "$(U text '#stlGoal')"
adb shell input keyevent KEYCODE_BACK; sleep 2; is "$(U eval "document.querySelector('#t-home').classList.contains('show')?1:0")" "정산에서 뒤로가기 = 오늘"

# 6. 내 기록·설정·뒤로가기
tap 'nav [data-t=inc]' 2; shot 13-log; tap '.wkT:not([disabled])' 3; shot 13b-week; is "$(U eval "document.querySelector('#t-stl').classList.contains('show')&&document.querySelector('.tiles [data-p=week]').getAttribute('aria-pressed')==='true'?1:0")" "달력의 합계를 누르면 그 주 정산"; tap 'nav [data-t=inc]' 2; tap '#hdGear' 2; shot 14-settings; tap '.allRow[data-g=bb]' 2; shot 15-blackbox
adb shell input keyevent KEYCODE_BACK; sleep 1; adb shell input keyevent KEYCODE_BACK; sleep 1; is "$(U eval "document.querySelector('#t-inc').classList.contains('show')?1:0")" "뒤로가기 두 번 = 설정을 나와 보던 내 기록으로"
tap '#hdGear' 1; for g in fin me help; do tap ".allRow[data-g=$g]" 2; shot 16-set-$g; adb shell input keyevent KEYCODE_BACK; sleep 1; done; adb shell input keyevent KEYCODE_BACK; sleep 1
adb shell input keyevent KEYCODE_BACK; sleep 2; is "$( [ "$(focus_ok)" = 1 ] && [ "$(U eval "document.querySelector('#t-home').classList.contains('show')?1:0")" = 1 ] && echo 1 || echo 0)" "내 기록에서 뒤로가기 = 오늘"
adb shell input keyevent KEYCODE_BACK; sleep 2; is "$([ "$(focus_ok)" = 0 ] && echo 1 || echo 0)" "오늘에서 뒤로가기 = 앱이 내려감"

# 7. 내보내기(내 기록 위쪽): 자료 파일을 보내고 저장하고, 블랙박스에서 가져온 영상을 보고 저장하고 보내고 지운다
CD=$(adb shell date +%F | tr -d '\r'); CN=REC_TEST-000001F_30s.mp4; CP=/sdcard/Android/data/$PKG/files/blackbox/$CD; DL=/sdcard/Download/라이더월렛
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=15 -f lavfi -i sine=440 -t 12 -c:v libx264 -pix_fmt yuv420p -c:a aac "$OUT/.clip.mp4"; adb shell mkdir -p $CP; adb push "$OUT/.clip.mp4" $CP/$CN >/dev/null; CB=$(stat -c %s "$OUT/.clip.mp4"); rm -f "$OUT/.clip.mp4"
chooser(){ adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | grep -qiE "chooser|resolver" && echo 1 || echo 0; }
zipin(){ rm -f "$OUT/.z.zip"; adb pull "$1" "$OUT/.z.zip" >/dev/null 2>&1; python3 -c "import sys,zipfile; print(' '.join(zipfile.ZipFile(sys.argv[1]).namelist()))" "$OUT/.z.zip" 2>&1 | tail -1; rm -f "$OUT/.z.zip"; }
start; sleep 5; tap 'nav [data-t=inc]' 3; is "$([ "$(has "$(U see '#outFile')" yes)" = 1 ] && [ "$(has "$(U see '#outVid')" yes)" = 1 ] && echo 1 || echo 0)" "내 기록을 열면 자료 내보내기와 블랙박스 영상이 바로 보임"; shot 13c-out
tap '#outFile' 2; tap '#exDrive' 7; shot 13d-send; is "$(chooser)" "자료 보내기 = 보낼 앱 고르는 창"; adb shell input keyevent KEYCODE_BACK; sleep 2
ZM=$(adb shell "ls -t $DL/golmok_*.zip" 2>/dev/null | head -1 | tr -d '\r'); ZL=$(zipin "$ZM"); is "$(echo "$ZL" | grep -q points && ! echo "$ZL" | grep -qiE 'income|수입' && echo 1 || echo 0)" "보내는 파일에 길은 있고 번 돈은 없음" "$ZM: $ZL"
tap '#outVid' 3; shot 13e-vid; is "$([ "$(U text '#vidN')" = 1 ] && [ "$(U eval "(e=>e&&e.naturalWidth>0?1:0)(document.querySelector('.vLs .clip img'))")" = 1 ] && echo 1 || echo 0)" "가져온 영상이 장면 그림과 함께 보임" "$(U text '#vidBox')"
tap '.vLs .cvw' 5; shot 13f-play; V=$(U eval "(v=>v?v.videoWidth+' '+v.currentTime.toFixed(1)+' '+v.readyState:'없음')(document.querySelector('.clipV video'))" | tr -d '"'); is "$(echo "$V" | awk '{print ($1==640 && $2>0.5)?1:0}')" "영상을 누르면 그 자리에서 나옴 ($V)"
tap '.vLs [data-c=save]' 4; M=$(adb shell "content query --uri content://media/external/video/media --projection _display_name:relative_path:is_pending:_size" 2>/dev/null | grep "$CN" | tr -d '\r'); shot 13g-saved
is "$(echo "$M" | grep -q "relative_path=Movies/라이더월렛/, is_pending=0, _size=$CB" && [ "$(U text '.vLs [data-c=save]')" = 저장됨 ] && echo 1 || echo 0)" "영상 저장 = 갤러리(라이더월렛)에 그대로 들어감" "$M / $CB / $(U text '.vLs [data-c=save]')"
tap '.vLs [data-c=share]' 4; shot 13h-share; is "$(chooser)" "영상 보내기 = 보낼 앱 고르는 창"; adb shell input keyevent KEYCODE_BACK; sleep 2
[ "$(U eval "document.querySelector('.clipV')?1:0")" = 1 ] || tap '.vLs .cvw' 3; tap '.clipV [data-c=del]' 2; tap '#askYes' 3; is "$(adb shell "ls $CP/$CN" >/dev/null 2>&1; [ $? != 0 ] && adb shell "content query --uri content://media/external/video/media --projection _display_name" | grep -q "$CN" && echo 1 || echo 0)" "지우기 = 앱 안의 영상만 지워지고 갤러리 것은 남음"
tap '#outFile' 2; tap '#exMake' 6; shot 13i-saved; ZM=$(adb shell "ls -t $DL/golmok_*.zip" 2>/dev/null | head -1 | tr -d '\r'); ZL=$(zipin "$ZM"); is "$([ "$(has "$(U text '#exMsg')" 저장했어요)" = 1 ] && echo "$ZL" | grep -q points && echo 1 || echo 0)" "자료를 폰에 저장함" "$(U text '#exMsg') $ZM: $ZL"; echo "(저장한 파일: $ZM: $ZL)" >> "$LOG"
adb shell am force-stop $PKG; sleep 1; bash test/emulator/blur_sim.sh "$OUT" put; start; sleep 12 # 앱을 켜면 얼굴·번호판 가린 사본을 뒤에서 만든다

# 옛 앱 기록 불러오기: 버튼을 누르면 사진 창이 아니라 휴대폰 '파일' 창(다운로드)이 열려야 한다 (v37 실폰 버그)
start --ez zipPickTest true; sleep 6
XY=$(adb logcat -d -s RWTEST:I 2>/dev/null | grep -o "ZIPBTN [0-9]* [0-9]*" | tail -1 | cut -d' ' -f2,3)
if [ -n "$XY" ]; then
  adb shell input tap $XY; sleep 5; shot 17-zip-picker
  is "$(adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | grep -qi "documentsui" && echo 1 || echo 0)" "옛 기록 불러오기 = 파일 창이 열림"
  adb shell input keyevent KEYCODE_BACK; sleep 2
else bad "불러오기 버튼 위치를 못 찾음"; fi
bash test/emulator/blur_sim.sh "$OUT" check # 얼굴·번호판을 가린 사본 (찾기가 안 되면 가린 척하지 않고 실패로 남는다)

# 떠 있는 창 스위치(v51): 폰의 '다른 앱 위에 표시' 허용이 꺼져 있으면 앱 스위치도 저절로 꺼져야 한다
adb root >/dev/null 2>&1; sleep 2
UID_=$(adb shell stat -c %u /data/data/$PKG 2>/dev/null | tr -d '\r')
printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"on\" value=\"true\" />\n</map>\n" > "$OUT/.ov.xml"
adb shell am force-stop $PKG; sleep 1
# 흔들림 원본(v54): 방금 기록한 파일이 새 모양이고 1초에 80줄 넘게 빠짐없이 적혔는지
RAWF=$(adb shell "ls -S /sdcard/Android/data/$PKG/files/raw/sensor_raw_*.csv /data/media/0/Android/data/$PKG/files/raw/sensor_raw_*.csv 2>/dev/null" | head -1 | tr -d '\r')
if [ -n "$RAWF" ]; then
  adb exec-out cat "$RAWF" > "$OUT/.raw.csv"
  RAWR=$(python3 -c "
import sys; sys.path.insert(0, 'tools'); import orient
r = orient.read_raw(sys.argv[1]); p0, p1 = int(sys.argv[2]), int(sys.argv[3])   # 일시정지 때는 일부러 안 적는다: 그 틈만 빼고 센다
gaps = [(b[0] - a[0], a[0], b[0]) for a, b in zip(r, r[1:])]
rest = [g for g, a, b in gaps if g > 2000 and a >= p0 - 1000 and b <= p1 + 8000]
s = (r[-1][0] - r[0][0] - sum(rest)) / 1000 if r else 0; g = max((g for g, a, b in gaps if g not in rest), default=0)
print(open(sys.argv[1]).read(6) == '# raw2' and s > 5 and len(r) / s > 80 and len(rest) == 1, '%d줄 %.0f초 1초 %.0f줄, 가장 긴 틈 %dms, 일시정지로 쉰 틈 %s초' % (len(r), s, len(r) / s if s else 0, g, [round(x / 1000) for x in rest]))" "$OUT/.raw.csv" "${P0:-0}" "${P1:-0}" 2>&1 | tail -1)
  case "$RAWR" in True*) ok "흔들림 원본이 촘촘히 적힘 (${RAWR#True })";; *) bad "흔들림 원본 (${RAWR#False })";; esac; rm -f "$OUT/.raw.csv"
else bad "흔들림 원본 파일이 없음"; fi
adb push "$OUT/.ov.xml" /data/data/$PKG/shared_prefs/overlay.xml >/dev/null 2>&1
adb shell chown $UID_:$UID_ /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null
adb shell appops set $PKG SYSTEM_ALERT_WINDOW deny 2>/dev/null
start; sleep 6
if adb shell cat /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null | grep -q 'name="on" value="false"'; then ok "떠 있는 창: 폰 허용이 꺼지면 앱 스위치도 꺼짐"; else bad "떠 있는 창: 폰 허용이 꺼져도 앱 스위치가 켜진 채"; fi

[ "${EMU_ONLY:-}" = "nowidget" ] || PKG=$PKG bash test/emulator/widget_sim.sh "$OUT"
adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/crash.txt"
[ -s "$OUT/crash.txt" ] && bad "앱 오류 로그 있음" || ok "앱 오류 없음"
