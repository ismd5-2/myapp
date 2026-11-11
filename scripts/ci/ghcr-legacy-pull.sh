#!/usr/bin/env bash
# Read only the fixed historical rollback image; never publish or change labels.
set -Eeuo pipefail
set +x
umask 077
die() { printf 'Legacy GHCR pull BLOCKED: %s\n' "$1" >&2; exit 1; }
[[ $# == 0 ]] || die arguments_rejected
[[ "$(hostname -s)" == quangpro && "$(id -un)" == quangit-builder ]] || die dedicated_lab_builder_required
[[ "${GITHUB_REPOSITORY:-}" == isbase64/myapp && "${GITHUB_REPOSITORY_ID:-}" == 1414460988 &&
   "${GITHUB_REF:-}" == refs/heads/main && "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ &&
   "${TARGET_SHA:-}" == "$GITHUB_SHA" ]] || die exact_main_context_required
[[ -n "${GHCR_LEGACY_READ_TOKEN:-}" && "$GHCR_LEGACY_READ_TOKEN" != *$'\n'* &&
   "$GHCR_LEGACY_READ_TOKEN" != *$'\r'* ]] || die repository_secret_GHCR_LEGACY_READ_TOKEN_required
[[ "${RUNNER_TEMP:-}" == /* && -d "$RUNNER_TEMP" && ! -L "$RUNNER_TEMP" ]] || die private_runner_temp_required
command -v docker >/dev/null || die docker_required
config="$(mktemp -d "$RUNNER_TEMP/qit-legacy-pull.XXXXXXXX")"
chmod 0700 "$config"
cleanup() { rm -rf -- "$config"; }
trap cleanup EXIT
# The caller's short-lived write-token config is never read, replaced or removed.
# The legacy token appears only on login stdin and in this temporary private config.
if ! printf '%s\n' "$GHCR_LEGACY_READ_TOKEN" |
  docker --host=unix:///var/run/docker.sock --config "$config" login ghcr.io \
    --username ismd5 --password-stdin >"$config/login.private.log" 2>&1; then
  die legacy_registry_authentication_failed
fi
image=ghcr.io/ismd5/myapp@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660
if ! docker --host=unix:///var/run/docker.sock --config "$config" pull --platform linux/amd64 "$image" \
  >"$config/pull.private.log" 2>&1; then
  die legacy_digest_pull_failed
fi
revision="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')"
source="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.source"}}')"
platform="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{.Os}}/{{.Architecture}}')"
[[ "$revision" == b851379fa3f09b6f9eca0d05b477e61dd34b7aea &&
   "$source" == https://github.com/ismd5/myapp && "$platform" == linux/amd64 ]] || die historical_image_identity_mismatch
printf '%s\n' 'Historical private rollback digest and original source identity verified'
