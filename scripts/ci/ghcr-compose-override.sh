#!/usr/bin/env bash
# Produce a no-build Compose overlay for a previously verified GHCR release.
# Deliberately DOES NOT log in, pull, deploy or modify production state.
set -Eeuo pipefail
umask 077

usage() {
  echo "Usage: $0 --sha <40-character-main-commit> --digest sha256:<64-hex> --output <new-absolute-file> [--verify-local]" >&2
  exit 2
}

sha=""
digest=""
output=""
verify_local=false
while (( $# > 0 )); do
  case "$1" in
    --sha) (( $# >= 2 )) || usage; sha="$2"; shift 2 ;;
    --digest) (( $# >= 2 )) || usage; digest="$2"; shift 2 ;;
    --output) (( $# >= 2 )) || usage; output="$2"; shift 2 ;;
    --verify-local) verify_local=true; shift ;;
    *) usage ;;
  esac
done

[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || usage
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || usage
[[ "$output" == /* && "$output" != *$'\n'* ]] || usage
[[ -d "$(dirname "$output")" && ! -e "$output" && ! -L "$output" ]] || {
  echo "Output must be a new file under an existing directory" >&2
  exit 1
}

repository="${GITHUB_REPOSITORY:?GitHub repository required}"
image="ghcr.io/${repository,,}@$digest"
if [[ "$verify_local" == true ]]; then
  command -v docker >/dev/null || { echo "Docker is required" >&2; exit 1; }
  docker image inspect "$image" >/dev/null || {
    echo "Immutable GHCR image is not present locally; authenticate and pull it first" >&2
    exit 1
  }
  revision="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')"
  source="$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.source" }}')"
  platform="$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')"
  [[ "$revision" == "$sha" && "$source" == "https://github.com/$repository" && "$platform" == "linux/amd64" ]] || {
    echo "Image source, revision or target architecture mismatch" >&2
    exit 1
  }
  echo "Verified local GHCR image revision and platform for $sha" >&2
fi

# Docker Compose v2.24.2 on the actual VPS1 was verified to honor !reset null.
# Plain build: null DOES NOT remove the original build context.
# Explicit image overrides apply to ALL three services using the app artifact.
tmp="$(mktemp "$(dirname "$output")/.ghcr-override.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<EOF
# Generated for tested main commit $sha
# Every application service is prebuilt; local Docker build must not occur.
services:
  addon-permissions:
    build: !reset null
    image: $image
  app:
    build: !reset null
    image: $image
  vps-manager:
    image: $image
EOF
chmod 0600 "$tmp"
mv -T "$tmp" "$output"
trap - EXIT
echo "GHCR Compose override prepared for revision $sha" >&2
