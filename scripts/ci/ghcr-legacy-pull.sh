#!/usr/bin/env bash
# Read only the approved immutable rollback image; never publish or change labels.
set -Eeuo pipefail
set +x
umask 077
die() { printf 'Legacy GHCR pull BLOCKED: %s\n' "$1" >&2; exit 1; }
[[ $# == 0 ]] || die arguments_rejected
source "$(dirname "${BASH_SOURCE[0]}")/ghcr-hosted-builder.sh"
[[ "$(hostname -s)" == "${ISMD5_BUILDER_HOST:-quangpro}" && "$(id -un)" == ismd5-builder ]] || ghcr_hosted_builder || die dedicated_lab_builder_required
source "$(dirname "${BASH_SOURCE[0]}")/ghcr-rollback-source.sh"
[[ "${GITHUB_REPOSITORY_ID:-}" =~ ^[1-9][0-9]{0,15}$ &&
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
    --username "${rollback_repository%%/*}" --password-stdin >"$config/login.private.log" 2>&1; then
  die legacy_registry_authentication_failed
fi
image=ghcr.io/${rollback_repository,,}@$previous_digest
if ! docker --host=unix:///var/run/docker.sock --config "$config" pull --platform linux/amd64 "$image" \
  >"$config/pull.private.log" 2>&1; then
  die legacy_digest_pull_failed
fi
revision="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')"
source="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.source"}}')"
platform="$(docker --host=unix:///var/run/docker.sock --config "$config" image inspect "$image" --format '{{.Os}}/{{.Architecture}}')"
[[ "$revision" == "$previous_sha" &&
   "$source" == "https://github.com/$rollback_repository" && "$platform" == linux/amd64 ]] || die historical_image_identity_mismatch
printf '%s\n' 'Historical private rollback digest and original source identity verified'
