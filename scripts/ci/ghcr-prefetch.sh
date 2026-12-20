#!/usr/bin/env bash
# Pull only. Use a trusted checkout, a read-only GH_TOKEN and a packages:read token on stdin.
set +x
set -Eeuo pipefail
umask 077
: "$GITHUB_REPOSITORY" "$GITHUB_REPOSITORY_ID" "$GH_TOKEN" "$TARGET_SHA" "$GHCR_ADMISSION_EXPECTED_CERT_RUN_ID"
[[ $# == 1 && "$TARGET_SHA" =~ ^[a-f0-9]{40}$ && "$1" =~ ^[[:alnum:]][[:alnum:]_.-]{0,63}$ ]]
root="$(cd "$(dirname "$0")" && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
export GITHUB_OUTPUT="$tmp/result" GHCR_GATE_POLL_ATTEMPTS=1 GHCR_INDEPENDENT_POLL_ATTEMPTS=1
read_output() { awk -F= -v key="$1" '$1==key {v=$2} END{print v}' "$GITHUB_OUTPUT"; }
gate() {
    : > "$GITHUB_OUTPUT"
    bash "$root/$1" </dev/null
    [[ "$(read_output "$2")" == true && "$(read_output sha)" == "$TARGET_SHA" ]]
}
gate ghcr-release-gate.sh approved
GHCR_VERIFIED_DIGEST="$(read_output digest)"
GHCR_VERIFIED_BUILD_RUN_ID="$(read_output build_run_id)"
export GHCR_VERIFIED_DIGEST GHCR_VERIFIED_BUILD_RUN_ID
gate ghcr-independent-production-gate.sh approved
GHCR_VERIFIED_CONSUMER_RUN_ID="$(read_output consumer_run_id)"
export GHCR_VERIFIED_CONSUMER_RUN_ID
gate ghcr-production-admission-gate.sh admitted
[[ "$(read_output activation_authorized)" == false && "$(read_output digest)" == "$GHCR_VERIFIED_DIGEST" ]]
IFS= read -r token || [[ -n "$token" ]]
export DOCKER_CONFIG="$tmp/docker"
mkdir -m 700 "$DOCKER_CONFIG"
printf '%s\n' "$token" | docker login ghcr.io --username "$1" --password-stdin >/dev/null
image="ghcr.io/${GITHUB_REPOSITORY,,}@$GHCR_VERIFIED_DIGEST"
gh attestation verify "oci://$image" --repo "$GITHUB_REPOSITORY" \
  --signer-workflow "$GITHUB_REPOSITORY/.github/workflows/portable-build-ghcr.yml" \
  --source-ref refs/heads/main --source-digest "$TARGET_SHA" --deny-self-hosted-runners </dev/null
[[ "$(gh api "repos/$GITHUB_REPOSITORY/branches/main" --jq .commit.sha)" == "$TARGET_SHA" ]]
printf '%s\n' "$token" | bash "$root/ghcr-pull-verified.sh" --username "$1" --sha "$TARGET_SHA" \
    --digest "$GHCR_VERIFIED_DIGEST" --output "$tmp/unused-overlay.yml"
unset token
printf 'Prefetched %s activation_authorized=false\n' "$image"
