#!/usr/bin/env bash
# Load only a fully pinned pair. The historical certificate is usable only
# when its registry repository was explicitly selected by an administrator.
rollback_repository="${GHCR_ROLLBACK_REPOSITORY:-${GITHUB_REPOSITORY:?GitHub repository required}}"
[[ "$rollback_repository" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$ &&
   "${rollback_repository#*/}" != . && "${rollback_repository#*/}" != .. ]] || die invalid_rollback_source
previous_sha="${GHCR_ROLLBACK_SHA:-}"
previous_digest="${GHCR_ROLLBACK_DIGEST:-}"
if [[ -z "$previous_sha" && -z "$previous_digest" && -n "${GHCR_ROLLBACK_REPOSITORY:-}" ]]; then
  previous_sha=b851379fa3f09b6f9eca0d05b477e61dd34b7aea
  previous_digest=sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660
fi
[[ "$previous_sha" =~ ^[a-f0-9]{40}$ && "$previous_digest" =~ ^sha256:[a-f0-9]{64}$ &&
   "$previous_sha" != "${TARGET_SHA:-}" ]] || die invalid_rollback_pair
