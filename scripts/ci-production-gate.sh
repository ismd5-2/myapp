#!/usr/bin/env bash
# Authorize a production deploy for exactly one merged, fully tested main commit.
# Deliberately fail closed: no PR provenance / CI / VPS3 lab evidence => no deploy.
set -Eeuo pipefail

: "${GITHUB_REPOSITORY:?GitHub repository is required}"
: "${TARGET_SHA:?Target SHA is required}"
: "${GITHUB_OUTPUT:?GitHub job output is required}"
: "${GH_TOKEN:?GitHub API token is required}"

repo="$GITHUB_REPOSITORY"
sha="$TARGET_SHA"
if [[ ! "$repo" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$ || ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Release target or repository rejected" >&2
  exit 1
fi

echo "deploy=false" >> "$GITHUB_OUTPUT"
identity="$(gh api "repos/$repo")"
printf '%s' "$identity" | jq -e --arg repo "$repo" \
  '.id == 1414460988 and .private == true and .full_name == $repo' >/dev/null || {
  echo "Canonical private repository identity rejected" >&2; exit 1;
}
main_sha="$(gh api "repos/$repo/branches/main" --jq '.commit.sha')"
if [[ "$main_sha" != "$sha" ]]; then
  echo "Refusing stale main commit; expected $main_sha" >&2
  exit 1
fi
if [[ "$(git rev-parse HEAD)" != "$sha" ]]; then
  echo "Checkout does not match verified target" >&2
  exit 1
fi
git rev-parse "$sha^" >/dev/null || { echo "Missing verified first-parent history" >&2; exit 1; }
changed="$(git diff --name-only "$sha^" "$sha")"
if [[ -z "$changed" ]]; then
  echo "No files changed; production deploy unnecessary"
  exit 0
fi

# Production-relevant scope is determined on VPS1 by comparing the actual
# deployed release against the exact target main commit. Comparing only
# target^..target would miss backlog code merged before CI policy activation.
# Do not short-circuit this gate for CI-only commits: their parents may contain
# pending application changes that have never reached production.

# Revalidate main CI against this exact squash-merged SHA, not a stale run.
# CI launches this workflow with GITHUB_TOKEN before its own run transitions to
# completed. Wait briefly for exact-main CI to become successful; fail closed.
CI_POLL_ATTEMPTS="${CI_POLL_ATTEMPTS:-30}"
CI_POLL_INTERVAL_SEC="${CI_POLL_INTERVAL_SEC:-5}"
[[ "$CI_POLL_ATTEMPTS" =~ ^[0-9]+$ && "$CI_POLL_ATTEMPTS" -ge 1 && "$CI_POLL_ATTEMPTS" -le 30 ]] || exit 2
[[ "$CI_POLL_INTERVAL_SEC" =~ ^[0-9]+$ && "$CI_POLL_INTERVAL_SEC" -ge 0 && "$CI_POLL_INTERVAL_SEC" -le 5 ]] || exit 2
ci_id=""
for attempt in $(seq 1 "$CI_POLL_ATTEMPTS"); do
  ci_runs="$(gh api "repos/$repo/actions/workflows/ci.yml/runs?head_sha=$sha&per_page=100")"
  ci_id="$(printf '%s' "$ci_runs" | jq -r --arg sha "$sha" \
    '[.workflow_runs[] | select(.head_sha == $sha and .head_branch == "main" and
      .event != "pull_request" and .conclusion != "cancelled")] | sort_by(.id) | last |
     select(.status == "completed" and .conclusion == "success") | .id // empty')"
  [[ "$ci_id" =~ ^[0-9]+$ ]] && break
  sleep "$CI_POLL_INTERVAL_SEC"
done
[[ "$ci_id" =~ ^[0-9]+$ ]] || { echo "Exact main SHA has no successful CI run" >&2; exit 1; }
ci_jobs="$(gh api "repos/$repo/actions/runs/$ci_id/jobs?per_page=100")"
if ! printf '%s' "$ci_jobs" | jq -e \
  '([.jobs[] | select(.name == "Fast checks" and .status == "completed" and .conclusion == "success")] | length == 1) and
   ([.jobs[] | select(.name == "Native contract tests" and .status == "completed" and .conclusion == "success")] | length == 1)' >/dev/null; then
  echo "Main CI has incomplete/failed required jobs" >&2
  exit 1
fi

# Only code reaching main through an eligible PR with VPS3 test evidence may deploy.
prs="$(gh api "repos/$repo/commits/$sha/pulls?per_page=100")"
pr="$(printf '%s' "$prs" | jq -c --arg sha "$sha" --arg owner "${repo%%/*}" --arg repo "$repo" \
  '[.[] | select(.merged_at != null and .merge_commit_sha == $sha and .base.ref == "main" and (.user.login == "isbase64" or .user.login == "isrsa" or .user.login == "issha-1" or .user.login == "ismd5" or .user.login == "issha2" or .user.login == "issha3" or .user.login == $owner) and .head.repo.full_name == $repo)] | first // empty')"
# GitHub's commit-to-PR association index can lag behind the canonical
# merged PR record. Accept only one recent, already-merged PR whose GitHub
# metadata names this exact merge SHA and the approved source repository.
# An empty, ambiguous or mismatched result still fails closed.
if [[ -z "$pr" ]]; then
  echo "Commit association index empty; verifying exact merged PR metadata"
  closed="$(gh api "repos/$repo/pulls?state=closed&sort=updated&direction=desc&per_page=100")"
  pr="$(printf '%s' "$closed" | jq -c --arg sha "$sha" --arg owner "${repo%%/*}" --arg repo "$repo" \
    '[.[] | select(.merged_at != null and .merge_commit_sha == $sha and .base.ref == "main" and
      (.user.login == "isbase64" or .user.login == "isrsa" or .user.login == "issha-1" or .user.login == "ismd5" or .user.login == "issha2" or .user.login == "issha3" or .user.login == $owner) and
      .head.repo.full_name == $repo)] | if length == 1 then .[0] else empty end')"
fi
[[ -n "$pr" ]] || { echo "Merged commit has no approved PR provenance" >&2; exit 1; }
pr_head="$(printf '%s' "$pr" | jq -r '.head.sha')"
pr_branch="$(printf '%s' "$pr" | jq -r '.head.ref')"
[[ "$pr_head" =~ ^[0-9a-f]{40}$ && -n "$pr_branch" ]] || { echo "Invalid PR head" >&2; exit 1; }

check_lab_jobs() {
  local id="$1"
  [[ "$id" =~ ^[0-9]+$ ]] || return 1
  local details
  details="$(gh api "repos/$repo/actions/runs/$id/jobs?per_page=100")" || return 1
  printf '%s' "$details" | jq -e \
    '[.jobs[] | select(.name == "Quangpro system validation" and
      .status == "completed" and .conclusion == "success" and
      (.steps | any(.name == "Verify exact PR head and normalize tracked file modes" and .conclusion == "success")) and
      (.steps | any(.name == "Unit and static checks" and .conclusion == "success")) and
      (.steps | any(.name == "Verify dedicated disposable MongoDB replica set" and .conclusion == "success")) and
      (.steps | any(.name == "Database-transfer unit and MongoDB integration" and .conclusion == "success")) and
      (.steps | any(.name == "Database-transfer real Chromium regression" and .conclusion == "success")))] | length == 1' >/dev/null
}

# Independently validate the final merged main SHA on VPS3 before production.
# A successful main CI explicitly dispatches this full suite using GITHUB_TOKEN;
# workflow_dispatch is supported even for multi-stage workflow chains.
# PR checks authorize auto-merge; they do NOT authorize deployment of a
# different squash-merge SHA or untested application changes left in backlog.
# This also safely supports historical PRs merged before VPS3 CI existed.
echo "Waiting for mandatory full post-merge VPS3 lab on exact main SHA $sha"
verified=0
LAB_POLL_ATTEMPTS="${LAB_POLL_ATTEMPTS:-70}"
LAB_POLL_INTERVAL_SEC="${LAB_POLL_INTERVAL_SEC:-12}"
[[ "$LAB_POLL_ATTEMPTS" =~ ^[0-9]+$ && "$LAB_POLL_ATTEMPTS" -ge 1 && "$LAB_POLL_ATTEMPTS" -le 70 ]] || exit 2
[[ "$LAB_POLL_INTERVAL_SEC" =~ ^[0-9]+$ && "$LAB_POLL_INTERVAL_SEC" -ge 0 && "$LAB_POLL_INTERVAL_SEC" -le 12 ]] || exit 2
for attempt in $(seq 1 "$LAB_POLL_ATTEMPTS"); do
  lab_runs="$(gh api "repos/$repo/actions/workflows/quangpro-lab-ci.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=100")"
  lab_record="$(printf '%s' "$lab_runs" | jq -c --arg sha "$sha" --arg owner "${repo%%/*}" \
    '[.workflow_runs[] | select(.head_sha == $sha and
      .head_branch == "main" and .event == "workflow_dispatch" and
      (.actor.login == "github-actions[bot]" or (.actor.login == "isbase64" or .actor.login == "isrsa" or .actor.login == "issha-1" or .actor.login == "ismd5" or .actor.login == "issha2" or .actor.login == "issha3" or .actor.login == $owner)) and
      .display_title == ("Lab CI " + $sha))] | sort_by(.id) | last // empty')"
  if [[ -n "$lab_record" ]]; then
    status="$(printf '%s' "$lab_record" | jq -r '.status')"
    conclusion="$(printf '%s' "$lab_record" | jq -r '.conclusion // empty')"
    lab_id="$(printf '%s' "$lab_record" | jq -r '.id')"
    if [[ "$status" == "completed" ]]; then
      if [[ "$conclusion" == "success" ]] && check_lab_jobs "$lab_id"; then
        echo "Exact merged main SHA $sha passed full post-merge VPS3 lab run $lab_id"
        verified=1
        break
      fi
      echo "Post-merge VPS3 lab failed or skipped required checks (run $lab_id)" >&2
      exit 1
    fi
  fi
  sleep "$LAB_POLL_INTERVAL_SEC"
done
[[ "$verified" == 1 ]] || { echo "Timed out awaiting exact-main VPS3 lab evidence" >&2; exit 1; }

echo "deploy=true" >> "$GITHUB_OUTPUT"
echo "sha=$sha" >> "$GITHUB_OUTPUT"
echo "Production release gate passed for exact main SHA $sha after CI and VPS3 lab"
