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
if [[ "$repo" != "ismd5/myapp" || ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Release target or repository rejected" >&2
  exit 1
fi

echo "deploy=false" >> "$GITHUB_OUTPUT"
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

# Never rebuild production for workflow/docs/test/CI-only bookkeeping changes.
# Any unrecognized path is production-relevant (conservative default).
production_files="$(printf '%s\n' "$changed" | grep -Ev \
  '^(\.github/|docs/|test/|CHANGELOG\.md$|DEPLOYMENT\.md$|README\.md$|scripts/ci-[^/]*$)' || true)"
if [[ -z "$production_files" ]]; then
  echo "Only CI/docs/tests changed; skipping production deployment"
  exit 0
fi

# Revalidate main CI against this exact squash-merged SHA, not a stale run.
ci_runs="$(gh api "repos/$repo/actions/workflows/ci.yml/runs?head_sha=$sha&per_page=100")"
ci_id="$(printf '%s' "$ci_runs" | jq -r --arg sha "$sha" \
  '[.workflow_runs[] | select(.head_sha == $sha and .head_branch == "main" and .event != "pull_request")] |
   sort_by(.id) | last | select(.status == "completed" and .conclusion == "success") | .id // empty')"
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
pr="$(printf '%s' "$prs" | jq -c --arg sha "$sha" --arg repo "$repo" \
  '[.[] | select(.merged_at != null and .merge_commit_sha == $sha and .base.ref == "main" and .user.login == "ismd5" and .head.repo.full_name == $repo)] | first // empty')"
[[ -n "$pr" ]] || { echo "Merged commit has no approved PR provenance" >&2; exit 1; }
pr_head="$(printf '%s' "$pr" | jq -r '.head.sha')"
pr_branch="$(printf '%s' "$pr" | jq -r '.head.ref')"
[[ "$pr_head" =~ ^[0-9a-f]{40}$ && -n "$pr_branch" ]] || { echo "Invalid PR head" >&2; exit 1; }

lab_runs="$(gh api "repos/$repo/actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&per_page=100")"
lab_id="$(printf '%s' "$lab_runs" | jq -r --arg sha "$pr_head" --arg branch "$pr_branch" \
  '[.workflow_runs[] | select(.display_title == ("Lab CI " + $sha) and .head_branch == $branch)] |
   sort_by(.id) | last | select(.status == "completed" and .conclusion == "success") | .id // empty')"
[[ "$lab_id" =~ ^[0-9]+$ ]] || { echo "Merged PR head has no successful VPS3 lab run" >&2; exit 1; }
lab_jobs="$(gh api "repos/$repo/actions/runs/$lab_id/jobs?per_page=100")"
if ! printf '%s' "$lab_jobs" | jq -e \
  '[.jobs[] | select(.name == "Quangpro system validation" and
     .status == "completed" and .conclusion == "success" and
     (.steps | any(.name == "Unit and static checks" and .conclusion == "success")) and
     (.steps | any(.name == "Verify dedicated disposable MongoDB replica set" and .conclusion == "success")) and
     (.steps | any(.name == "Database-transfer unit and MongoDB integration" and .conclusion == "success")) and
     (.steps | any(.name == "Database-transfer real Chromium regression" and .conclusion == "success")))] | length == 1' >/dev/null; then
  echo "VPS3 required tests missing, failed or skipped" >&2
  exit 1
fi

echo "deploy=true" >> "$GITHUB_OUTPUT"
echo "sha=$sha" >> "$GITHUB_OUTPUT"
echo "Production release gate passed for exact main SHA $sha after CI and VPS3 lab"
