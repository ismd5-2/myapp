#!/usr/bin/env bash
# Stage E3A: read-only production readiness audit. NEVER performs a deployment.
# No token, registry login, image pull, Git checkout/reset, Docker up or prune.
set -Eeuo pipefail
set +x
umask 077

fail() { printf 'GHCR E3 preflight BLOCKED: %s\n' "$*" >&2; exit 1; }
usage() {
  echo "Usage: $0 --sha <40-lowercase-hex> --digest sha256:<64-lowercase-hex>" >&2
  exit 2
}
sha=""; digest=""
while (( $# )); do
  case "$1" in
    --sha) (( $# >= 2 )) || usage; sha="$2"; shift 2 ;;
    --digest) (( $# >= 2 )) || usage; digest="$2"; shift 2 ;;
    *) usage ;;
  esac
done
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || usage

APP_DIR=/www/wwwroot/quangit.pro
[[ "$(hostname)" == interdata.1701093923 || "$(hostname -s)" == interdata ]] ||
  fail "Unexpected host. This audit is restricted to the approved VPS1."
[[ -d "$APP_DIR/.git" && -r "$APP_DIR/.env" ]] ||
  fail "Approved production checkout/.env is not available"
for cmd in git docker php flock openssl df awk stat; do
  command -v "$cmd" >/dev/null || fail "Missing host command: $cmd"
done
# Hold a *shared* lock during the read-only audit. Real release is exclusive.
[[ -f /tmp/quangit-deploy.lock ]] || fail "Production deploy lock does not exist"
exec 9</tmp/quangit-deploy.lock
flock -n -s 9 || fail "A production deployment currently holds the lock"

cd "$APP_DIR"
[[ "$(git rev-parse origin/main)" == "$sha" ]] ||
  fail "Requested SHA is not the current locally fetched main"
git cat-file -e "$sha^{commit}" || fail "Verified main commit unavailable locally"
git merge-base --is-ancestor HEAD "$sha" ||
  fail "Current production checkout is not an ancestor of the candidate"
[[ -z "$(git status --porcelain --untracked-files=no)" ]] ||
  fail "Tracked production checkout has local changes"

# Retain BOTH running application and worker image IDs for rollback. Read only.
for svc in app vps-manager mongodb redis; do
  id="$(docker compose ps -q "$svc" 2>/dev/null || true)"
  [[ -n "$id" ]] || fail "Missing production service: $svc"
  status="$(docker inspect "$id" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null || true)"
  [[ "$status" == healthy ]] || fail "Production service $svc is not healthy (status: $status)"
  if [[ "$svc" == app || "$svc" == vps-manager ]]; then
    running_image_id="$(docker inspect "$id" --format '{{.Image}}')"
    docker image inspect "$running_image_id" >/dev/null ||
      fail "Known-good $svc image cannot be retained for rollback"
  fi
done

root="$(docker info --format '{{.DockerRootDir}}')"
[[ -d "$root" ]] || fail "Docker data-root unavailable"
free_kib="$(df -Pk "$root" | awk 'NR==2 {print $4}')"
free_inodes="$(df -Pi "$root" | awk 'NR==2 {print $4}')"
[[ "$free_kib" =~ ^[0-9]+$ && "$free_inodes" =~ ^[0-9]+$ ]] ||
  fail "Docker storage statistics invalid"
printf 'GHCR E3 preflight: Docker free=%s KiB, free inodes=%s\n' "$free_kib" "$free_inodes"
# 8 GiB conservative floor: candidate image + retained known-good image
# and existing ~2 GiB capacity lease with a safety margin. Actual release
# must additionally reserve its lease and recheck free space immediately.
[[ "$free_kib" -ge 8388608 && "$free_inodes" -ge 1000 ]] ||
  fail "Insufficient rollback/capacity-lease headroom: require >=8 GiB free and >=1000 inodes. No GC attempted."

work="$(mktemp -d /tmp/qit-ghcr-e3.XXXXXXXX)"
chmod 0700 "$work"
trap 'rm -rf -- "$work"' EXIT
# Validate the compose at the EXACT tested target SHA, not a stale
# production checkout; do not check out or rewrite the production tree.
git show "$sha:docker-compose.yml" > "$work/base.yml" ||
  fail "Cannot read candidate Compose at exact SHA"
git show "$sha:scripts/ci/ghcr-compose-override.sh" > "$work/override-generator.sh" ||
  fail "Candidate override generator missing"
bash "$work/override-generator.sh" --sha "$sha" --digest "$digest" \
  --output "$work/override.yml" >/dev/null ||
  fail "Cannot construct immutable-image Compose overlay"
[[ "$(stat -c '%a' "$work/override.yml")" == 600 ]] ||
  fail "Insecure overlay permissions"
# Do not log Compose JSON: it contains interpolated production secrets.
# The merge must contain no build contexts for all three app-image services.
image="ghcr.io/${GITHUB_REPOSITORY:-isbase64/myapp}@$digest"
docker compose --project-directory "$APP_DIR" --env-file "$APP_DIR/.env" \
  -f "$work/base.yml" -f "$work/override.yml" config --format json 2>/dev/null |
  php -r '
    $cfg=json_decode(stream_get_contents(STDIN),true);
    if(!is_array($cfg)||!isset($cfg["services"])) exit(10);
    $expected=$argv[1];
    foreach(["app","addon-permissions","vps-manager"] as $service) {
      $c=$cfg["services"][$service]??null;
      if(!is_array($c)||array_key_exists("build",$c)||($c["image"]??"")!==$expected) exit(11);
    }
    if(empty($cfg["services"]["mongodb"])||empty($cfg["services"]["redis"])) exit(12);
  ' "$image" ||
    fail "Compose did not preserve Mongo/Redis and remove all app-image build contexts"

printf 'GHCR E3 PREFLIGHT READY: exact main SHA, four healthy services, retained local images, safe Compose and >=8 GiB free.\n'
printf 'READ-ONLY ONLY: registry authentication, pull, Fleet gate, capacity reservation, migration and rollout NOT performed.\n'
