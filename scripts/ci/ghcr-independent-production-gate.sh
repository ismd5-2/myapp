#!/usr/bin/env bash
# Independent read-only verification of hosted GHCR certificate.
# No Docker, credentials transport, SSH or production side effects.
set -Eeuo pipefail
source "$(dirname "$0")/ghcr-run-context.sh"
set +x
umask 077
die() { echo "GHCR independent production gate BLOCKED: $*" >&2; exit 1; }
[[ -n "$GITHUB_REPOSITORY" && -n "$TARGET_SHA" && -n "$GH_TOKEN" &&
   -n "$GITHUB_OUTPUT" && -n "$GHCR_VERIFIED_DIGEST" &&
   -n "$GHCR_VERIFIED_BUILD_RUN_ID" ]] || die "Missing required evidence"
repo="$GITHUB_REPOSITORY"
sha="$TARGET_SHA"
digest="$GHCR_VERIFIED_DIGEST"
build_id="$GHCR_VERIFIED_BUILD_RUN_ID"
expected_consumer="$(printenv GHCR_EXPECTED_CONSUMER_RUN_ID || true)"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$sha" =~ ^[0-9a-f]{40}$ &&
   "$digest" =~ ^sha256:[0-9a-f]{64}$ &&
   "$build_id" =~ ^[1-9][0-9]{0,18}$ ]] ||
  die "Invalid repository, SHA, digest or build run"
if [[ -n "$expected_consumer" ]]; then
  [[ "$expected_consumer" =~ ^[1-9][0-9]{0,18}$ ]] ||
    die "Invalid independent consumer run ID"
fi
command -v gh >/dev/null && command -v jq >/dev/null ||
  die "GitHub CLI and jq required"
echo "approved=false" >> "$GITHUB_OUTPUT"
main_sha="$(gh api "repos/$repo/branches/main" --jq '.commit.sha')"
[[ "$main_sha" == "$sha" ]] || die "Stale main commit"

# The completed verifier job dispatches this preflight before its parent
# workflow reaches "completed". Poll briefly for that safe completion
# transition; NEVER accept an in-progress or failed certificate.
polls="$(printenv GHCR_INDEPENDENT_POLL_ATTEMPTS || echo 30)"
interval="$(printenv GHCR_INDEPENDENT_POLL_INTERVAL_SEC || echo 5)"
[[ "$polls" =~ ^[0-9]+$ && "$polls" -ge 1 && "$polls" -le 30 ]] ||
  die "Invalid independent proof poll attempts"
[[ "$interval" =~ ^[0-9]+$ && "$interval" -ge 0 && "$interval" -le 5 ]] ||
  die "Invalid independent proof poll interval"
selected=""
for (( attempt=1; attempt<=polls; attempt++ )); do
  runs="$(gh api "repos/$repo/actions/workflows/ghcr-release-evidence.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=100")" ||
    die "Independent workflow run discovery failed"
  selected="$(jq -c --arg sha "$sha" --arg expected "$expected_consumer" '
    [.workflow_runs[] | select(
      .head_sha == $sha and .head_branch == "main" and
      .event == "workflow_dispatch" and
      .display_title == "GHCR Release Evidence Consumer" and
      .status == "completed" and .conclusion == "success" and
      ($expected == "" or (.id | tostring) == $expected)
    )] | sort_by(.id) | last // empty
  ' <<< "$runs")" || die "Invalid independent workflow response"
  [[ -n "$selected" ]] && break
  if (( attempt < polls )); then sleep "$interval"; fi
done
[[ -n "$selected" ]] || die "No completed successful trusted independent consumer"
ghcr_authorized_run "$repo" "$selected" || die "unverified_actor_or_repository"
consumer_id="$(jq -r '.id' <<< "$selected")"
[[ "$consumer_id" =~ ^[1-9][0-9]{0,18}$ ]] || die "Invalid consumer run identity"

jobs="$(gh api "repos/$repo/actions/runs/$consumer_id/jobs?per_page=100")" ||
  die "Cannot retrieve independent verifier jobs"
jq -e '
(.jobs | any(.name == "Retain private GHCR evidence" and .status == "completed" and .conclusion == "success" and
    (.steps | any(.name == "Publish run-bound private evidence" and .conclusion == "success")))) as $private_retained |
  [.jobs[] | select(
    .name == "Independently verify exact GHCR release artifact" and
    .status == "completed" and .conclusion == "success" and
    (.steps | any(.name == "Validate immutable triggering run identity" and .conclusion == "success")) and
    (.steps | any(.name == "Independently validate exact-main run and downloaded digest artifact" and .conclusion == "success")) and
    (.steps | any(.name == "Export independently verified release certificate" and .conclusion == "success")) and
    ((.steps | any(.name == "Upload independent release certificate" and .conclusion == "success")) or $private_retained)
  )] | length == 1
' <<< "$jobs" >/dev/null || die "Required independent verification steps missing"

proof_dir="$(mktemp -d /tmp/ismd5-ghcr-independent-proof.XXXXXXXX)"
chmod 0700 "$proof_dir"
trap 'rm -rf -- "$proof_dir"' EXIT
artifact="ismd5-ghcr-independent-$sha"
if ! manifest="$(ghcr_download_manifest "$consumer_id" "$repo" "$artifact" "$proof_dir" "ismd5-ghcr-independent.json")"; then
  python3 "$(dirname "$0")/private-release-evidence.py" fetch --kind independent --sha "$sha" \
    --run-id "$consumer_id" --output "$proof_dir/ismd5-ghcr-independent.json" || die "Independent certificate artifact unavailable"
  manifest="$proof_dir/ismd5-ghcr-independent.json"
fi
[[ -f "$manifest" && ! -L "$manifest" ]] || die "Independent certificate file missing"
jq -e --arg sha "$sha" --arg digest "$digest" \
  --argjson build_id "$build_id" --argjson consumer_id "$consumer_id" '
    type == "object" and
    .sha == $sha and .digest == $digest and
    .build_run_id == $build_id and .consumer_run_id == $consumer_id
  ' "$manifest" >/dev/null ||
  die "Independent certificate SHA/digest/builder/consumer mismatch"

{
  echo "approved=true"
  echo "sha=$sha"
  echo "digest=$digest"
  echo "build_run_id=$build_id"
  echo "consumer_run_id=$consumer_id"
} >> "$GITHUB_OUTPUT"
echo "Independent production release evidence PASS: build $build_id / consumer $consumer_id"
