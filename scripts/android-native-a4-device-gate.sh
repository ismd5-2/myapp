#!/usr/bin/env bash
# A4 device preflight only. Does not install, send credentials or certify UI acceptance.
set -euo pipefail
ADB=/opt/quangit-android/sdk/platform-tools/adb
APK=/opt/quangit-android/out/QuangIT-0.3.1-A3-debug.apk
PACKAGE=pro.quangit.app.native.dev

if ! test -x "$ADB" || ! test -f "$APK"; then
  echo "A4_BLOCKED: Android adb or verified APK unavailable"
  exit 2
fi
echo "APK_SHA256 $(sha256sum "$APK" | awk '{print $1}')"
"$ADB" devices -l
device="$("$ADB" devices | awk 'NR>1 && $2=="device" {print $1}')"
count="$(printf '%s\n' "$device" | sed '/^$/d' | wc -l)"
if test "$count" -ne 1; then
  echo "A4_BLOCKED: expected one authorized connected Android device"
  exit 2
fi
echo "DEVICE_MODEL $("$ADB" -s "$device" shell getprop ro.product.model | tr -d '\r')"
echo "DEVICE_API $("$ADB" -s "$device" shell getprop ro.build.version.sdk | tr -d '\r')"
echo "DEVICE_ABI $("$ADB" -s "$device" shell getprop ro.product.cpu.abi | tr -d '\r')"
"$ADB" -s "$device" shell pm get-app-links "$PACKAGE" || true
echo "A4_PREFLIGHT_PASS: device found; physical UI/login/CAPTCHA acceptance still pending"
echo "Manual installation: $ADB -s '$device' install -r '$APK'"
