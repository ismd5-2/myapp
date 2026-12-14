#!/usr/bin/env bash
# Stage E3B4B hosted read-only admission of exact, independent GHCR proofs.
# No Docker, production SSH, registry token or production activation.
set -Eeuo pipefail
source "$(dirname "$0")/ghcr-run-context.sh"
set +x
umask 077
die() { printf 'GHCR E3B4B admission BLOCKED: %s\n' "$*" >&2; exit 1; }
for name in GITHUB_REPOSITORY TARGET_SHA GH_TOKEN GITHUB_OUTPUT GHCR_VERIFIED_DIGEST GHCR_VERIFIED_BUILD_RUN_ID GHCR_VERIFIED_CONSUMER_RUN_ID; do
  [[ -n "$(printenv "$name" 2>/dev/null || true)" ]] || die "required_evidence_missing"
done
repo="$GITHUB_REPOSITORY"; sha="$TARGET_SHA"; digest="$GHCR_VERIFIED_DIGEST"
build="$GHCR_VERIFIED_BUILD_RUN_ID"; consumer="$GHCR_VERIFIED_CONSUMER_RUN_ID"
expected="$(printenv GHCR_ADMISSION_EXPECTED_CERT_RUN_ID 2>/dev/null || true)"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$sha" =~ ^[a-f0-9]{40}$ &&
   "$digest" =~ ^sha256:[a-f0-9]{64}$ &&
   "$build" =~ ^[1-9][0-9]{0,18}$ && "$consumer" =~ ^[1-9][0-9]{0,18}$ ]] ||
  die "invalid_exact_release_identity"
[[ "$expected" =~ ^[1-9][0-9]{0,18}$ ]] ||
  die "missing_or_invalid_pinned_certificate_run"
command -v jq >/dev/null && command -v gh >/dev/null || die "missing_hosted_tools"
echo "admitted=false" >> "$GITHUB_OUTPUT"
echo "activation_authorized=false" >> "$GITHUB_OUTPUT"

current="$(gh api "repos/$repo/branches/main" --jq '.commit.sha')" ||
  die "main_lookup_failed"
[[ "$current" == "$sha" ]] || die "stale_main_sha"

attempts="$(printenv GHCR_ADMISSION_POLL_ATTEMPTS 2>/dev/null || echo 30)"
interval="$(printenv GHCR_ADMISSION_POLL_INTERVAL_SEC 2>/dev/null || echo 5)"
[[ "$attempts" =~ ^[0-9]+$ && "$attempts" -ge 1 && "$attempts" -le 30 &&
   "$interval" =~ ^[0-9]+$ && "$interval" -le 5 ]] || die "invalid_poll_bounds"
selected=""
for (( i=1; i<=attempts; i++ )); do
  runs="$(gh api "repos/$repo/actions/workflows/ghcr-production-certificate.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=100")" ||
    die "certificate_discovery_failed"
  selected="$(jq -c --arg sha "$sha" --arg expected "$expected" '
    [.workflow_runs[] | select(
      .head_sha == $sha and .head_branch == "main" and
      .event == "workflow_dispatch" and
      .display_title == "GHCR Production Certificate Preflight" and
      .status == "completed" and .conclusion == "success" and
      ($expected == "" or (.id | tostring) == $expected)
    )] | sort_by(.id) | last // empty
  ' <<< "$runs")" || die "certificate_discovery_invalid"
  [[ -n "$selected" ]] && break
  if (( i < attempts )); then sleep "$interval"; fi
done
[[ -n "$selected" ]] || die "completed_successful_certificate_missing"
ghcr_authorized_run "$repo" "$selected" || die "unverified_actor_or_repository"
cert_id="$(jq -r '.id' <<< "$selected")"
[[ "$cert_id" =~ ^[1-9][0-9]{0,18}$ ]] || die "invalid_certificate_run_id"

jobs="$(gh api "repos/$repo/actions/runs/$cert_id/jobs?per_page=100")" ||
  die "certificate_jobs_unavailable"
jq -e '
(.jobs | any(.name == "Retain private GHCR evidence" and .status == "completed" and .conclusion == "success" and
    (.steps | any(.name == "Publish run-bound private evidence" and .conclusion == "success")))) as $private_retained |
  [.jobs[] | select(
    .name == "Verify immutable GHCR builder and independent consumer evidence" and
    .status == "completed" and .conclusion == "success" and
    (.steps | any(.name == "Validate immutable source and build certificate" and .conclusion == "success")) and
    (.steps | any(.name == "Validate matching independent consumer certificate" and .conclusion == "success")) and
    (.steps | any(.name == "Export read-only preactivation evidence" and .conclusion == "success")) and
    ((.steps | any(.name == "Upload preactivation certificate only" and .conclusion == "success")) or $private_retained)
  )] | length == 1
' <<< "$jobs" >/dev/null || die "certificate_required_jobs_missing"

dir="$(mktemp -d /tmp/qit-ghcr-e3b4b-admission.XXXXXXXX)" || die "cannot_allocate_proof_dir"
chmod 0700 "$dir"
trap 'rm -rf -- "$dir"' EXIT
if ! manifest="$(ghcr_download_manifest "$cert_id" "$repo" "ismd5-ghcr-preactivation-$sha" "$dir" "ghcr-preactivation-proof.json")"; then
  python3 "$(dirname "$0")/private-release-evidence.py" fetch --kind preactivation --sha "$sha" \
    --run-id "$cert_id" --output "$dir/ghcr-preactivation-proof.json" || die "preactivation_artifact_missing"
  manifest="$dir/ghcr-preactivation-proof.json"
fi
[[ -f "$manifest" && ! -L "$manifest" &&
   "$(stat -c '%s' "$manifest")" -lt 4096 ]] || die "invalid_certificate_artifact"
jq -e --arg sha "$sha" --arg digest "$digest" --argjson build "$build" \
   --argjson consumer "$consumer" --argjson cert "$cert_id" '
  type == "object" and
  .sha == $sha and .digest == $digest and
  .build_run_id == $build and .consumer_run_id == $consumer and
  .preflight_run_id == $cert and .production_activated == false
' "$manifest" >/dev/null || die "certificate_exact_chain_mismatch"
[[ "$(gh api "repos/$repo/branches/main" --jq '.commit.sha')" == "$sha" ]] ||
  die "main_changed_during_verification"
{
  echo "admitted=true"
  echo "activation_authorized=false"
  echo "sha=$sha"
  echo "digest=$digest"
  echo "build_run_id=$build"
  echo "consumer_run_id=$consumer"
  echo "preflight_run_id=$cert_id"
} >> "$GITHUB_OUTPUT"
echo "E3B4B read-only admission PASS; production_activated=false; no activation permission granted."
