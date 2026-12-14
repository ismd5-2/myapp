#!/usr/bin/env bash
# Trust boundary: only a verified, exact-main, GHCR-authenticated builder job.
# Runs a disposable Docker Compose application, migration rollback audit and
# forced readiness failure/recovery. No production host, SSH key or data access.
set -Eeuo pipefail
set +x
umask 077

die() { printf 'GHCR disposable lab: %s\n' "$*" >&2; exit 1; }
[[ "$#" == 2 && "$1" == "--digest" ]] || die "Usage: $0 --digest sha256:<64-hex>"
digest="$2"
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || die "Invalid immutable digest"
image="ghcr.io/${GITHUB_REPOSITORY,,}@$digest"
[[ "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$GITHUB_REF" == "refs/heads/main" ]] ||
  die "Only trusted main GitHub Actions jobs may run this lab"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ &&
   "$GITHUB_SHA" == "${TARGET_SHA:-}" &&
   "$GITHUB_RUN_ID" =~ ^[0-9]+$ && "$GITHUB_RUN_ATTEMPT" =~ ^[0-9]+$ ]] ||
  die "Missing or inconsistent trusted release identifiers"
source "$(dirname "${BASH_SOURCE[0]}")/ghcr-hosted-builder.sh"
[[ "$(id -un)" == "ismd5-builder" ]] || ghcr_hosted_builder ||
  die "Dedicated Docker-privileged builder account required"
command -v docker >/dev/null || die "Docker missing"
command -v openssl >/dev/null || die "OpenSSL missing"
command -v node >/dev/null || die "Node missing"
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
[[ -f "$root/deploy/mongo-init.js" && -f "$root/Dockerfile" ]] ||
  die "Release source checkout missing"
free_kib="$(df -Pk /var/lib/docker | awk 'NR==2 {print $4}')"
[[ "$free_kib" =~ ^[0-9]+$ && "$free_kib" -ge 12582912 ]] ||
  die "At least 12 GiB free Docker space required"
mem_kib="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
[[ "$mem_kib" =~ ^[0-9]+$ && "$mem_kib" -ge 3145728 ]] ||
  die "At least 3 GiB available memory required"

project="qitghcrlab${GITHUB_RUN_ID}a${GITHUB_RUN_ATTEMPT}"
[[ "$project" =~ ^qitghcrlab[0-9]+a[0-9]+$ && "${#project}" -le 55 ]] ||
  die "Untrusted project identity"
# Refuse to use an existing project even if the run was retried.
if docker ps -a --format '{{.Label "com.docker.compose.project"}}' |
   grep -Fxq "$project"; then
  die "Disposable project already exists; do not reuse its data"
fi
temp="$(mktemp -d /tmp/qit-ghcr-lab.XXXXXXXX)" || die "Cannot allocate temp lab directory"
chmod 0700 "$temp"
compose="$temp/compose.yml"
cleanup() {
  status=$?
  trap - EXIT
  if (( status != 0 )); then
    echo "Disposable lab failed; project service status (no environment/log dump):" >&2
    docker compose --project-name "$project" -f "$compose" ps --all \
      --format 'table {{.Name}}\t{{.Status}}' >&2 || true
  fi
  # Only the run-scoped project is deleted; never prune shared images/volumes.
  docker compose --project-name "$project" -f "$compose" down --volumes --timeout 12 >/dev/null 2>&1 || true
  rm -rf -- "$temp"
  exit "$status"
}
trap cleanup EXIT

# Randomly generated LAB-ONLY secrets, never sourced from deployment credentials.
# No network ports are exposed on the host, and the lab network is internal.
{
  printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'TOTP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
  printf '%s\n' 'APP_NAME=ISMD5 isolated release lab'
  printf '%s\n' 'APP_URL=http://127.0.0.1:3000'
  printf '%s\n' 'NODE_ENV=production' 'HOST=0.0.0.0' 'PORT=3000'
  printf '%s\n' 'MONGO_URI=mongodb://mongodb:27017/ghcr_release_lab?replicaSet=app-rs'
  printf '%s\n' 'REDIS_URL=redis://redis:6379' 'RATE_LIMIT_STORE=redis'
  printf '%s\n' 'CACHE_DRIVER=redis' 'REALTIME_DRIVER=redis'
  printf '%s\n' 'VPS_FLEET_PRIMARY=false' 'MODULE_AUTO_RECOVERY_ENABLED=false'
  printf '%s\n' 'TRACING_ENABLED=false' 'BACKUP_OFFSITE_ENABLED=false'
  printf 'RELEASE_SHA=%s\n' "$GITHUB_SHA"
} > "$temp/lab.env"
chmod 0600 "$temp/lab.env"
install -m 0644 "$root/deploy/mongo-init.js" "$temp/mongo-init.js"

cat > "$compose" <<EOF
services:
  mongodb:
    image: mongo:8
    restart: "no"
    command: ["mongod", "--replSet", "app-rs", "--bind_ip_all", "--oplogSize", "128"]
    tmpfs: ["/data/db:rw,nosuid,nodev,size=768m"]
    ulimits:
      nofile: {soft: 65536, hard: 65536}
    mem_limit: 1536m
    cpus: 1
    pids_limit: 256
    volumes:
      - ./mongo-init.js:/opt/app/mongo-init.js:ro
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "/opt/app/mongo-init.js"]
      interval: 6s
      timeout: 5s
      retries: 18
      start_period: 18s
    networks: [isolated]
  redis:
    image: redis:8-alpine
    restart: "no"
    command: ["redis-server", "--save", "", "--appendonly", "no"]
    mem_limit: 192m
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [isolated]
  app:
    image: $image
    pull_policy: never
    restart: "no"
    init: true
    command: ["node", "--require=/app/instrumentation.js", "server.js"]
    env_file: [./lab.env]
    mem_limit: 2048m
    pids_limit: 256
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    depends_on:
      mongodb: {condition: service_healthy}
      redis: {condition: service_healthy}
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/system/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
      interval: 8s
      timeout: 5s
      retries: 12
      start_period: 25s
    networks: [isolated]
networks:
  isolated:
    internal: true
EOF
chmod 0600 "$compose"
printf '%s\n' 'services:' '  app:' '    command: ["node", "-e", "process.exit(23)"]' \
  > "$temp/bad-command.yml"
chmod 0600 "$temp/bad-command.yml"
dc() { docker compose --project-name "$project" -f "$compose" "$@"; }

# Never allow app build, host ports, external networks, or unpinned app images.
dc config --format json | node -e '
const fs=require("node:fs");
const c=JSON.parse(fs.readFileSync(0,"utf8"));
if(Object.values(c.services).some(s=>s.build || s.ports))process.exit(2);
if(c.services.app.image!==process.argv[1])process.exit(3);
if(!Object.values(c.networks).every(n=>n.internal))process.exit(4);
' "$image"
echo "Isolated Compose plan has no builds, exposed ports or external network"

# The job-level GHCR login is short-lived and scoped to the tested builder.
docker pull --platform linux/amd64 "$image" >/dev/null
actual="$(docker image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')"
source="$(docker image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.source"}}')"
platform="$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')"
[[ "$actual" == "$GITHUB_SHA" && "$source" == "https://github.com/$GITHUB_REPOSITORY" &&
   "$platform" == "linux/amd64" ]] || die "Image source/revision/platform mismatch"

dc up --no-build -d --wait --wait-timeout 180 app ||
  die "Disposable App/MongoDB/Redis did not become healthy"
check_readiness() {
  dc exec -T app node -e '
    Promise.all(["health","ready"].map(p =>
      fetch("http://127.0.0.1:3000/api/system/"+p)
        .then(r=>{if(!r.ok)throw Error(p+" status "+r.status);})
    )).catch(()=>process.exit(1));' >/dev/null 2>&1
}
check_readiness || die "Application health/readiness failed"
app_id="$(dc ps -q app)"
[[ -n "$app_id" ]] || die "App container missing"
image_id="$(docker inspect "$app_id" --format '{{.Image}}')"
[[ "$image_id" == "$(docker image inspect "$image" --format '{{.Id}}')" ]] ||
  die "Running app does not match immutable image"
echo "Real GHCR App/MongoDB/Redis healthy; image digest/revision verified"

# Build a read-only migration manifest from the exact tested source.
manifest="$temp/rollback-manifest.txt"
: > "$manifest"
while IFS= read -r filename; do
  case "$filename" in
    migrations/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_*.js|migrations/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-*.js)
      checksum="$(sha256sum "$root/$filename" | awk '{print $1}')"
      printf '%s %s\n' "$(basename "$filename" .js)" "$checksum" >> "$manifest"
      ;;
  esac
done < <(git -C "$root" ls-files migrations)
[[ -s "$manifest" ]] || die "Source migration manifest empty"
# Only IDs and checksums cross the UID boundary. The parent stays 0700 and the mount stays read-only.
chmod 0444 "$manifest"
rollback_check() {
  # Compose v5.7 supports --pull never for run, but NOT --no-build.
  # This lab manifest has no build contexts, so run cannot build locally.
  dc run --rm --no-deps --pull never -T \
    -v "$manifest:/tmp/rollback-manifest:ro" \
    app node scripts/check-migration-rollback.js /tmp/rollback-manifest
}
rollback_check >/dev/null || die "Initial exact-source migration audit failed"
echo "Migration compatibility audit PASS before failure injection"

# Inject an impossible applied migration ONLY in the disposable database.
dc exec -T mongodb mongosh --quiet --eval '
db.getSiblingDB("ghcr_release_lab").coremigrations.insertOne({
 migrationId:"99999999_lab_incompatible",
 checksum:"0".repeat(64),status:"applied",appliedAt:new Date()
})' >/dev/null
if rollback_check >/dev/null 2>&1; then
  die "Migration compatibility gate incorrectly permitted newer schema"
fi
dc exec -T mongodb mongosh --quiet --eval '
db.getSiblingDB("ghcr_release_lab").coremigrations.deleteOne({
 migrationId:"99999999_lab_incompatible"
})' >/dev/null
rollback_check >/dev/null || die "Migration compatibility failed after lab cleanup"
echo "Injected incompatible migration correctly BLOCKED rollback"

# Force a bad candidate command using the SAME already trusted image digest.
# It MUST become unhealthy, then the known-good image is restored WITHOUT build.
docker compose --project-name "$project" -f "$compose" -f "$temp/bad-command.yml" \
  up --no-build --pull never -d --no-deps --force-recreate app >/dev/null
sleep 4
if check_readiness; then
  die "Injected candidate unexpectedly passed readiness"
fi
echo "Injected bad candidate correctly failed readiness"
dc up --no-build --pull never -d --no-deps --force-recreate app >/dev/null ||
  die "Build-free image restore command failed"
healthy=false
for attempt in $(seq 1 35); do
  if check_readiness; then healthy=true; break; fi
  sleep 3
done
[[ "$healthy" == true ]] || die "Build-free rollback did not recover readiness"
restored="$(dc ps -q app)"
[[ "$(docker inspect "$restored" --format '{{.Image}}')" == "$image_id" ]] ||
  die "Restored runtime does not match known-good immutable image"
echo "Build-free rollback PASS: same digest, HTTP health+readiness restored"
echo "STAGE_C_GHCR_LAB_PASS"
