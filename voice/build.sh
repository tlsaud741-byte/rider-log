#!/usr/bin/env bash
# 앱 안 음성 인식(TinyASR) 만들기: 정해 둔 커밋의 소스를 받아 폰용 부품(libvasr.so)을 만들고 한국어 모델을 앱에 넣는다.
# 사용: voice/build.sh <안드로이드 폴더> [arm64-v8a,x86_64]   (NDK 와 rustup 이 있어야 함)
# crates.io 의 0.1.0 은 옛 GPL 때 올라간 것이라 쓰지 않는다. Apache 2.0 으로 바뀐 커밋에서만 받는다.
set -euo pipefail
COMMIT=ded454fb883c967cbb970a866170ada4b7f85fc9
KO_SHA=e35c44fd5da9f41daed7a7a2f18ef5cf3c00946a828de698258a28dce367dc4b   # 푼 ko.tzf
VAD_SHA=f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31  # 푼 silero_vad.onnx
RUST=1.97.0
AND=$(cd "$1" && pwd); ABIS=${2:-arm64-v8a,x86_64}; HERE=$(cd "$(dirname "$0")" && pwd)
W=${VOICE_WORK:-$(mktemp -d)}; mkdir -p "$W"
if [ ! -d "$W/src/.git" ]; then git init -q "$W/src"; fi
git -C "$W/src" fetch -q --depth 1 https://github.com/dkaraush/tinyasr "$COMMIT"
git -C "$W/src" checkout -q --force FETCH_HEAD
[ "$(git -C "$W/src" rev-parse HEAD)" = "$COMMIT" ]
head -3 "$W/src/LICENSE" | grep -q "Apache License" || { echo "라이선스가 Apache 2.0 이 아니에요"; exit 1; }

A="$AND/app/src/main/assets/voice"; mkdir -p "$A"
gzip -dc "$W/src/models/ko.tzf.gz" > "$A/ko.tzf"; gzip -dc "$W/src/models/silero_vad.onnx.gz" > "$A/vad.onnx"
echo "$KO_SHA  $A/ko.tzf" | sha256sum -c -; echo "$VAD_SHA  $A/vad.onnx" | sha256sum -c -
cp "$W/src/LICENSE" "$A/LICENSE-tinyasr.txt"; cp "$HERE/NOTICE.txt" "$A/"

NDK=${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:-}}; [ -d "$NDK" ] || { echo "NDK 를 못 찾았어요"; exit 1; }
BIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
rustup toolchain install "$RUST" --profile minimal --no-self-update >/dev/null
tri(){ case $1 in arm64-v8a) echo aarch64-linux-android;; x86_64) echo x86_64-linux-android;; *) echo "$1 는 넣지 않아요 (폰의 음성 인식을 씀)" >&2; return 1;; esac; }
for abi in ${ABIS//,/ }; do rustup target add --toolchain "$RUST" "$(tri $abi)" >/dev/null 2>&1; done
one(){ # 폰 종류마다 따로, 동시에
  local abi=$1 t L; t=$(tri "$abi"); L="$AND/app/src/main/jniLibs/$abi"; mkdir -p "$L"
  (cd "$W/src" && cargo "+$RUST" rustc -q --release --offline --lib --features c-api --crate-type staticlib --target $t --target-dir "$W/target-$abi")
  # 16KB: 안드로이드 15 부터 큰 메모리 쪽을 쓰는 폰에서도 열리게
  "$BIN/${t}26-clang" -O2 -fPIC -shared -Wall -Werror -I"$W/src/include" "$HERE/vasr_jni.c" "$W/target-$abi/$t/release/libtinyasr.a" \
    -Wl,--gc-sections -Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -Wl,-z,defs -ldl -lm -s -o "$L/libvasr.so"
  echo "$abi 에서 밖으로 보이는 이름: $("$BIN/llvm-nm" -D --defined-only "$L/libvasr.so" | awk '{print $3}' | sort | tr '\n' ' ')"
}
P=(); for abi in ${ABIS//,/ }; do one $abi & P+=($!); done
for p in "${P[@]}"; do wait $p; done
ls -la "$A" "$AND"/app/src/main/jniLibs/*
