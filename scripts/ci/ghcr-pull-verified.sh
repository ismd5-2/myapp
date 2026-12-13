#!/usr/bin/env bash
# Stage B: authenticate privately, pull and verify a pre-approved GHCR image.
# Deliberately DOES NOT start containers, mutate Git, touch Fleet or deploy.
set +x
set -Eeuo pipefail
umask 077

die() { printf 'GHCR pull preflight: %s\n' "$*" >&2; exit 1; }
usage() {
  echo "Usage: $0 --sha <40-hex> --digest sha256:<64-hex> --username <github-login> --output <new-absolute-file> (token on stdin)" >&2
  exit 2
}

sha="" digest="" username="" output=""
while (( $# )); do
  case "$1" in
    --sha) (( $# >= 2 )) || usage; sha="$2"; shift 2 ;;
    --digest) (( $# >= 2 )) || usage; digest="$2"; shift 2 ;;
    --username) (( $# >= 2 )) || usage; username="$2"; shift 2 ;;
    --output) (( $# >= 2 )) || usage; output="$2"; shift 2 ;;
    *) usage ;;
  esac
done
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || usage
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || usage
[[ "$username" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ || "$username" == "github-actions[bot]" ]] || usage
[[ "$output" == /* && "$output" != *$'\n'* ]] || usage
[[ -d "$(dirname "$output")" && ! -e "$output" && ! -L "$output" ]] ||
  die "Output must be a new path in an existing directory"

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
helper="$script_dir/ghcr-compose-override.sh"
[[ -f "$helper" ]] || die "Trusted override generator missing"
command -v docker >/dev/null || die "Docker is not installed"

# Docker CLI auth files are transient, never written to $HOME/.docker.
auth_dir="$(mktemp -d /tmp/ismd5-ghcr-auth.XXXXXXXX)" || die "Cannot allocate temporary Docker config"
chmod 0700 "$auth_dir"
cleanup() {
  rm -f -- "$auth_dir/config.json" || true
  rmdir -- "$auth_dir" 2>/dev/null || rm -rf -- "$auth_dir"
}
trap cleanup EXIT

# The SSH caller must use a short-lived job token supplied on stdin and must
# NOT use 'set -x'. Never put the token on argv or in the output file.
token=""
IFS= read -r token || [[ -n "$token" ]] || die "Token required on stdin"
[[ -n "$token" && "$token" != *$'\r'* ]] || die "Empty or malformed token"
if ! printf '%s\n' "$token" |
  docker --config "$auth_dir" login ghcr.io --username "$username" --password-stdin >/dev/null 2>&1; then
  unset token
  die "GHCR authentication rejected"
fi
unset token

repository="${GITHUB_REPOSITORY:?GitHub repository required}"
image="ghcr.io/${repository,,}@$digest"
docker --config "$auth_dir" pull --platform linux/amd64 "$image" >/dev/null ||
  die "Verified image digest cannot be pulled"
# The image must come from the exact tested main revision and trusted source.
docker image inspect "$image" >/dev/null ||
  die "Digest is not available locally after pull"
revision="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')"
source="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.source" }}')"
platform="$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')"
[[ "$revision" == "$sha" && "$source" == "https://github.com/$repository" &&
  "$platform" == "linux/amd64" ]] ||
  die "GHCR digest source, revision or platform verification failed"

# The helper repeats provenance validation and uses Compose !reset null.
bash "$helper" --sha "$sha" --digest "$digest" --output "$output" --verify-local ||
  die "Cannot create a verified no-build Compose override"
[[ -f "$output" && "$(stat -c '%a' "$output")" == 600 ]] ||
  die "Override file permissions invalid"
echo "GHCR image verified and no-build overlay prepared for $sha"
