#!/usr/bin/env bash
# 앱 안 음성 인식 확인 (설치된 앱의 부품·모델로). 사용: voice_sim.sh <결과 폴더> <앱 이름>. 줄마다 PASS/FAIL 을 찍는다.
OUT="$1"; PKG="$2"; T=$(mktemp -d); SDK=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
JAR=$(ls -d "$SDK"/platforms/android-*/android.jar | sort -V | tail -1); D8=$(ls "$SDK"/build-tools/*/d8 | sort -V | tail -1)
tar xzf android.tar.gz -C "$T"; mkdir "$T/c"
javac -nowarn -encoding UTF-8 --release 17 -cp "$JAR" -d "$T/c" "$T/android/app/src/main/java/kr/golmok/rider/VoiceEngine.java" test/emulator/AsrCheck.java || { echo "FAIL 음성 확인 도구를 못 만듦"; exit 1; }
"$D8" --lib "$JAR" --classpath "$T/c" --min-api 26 --output "$T/check.jar" "$T"/c/kr/golmok/rider/AsrCheck*.class || { echo "FAIL 음성 확인 도구를 못 만듦(d8)"; exit 1; }
P=$(adb shell pm path "$PKG" | tr -d '\r' | sed -n 's/^package://p' | head -1)
adb pull "$P" "$T/app.apk" >/dev/null && unzip -qo "$T/app.apk" 'lib/x86_64/libvasr.so' -d "$T"
R=/data/local/tmp/asr; adb shell "rm -rf $R; mkdir -p $R/wav"
adb push "$T/check.jar" "$T/lib/x86_64/libvasr.so" $R/ >/dev/null; adb push test/voice/*.wav $R/wav/ >/dev/null
adb shell "CLASSPATH=$P:$R/check.jar app_process / kr.golmok.rider.AsrCheck $P $R/libvasr.so $R/wav" 2>&1 | tr -d '\r' > "$OUT/voice.txt"
grep '^#' "$OUT/voice.txt"
if node test/voice/check.js "$OUT/voice.txt" > "$OUT/voice-check.txt"; then echo "PASS 앱 안 음성 인식이 말 6개를 맞게 읽음"; else echo "FAIL 앱 안 음성 인식"; tail -5 "$OUT/voice.txt"; fi
cat "$OUT/voice-check.txt"
adb shell "rm -rf $R"; rm -rf "$T"
