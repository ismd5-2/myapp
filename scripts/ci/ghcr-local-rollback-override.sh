#!/usr/bin/env bash
# E3B4B/2A: only construct old known-good LOCAL image-ID rollback overlay.
# No local build, network pull, Docker writes or production service changes.
set -Eeuo pipefail
set +x
umask 077
die() { printf 'GHCR local rollback plan BLOCKED: %s\n' "$*" >&2; exit 1; }
usage() {
  echo "Usage: $0 --app-id sha256:<64hex> --worker-id sha256:<64hex> --output <new-absolute-file> [--verify-local]" >&2
  exit 2
}
app_id="" worker_id="" output="" verify_local=false
while (( $# > 0 )); do
  case "$1" in
    --app-id) (( $# >= 2 )) || usage; app_id="$2"; shift 2 ;;
    --worker-id) (( $# >= 2 )) || usage; worker_id="$2"; shift 2 ;;
    --output) (( $# >= 2 )) || usage; output="$2"; shift 2 ;;
    --verify-local) verify_local=true; shift ;;
    *) usage ;;
  esac
done
[[ "$app_id" =~ ^sha256:[0-9a-f]{64}$ &&
   "$worker_id" =~ ^sha256:[0-9a-f]{64}$ ]] || usage
[[ "$output" == /* && "$output" != *$'\n'* ]] || usage
[[ -d "$(dirname "$output")" && ! -e "$output" && ! -L "$output" ]] ||
  die "output_must_be_new_file"
if [[ "$verify_local" == true ]]; then
  command -v docker >/dev/null || die "docker_required"
  for old in "$app_id" "$worker_id"; do
    current="$(docker image inspect "$old" --format '{{.Id}}' 2>/dev/null)" ||
      die "known_good_image_missing"
    [[ "$current" == "$old" ]] || die "known_good_local_id_mismatch"
  done
fi
# All three app-image services must NEVER trigger a local Docker build when
# a rollback is requested. The old source-build image often has no OCI labels.
tmp="$(mktemp "$(dirname "$output")/.quangit-ghcr-rollback.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<EOF
# Known-good local image ID recovery. Never pull or build.
services:
  addon-permissions:
    build: !reset null
    image: $app_id
    pull_policy: never
  app:
    build: !reset null
    image: $app_id
    pull_policy: never
  vps-manager:
    image: $worker_id
    pull_policy: never
EOF
chmod 0600 "$tmp"
mv -T -- "$tmp" "$output"
trap - EXIT
echo "Known-good App and VPS Manager local image-ID no-build rollback overlay prepared" >&2
