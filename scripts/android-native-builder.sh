#!/usr/bin/env bash
# Headless native build smoke; never mounts the release signing directory.
set -euo pipefail
ROOT="${ANDROID_BUILDER_ROOT:-/opt/ismd5-android}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="eclipse-temurin@sha256:5d6042fb8cdc14d614e4e421f52e3211fc5aeadddce44cbf9de8ed37c791f824"
GRADLE_SHA=20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78
TOOLS_SHA=4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583
case "$ROOT" in /*) ;; *) echo "ANDROID_BUILDER_ROOT must be absolute" >&2; exit 2 ;; esac
case "$ROOT" in *:*|*,*) echo "Unsupported builder path" >&2; exit 2 ;; esac
for tool in docker curl unzip sha256sum flock timeout; do command -v "$tool" >/dev/null; done
mkdir -p "$ROOT"/{sdk,downloads,gradle-cache,logs,out,debug-home}
chmod 700 "$ROOT/debug-home"
exec 9>"$ROOT/builder.lock"
flock -n 9 || { echo "Another Android build/setup is active" >&2; exit 1; }
# Leave headroom for the remote agent and system services.
awk '/MemAvailable:/ { exit ($2 < 2097152) }' /proc/meminfo || { echo "Need at least 2 GiB available RAM" >&2; exit 1; }
free_kb="$(df -Pk "$ROOT" | awk 'END {print $4}')"
minimum_kb=2097152
if test "${1:-}" = setup; then minimum_kb=5242880; fi
if (( free_kb < minimum_kb )); then echo "Insufficient free builder disk" >&2; exit 1; fi
run_java() {
  timeout 1800 docker run --rm --init --cpus 1.5 --memory 2g --memory-swap 3g --pids-limit 256 \
    --cap-drop ALL --security-opt no-new-privileges \
    -e ISMD5_SITE_HOST -e ISMD5_UPDATE_HOST -e ANDROID_HOME=/android-sdk -e ANDROID_SDK_ROOT=/android-sdk \
    -e GRADLE_USER_HOME=/gradle-cache \
    -v "$ROOT/sdk:/android-sdk:z" -v "$ROOT/gradle-8.13:/gradle:ro,z" \
    -v "$ROOT/debug-home:/root/.android:z" \
    -v "$ROOT/gradle-cache:/gradle-cache:z" -v "$ROOT:/builder:z" \
    -w /builder "$IMAGE" "$@"
}
fetch() {
  local url="$1" target="$2" digest="$3"
  if ! test -f "$target" || ! printf '%s  %s\n' "$digest" "$target" | sha256sum -c - >/dev/null 2>&1; then
    curl -fsSL --retry 2 --connect-timeout 20 --max-time 600 "$url" -o "$target.part"
    printf '%s  %s\n' "$digest" "$target.part" | sha256sum -c -
    mv "$target.part" "$target"
  fi
}
case "${1:-}" in
  setup)
    # Does not modify host services, HugePages, swap, or existing keystores.
    docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull "$IMAGE"
    fetch https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip \
      "$ROOT/downloads/cmdline-tools.zip" "$TOOLS_SHA"
    if ! test -x "$ROOT/sdk/cmdline-tools/latest/bin/sdkmanager"; then
      stage="$(mktemp -d "$ROOT/sdk/tools.XXXXXX")"
      unzip -q "$ROOT/downloads/cmdline-tools.zip" -d "$stage"
      mkdir -p "$ROOT/sdk/cmdline-tools"
      mv "$stage/cmdline-tools" "$ROOT/sdk/cmdline-tools/latest"
      rmdir "$stage"
    fi
    fetch https://services.gradle.org/distributions/gradle-8.13-bin.zip \
      "$ROOT/downloads/gradle-8.13-bin.zip" "$GRADLE_SHA"
    if ! test -x "$ROOT/gradle-8.13/bin/gradle"; then
      unzip -q "$ROOT/downloads/gradle-8.13-bin.zip" -d "$ROOT"
    fi
    # Standard Android SDK licenses are accepted as part of authorized setup.
    run_java bash -c 'set -e; printf "y\n%.0s" {1..100} > /tmp/sdk-answers
      /android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses < /tmp/sdk-answers
      /android-sdk/cmdline-tools/latest/bin/sdkmanager "platform-tools" "platforms;android-36" "build-tools;35.0.0"'
    run_java /gradle/bin/gradle --version
    ;;
  smoke)
    test -x "$ROOT/sdk/build-tools/35.0.0/apksigner"
    test -x "$ROOT/gradle-8.13/bin/gradle"
    # Each run gets its own source/output; never overwrites an app checkout.
    project="$(mktemp -d "$ROOT/smoke.XXXXXX")"
    cp -R "$REPO/android/native-smoke/." "$project/"
    relative="${project#"$ROOT"/}"
    run_java bash -c 'set -e
      /gradle/bin/gradle -p "/builder/$1" --no-daemon --max-workers=1 --console=plain :app:assembleDebug :app:lintDebug
      apk="/builder/$1/app/build/outputs/apk/debug/app-debug.apk"
      /android-sdk/build-tools/35.0.0/apksigner verify --verbose "$apk"
      /android-sdk/cmdline-tools/latest/bin/apkanalyzer manifest application-id "$apk"
      /android-sdk/cmdline-tools/latest/bin/apkanalyzer manifest min-sdk "$apk"
      /android-sdk/cmdline-tools/latest/bin/apkanalyzer manifest target-sdk "$apk"
      cp "$apk" /builder/out/ismd5-builder-smoke-debug.apk
      sha256sum /builder/out/ismd5-builder-smoke-debug.apk
      echo "SMOKE_PASS project=$1"' _ "$relative"
    ;;
  native|native-probe)
    if test "$1" = native && ! test -f "$ROOT/debug-home/debug.keystore"; then
      echo "Native signing key missing: restore debug-home/debug.keystore; no replacement is generated" >&2
      exit 1
    fi
    test -x "$ROOT/sdk/build-tools/35.0.0/apksigner"
    test -x "$ROOT/gradle-8.13/bin/gradle"
    project="$(mktemp -d "$ROOT/native.XXXXXX")"
    cp -R "$REPO/android/native/." "$project/"
    relative="${project#"$ROOT"/}"
    if test "$1" = native-probe; then
      run_java /gradle/bin/gradle -p "/builder/$relative" --no-daemon --max-workers=1 --console=plain :core:contractProbe
    else
      run_java bash -c 'set -e
        /gradle/bin/gradle -p "/builder/$1" --no-daemon --max-workers=1 --console=plain :core:test :app:assembleDebug :app:lintDebug
        apk="/builder/$1/app/build/outputs/apk/debug/app-debug.apk"
        /android-sdk/build-tools/35.0.0/apksigner verify --verbose "$apk"
        chmod 600 /root/.android/debug.keystore
        actual=$(/android-sdk/build-tools/35.0.0/apksigner verify --print-certs "$apk" | sed -n "s/Signer #1 certificate SHA-256 digest: //p")
        expected=$(sed -n "s/.*\"sha256\"[[:space:]]*:[[:space:]]*\"\([A-Fa-f0-9:]*\)\".*/\1/p" "/builder/$1/debug-certificate.json" | tr -d ":" | tr "[:upper:]" "[:lower:]")
        test -n "$expected" && test "$actual" = "$expected" || { echo "Native dev certificate mismatch: restore the preserved debug key" >&2; exit 1; }
        id=$(/android-sdk/cmdline-tools/latest/bin/apkanalyzer manifest application-id "$apk")
        test "$id" = com.ismd5.app
        cp "$apk" /builder/out/native-android-debug.apk
        sha256sum /builder/out/native-android-debug.apk
        echo "NATIVE_PASS project=$1 package=$id"' _ "$relative"
    fi
    ;;
  *) echo "Usage: bash scripts/android-native-builder.sh setup|smoke|native|native-probe" >&2; exit 2 ;;
esac
