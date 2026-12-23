#!/usr/bin/env bash
# 디자인 v3 화면 확인 (가상 안드로이드 폰). 사용: run.sh <apk 경로> <결과 폴더>
# 주의: 웹뷰 안의 글자는 uiautomator가 못 읽어서, 화면 확인은 shots 사진을 눈으로 본다. 검사 줄(PASS/FAIL)은 설치·기록 시작·뒤로가기·앱 오류만.
# 옛 시험(블랙박스·모자이크·입구 노트 등 옛 화면 좌표)은 run-legacy.sh 에 그대로 있다.
set -u
APK="$1"; OUT="$2"; mkdir -p "$OUT"
PKG=kr.roadpixel.riderwallet
LOG="$OUT/checks.txt"; : > "$LOG"
ok(){ echo "PASS $1" | tee -a "$LOG"; }
bad(){ echo "FAIL $1" | tee -a "$LOG"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
SZ=$(true)
size(){ adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1; }
# 비율 좌표(0~1)로 누른다
tapf(){ local sz w h; sz=$(size); w=${sz%x*}; h=${sz#*x}; local c; c="$(python3 -c "print(int($w*$1), int($h*$2))")"; echo "(누름: $3 $c)" >> "$LOG"; adb shell input tap $c; sleep "${4:-2}"; }
focus_ok(){ adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus" | grep -q "$PKG"; }

adb wait-for-device
adb shell settings put global hide_error_dialogs 1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1
adb shell settings put global window_animation_scale 0; adb shell settings put global transition_animation_scale 0; adb shell settings put global animator_duration_scale 0
adb install -r "$APK" >/dev/null 2>&1 && ok "APK 설치" || { bad "APK 설치"; exit 1; }
adb logcat -c 2>/dev/null; adb logcat -v time -b main,system,crash > "$OUT/.logcat-all.txt" 2>&1 &
LCAT=$!
diag_end(){ kill $LCAT 2>/dev/null; tail -4000 "$OUT/.logcat-all.txt" > "$OUT/logcat-tail.txt" 2>/dev/null; rm -f "$OUT/.logcat-all.txt"; }
trap diag_end EXIT
for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
adb emu geo fix 126.9019 37.5663 2>/dev/null
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null 2>&1

# 런처 아이콘·앱 이름
adb shell input keyevent KEYCODE_HOME; sleep 3; shot 00a-launcher
adb shell input swipe 540 2000 540 600 300; sleep 3; shot 00b-drawer
adb shell input keyevent KEYCODE_HOME; sleep 2

# 첫 실행: 로고(1초 안쪽) → 시작 안내 4쪽
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 0.5; shot 00-splash
sleep 14; shot 01-onb-1-intro
tapf 0.5 0.92 "다음(1쪽)"; shot 01-onb-2-consent
# 필수 동의 체크 (줄 어디를 눌러도 체크됨): 사진을 보고 좌표를 맞춘다
tapf 0.09 0.655 "필수 동의 체크" 5; shot 01-onb-2c-checked
tapf 0.5 0.92 "다음(2쪽)"; shot 01-onb-3-perms
tapf 0.5 0.92 "다음(3쪽)"; shot 01-onb-4-ready
tapf 0.5 0.92 "시작하기" 3; shot 02-tour-1
# 둘러보기: 뒤로가기 키로 끝낼 수 있어야 한다 (뒤로가기 시험 1)
adb shell input keyevent KEYCODE_BACK; sleep 2; shot 02-tour-closed
if focus_ok; then ok "둘러보기 중 뒤로가기는 앱을 내리지 않고 둘러보기만 닫음"; else bad "둘러보기 중 뒤로가기에 앱이 내려감"; fi
shot 03-home

# 아래 탭: 홈 0.10 · 정산 0.30 · 운행 0.50 · 지도 0.70 · 전체 0.90
tapf 0.30 0.925 "정산" 3; shot 04-inc-top
# 음성 입력(v45): '수입 넣기' 단추를 꾹 누르면(1.3초) 말로 입력 창이 열리는지. 가상 폰엔 마이크 입력이 없어 '못 들었어요'류 안내가 떠도 정상
SZ2=$(size); W2=${SZ2%x*}; H2=${SZ2#*x}; FX=$(python3 -c "print(int($W2*0.82))"); FY=$(python3 -c "print(int($H2*0.145))")
adb shell input swipe $FX $FY $FX $FY 1300; sleep 3; shot 04a-voice-sheet
adb shell input keyevent KEYCODE_BACK; sleep 2; shot 04a2-voice-closed
# 한 번 누르면 직접 입력 창
tapf 0.82 0.145 "수입 넣기(짧게)" 2; shot 04a3-add-sheet
adb shell input keyevent KEYCODE_BACK; sleep 2
adb shell input swipe 540 1700 540 700 600; sleep 1; shot 04b-inc-scrolled
tapf 0.70 0.925 "지도" 5; shot 05-map
tapf 0.90 0.925 "전체" 2; tapf 0.90 0.925 "전체(한 번 더, 지도 안내 때문에 첫 누름이 씹힐 때)" 2; shot 06-all
tapf 0.5 0.47 "설정 줄" 2; shot 06b-settings
adb shell input keyevent KEYCODE_BACK; sleep 2; shot 06c-back-to-all
adb shell input keyevent KEYCODE_BACK; sleep 2; shot 06d-back-to-home
if focus_ok; then ok "안쪽 화면에서 뒤로가기 두 번 = 앱이 내려가지 않고 홈으로"; else bad "뒤로가기로 앱이 내려감"; fi

# 옛 앱 기록 불러오기: 버튼을 누르면 사진 창이 아니라 휴대폰 '파일' 창(다운로드)이 열려야 한다 (v37 실폰 버그)
adb shell am start -n $PKG/kr.golmok.rider.MainActivity --ez zipPickTest true >/dev/null; sleep 5
XY=$(adb logcat -d -s RWTEST:I 2>/dev/null | grep -o "ZIPBTN [0-9]* [0-9]*" | tail -1 | cut -d' ' -f2,3)
shot 06e-data-import
if [ -n "$XY" ]; then
  adb shell input tap $XY; echo "(불러오기 누름: $XY)" >> "$LOG"; sleep 5; shot 06f-zip-picker
  if adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | grep -qi "documentsui"; then ok "옛 기록 불러오기 = 파일 창이 열림"; else bad "옛 기록 불러오기를 눌러도 파일 창이 안 열림"; fi
  adb shell input keyevent KEYCODE_BACK; sleep 2
else bad "불러오기 버튼 위치를 못 찾음"; fi
adb shell input keyevent KEYCODE_BACK; sleep 2
tapf 0.10 0.925 "홈" 2

# 기록 시작 (모든 출시 전 필수): 운행 탭에서 REC 를 눌러 기록이 시작돼야 한다
tapf 0.5 0.925 "운행 탭" 3; shot 07-rec
REC=$(python3 test/emulator/find_rec.py "$OUT/07-rec.png")
if [ -n "$REC" ]; then adb shell input tap $REC; echo "(REC 누름: $REC)" >> "$LOG"; else tapf 0.5 0.40 "REC(추정)" 1; REC="540 960"; fi # 점 공(v23) 가운데는 화면 높이의 약 0.40
sleep 8; shot 08-rec-on
if adb shell dumpsys activity services $PKG 2>/dev/null | grep -q "RecService"; then ok "REC 누르면 기록 서비스가 뜸"; else bad "REC 눌러도 기록 서비스가 안 뜸 (시작 실패?)"; fi
if adb logcat -d 2>/dev/null | grep -iE "before initialization|시작 실패|is not defined" | grep -qiE "chromium|console"; then bad "앱 화면 코드 오류(초기화 전 접근 등)"; else ok "앱 화면 코드 오류 없음"; fi
# 블랙박스 칩별 연결만 볼 때 (수동 실행 only=bb). 기록 중에는 블랙박스에 안 붙으니 깨끗한 앱으로 다시 시작
if [ "${EMU_ONLY:-}" = "bb" ] || [ "${EMU_ONLY:-}" = "bbfirst" ] || [ "${EMU_ONLY:-}" = "bbauto" ]; then
  adb shell am force-stop $PKG; adb shell pm clear $PKG >/dev/null 2>&1
  # 시작 안내를 끝내 둔다 (안내가 화면을 덮으면 결과를 사진으로 볼 수 없음)
  for p in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS ACTIVITY_RECOGNITION RECORD_AUDIO; do adb shell pm grant $PKG android.permission.$p 2>/dev/null; done
  adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 30
  tapf 0.5 0.92 "다음(1쪽)" 4; shot 19-bb-onb2; tapf 0.09 0.655 "필수 동의 체크" 5; tapf 0.5 0.92 "다음(2쪽)"; tapf 0.5 0.92 "다음(3쪽)"; tapf 0.5 0.92 "시작하기" 3
  adb shell input keyevent KEYCODE_BACK; sleep 2; shot 19-bb-home
  bash test/emulator/bb_sim.sh "$OUT"; exit 0
fi
tapf 0.10 0.925 "홈(기록 중)" 3; shot 09-home-rec
tapf 0.70 0.925 "지도(기록 중)" 5; shot 10-map-rec
# 운행 끝내기(v62): REC 를 길게 눌러 끝내고, '운행 마침' 창 → 기록 이미지까지 본다
tapf 0.5 0.925 "운행 탭" 3
if [ -n "$REC" ]; then
  adb shell input swipe $REC $REC 1500; sleep 6; shot 10b-ride-end
  sleep 8; shot 10c-ride-end-later
  tapf 0.72 0.895 "기록 이미지" 1; shot 10d-brag-first
  sleep 12; shot 10e-brag-done
  adb shell input keyevent KEYCODE_BACK; sleep 2
fi
tapf 0.90 0.925 "전체" 2
tapf 0.5 0.645 "앱 정보 줄" 2; shot 11-app-info
tapf 0.5 0.69 "(여유)" 1; shot 11b-more
adb shell input keyevent KEYCODE_BACK; sleep 2
tapf 0.10 0.925 "홈" 2
# 홈에서 뒤로가기 = 앱이 내려간다
adb shell input keyevent KEYCODE_BACK; sleep 2
if focus_ok; then bad "홈에서 뒤로가기를 눌러도 앱이 안 내려감"; else ok "홈에서 뒤로가기 = 앱이 내려감"; fi

# 떠 있는 창 스위치(v51): 폰의 '다른 앱 위에 표시' 허용이 꺼져 있으면 앱 스위치도 저절로 꺼져야 한다
adb root >/dev/null 2>&1; sleep 2
UID_=$(adb shell stat -c %u /data/data/$PKG 2>/dev/null | tr -d '\r')
printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"on\" value=\"true\" />\n</map>\n" > "$OUT/.ov.xml"
adb shell am force-stop $PKG; sleep 1
# 흔들림 원본(v54): 방금 기록한 파일이 새 모양이고 1초에 80줄 넘게 빠짐없이 적혔는지
RAWF=$(adb shell "ls -t /sdcard/Android/data/$PKG/files/raw/sensor_raw_*.csv /data/media/0/Android/data/$PKG/files/raw/sensor_raw_*.csv 2>/dev/null" | head -1 | tr -d '\r')
if [ -n "$RAWF" ]; then
  adb exec-out cat "$RAWF" > "$OUT/.raw.csv"
  RAWR=$(python3 -c "
import sys; sys.path.insert(0, 'tools'); import orient
r = orient.read_raw(sys.argv[1]); s = (r[-1][0] - r[0][0]) / 1000 if r else 0; g = max((b[0] - a[0] for a, b in zip(r, r[1:])), default=0)
print(open(sys.argv[1]).read(6) == '# raw2' and s > 5 and len(r) / s > 80, '%d줄 %.0f초 1초 %.0f줄, 가장 긴 틈 %dms' % (len(r), s, len(r) / s if s else 0, g))" "$OUT/.raw.csv" 2>&1 | tail -1)
  case "$RAWR" in True*) ok "흔들림 원본이 촘촘히 적힘 (${RAWR#True })";; *) bad "흔들림 원본 (${RAWR#False })";; esac; rm -f "$OUT/.raw.csv"
else bad "흔들림 원본 파일이 없음"; fi
adb push "$OUT/.ov.xml" /data/data/$PKG/shared_prefs/overlay.xml >/dev/null 2>&1
adb shell chown $UID_:$UID_ /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null
adb shell appops set $PKG SYSTEM_ALERT_WINDOW deny 2>/dev/null
adb shell am start -n $PKG/kr.golmok.rider.MainActivity >/dev/null; sleep 6
if adb shell cat /data/data/$PKG/shared_prefs/overlay.xml 2>/dev/null | grep -q 'name="on" value="false"'; then ok "떠 있는 창: 폰 허용이 꺼지면 앱 스위치도 꺼짐"; else bad "떠 있는 창: 폰 허용이 꺼져도 앱 스위치가 켜진 채"; fi

[ "${EMU_ONLY:-}" = "nowidget" ] || PKG=$PKG bash test/emulator/widget_sim.sh "$OUT"
adb logcat -d -s AndroidRuntime:E 2>/dev/null | head -30 > "$OUT/crash.txt"
[ -s "$OUT/crash.txt" ] && bad "앱 오류 로그 있음" || ok "앱 오류 없음"
