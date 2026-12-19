#!/usr/bin/env bash
# Authorize a production deploy for exactly one merged, fully tested main commit.
# Require PR provenance, CI and system Lab evidence before deployment.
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
repo_id="${GITHUB_REPOSITORY_ID:-}"
[[ "$repo_id" =~ ^[1-9][0-9]{0,15}$ ]] || { echo "Missing repository identity" >&2; exit 1; }
public_source="$(printf '%s' "$identity" | jq -er --arg repo "$repo" --argjson id "$repo_id" '
  select(.id == $id and .full_name == $repo and .owner.login == ($repo | split("/")[0]) and
    (.owner.type == "User" or .owner.type == "Organization") and .default_branch == "main" and
    .fork == false and .archived == false and .disabled != true) |
  if .private == true and .visibility == "private" then "false"
  elif .private == false and .visibility == "public" then "true"
  else empty end')" || {
  echo "Canonical release repository identity rejected" >&2; exit 1;
}
owner_type="$(jq -r '.owner.type' <<<"$identity")"
# Use the current owner ID from the verified repository, never a mutable login.
# Missing or malformed identity is not evidence of an authorized owner.
owner_id="$(printf '%s' "$identity" | jq -er \
  '.owner.id | select(type == "number" and . > 0 and . == floor and . <= 9007199254740991)')" || {
  echo "Repository owner ID missing or invalid" >&2; exit 1;
}
if [[ -n "${GITHUB_REPOSITORY_OWNER_ID:-}" && "$owner_id" != "$GITHUB_REPOSITORY_OWNER_ID" ]]; then
  echo "Repository owner changed" >&2; exit 1
fi
if [[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && "${GITHUB_ACTOR:-}" != 'github-actions[bot]' ]]; then
  actor="${GITHUB_ACTOR:-}"
  actor_id="${GITHUB_ACTOR_ID:-}"
  [[ "$actor_id" =~ ^[1-9][0-9]{0,15}$ ]] || { echo "Release dispatch denied: invalid_actor_id" >&2; exit 1; }
  if [[ "$actor" == *'[bot]' ]]; then
    # The host verifies App/installation/repository binding before publishing
    # this protected variable. Require BOTH exact Actions actor fields, never
    # infer trust from a suffix, caller input, or a hardcoded installation.
    if ! node -e '
      const p = require(require("node:path").resolve(process.argv[1]));
      const identity = p.editorIdentity();
      process.exit(identity && identity.botLogin === process.env.GITHUB_ACTOR &&
        String(identity.botId) === process.env.GITHUB_ACTOR_ID ? 0 : 1);
    ' "$(dirname "$0")/ci-editor-policy.cjs"; then
      echo "Release dispatch denied: unverified_github_app_actor" >&2
      exit 1
    fi
    echo "Release dispatch actor: verified repository GitHub App"
  else
    [[ "$actor" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$ ]] || { echo "Release dispatch denied: invalid_actor_login" >&2; exit 1; }
    if ! gh api "repos/$repo/collaborators/$actor/permission" | jq -e --argjson id "$actor_id" '
      .user.id == $id and (.permission == "admin" or .permission == "write")' >/dev/null; then
      echo "Release dispatch denied: collaborator_write_permission_required" >&2
      exit 1
    fi
    echo "Release dispatch actor: verified repository collaborator"
  fi
fi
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
  'def passed($name): any(.steps[]?; .name == $name and .conclusion == "success");
   ([.jobs[] | select(.name == "Fast checks" and .status == "completed" and .conclusion == "success")] | length == 1) and
   ([.jobs[] | select(.name == "Native contract tests" or .name == "CI scope and admission routing")] |
     length == 1 and all(.[]; .status == "completed" and .conclusion == "success" and
       (if .name == "Native contract tests" then passed("Run native Kotlin contract and TLS tests")
        else passed("Determine conservative PR contract scope") and passed("Select exact-head admission backend") end)))' >/dev/null; then
  echo "Main CI has incomplete/failed required jobs" >&2
  exit 1
fi

# An owner transfer does not confer indefinite access on former users.
# Verify the current repository permissions for non-owner authors.
editor_bot_id="$(node -e 'const p=require(require("node:path").resolve(process.argv[1]));console.log(p.editorIdentity()?.botId || 0)' "$(dirname "$0")/ci-editor-policy.cjs")"
approved_merge() {
  local candidate author permission
  candidate="$(jq -c --arg sha "$sha" --arg repo "$repo" --argjson repo_id "$repo_id" --argjson public "$public_source" --argjson editor_id "$editor_bot_id" '
    [.[] | select(.merged_at != null and .merge_commit_sha == $sha and .base.ref == "main" and
      .base.repo.id == $repo_id and .head.repo.id == $repo_id and
      (($public | not) or (.base.repo.full_name == $repo and .head.repo.full_name == $repo)) and
      ((.user.id == $editor_id and $editor_id > 0 and .user.type == "Bot" and (.head.ref | test("^editor/[a-f0-9]{24}$"))) or
        (.user.type == "User" and (.user.id | type) == "number" and .user.id > 0)))] |
    if length == 1 then .[0] elif length > 1 then error("Ambiguous approved PR provenance") else empty end')" || return 1
  [[ -n "$candidate" ]] || return 0
  if ! jq -e --argjson owner_id "$owner_id" '.user.type == "Bot" or .user.id == $owner_id' <<<"$candidate" >/dev/null; then
    author="$(jq -er '.user.login | select(test("^[A-Za-z0-9-]+$"))' <<<"$candidate")" || return 1
    permission="$(gh api "repos/$repo/collaborators/$author/permission")" || return 0
    jq -e --argjson id "$(jq '.user.id' <<<"$candidate")" \
      '.user.id == $id and (.permission == "admin" or .permission == "write")' <<<"$permission" >/dev/null || return 0
  fi
  printf '%s\n' "$candidate"
}

# Try the closed PR records if GitHub's commit-to-PR association index lags.
prs="$(gh api "repos/$repo/commits/$sha/pulls?per_page=100")"
pr="$(printf '%s' "$prs" | approved_merge)"
if [[ -z "$pr" ]]; then
  echo "Commit association index empty; verifying exact merged PR metadata"
  closed="$(gh api "repos/$repo/pulls?state=closed&sort=updated&direction=desc&per_page=100")"
  pr="$(printf '%s' "$closed" | approved_merge)"
fi
[[ -n "$pr" ]] || { echo "Merged commit has no approved PR provenance" >&2; exit 1; }
pr_head="$(printf '%s' "$pr" | jq -r '.head.sha')"
pr_branch="$(printf '%s' "$pr" | jq -r '.head.ref')"
[[ "$pr_head" =~ ^[0-9a-f]{40}$ && -n "$pr_branch" ]] || { echo "Invalid PR head" >&2; exit 1; }
# App provenance is never inferred from a bot name or editor branch alone.
# Fetch full PR detail (including merged_by) and exact PR CI job attempt.
if [[ "$(printf '%s' "$pr" | jq -r '.user.type')" == "Bot" ]]; then
  pr_number="$(printf '%s' "$pr" | jq -er '.number | select(type == "number" and . > 0 and . == floor)')"
  node "$(dirname "$0")/ci-editor-policy.cjs" "$repo" "$sha" "$pr_number" "$owner_id" || exit 1
fi

latest_main_lab() {
  local runs
  runs="$(gh api "repos/$repo/actions/workflows/quangpro-lab-ci.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=100")" || return 1
  printf '%s' "$runs" | jq -c --arg sha "$sha" --argjson owner_id "$owner_id" --arg owner_type "$owner_type" \
    '[.workflow_runs[] | select(.head_sha == $sha and
      .head_branch == "main" and .event == "workflow_dispatch" and
      (.actor.login == "github-actions[bot]" or .actor.id == $owner_id or ($owner_type == "Organization" and .actor.type == "User")) and
      .display_title == ("Lab CI " + $sha))] | sort_by(.id) | last // empty'
}

check_lab_jobs() {
  local id="$1" run_attempt="$2"
  [[ "$id" =~ ^[1-9][0-9]*$ && "$run_attempt" =~ ^[1-9][0-9]*$ ]] || return 1
  local details
  details="$(gh api "repos/$repo/actions/runs/$id/attempts/$run_attempt/jobs?per_page=100")" || return 1
  printf '%s' "$details" | jq -e --argjson id "$id" --argjson attempt "$run_attempt" \
    '(.total_count == (.jobs | length)) and
    all(.jobs[]; .run_id == $id and .run_attempt == $attempt) and
    ([.jobs[] | select(.name == "Quangpro system validation" and
      .status == "completed" and .conclusion == "success" and
      (.runner_id | type == "number" and . > 0) and .labels == ["ubuntu-24.04"] and
      (.steps | any(.name == "Verify isolated lab runner identity" and .conclusion == "success")) and
      (.steps | any(.name == "Install locked dependencies without lifecycle scripts" and .conclusion == "success")) and
      (.steps | any(.name == "Verify exact PR head and normalize tracked file modes" and .conclusion == "success")) and
      (.steps | any(.name == "Unit and static checks" and .conclusion == "success")) and
      (.steps | any(.name == "Verify dedicated disposable MongoDB replica set" and .conclusion == "success")) and
      (.steps | any(.name == "Database-transfer unit and MongoDB integration" and .conclusion == "success")) and
      (.steps | any(.name == "Database-transfer real Chromium regression" and .conclusion == "success")))] | length == 1)' >/dev/null
}

# Independently verify reusable full PR lab evidence. The resolver binds the
# approved merged PR and latest successful attempt to an identical Git tree;
# a successful PR check alone never authorizes a different source tree.
# Main lab remains the fallback for changed source/policy or unavailable proof.
verify_pr_lab() {
  pr_lab="$(node "$(dirname "$0")/ci-pr-lab-evidence.cjs" "$repo" "$sha")"
  printf '%s' "$pr_lab" | jq -e 'type == "object" and (.reusable | type == "boolean")' >/dev/null || {
    echo "Malformed PR lab evidence decision" >&2; exit 1;
  }
  reuse_pr="$(printf '%s' "$pr_lab" | jq -r '.reusable')"
  if [[ "$reuse_pr" == true ]]; then
    printf '%s' "$pr_lab" | jq -e '
      def positive: type == "number" and . > 0 and . == floor and . <= 9007199254740991;
      (.runId | positive) and (.runAttempt | positive) and (.prNumber | positive) and
      (.prHead | type == "string" and test("^[0-9a-f]{40}$")) and
      (.tree | type == "string" and test("^[0-9a-f]{40}$"))' >/dev/null || {
      echo "Incomplete reusable PR lab evidence" >&2; exit 1;
    }
    tested_pr="$(printf '%s' "$pr_lab" | jq -r '.prNumber')"
    [[ "$tested_pr" == "$(printf '%s' "$pr" | jq -r '.number')" ]] || {
      echo "Reusable PR lab belongs to a different merged PR" >&2; exit 1;
    }
    tested_head="$(printf '%s' "$pr_lab" | jq -r '.prHead')"
    tested_tree="$(printf '%s' "$pr_lab" | jq -r '.tree')"
    [[ "$tested_head" == "$pr_head" && "$tested_tree" == "$(git rev-parse "$sha^{tree}")" ]] || {
      echo "Reusable PR lab does not match the approved PR and checked-out main tree" >&2; exit 1;
    }
  else
    printf '%s' "$pr_lab" | jq -r '"Full post-merge system Lab required: \(.reason)."'
  fi
}

echo "Verifying full system Lab evidence for exact main SHA $sha"
verified=0
pr_lab_checked=0
reuse_pr=false
LAB_POLL_ATTEMPTS="${LAB_POLL_ATTEMPTS:-70}"
LAB_POLL_INTERVAL_SEC="${LAB_POLL_INTERVAL_SEC:-12}"
[[ "$LAB_POLL_ATTEMPTS" =~ ^[0-9]+$ && "$LAB_POLL_ATTEMPTS" -ge 1 && "$LAB_POLL_ATTEMPTS" -le 70 ]] || exit 2
[[ "$LAB_POLL_INTERVAL_SEC" =~ ^[0-9]+$ && "$LAB_POLL_INTERVAL_SEC" -ge 0 && "$LAB_POLL_INTERVAL_SEC" -le 12 ]] || exit 2
for attempt in $(seq 1 "$LAB_POLL_ATTEMPTS"); do
  lab_record="$(latest_main_lab)"
  if [[ -n "$lab_record" ]]; then
    status="$(printf '%s' "$lab_record" | jq -r '.status')"
    conclusion="$(printf '%s' "$lab_record" | jq -r '.conclusion // empty')"
    lab_id="$(printf '%s' "$lab_record" | jq -r '.id')"
    if [[ "$status" == "completed" ]]; then
      lab_attempt="$(printf '%s' "$lab_record" | jq -er '.run_attempt | select(type == "number" and . > 0 and . == floor)')"
      if [[ "$conclusion" == "success" ]] && check_lab_jobs "$lab_id" "$lab_attempt"; then
        # A rerun can change the current attempt while jobs are being read.
        # Bind the proof and reported attempt to the same unchanged run record.
        fresh_lab="$(gh api "repos/$repo/actions/runs/$lab_id")"
        if ! printf '%s' "$fresh_lab" | jq -e --argjson expected "$lab_record" '
          def identity: {id, run_attempt, head_sha, head_branch, event, display_title,
            actor: .actor.id, actor_login: .actor.login, status, conclusion};
          identity == ($expected | identity)' >/dev/null; then
          echo "Main lab run changed during evidence verification" >&2
          exit 1
        fi
        latest_lab="$(latest_main_lab)"
        if ! printf '%s' "$latest_lab" | jq -e --argjson expected "$lab_record" '
          [.id, .run_attempt, .status, .conclusion] ==
            [$expected.id, $expected.run_attempt, $expected.status, $expected.conclusion]' >/dev/null; then
          echo "Main lab run was superseded during evidence verification" >&2
          exit 1
        fi
        echo "Exact merged main SHA $sha passed full post-merge system Lab run $lab_id"
        echo "lab_evidence_source=main" >> "$GITHUB_OUTPUT"
        echo "lab_run_id=$lab_id" >> "$GITHUB_OUTPUT"
        echo "lab_run_attempt=$lab_attempt" >> "$GITHUB_OUTPUT"
        echo "tested_sha=$sha" >> "$GITHUB_OUTPUT"
        printf 'tested_tree=%s\n' "$(git rev-parse "$sha^{tree}")" >> "$GITHUB_OUTPUT"
        verified=1
        break
      fi
      echo "Post-merge system Lab failed or skipped required checks (run $lab_id)" >&2
      exit 1
    fi
  else
    # Do not resolve PR proof before a potentially long wait for explicit main
    # evidence. Cache only an unusable decision; a reusable proof is consumed
    # immediately after its fresh run/attempt, PR and main checks.
    if [[ "$pr_lab_checked" == 0 ]]; then
      verify_pr_lab
      pr_lab_checked=1
    fi
    if [[ "$reuse_pr" == true ]]; then
      # The PR resolver performs several API reads. Respect a main Lab that
      # appeared during those reads, and discard this now-stale PR decision.
      intervening_main_lab="$(latest_main_lab)"
      if [[ -n "$intervening_main_lab" ]]; then
        reuse_pr=false
        pr_lab_checked=0
        continue
      fi
      lab_id="$(printf '%s' "$pr_lab" | jq -r '.runId')"
      lab_attempt="$(printf '%s' "$pr_lab" | jq -r '.runAttempt')"
      echo "Reused full PR lab run $lab_id attempt $lab_attempt for identical main tree $tested_tree (tested PR SHA $tested_head)"
      echo "lab_evidence_source=pull_request" >> "$GITHUB_OUTPUT"
      echo "lab_run_id=$lab_id" >> "$GITHUB_OUTPUT"
      echo "lab_run_attempt=$lab_attempt" >> "$GITHUB_OUTPUT"
      echo "tested_sha=$tested_head" >> "$GITHUB_OUTPUT"
      echo "tested_tree=$tested_tree" >> "$GITHUB_OUTPUT"
      verified=1
      break
    fi
  fi
  sleep "$LAB_POLL_INTERVAL_SEC"
done
[[ "$verified" == 1 ]] || { echo "Timed out awaiting exact-main system Lab evidence" >&2; exit 1; }

# The main tip may advance while waiting on a fallback lab or API response.
[[ "$(gh api "repos/$repo/branches/main" --jq '.commit.sha')" == "$sha" ]] || {
  echo "Main advanced during release evidence verification" >&2; exit 1;
}

echo "deploy=true" >> "$GITHUB_OUTPUT"
echo "sha=$sha" >> "$GITHUB_OUTPUT"
echo "public_source=$public_source" >> "$GITHUB_OUTPUT"
echo "Production release gate passed for exact main SHA $sha after CI and system Lab"
