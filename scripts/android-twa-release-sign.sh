#!/usr/bin/env bash
# Sign the generated TWA with the existing runner Android build-tools and JDK.
# Bubblewrap generates the Android project; invoking Bubblewrap "build" is
# incompatible with modern cmdline-tools SDK layouts (no SDK-root/bin).
set -euo pipefail

: "${JAVA_HOME:?Missing JAVA_HOME}"
: "${ANDROID_HOME:?Missing ANDROID_HOME}"
: "${RUNNER_TEMP:?Missing RUNNER_TEMP}"
: "${BUBBLEWRAP_KEYSTORE_PASSWORD:?Missing keystore password}"
: "${BUBBLEWRAP_KEY_PASSWORD:?Missing private key password}"

KEYSTORE="$RUNNER_TEMP/android.keystore"
test -s "$KEYSTORE" || { echo "Decoded Android release keystore missing" >&2; exit 1; }
test -x "$JAVA_HOME/bin/jarsigner" || { echo "JDK jarsigner missing" >&2; exit 1; }
test -x "$JAVA_HOME/bin/keytool" || { echo "JDK keytool missing" >&2; exit 1; }
# Fail fast if GitHub Secrets do not unlock alias android. Never log passwords.
"$JAVA_HOME/bin/keytool" -list -keystore "$KEYSTORE" -alias android \
  -storepass:env BUBBLEWRAP_KEYSTORE_PASSWORD >/dev/null

# Build outputs are fixed by Bubblewrap and verified before any signing.
cd android/twa
./gradlew --no-daemon assembleRelease bundleRelease

APK_UNSIGNED="app/build/outputs/apk/release/app-release-unsigned.apk"
AAB_UNSIGNED="app/build/outputs/bundle/release/app-release.aab"
test -s "$APK_UNSIGNED"
test -s "$AAB_UNSIGNED"

# Select the newest installed SDK build-tools (Gradle installs them if needed).
BUILD_TOOLS=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' | sort -V | tail -n 1)
test -n "$BUILD_TOOLS" || { echo "Android build-tools not found" >&2; exit 1; }
test -x "$BUILD_TOOLS/apksigner"
test -x "$BUILD_TOOLS/zipalign"

# APK signature must be applied AFTER zipalign. Passwords are read directly
# from the environment, not interpolated into logged process arguments.
"$BUILD_TOOLS/zipalign" -f -v 4 "$APK_UNSIGNED" app-release-unsigned-aligned.apk
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias android \
  --ks-pass env:BUBBLEWRAP_KEYSTORE_PASSWORD \
  --key-pass env:BUBBLEWRAP_KEY_PASSWORD \
  --out app-release-signed.apk \
  app-release-unsigned-aligned.apk

# Play accepts JAR-signed Android App Bundles.
"$JAVA_HOME/bin/jarsigner" \
  -keystore "$KEYSTORE" \
  -storepass:env BUBBLEWRAP_KEYSTORE_PASSWORD \
  -keypass:env BUBBLEWRAP_KEY_PASSWORD \
  -sigalg SHA256withRSA \
  -digestalg SHA-256 \
  -signedjar app-release-bundle.aab \
  "$AAB_UNSIGNED" android

"$BUILD_TOOLS/apksigner" verify --verbose app-release-signed.apk
"$JAVA_HOME/bin/jarsigner" -verify app-release-bundle.aab | grep -F 'jar verified.'
test -s app-release-signed.apk
test -s app-release-bundle.aab
echo "Android signed APK and AAB created successfully."
