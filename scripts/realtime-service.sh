#!/usr/bin/env bash
# Local host operator. Never run a shell command supplied by a web request.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir=$(cd "${QRT_PROJECT_DIR:-$root}" && pwd)
files=("$dir/docker-compose.yml")
[[ ! -f "$dir/compose.json" ]] || files=("$dir/compose.json")
if [[ -n "${QRT_COMPOSE_OVERRIDE:-}" ]]; then files+=("$dir/$QRT_COMPOSE_OVERRIDE"); fi
compose=(docker compose --project-directory "$dir")
for file in "${files[@]}"; do compose+=(-f "$file"); done
state="$dir/.qrt-runtime"
export REALTIME_APPS_HOST=${REALTIME_APPS_HOST:?Missing dedicated Realtime hostname}
[[ "$REALTIME_APPS_HOST" =~ ^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$ ]] || exit 2
umask 077
mkdir -p "$state"
exec 9>"$state/lock"
flock -n 9
current=$(cat "$state/current" 2>/dev/null || :)
export REALTIME_ENGINE_IMAGE=${current:-quangit-soketi:uninstalled}
overlay=("${compose[@]}" -f "$root/deploy/compose.realtime.yml")
if [[ "${QRT_AWS_PILOT:-0}" == 1 ]]; then
  [[ "$REALTIME_APPS_HOST" == rt.quangit.pro ]]
  overlay=(docker compose -p quangit-realtime -f "$root/deploy/compose.realtime-aws.yml")
elif [[ "${QRT_OPERATOR:-0}" == 1 ]]; then
  overlay+=(-f "$root/deploy/compose.realtime-ops.yml")
fi
case "${1:-}" in
  config) "${overlay[@]}" config --quiet; exit ;;
  status) "${overlay[@]}" ps soketi; curl --noproxy '*' -fsS --max-time 4 http://127.0.0.1:26401/ready; exit ;;
  stop) "${overlay[@]}" stop soketi; exit ;;
  rollback) next=$(cat "$state/previous") ;;
  start) next=$current ;;
  upgrade) next=$(cat "$state/candidate") ;;
  install|stage)
    digest=$(docker build --quiet "$root/ops/soketi")
    [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 3
    next="quangit-soketi:${digest#sha256:}"
    docker tag "$digest" "$next"
    if [[ "$1" == stage ]]; then
      printf '%s\n' "$next" > "$state/candidate"
      exit
    fi
    ;;
  *) echo "Usage: realtime-service.sh install|stage|start|upgrade|rollback|status|stop|config" >&2; exit 2 ;;
esac
[[ "$next" =~ ^quangit-soketi:[a-f0-9]{64}$ ]]
[[ $(docker image inspect --format '{{.Id}}' "$next") = "sha256:${next#*:}" ]]
export REALTIME_ENGINE_IMAGE="$next"
"${overlay[@]}" config --quiet
if [[ "$1" == install && "${QRT_AWS_PILOT:-0}" != 1 ]]; then
  # Start the existing core image before the read-only engine mount.
  "${overlay[@]}" up --no-build --no-deps --pull never -d --wait --wait-timeout 180 app
fi
if ! "${overlay[@]}" up --no-deps --pull never -d --wait --wait-timeout 70 soketi; then
  if [[ "$current" =~ ^quangit-soketi:[a-f0-9]{64}$ ]] && [[ $(docker image inspect --format '{{.Id}}' "$current") = "sha256:${current#*:}" ]]; then
    REALTIME_ENGINE_IMAGE="$current" "${overlay[@]}" up --no-deps --pull never -d --wait --wait-timeout 70 soketi
  else
    "${overlay[@]}" stop soketi
  fi
  exit 1
fi
if [[ -n "$current" && "$current" != "$next" ]]; then printf '%s\n' "$current" > "$state/previous"; fi
printf '%s\n' "$next" > "$state/new"
mv "$state/new" "$state/current"
