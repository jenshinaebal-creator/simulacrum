#!/usr/bin/env bash
# Build the Android app and drop the debug APK at ./apk.apk
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ANDROID="$ROOT/android"
OUT="$ROOT/apk.apk"

# Gradle 8.9 runs on JDK 17-22. The system JDK here is newer than that, so look
# for a compatible one. Override with JAVA_HOME=/path/to/jdk ./compile.sh
java_major() {
  "$1/bin/java" -version 2>&1 | sed -n 's/.*version "\([0-9][0-9]*\).*/\1/p' | head -n 1
}

JDK=""
for candidate in \
  "${JAVA_HOME:-}" \
  /tmp/opencode/android-tools/jdk-21* \
  /tmp/opencode/android-tools/jdk-17* \
  "$HOME/.jdks"/* \
  /usr/lib/jvm/*21* \
  /usr/lib/jvm/*17* \
  /usr/lib/jvm/*; do
  [ -n "$candidate" ] || continue
  [ -x "$candidate/bin/java" ] || continue
  major="$(java_major "$candidate")"
  if [ -n "$major" ] && [ "$major" -ge 17 ] && [ "$major" -le 22 ]; then
    JDK="$candidate"
    break
  fi
done

if [ -z "$JDK" ]; then
  echo "No JDK 17-22 found. Install one or set JAVA_HOME." >&2
  exit 1
fi

# Prefer the SDK the project is already configured with, then the usual spots.
SDK=""
local_sdk="$(sed -n 's/^sdk\.dir=//p' "$ANDROID/local.properties" 2>/dev/null | head -n 1)"
for candidate in \
  "$local_sdk" \
  "${ANDROID_HOME:-}" \
  "${ANDROID_SDK_ROOT:-}" \
  "$HOME/.android-sdk" \
  "$HOME/Android/Sdk" \
  /tmp/opencode/android-sdk \
  /usr/lib/android-sdk; do
  [ -n "$candidate" ] || continue
  [ -d "$candidate/platforms" ] || continue
  SDK="$candidate"
  break
done

if [ -z "$SDK" ]; then
  echo "No Android SDK found. Install one or set ANDROID_HOME." >&2
  exit 1
fi

# Repair a stale sdk.dir so Gradle does not read a path that no longer exists.
if [ -n "$local_sdk" ] && [ ! -d "$local_sdk/platforms" ]; then
  printf 'sdk.dir=%s\n' "$SDK" > "$ANDROID/local.properties"
fi

echo "JDK: $JDK"
echo "SDK: $SDK"

(
  cd "$ANDROID"
  JAVA_HOME="$JDK" ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK" \
    ./gradlew :app:assembleDebug --console=plain
)

cp "$ANDROID/app/build/outputs/apk/debug/app-debug.apk" "$OUT.tmp"
mv "$OUT.tmp" "$OUT"

echo
echo "APK:  $OUT"
echo "Size: $(du -h "$OUT" | cut -f1)"
sha256sum "$OUT"
