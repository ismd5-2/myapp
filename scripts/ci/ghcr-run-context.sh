#!/usr/bin/env bash
# The workflow run comes from the GitHub API for this repository. A person
# dispatching on behalf of an organization needs current write permission.
ghcr_authorized_run() {
  local repo="$1" run="$2" login actor_id
  [[ "${GITHUB_REPOSITORY_ID:-}" =~ ^[1-9][0-9]{0,15}$ ]] || return 1
  jq -e --arg id "$GITHUB_REPOSITORY_ID" --arg repo "$repo" '
    (.repository.id | tostring) == $id and .repository.full_name == $repo and
    (.head_repository.id | tostring) == $id' <<< "$run" >/dev/null || return 1
  login="$(jq -er '.actor.login' <<< "$run")" || return 1
  if [[ "$login" == 'github-actions[bot]' || "$login" == "${repo%%/*}" ]]; then return 0; fi
  [[ "$login" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$ ]] || return 1
  actor_id="$(jq -er '.actor.id | select(type == "number" and . > 0 and . == floor)' <<< "$run")" || return 1
  gh api "repos/$repo/collaborators/$login/permission" | jq -e --argjson id "$actor_id" '
    .user.id == $id and (.permission == "write" or .permission == "admin")' >/dev/null
}

# Historical Actions artifacts retain the names used by their producer.
# Always stay on the authorized run. A downloaded, invalid manifest is an
# error in the caller and must not trigger a search for another proof.
ghcr_download_manifest() {
  local run="$1" repo="$2" artifact="$3" dest="$4" file="$5"
  if gh run download "$run" --repo "$repo" --name "$artifact" --dir "$dest" >/dev/null 2>&1; then
    printf '%s/%s\n' "$dest" "$file"
    return 0
  fi
  local legacy="$dest/historical"
  mkdir -m 0700 "$legacy" || return 1
  gh run download "$run" --repo "$repo" --name "${artifact/#ismd5-/quangit-}" --dir "$legacy" >/dev/null 2>&1 || return 1
  printf '%s/%s\n' "$legacy" "${file/#ismd5-/quangit-}"
}
