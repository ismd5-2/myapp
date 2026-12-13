#!/usr/bin/env bash
# Stage B: fail-closed proof that the exact main commit passed its trusted
# portable GHCR build and the independent fresh-Builder cache/digest checks.
# This script is NOT a production deployment entry point.
set -Eeuo pipefail
source "$(dirname "$0")/ghcr-run-context.sh"
: "${GITHUB_REPOSITORY:?}"
: "${TARGET_SHA:?}"
: "${GH_TOKEN:?}"
: "${GITHUB_OUTPUT:?}"

repo="$GITHUB_REPOSITORY"
sha="$TARGET_SHA"
# Optional binding used by the separate workflow_run evidence consumer.
# Never substitute the latest successful build for the run that triggered it.
expected_run_id="${GHCR_GATE_EXPECTED_RUN_ID:-}"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$sha" =~ ^[0-9a-f]{40}$ ]] || exit 2
if [[ -n "$expected_run_id" ]]; then
  [[ "$expected_run_id" =~ ^[1-9][0-9]{0,18}$ ]] || exit 2
fi
echo "approved=false" >> "$GITHUB_OUTPUT"

main_sha="$(gh api "repos/$repo/branches/main" --jq '.commit.sha')"
[[ "$main_sha" == "$sha" ]] || { echo "GHCR gate rejected stale main SHA" >&2; exit 1; }

polls="${GHCR_GATE_POLL_ATTEMPTS:-70}"
interval="${GHCR_GATE_POLL_INTERVAL_SEC:-12}"
[[ "$polls" =~ ^[0-9]+$ && "$polls" -ge 1 && "$polls" -le 70 ]] || exit 2
[[ "$interval" =~ ^[0-9]+$ && "$interval" -ge 0 && "$interval" -le 12 ]] || exit 2

for (( i=1; i<=polls; i++ )); do
  runs="$(gh api "repos/$repo/actions/workflows/portable-build-ghcr.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=100")"
  found="$(jq -c --arg sha "$sha" --arg expected "$expected_run_id" '
    [.workflow_runs[] | select(
      .head_sha == $sha and .head_branch == "main" and
      .event == "workflow_dispatch" and .display_title == ("Build image for " + $sha) and
      ($expected == "" or ((.id | tostring) == $expected))
    )] | sort_by(.id) | last // empty' <<< "$runs")"
  if [[ -n "$found" ]]; then
    ghcr_authorized_run "$repo" "$found" || { echo "Unverified build actor or repository" >&2; exit 1; }
    status="$(jq -r '.status' <<< "$found")"
    result="$(jq -r '.conclusion // empty' <<< "$found")"
    run_id="$(jq -r '.id' <<< "$found")"
    [[ "$run_id" =~ ^[0-9]+$ ]] || exit 1
    if [[ "$status" == completed ]]; then
      [[ "$result" == success ]] || { echo "GHCR build failed" >&2; exit 1; }
      jobs="$(gh api "repos/$repo/actions/runs/$run_id/jobs?per_page=100")"
      if ! jq -e '
(.jobs | any(.name == "Retain private GHCR evidence" and .status == "completed" and .conclusion == "success" and
    (.steps | any(.name == "Publish run-bound private evidence" and .conclusion == "success")))) as $private_retained |
        ([.jobs[] | select(
          .name == "Verify exact main commit and VPS3 system tests" and
          .status == "completed" and .conclusion == "success" and
          (.steps | any(.name == "Verify immutable release source and required gates" and .conclusion == "success"))
        )] | length == 1) and
        ([.jobs[] | select(
          .name == "Build signed-source image and portable registry cache" and
          .status == "completed" and .conclusion == "success" and
          (.steps | any(.name == "Verify historical rollback image access" and .conclusion == "success")) and
          (.steps | any(.name == "Build and push immutable release image and portable cache" and .conclusion == "success")) and
          (.steps | any(.name == "Confirm digest is published and accessible" and .conclusion == "success")) and
          (.steps | any(.name == "Verify private digest pull and clean-builder remote cache reuse" and .conclusion == "success")) and
          (.steps | any(.name == "Certify isolated GHCR application and build-free rollback" and .conclusion == "success")) and
          (.steps | any(.name == "Certify ephemeral GHCR private pull and no-build overlay" and .conclusion == "success")) and
          (.steps | any(.name == "Certify migration-safe cross-digest GHCR rollback" and .conclusion == "success")) and
          (.steps | any(.name == "Certify App and VPS Manager cross-digest rollback" and .conclusion == "success")) and
          (.steps | any(.name == "Certify source-style image-ID to GHCR recovery" and .conclusion == "success")) and
          (.steps | any(.name == "Export verified GHCR release manifest" and .conclusion == "success")) and
          ((.steps | any(.name == "Upload verified GHCR release manifest" and .conclusion == "success")) or $private_retained)
        )] | length == 1)
      ' <<< "$jobs" >/dev/null; then
        echo "GHCR required publish/digest/cache verification steps missing" >&2
        exit 1
      fi
      # The approved immutable digest is retrieved from an artifact attached
      # to THIS successful verified run. Never trust the mutable SHA image tag
      # as a substitute for the run's actual published digest.
      proof_dir="$(mktemp -d /tmp/ismd5-ghcr-proof.XXXXXXXX)"
      trap 'rm -rf -- "$proof_dir"' EXIT
      artifact="ismd5-ghcr-release-$sha"
      if ! manifest="$(ghcr_download_manifest "$run_id" "$repo" "$artifact" "$proof_dir" "ismd5-ghcr-release.json")"; then
        python3 "$(dirname "$0")/private-release-evidence.py" fetch --kind build --sha "$sha" \
          --run-id "$run_id" --output "$proof_dir/ismd5-ghcr-release.json" ||
          { echo "Verified GHCR release manifest is unavailable" >&2; exit 1; }
        manifest="$proof_dir/ismd5-ghcr-release.json"
      fi
      [[ -f "$manifest" && ! -L "$manifest" ]] ||
        { echo "GHCR release manifest missing" >&2; exit 1; }
      jq -e --arg sha "$sha" --argjson run_id "$run_id" '
        .sha == $sha and .run_id == $run_id and
        (.digest | type == "string") and
        (.digest | test("^sha256:[0-9a-f]{64}$"))
      ' "$manifest" >/dev/null ||
        { echo "GHCR run artifact SHA, digest or run ID mismatch" >&2; exit 1; }
      digest="$(jq -r '.digest' "$manifest")"
      echo "approved=true" >> "$GITHUB_OUTPUT"
      echo "sha=$sha" >> "$GITHUB_OUTPUT"
      echo "digest=$digest" >> "$GITHUB_OUTPUT"
      echo "build_run_id=$run_id" >> "$GITHUB_OUTPUT"
      echo "Exact-main GHCR evidence passed (run $run_id)"
      exit 0
    fi
  fi
  sleep "$interval"
done
echo "No completed, trusted, successful GHCR build found for exact main SHA" >&2
exit 1
