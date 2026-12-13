#!/usr/bin/env bash
# Stage E3B4A. Plans only. NO --activate mode exists.
# Do not connect this entrypoint to production deploy.yml.
set -Eeuo pipefail
set +x
umask 077

die() { printf 'GHCR production plan BLOCKED: %s\n' "$*" >&2; exit 1; }
usage() {
  echo 'Usage: ghcr-production-plan.sh --sha <exact-main-40hex> --digest sha256:<64hex>' >&2
  exit 2
}
[[ $# == 4 && "$1" == --sha && "$3" == --digest ]] || usage
sha="$2"
digest="$4"
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || usage
repo="${GITHUB_REPOSITORY:?GitHub repository required}"
[[ "$repo" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$ ]] || die "invalid_repository"

app_dir="/www/wwwroot/quangit.pro"
host="$(hostname)"
[[ "$host" == interdata.1701093923 ]] || die "wrong_production_host"
[[ -d "$app_dir/.git" && -r "$app_dir/.env" ]] || die "production_checkout_missing"
for cmd in git docker node php flock mktemp stat; do
  command -v "$cmd" >/dev/null || die "missing_host_dependency"
done
[[ -f /tmp/quangit-deploy.lock ]] || die "deploy_lock_missing"
exec 9</tmp/quangit-deploy.lock
flock -n -s 9 || die "exclusive_deploy_running"
cd "$app_dir"
[[ "$(git rev-parse origin/main)" == "$sha" ]] || die "stale_main_candidate"
git cat-file -e "$sha^{commit}" || die "missing_main_commit"
git merge-base --is-ancestor HEAD "$sha" || die "production_checkout_diverged"
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || die "tracked_production_changes"

# Only read the exact verified Git objects. No checkout, fetch, reset or builds.
dir="$(mktemp -d /tmp/qit-ghcr-e3b4-plan.XXXXXXXX)" || die "cannot_allocate_private_plan"
chmod 0700 "$dir"
trap 'rm -rf -- "$dir"' EXIT
git show "$sha:scripts/ci/ghcr-production-preflight.sh" > "$dir/preflight.sh" ||
  die "missing_exact_main_preflight"
git show "$sha:scripts/ci/ghcr-production-compose-contract.cjs" > "$dir/contract.cjs" ||
  die "missing_exact_main_contract"
git show "$sha:docker-compose.yml" > "$dir/base.yml" ||
  die "missing_exact_main_compose"
git show "$sha:scripts/ci/ghcr-compose-override.sh" > "$dir/override-generator.sh" ||
  die "missing_exact_main_overlay_generator"

# E3A performs its OWN shared-lock, old image and 8-GiB capacity checks.
# Running it under this shared lock prevents a concurrent exclusive deploy.
bash "$dir/preflight.sh" --sha "$sha" --digest "$digest" >&2 ||
  die "E3A_capacity_or_environment_gate_failed"

# Fleet --gate is read-only. Check the JSON in private memory, never log it.
[[ -f /www/server/app-update/vps-primary-agent.php ]] || die "fleet_agent_missing"
php /www/server/app-update/vps-primary-agent.php --gate > "$dir/fleet.json" ||
  die "fleet_gate_unavailable"
php -r '
  $x=json_decode(file_get_contents($argv[1]),true);
  if(!is_array($x)||($x["allowed"]??false)!==true)exit(1);
' "$dir/fleet.json" || die "fleet_disallows_candidate"

for svc in app vps-manager mongodb redis; do
  id="$(docker compose ps -q "$svc")"
  [[ -n "$id" ]] || die "critical_service_missing"
  status="$(docker inspect "$id" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}')"
  [[ "$status" == healthy ]] || die "critical_service_unhealthy"
done
old_app_id="$(docker inspect "$(docker compose ps -q app)" --format '{{.Image}}')"
old_worker_id="$(docker inspect "$(docker compose ps -q vps-manager)" --format '{{.Image}}')"
[[ "$old_app_id" =~ ^sha256:[0-9a-f]{64}$ &&
   "$old_worker_id" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  die "previous_local_image_id_unavailable"
docker image inspect "$old_app_id" "$old_worker_id" >/dev/null ||
  die "old_image_missing_for_rollback"

# The same production env/project identity must render all three configs.
# Rendered Compose JSON contains secrets. chmod 0600, never print these files.
docker compose --project-directory "$app_dir" --env-file "$app_dir/.env" \
  -f "$app_dir/docker-compose.yml" config --format json \
  > "$dir/current.json" 2>/dev/null || die "current_compose_invalid"
docker compose --project-directory "$app_dir" --env-file "$app_dir/.env" \
  -f "$dir/base.yml" config --format json \
  > "$dir/base.json" 2>/dev/null || die "target_base_compose_invalid"
bash "$dir/override-generator.sh" --sha "$sha" --digest "$digest" \
  --output "$dir/override.yml" >/dev/null 2>&1 ||
  die "immutable_candidate_overlay_invalid"
docker compose --project-directory "$app_dir" --env-file "$app_dir/.env" \
  -f "$dir/base.yml" -f "$dir/override.yml" config --format json \
  > "$dir/candidate.json" 2>/dev/null || die "target_candidate_compose_invalid"

[[ "$(stat -c '%a' "$dir/current.json")" == 600 &&
   "$(stat -c '%a' "$dir/base.json")" == 600 &&
   "$(stat -c '%a' "$dir/candidate.json")" == 600 ]] ||
  die "secret_bearing_plan_permissions_invalid"

# Only emit sanitized facts, no production environment secrets.
node "$dir/contract.cjs" --current "$dir/current.json" --base "$dir/base.json" \
  --candidate "$dir/candidate.json" --sha "$sha" --digest "$digest" --repository "$repo" ||
  die "compose_data_plane_contract_failed"

# Intentionally NOT an activation authorization. This script does not:
# - authenticate or pull GHCR images
# - reserve the 2-GiB capacity lease or execute app migration hooks
# - alter the checkout, Compose, Fleet, containers or persistent data
# - perform the actual migration/rollback audit (activation only)
# The current source-built images remain retained by Docker image ID.
echo "GHCR E3B4 READ-ONLY PLAN complete; no production resources modified." >&2
