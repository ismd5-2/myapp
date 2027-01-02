#!/usr/bin/env bash
# Only the isolated signing job receives the keystore. Never invoke Gradle here.
set -euo pipefail
umask 077
apk=${1:?unsigned APK required}
bt="$ANDROID_HOME/build-tools/35.0.0"
pin='92c6d27d082f945a7832f7ea5a2f95b828cd5751a6bcedd042f97d63ff76a02f'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"$bt/aapt" dump badging "$apk" > "$tmp/badge"
identity=$(head -1 "$tmp/badge")
pattern="^package: name='com[.]ismd5[.]agent' versionCode='([1-9][0-9]*)' versionName='([0-9]+[.][0-9]+[.][0-9]+)'"
[[ "$identity" =~ $pattern ]]
code=${BASH_REMATCH[1]}
version=${BASH_REMATCH[2]}
if grep -q '^application-debuggable' "$tmp/badge"; then exit 1; fi
"$bt/zipalign" -c -P 16 4 "$apk"
unzip -p "$apk" 'classes*.dex' | strings | grep -F 'https://quangit.pro/api/updates/android-agent/latest.json' > /dev/null
mkdir -p dist/agent
file="ismd5-android-agent-$version-release.apk"
out="dist/agent/$file"
printf %s "${AGENT_P12_BASE64:?missing keystore}" | base64 -d > "$tmp/key.p12"
unset AGENT_P12_BASE64
"$bt/apksigner" sign --ks "$tmp/key.p12" --ks-key-alias android-agent \
  --ks-pass env:AGENT_STORE_PASSWORD --v4-signing-enabled false --out "$out" "$apk"
unset AGENT_STORE_PASSWORD
"$bt/apksigner" verify --verbose --print-certs "$out" > "$tmp/signature"
grep -Fx "Signer #1 certificate SHA-256 digest: $pin" "$tmp/signature"
grep -Fx "Number of signers: 1" "$tmp/signature"
grep -E '^Verified using v3 scheme .*: true$' "$tmp/signature"
"$bt/aapt" dump badging "$out" > "$tmp/signed"
test "$(head -1 "$tmp/signed")" = "$identity"
hash=$(sha256sum "$out" | cut -d' ' -f1)
notes="Android Agent $version. Từ bản 0.7.0, ứng dụng dùng khóa ký mới. Nếu đang dùng khóa cũ, hãy xuất dữ liệu rồi gỡ bản cũ và cài lại. Các bản dùng cùng khóa có thể cập nhật tại chỗ."
jq -n --arg version "$version" --argjson code "$code" --arg sha "$hash" \
  --arg cert "$pin" --arg commit "$GITHUB_SHA" --arg notes "$notes" \
  --arg url "https://quangit.pro/api/updates/android-agent/$file" --argjson bytes "$(stat -c %s "$out")" \
  '{schemaVersion:1,packageName:"com.ismd5.agent",versionCode:$code,versionName:$version,
    apkUrl:$url,sha256:$sha,sizeBytes:$bytes,signerSha256:$cert,sourceCommit:$commit,notes:$notes}' \
  > dist/agent/latest.json
