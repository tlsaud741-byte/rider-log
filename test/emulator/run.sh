#!/usr/bin/env bash
# 주의: 웹뷰 안의 글자는 uiautomator가 못 읽어서, 화면 확인은 shots 사진을 눈으로 본다 (검사 줄은 설치와 앱 오류만)
# 가상 안드로이드 폰에서 앱을 설치하고 화면을 찍는다. 사용: run.sh <apk 경로> <결과 폴더>
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
PKG=kr.golmok.rider
LOG="$OUT/checks.txt"; : > "$LOG"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
dump(){ :; }
has(){ grep -q "$2" "$OUT/$1.xml" 2>/dev/null; }
# 글자로 요소를 찾아 가운데를 누른다. 못 찾으면 비율 좌표(x y 0~1)로 누른다
tap(){ local text="$1" fx="$2" fy="$3"
  local c=""
  if [ -z "$c" ]; then
    local sz; sz=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1); local w=${sz%x*} h=${sz#*x}
    c="$(python3 -c "print(int($w*$fx), int($h*$fy))")"; echo "(좌표로 누름: $text $c)" >> "$LOG"
  fi
  adb shell input tap $c; sleep 4; }

adb wait-for-device
adb shell settings put global hide_error_dialogs 1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
adb shell settings put global window_animation_scale 0; adb shell settings put global transition_animation_scale 0; adb shell settings put global animator_duration_scale 0
adb install -r "$APK" >/dev/null 2>&1 && ok "APK 설치" || { bad "APK 설치"; exit 1; }
# 진단: 가상 폰이 기록 중 꺼지는 원인 찾기용 — 폰 로그 전체와 이 컴퓨터의 메모리·에뮬레이터 상태를 계속 남긴다
adb logcat -c 2>/dev/null; adb logcat -v time -b main,system,crash > "$OUT/.logcat-all.txt" 2>&1 &
LCAT=$!
( while :; do echo "$(date +%T) $(free -m | awk 'NR==2{print "mem used="$3" free="$4" avail="$7}') emu=$(pgrep -f qemu-system >/dev/null && echo up || echo DOWN) adb=$(timeout 5 adb get-state 2>&1 | head -1)"; sleep 5; done ) > "$OUT/host-mon.txt" 2>&1 &
HMON=$!
diag_end(){ kill $LCAT $HMON 2>/dev/null; tail -4000 "$OUT/.logcat-all.txt" > "$OUT/logcat-tail.txt" 2>/dev/null; rm -f "$OUT/.logcat-all.txt"; timeout 10 sudo -n dmesg -T 2>/dev/null | tail -80 > "$OUT/dmesg.txt"; ls -la /tmp/android-runner 2>/dev/null > "$OUT/emu-crash-dir.txt"; }
trap diag_end EXIT
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
adb emu geo fix 126.9019 37.5663 2>/dev/null
# 배터리 예외를 미리 켜 둔다 (처음 켤 때 묻는 창이 화면 누르기를 막지 않게, 운행 화면 배치도 늘 같게)
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null 2>&1
# 블랙박스 칩별 자동 연결만 빨리 볼 때 (수동 실행에서 only=bb)
if [ "${EMU_ONLY:-}" = "bb" ]; then bash test/emulator/bb_sim.sh "$OUT"; exit 0; fi
# 런처 아이콘 확인: 홈 화면 + 앱 서랍 사진, 앱 이름은 aapt/패키지 정보로 글자 확인
adb shell input keyevent KEYCODE_HOME; sleep 3; shot 00a-launcher
adb shell input swipe 540 2000 540 600 300; sleep 3; shot 00b-drawer
adb shell dumpsys package $PKG | grep -iE "labelRes|nonLocalizedLabel" >> "$LOG" 2>&1
adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER $PKG >> "$LOG" 2>&1
adb shell input keyevent KEYCODE_HOME; sleep 2
# 블랙박스 영상 모자이크: 앱이 자기 폴더를 만든 뒤 얼굴·번호판이 든 시험 영상을 넣고, 앱을 다시 켜면 저절로 모자이크
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 15
bash test/emulator/blur_sim.sh "$OUT" put
adb shell am force-stop $PKG; sleep 2
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 25
# 첫 실행 시작 화면(0~3쪽): 처음 켜면 뜬다. 권한은 위에서 미리 허용해 둬서 '허용됨'으로 보인다. 웹뷰라 좌표(비율)로 누른다
shot 00-onb-1-intro
tap "다음" 0.5 0.953; shot 00-onb-2-consent
adb shell input swipe 540 1900 540 600 400; sleep 1; shot 00-onb-2b-consent-bottom
adb shell input tap 128 1410; sleep 1; adb shell input tap 128 1704; sleep 1; shot 00-onb-2c-checked
tap "다음" 0.5 0.8725; shot 00-onb-3-perms
tap "다음" 0.5 0.953; shot 00-onb-4-ready
tap "시작하기" 0.5 0.953
shot 01-home; dump 01-home
# 새 화면(기본): 아래 탭 = 홈 0.10 · 정산 0.30 · 운행(가운데) 0.5 · 지도 0.70 · 전체 0.89
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 01-home2
tap "정산" 0.30 0.93

# 정산 보기(일·주·월·년): 천천히 끌어 올린 뒤 위쪽 버튼 줄을 눌러 본다 (좌표는 411dp 폭 기준 계산값)
shot 01a-top; adb shell input swipe 540 1700 540 1225 1500; sleep 2; shot 01b-stl-month
adb shell input tap 423 630; sleep 2; shot 01c-stl-week
adb shell input tap 192 630; sleep 2; shot 01d-stl-day
adb shell input tap 887 630; sleep 2; shot 01e-stl-year
adb shell input tap 657 630; sleep 2
adb shell input swipe 540 1700 540 700 1500; sleep 2; shot 01f-stl-cal
adb shell input swipe 540 1500 540 2200 550; adb shell input swipe 540 1500 540 2200 550; adb shell input swipe 540 1500 540 2200 550; sleep 1
adb shell input tap 870 2050; sleep 2; shot 01i-sheet
adb shell input tap 540 320; sleep 1

bash test/emulator/blur_sim.sh "$OUT" check
tap "전체" 0.89 0.93; shot 02-all
tap "자료 줄" 0.5 0.345; shot 02-data
# 블랙박스 카드 아래 🎞 영상 모자이크 카드를 찾아 찍는다
for i in 1 2 3; do adb shell input swipe 540 1700 540 800 900; sleep 2; shot 02c-clip-$i; done
# 내 기기 번호 카드(위치정보 동의 관리 바로 아래)까지 더 내려 찍는다
adb shell input tap 894 1364; sleep 1; shot 02d-dev-0
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do adb shell input swipe 540 1700 540 800 900; sleep 1; shot 02d-dev-$i; done
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do adb shell input swipe 540 600 540 2000 300; done
adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; sleep 1

# 내 위치 점: 기록 안 하는 상태로 지도 탭을 열고, 버튼(전체 보기 옆)도 눌러 본다
tap "지도" 0.70 0.93; sleep 5; shot 02m-map-norec
adb shell input tap 700 330; sleep 3; shot 02n-map-me-btn
tap "운행" 0.5 0.915; shot 03-rec; dump 03-rec
adb shell input tap 540 2195; sleep 3; shot 03-rec-b
tap "REC" 0.5 0.565; sleep 8; shot 04-rec-on; dump 04-rec-on
# 영구 검사: REC 를 누르면 기록이 정말 시작돼야 한다 (기록 서비스가 떠 있고, 앱 화면에 '초기화 전 접근'·'시작 실패' 오류가 없어야 함)
if adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "RecService"; then ok "REC 누르면 기록 서비스가 뜸"; else bad "REC 눌러도 기록 서비스가 안 뜸 (시작 실패?)"; fi
if adb logcat -d 2>/dev/null | grep -iE "before initialization|시작 실패|is not defined" | grep -qiE "chromium|console"; then bad "앱 화면 코드 오류(초기화 전 접근 등)"; else ok "앱 화면 코드 오류 없음"; fi
adb shell input swipe 540 1500 540 500 550; sleep 2; shot 04b-rec-scrolled
tap "일시정지" 0.5 0.535; sleep 2; shot 05-paused; dump 05-paused
tap "다시 시작" 0.5 0.535; sleep 2; shot 06-resumed; dump 06-resumed

# 기록 중 다른 탭: 위에 '운행 중' 막대가 떠야 한다
tap "지도" 0.70 0.93; sleep 4; shot 07-map; dump 07-map
tap "홈" 0.10 0.93; sleep 3; shot 07b-home-rec
# 입구 노트: 기록 중인 채로 배달(헤맴) → 떠남 → 5분 뒤 같은 곳에 다시 오면 안내가 떠야 한다
tap "운행" 0.5 0.93
python3 test/emulator/door_sim.py lost; shot 08a-after-lost
python3 test/emulator/door_sim.py away 330; shot 08b-waiting
python3 test/emulator/door_sim.py back; sleep 4; shot 08c-door-hint
adb shell input swipe 540 1500 540 2200 550; sleep 1; shot 08d-door-hint-top
tap "전체" 0.89 0.93; tap "자료 줄" 0.5 0.345; adb shell input swipe 540 1700 540 900 900; sleep 2; shot 08e-door-card
tap "지도" 0.70 0.93; sleep 5; shot 08f-door-map

# 예전 화면으로 바꾸기: 전체 탭의 '화면 모양' 고르기 → 아래 화살표 두 번·확인 키
# (기록 중인 채로 한다. 가상 폰에서는 기록 끝내기를 누르면 가상 폰 전체가 멈춰서 — 리포트를 꺼도 똑같음 — 운행 마침 리포트는 컴퓨터 브라우저에서 확인한다)
tap "전체" 0.89 0.93; adb shell input tap 540 1490; sleep 2; shot 10a-ui-select
adb shell input keyevent 20; adb shell input keyevent 20; adb shell input keyevent 66; sleep 3; shot 10b-old-ui
tap "자료" 0.89 0.93; shot 10c-old-data
# 블랙박스 연결 테스트(블랙박스 없는 가상 폰): 자료 탭을 천천히 내려 카드 위치를 찍는다
tap "전체" 0.89 0.93; tap "자료 줄" 0.5 0.345
for i in 1 2; do adb shell input swipe 540 1700 540 800 900; sleep 2; done; shot 12-bb-card
# 첫 연결 시도: 블랙박스가 없는 가상 폰에서 '블랙박스 연결 테스트'를 눌러 실패 안내가 깔끔히 뜨는지 본다
adb shell input tap 540 1468; sleep 5; shot 12-bb-tap1
sleep 25; shot 12-bb-tap2
sleep 40; shot 12-bb-tap3
adb shell input swipe 540 1700 540 1000 600; sleep 2; shot 12-bb-tap4
# 블랙박스 카드 바로 아래 🎞 영상 모자이크 카드
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 12-clip-card
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 12-clip-card2
# 블랙박스 칩별 자동 연결만 빨리 볼 때 (수동 실행에서 only=bb)
if [ "${EMU_ONLY:-}" = "bb" ]; then bash test/emulator/bb_sim.sh "$OUT"; exit 0; fi
# 런처 아이콘 확인: 홈 화면 + 앱 서랍 사진, 앱 이름은 aapt/패키지 정보로 글자 확인
adb shell input keyevent KEYCODE_HOME; sleep 3; shot 00a-launcher
adb shell input swipe 540 2000 540 600 300; sleep 3; shot 00b-drawer
adb shell dumpsys package $PKG | grep -iE "labelRes|nonLocalizedLabel" >> "$LOG" 2>&1
adb shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER $PKG >> "$LOG" 2>&1
adb shell input keyevent KEYCODE_HOME; sleep 2
# 블랙박스 영상 모자이크: 앱이 자기 폴더를 만든 뒤 얼굴·번호판이 든 시험 영상을 넣고, 앱을 다시 켜면 저절로 모자이크
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 15
bash test/emulator/blur_sim.sh "$OUT" put
adb shell am force-stop $PKG; sleep 2
adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 25
# 첫 실행 시작 화면(0~3쪽): 처음 켜면 뜬다. 권한은 위에서 미리 허용해 둬서 '허용됨'으로 보인다. 웹뷰라 좌표(비율)로 누른다
shot 00-onb-1-intro
tap "다음" 0.5 0.953; shot 00-onb-2-consent
adb shell input swipe 540 1900 540 600 400; sleep 1; shot 00-onb-2b-consent-bottom
adb shell input tap 128 1410; sleep 1; adb shell input tap 128 1704; sleep 1; shot 00-onb-2c-checked
tap "다음" 0.5 0.8725; shot 00-onb-3-perms
tap "다음" 0.5 0.953; shot 00-onb-4-ready
tap "시작하기" 0.5 0.953
shot 01-home; dump 01-home
# 새 화면(기본): 아래 탭 = 홈 0.10 · 정산 0.30 · 운행(가운데) 0.5 · 지도 0.70 · 전체 0.89
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 01-home2
tap "정산" 0.30 0.93

# 정산 보기(일·주·월·년): 천천히 끌어 올린 뒤 위쪽 버튼 줄을 눌러 본다 (좌표는 411dp 폭 기준 계산값)
shot 01a-top; adb shell input swipe 540 1700 540 1225 1500; sleep 2; shot 01b-stl-month
adb shell input tap 423 630; sleep 2; shot 01c-stl-week
adb shell input tap 192 630; sleep 2; shot 01d-stl-day
adb shell input tap 887 630; sleep 2; shot 01e-stl-year
adb shell input tap 657 630; sleep 2
adb shell input swipe 540 1700 540 700 1500; sleep 2; shot 01f-stl-cal
adb shell input swipe 540 1500 540 2200 550; adb shell input swipe 540 1500 540 2200 550; adb shell input swipe 540 1500 540 2200 550; sleep 1
adb shell input tap 870 2050; sleep 2; shot 01i-sheet
adb shell input tap 540 320; sleep 1

bash test/emulator/blur_sim.sh "$OUT" check
tap "전체" 0.89 0.93; shot 02-all
tap "자료 줄" 0.5 0.345; shot 02-data
# 블랙박스 카드 아래 🎞 영상 모자이크 카드를 찾아 찍는다
for i in 1 2 3; do adb shell input swipe 540 1700 540 800 900; sleep 2; shot 02c-clip-$i; done
adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; adb shell input swipe 540 600 540 2000 300; sleep 1

# 내 위치 점: 기록 안 하는 상태로 지도 탭을 열고, 버튼(전체 보기 옆)도 눌러 본다
tap "지도" 0.70 0.93; sleep 5; shot 02m-map-norec
adb shell input tap 700 330; sleep 3; shot 02n-map-me-btn
tap "운행" 0.5 0.915; shot 03-rec; dump 03-rec
adb shell input tap 540 2195; sleep 3; shot 03-rec-b
tap "REC" 0.5 0.565; sleep 8; shot 04-rec-on; dump 04-rec-on
# 영구 검사: REC 를 누르면 기록이 정말 시작돼야 한다 (기록 서비스가 떠 있고, 앱 화면에 '초기화 전 접근'·'시작 실패' 오류가 없어야 함)
if adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "RecService"; then ok "REC 누르면 기록 서비스가 뜸"; else bad "REC 눌러도 기록 서비스가 안 뜸 (시작 실패?)"; fi
if adb logcat -d 2>/dev/null | grep -iE "before initialization|시작 실패|is not defined" | grep -qiE "chromium|console"; then bad "앱 화면 코드 오류(초기화 전 접근 등)"; else ok "앱 화면 코드 오류 없음"; fi
adb shell input swipe 540 1500 540 500 550; sleep 2; shot 04b-rec-scrolled
tap "일시정지" 0.5 0.535; sleep 2; shot 05-paused; dump 05-paused
tap "다시 시작" 0.5 0.535; sleep 2; shot 06-resumed; dump 06-resumed

# 기록 중 다른 탭: 위에 '운행 중' 막대가 떠야 한다
tap "지도" 0.70 0.93; sleep 4; shot 07-map; dump 07-map
tap "홈" 0.10 0.93; sleep 3; shot 07b-home-rec
# 입구 노트: 기록 중인 채로 배달(헤맴) → 떠남 → 5분 뒤 같은 곳에 다시 오면 안내가 떠야 한다
tap "운행" 0.5 0.93
python3 test/emulator/door_sim.py lost; shot 08a-after-lost
python3 test/emulator/door_sim.py away 330; shot 08b-waiting
python3 test/emulator/door_sim.py back; sleep 4; shot 08c-door-hint
adb shell input swipe 540 1500 540 2200 550; sleep 1; shot 08d-door-hint-top
tap "전체" 0.89 0.93; tap "자료 줄" 0.5 0.345; adb shell input swipe 540 1700 540 900 900; sleep 2; shot 08e-door-card
tap "지도" 0.70 0.93; sleep 5; shot 08f-door-map

# 예전 화면으로 바꾸기: 전체 탭의 '화면 모양' 고르기 → 아래 화살표 두 번·확인 키
# (기록 중인 채로 한다. 가상 폰에서는 기록 끝내기를 누르면 가상 폰 전체가 멈춰서 — 리포트를 꺼도 똑같음 — 운행 마침 리포트는 컴퓨터 브라우저에서 확인한다)
tap "전체" 0.89 0.93; adb shell input tap 540 1490; sleep 2; shot 10a-ui-select
adb shell input keyevent 20; adb shell input keyevent 20; adb shell input keyevent 66; sleep 3; shot 10b-old-ui
tap "자료" 0.89 0.93; shot 10c-old-data
# 블랙박스 연결 테스트(블랙박스 없는 가상 폰): 자료 탭을 천천히 내려 카드 위치를 찍는다
tap "전체" 0.89 0.93; tap "자료 줄" 0.5 0.345
for i in 1 2; do adb shell input swipe 540 1700 540 800 900; sleep 2; done; shot 12-bb-card
# 첫 연결 시도: 블랙박스가 없는 가상 폰에서 '블랙박스 연결 테스트'를 눌러 실패 안내가 깔끔히 뜨는지 본다
adb shell input tap 540 1468; sleep 5; shot 12-bb-tap1
sleep 25; shot 12-bb-tap2
sleep 40; shot 12-bb-tap3
adb shell input swipe 540 1700 540 1000 600; sleep 2; shot 12-bb-tap4
# 블랙박스 카드 바로 아래 🎞 영상 모자이크 카드
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 12-clip-card
adb shell input swipe 540 1700 540 900 900; sleep 2; shot 12-clip-card2
# 내 기기 번호 카드: 자료 탭을 위·아래로 훑으며 찍는다
adb shell input keyevent KEYCODE_BACK; sleep 1; adb shell input keyevent KEYCODE_BACK; sleep 2; shot 13-dev-start
tap "전체" 0.89 0.93; tap "자료 줄" 0.5 0.345; sleep 1
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do adb shell input swipe 540 1700 540 800 500; sleep 1; shot 13-dev-dn$i; done
# 블랙박스 칩별 자동 연결 (가짜 블랙박스 5가지, 맨 끝에 — 시험용 관리자 권한을 켜기 때문)
[ "${EMU_ONLY:-}" = "nobb" ] || bash test/emulator/bb_sim.sh "$OUT"
adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/crash.txt"
[ -s "$OUT/crash.txt" ] && bad "앱 오류 로그 있음" || ok "앱 오류 없음"
