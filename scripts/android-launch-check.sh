#!/usr/bin/env bash
# Installs an APK on a running emulator, starts Fooddex and fails when it doesn't stay up: a native
# crash, an "app is not responding" (ANR), or a JavaScript error that lands on the crash screen.
# Usage: scripts/android-launch-check.sh <apk>
set -uo pipefail
apk="$1"
pkg=dev.reykime.fooddex
log="${RUNNER_TEMP:-/tmp}/launch-logcat.txt"

adb install -r "$apk"
adb logcat -c
adb shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1

# Give it time to load the JavaScript bundle and draw the first screen.
sleep 30
# A blocked main thread only becomes an ANR once there is input it can't handle: send some.
adb shell input keyevent KEYCODE_DPAD_DOWN
adb shell input tap 540 960
sleep 15

adb logcat -d > "$log"
fail=0
if ! adb shell pidof "$pkg" >/dev/null; then
  echo "::error::Fooddex is not running 45 s after launch (it closed or crashed)."
  fail=1
fi
if grep -E "FATAL EXCEPTION|ANR in $pkg|\[crash\]" "$log"; then
  echo "::error::Fooddex crashed, hung or showed the crash screen at launch (see above)."
  fail=1
fi
if [ "$fail" = 1 ]; then
  echo "--- last logcat lines from the app ---"
  grep -E "AndroidRuntime|ReactNativeJS|ActivityManager|$pkg" "$log" | tail -n 150
  exit 1
fi
echo "Fooddex started and stayed up."
