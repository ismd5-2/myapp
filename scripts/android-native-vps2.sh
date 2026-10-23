#!/usr/bin/env bash
# Reuse the pinned VPS2 toolchain. Never generate or replace signing keys.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-doctor}"
PROFILE="${2:-a3}"
fail() { echo "ERROR: $*" >&2; exit 2; }
[[ $# -le 2 ]] || fail 'Usage: android-native-vps2.sh doctor|build [a3|review]'
[[ "$MODE" = doctor || "$MODE" = build ]] || fail 'Unknown command'
[[ "$PROFILE" = a3 || "$PROFILE" = review ]] || fail 'Unknown signing profile'
SDK="${ANDROID_HOME:-/opt/android-sdk}"
GRADLE="${NATIVE_GRADLE_BIN:-/opt/gradle/gradle-8.13/bin/gradle}"
WORK="${NATIVE_WORK_ROOT:-/opt/ismd5/native-work}"
CERT="$REPO/android/native/debug-certificate.json"
[[ "$PROFILE" != review ]] || CERT="$REPO/android/native/review-certificate.json"
export NATIVE_KEYSTORE_FILE="${NATIVE_KEYSTORE_FILE:-/opt/ismd5/signing/native-$PROFILE/debug.keystore}"
export NATIVE_KEYSTORE_PASSWORD="${NATIVE_KEYSTORE_PASSWORD:-android}"
export NATIVE_KEY_ALIAS="${NATIVE_KEY_ALIAS:-androiddebugkey}"
export NATIVE_KEY_PASSWORD="${NATIVE_KEY_PASSWORD:-$NATIVE_KEYSTORE_PASSWORD}"
[[ "$NATIVE_KEYSTORE_FILE" = /* ]] || fail 'Keystore path must be absolute'
[[ "$WORK" = /* && "$WORK" != / && "$WORK" != "$REPO" && "$WORK" != "$REPO/"* ]] || fail 'Use an absolute work root outside the source checkout'
for tool in java javac keytool python3 tar sha256sum flock timeout stat; do
  command -v "$tool" >/dev/null || fail "Missing tool: $tool"
done
java -version 2>&1 | head -1 | grep -Eq 'version "17\.' || fail 'JDK 17 required'
[[ -f "$SDK/platforms/android-36/android.jar" ]] || fail 'Android platform 36 missing'
for tool in apksigner aapt; do
  [[ -x "$SDK/build-tools/35.0.0/$tool" ]] || fail "Build Tools 35.0.0 missing: $tool"
done
[[ -x "$SDK/platform-tools/adb" ]] || fail 'Android platform-tools missing'
[[ -x "$GRADLE" ]] || fail 'Gradle 8.13 missing'
"$GRADLE" --version | grep -q '^Gradle 8.13$' || fail 'Gradle 8.13 required'
echo 'TOOLCHAIN_READY: JDK17 / Gradle8.13 / SDK36 / Build Tools35.0.0 / adb'
[[ -f "$NATIVE_KEYSTORE_FILE" ]] || fail "Signing key unavailable for profile=$PROFILE; restore the preserved key. No key was generated."
case "$(stat -c '%a' "$NATIVE_KEYSTORE_FILE")" in 600|400) ;; *) fail 'Keystore permissions must be 600 or 400' ;; esac
expected="$(python3 - "$CERT" <<'PY'
import json,re,sys
v=json.load(open(sys.argv[1]));assert v['packageName']=='com.ismd5.app'
f=v['sha256'].replace(':','').lower();assert re.fullmatch('[0-9a-f]{64}',f)
print(f)
PY
)"
keytool -J-Duser.language=en -J-Duser.country=US -list -v \
  -keystore "$NATIVE_KEYSTORE_FILE" -alias "$NATIVE_KEY_ALIAS" \
  -storepass:env NATIVE_KEYSTORE_PASSWORD 2>/dev/null | grep -q 'PrivateKeyEntry' || fail 'Cannot unlock a private signing entry'
actual="$(keytool -exportcert -keystore "$NATIVE_KEYSTORE_FILE" -alias "$NATIVE_KEY_ALIAS" \
  -storepass:env NATIVE_KEYSTORE_PASSWORD 2>/dev/null | sha256sum | cut -d ' ' -f1)"
[[ "$actual" = "$expected" ]] || fail "Signing certificate mismatch for profile=$PROFILE; build refused"
echo "SIGNING_READY: profile=$PROFILE sha256=$actual"
[[ "$MODE" != doctor ]] || exit 0
awk '/MemAvailable:/ { exit ($2 < 2097152) }' /proc/meminfo || fail 'Need at least 2 GiB available RAM'
mkdir -p "$WORK/out"
chmod 700 "$WORK" "$WORK/out"
exec 9>"$WORK/build.lock"
flock -n 9 || fail 'Another native host build is active'
free_kb="$(df -Pk "$WORK" | awk 'END {print $4}')"
(( free_kb >= 2097152 )) || fail 'Need at least 2 GiB free build disk'
project="$(mktemp -d "$WORK/build.XXXXXX")"
tar -C "$REPO/android/native" --exclude=build --exclude=.gradle --exclude=.kotlin --exclude=local.properties -cf - . | tar -C "$project" -xf -
commit="$(git -C "$REPO" rev-parse HEAD)"
python3 - "$project" "$commit" "$REPO" <<'PY'
import hashlib,json,sys,subprocess
from pathlib import Path
p=Path(sys.argv[1])
rows={str(f.relative_to(p)):hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(p.rglob('*')) if f.is_file()}
(p/'SOURCE.json').write_text(json.dumps({'gitCommit':sys.argv[2],'workingTreeDirty':bool(subprocess.check_output(['git','-C',sys.argv[3],'status','--porcelain']).strip()),'nativeFiles':rows},sort_keys=True,indent=2)+'\n')
PY
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK"
timeout 1800 "$GRADLE" -p "$project" --no-daemon --max-workers=1 --console=plain \
  :core:test :app:testDebugUnitTest :app:assembleDebug :app:lintDebug 2>&1 | tee "$project/build.log"
apk="$project/app/build/outputs/apk/debug/app-debug.apk"
report="$("$SDK/build-tools/35.0.0/apksigner" verify --print-certs "$apk")"
actual="$(printf '%s\n' "$report" | sed -n 's/Signer #[0-9]* certificate SHA-256 digest: //p')"
[[ "$actual" = "$expected" ]] || fail 'Built APK signer differs from the selected profile'
"$SDK/build-tools/35.0.0/aapt" dump badging "$apk" > "$project/badging.txt"
python3 - "$project/badging.txt" <<'PY'
import re,sys
s=open(sys.argv[1]).read()
assert re.search(r"^package: name='com\.ismd5\.app' versionCode='[1-9][0-9]*'",s)
PY
out="$WORK/out/$(basename "$project")-$PROFILE.apk"
cp "$apk" "$out"
python3 - "$project" "$out" "$PROFILE" "$expected" <<'PY'
import hashlib,json,re,sys
from pathlib import Path
p,apk=Path(sys.argv[1]),Path(sys.argv[2]);source=json.loads((p/'SOURCE.json').read_text())
m=re.search(r"^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'",(p/'badging.txt').read_text());assert m
receipt={'gitCommit':source['gitCommit'],'workingTreeDirty':source['workingTreeDirty'],'nativeSourceSha256':hashlib.sha256((p/'SOURCE.json').read_bytes()).hexdigest(),
 'profile':sys.argv[3],'certificateSha256':sys.argv[4],'packageName':m[1],'versionCode':int(m[2]),'versionName':m[3],
 'sizeBytes':apk.stat().st_size,'sha256':hashlib.sha256(apk.read_bytes()).hexdigest()}
apk.with_suffix('.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps(receipt))
PY
echo "NATIVE_BUILD_PASS: $out (local validation; not a GitHub CI or device certificate)"
