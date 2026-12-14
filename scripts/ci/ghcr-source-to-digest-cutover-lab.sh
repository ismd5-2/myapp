#!/usr/bin/env bash
# Stage E3B3: SOURCE-STYLE LOCAL image ID to pinned GHCR digest. Disposable lab ONLY.
set -Eeuo pipefail
set +x
umask 077
die() { echo "GHCR Stage E3B3 local-image:  $*" >&2; exit 1; }
[[ "$#" == 8 && "$1" == --old-sha && "$3" == --old-digest &&
   "$5" == --new-sha && "$7" == --new-digest ]] ||
  die "Usage: --old-sha SHA --old-digest DIGEST --new-sha SHA --new-digest DIGEST"
old_sha="$2"; old_digest="$4"; new_sha="$6"; new_digest="$8"
[[ "$old_sha" =~ ^[0-9a-f]{40}$ && "$new_sha" =~ ^[0-9a-f]{40}$ &&
   "$old_digest" =~ ^sha256:[0-9a-f]{64}$ &&
   "$new_digest" =~ ^sha256:[0-9a-f]{64}$ &&
   "$old_sha" != "$new_sha" && "$old_digest" != "$new_digest" ]] ||
  die "Requires two distinct trusted SHA/digest pairs"
source "$(dirname "${BASH_SOURCE[0]}")/ghcr-hosted-builder.sh"
[[ "$(id -un)" == ismd5-builder ]] || ghcr_hosted_builder || die "Dedicated ismd5-builder required"
if [[ -n "$(printenv GITHUB_ACTIONS 2>/dev/null || true)" ]]; then
  [[ "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$GITHUB_REF" == refs/heads/main &&
     "$GITHUB_SHA" == "$new_sha" && "$TARGET_SHA" == "$new_sha" ]] ||
    die "Exact-main source context required"
fi
command -v docker >/dev/null && command -v node >/dev/null &&
  command -v openssl >/dev/null || die "Missing lab dependencies"
free_kib="$(df -Pk /var/lib/docker | awk 'NR==2 {print $4}')"
mem_kib="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
[[ "$free_kib" -ge 12582912 && "$mem_kib" -ge 3145728 ]] ||
  die "Need >=12GiB disk and >=3GiB free RAM"

# Historical rollback content did not move with the Git repository.
source "$(dirname "${BASH_SOURCE[0]}")/ghcr-rollback-source.sh"
[[ "$old_sha" == "$previous_sha" && "$old_digest" == "$previous_digest" ]] ||
  die "Unreviewed legacy rollback identity"
old="ghcr.io/${rollback_repository,,}@$old_digest"
new="ghcr.io/${GITHUB_REPOSITORY,,}@$new_digest"
verify() {
  local img="$1" sha="$2" source="$3"
  [[ "$(docker image inspect "$img" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" == "$sha" &&
     "$(docker image inspect "$img" --format '{{index .Config.Labels "org.opencontainers.image.source"}}')" == "$source" &&
     "$(docker image inspect "$img" --format '{{.Os}}/{{.Architecture}}')" == linux/amd64 ]] ||
    die "Untrusted/missing locally pulled digest $img"
}
verify "$old" "$old_sha" "https://github.com/$rollback_repository"
verify "$new" "$new_sha" "https://github.com/${GITHUB_REPOSITORY:?GitHub repository required}"
# After verifying trust once, intentionally discard the old registry reference.
# A source-built VPS1 image is identified by its local Docker image ID, not by a
# GHCR digest. This exercises the same no-build Compose image-reference path.
old_registry_ref="$old"
old="$(docker image inspect "$old_registry_ref" --format '{{.Id}}')"
[[ "$old" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  die "Cannot identify known-good local source-style image ID"
echo "Previous source-style release referenced ONLY by local Docker image ID"
# Docker images are already pulled and authenticated by the trusted caller.
# This script never pulls mutable tags or deletes registry/cache images.

run_id="$(printenv GITHUB_RUN_ID 2>/dev/null || echo "$(date +%s)")"
attempt="$(printenv GITHUB_RUN_ATTEMPT 2>/dev/null || echo "$$")"
[[ "$run_id" =~ ^[0-9]+$ && "$attempt" =~ ^[0-9]+$ ]] ||
  die "Invalid lab project identity"
project="qitghcrsrc$run_id"_"$attempt"
[[ "$(printf '%s' "$project" | wc -c)" -le 58 ]] ||
  die "Project name too long"
if docker ps -a --format '{{.Label "com.docker.compose.project"}}' | grep -Fxq "$project"; then
  die "Project already exists"
fi
temp="$(mktemp -d /tmp/qit-ghcr-src.XXXXXXXX)"
chmod 0700 "$temp"
compose="$temp/compose.yml"
cleanup() {
  code=$?
  trap - EXIT
  if (( code != 0 )); then
    docker compose -p "$project" -f "$compose" ps --all \
      --format 'table {{.Name}}\t{{.Status}}' >&2 || true
  fi
  docker compose -p "$project" -f "$compose" down --volumes --timeout 12 >/dev/null 2>&1 || true
  rm -rf -- "$temp"
  exit "$code"
}
trap cleanup EXIT
{
  printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'TOTP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
  printf '%s\n' 'NODE_ENV=production' 'HOST=0.0.0.0' 'PORT=3000'
  printf '%s\n' 'APP_URL=http://127.0.0.1:3000' 'APP_NAME=ISMD5 local-to-GHCR cutover lab'
  printf '%s\n' 'MONGO_URI=mongodb://mongodb:27017/ghcr_src?replicaSet=app-rs'
  printf '%s\n' 'REDIS_URL=redis://redis:6379' 'RATE_LIMIT_STORE=redis'
  printf '%s\n' 'CACHE_DRIVER=redis' 'REALTIME_DRIVER=redis'
  printf '%s\n' 'VPS_FLEET_PRIMARY=false' 'MODULE_AUTO_RECOVERY_ENABLED=false'
  printf '%s\n' 'TRACING_ENABLED=false' 'BACKUP_OFFSITE_ENABLED=false'
  printf 'RELEASE_SHA=%s\n' "$old_sha"
} > "$temp/lab.env"
# Source the mongo init from the verified old OCI image, not the lab host.
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 256m --pids-limit 64 \
  --entrypoint node "$old" -e \
  'process.stdout.write(require("fs").readFileSync("/app/deploy/mongo-init.js"))' \
  > "$temp/mongo-init.js"
cat > "$compose" <<EOF
services:
  mongodb:
    image: mongo:8
    restart: "no"
    command: ["mongod","--replSet","app-rs","--bind_ip_all","--oplogSize","128"]
    tmpfs: ["/data/db:rw,nosuid,nodev,size=768m"]
    ulimits:
      nofile: {soft: 65536, hard: 65536}
    mem_limit: 1536m
    volumes: [./mongo-init.js:/opt/app/mongo-init.js:ro]
    healthcheck:
      test: ["CMD","mongosh","--quiet","/opt/app/mongo-init.js"]
      interval: 6s
      timeout: 5s
      retries: 18
      start_period: 18s
    networks: [isolated]
  redis:
    image: redis:8-alpine
    restart: "no"
    command: ["redis-server","--save","","--appendonly","no"]
    mem_limit: 192m
    healthcheck:
      test: ["CMD","redis-cli","ping"]
      interval: 5s
      timeout: 3s
      retries: 12
    networks: [isolated]
  vps-manager:
    image: $old
    pull_policy: never
    restart: "no"
    init: true
    command: ["node","scripts/vps-fleet-worker.js"]
    env_file: [./lab.env]
    mem_limit: 192m
    cpus: 0.5
    pids_limit: 64
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    depends_on:
      mongodb: {condition: service_healthy}
      redis: {condition: service_healthy}
    healthcheck:
      test: ["CMD","node","scripts/vps-worker-health.js"]
      interval: 6s
      timeout: 5s
      retries: 18
      start_period: 45s
    networks: [isolated]
  app:
    image: $old
    pull_policy: never
    restart: "no"
    init: true
    command: ["node","--require=/app/instrumentation.js","server.js"]
    env_file: [./lab.env]
    mem_limit: 2048m
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    depends_on:
      mongodb: {condition: service_healthy}
      redis: {condition: service_healthy}
    healthcheck:
      test: ["CMD","node","-e","fetch('http://127.0.0.1:3000/api/system/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
      interval: 8s
      timeout: 5s
      retries: 12
      start_period: 25s
    networks: [isolated]
networks:
  isolated:
    internal: true
EOF
printf 'services:\n  app:\n    image: %s\n    pull_policy: never\n  vps-manager:\n    image: %s\n    pull_policy: never\n' "$new" "$new" > "$temp/new.yml"
printf 'services:\n  app:\n    image: %s\n    pull_policy: never\n  vps-manager:\n    image: %s\n    pull_policy: never\n    command: ["node","-e","process.exit(23)"]\n' "$new" "$new" > "$temp/fail.yml"
chmod 0600 "$temp"/*.yml "$temp"/*.env "$temp"/*.js
dc() { docker compose -p "$project" -f "$compose" "$@"; }
dcn() { docker compose -p "$project" -f "$compose" -f "$temp/new.yml" "$@"; }
for variant in old new; do
  if [[ "$variant" == old ]]; then dc config --format json; else dcn config --format json; fi |
    node -e '
const c=JSON.parse(require("fs").readFileSync(0,"utf8")), expected=process.argv[1];
if(!["app","vps-manager"].every(n=>c.services[n]?.image===expected) ||
 Object.values(c.services).some(s=>("build" in s)||("ports" in s)) ||
 !Object.values(c.networks).every(n=>n.internal))process.exit(1);
' "$(if [[ "$variant" == old ]]; then echo "$old"; else echo "$new"; fi)" ||
    die "Unsafe lab Compose plan"
done
ready() {
  dc exec -T app node -e '
Promise.all(["health","ready"].map(p=>fetch("http://127.0.0.1:3000/api/system/"+p)
 .then(r=>{if(!r.ok)throw Error(p)}))).catch(()=>process.exit(1))' >/dev/null 2>&1
}
worker_ready() {
  local id health
  id="$(dc ps -q vps-manager)"
  [[ -n "$id" ]] || return 1
  health="$(docker inspect "$id" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null)"
  [[ "$health" == healthy ]]
}
assert_image() {
  local id expected svc
  expected="$(docker image inspect "$1" --format '{{.Id}}')"
  for svc in app vps-manager; do
    id="$(dc ps -q "$svc")"
    [[ -n "$id" && "$(docker inspect "$id" --format '{{.Image}}')" == "$expected" ]] ||
      die "Running $svc image mismatch"
  done
}
dc up --no-build --pull never -d --wait --wait-timeout 210 app vps-manager ||
  die "Previous App/VPS Manager/Mongo/Redis not healthy"
ready && worker_ready || die "Previous App or VPS Manager readiness failed"
assert_image "$old"
echo "Previous source-style App and VPS Manager image IDs READY"

# One migration manifest derived from the exact old image, with correct hashes.
manifest="$temp/old-manifest.txt"
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 256m --pids-limit 64 \
  --entrypoint node "$old" -e '
const fs=require("fs"),crypto=require("crypto"),path=require("path"),root="/app/migrations";
for(const n of fs.readdirSync(root).filter(s=>/^[0-9]{8}[_-][a-zA-Z0-9_-]+\.js$/.test(s)).sort()){
 console.log(n.slice(0,-3)+" "+crypto.createHash("sha256").update(fs.readFileSync(path.join(root,n))).digest("hex"));
}' > "$manifest"
[[ -s "$manifest" ]] || die "Old image migration manifest empty"
# Only IDs and checksums cross the UID boundary. The parent stays 0700 and the mount stays read-only.
chmod 0444 "$manifest"
check_old_schema() {
  dc run --rm --no-deps --pull never -T \
    -v "$manifest:/tmp/migration-manifest:ro" \
    app node scripts/check-migration-rollback.js /tmp/migration-manifest
}
check_old_schema >/dev/null || die "Initial migration compatibility failed"
# Exercise crash-safe *laboratory* mode transitions with the same pure model
# planned for the future privileged, lease-backed host controller. This lab
# uses fake proof IDs and simulated non-Docker witnesses; these NEVER authorize
# production activation. Existing real Docker health and migration gates still
# determine when each lab transition is called.
transition_model="$(pwd -P)/scripts/ci/ghcr-transition-model.cjs"
[[ -f "$transition_model" ]] || die "Missing fail-closed mode transition model"
transition_journal="$temp/lab-transition.json"
transition_marker="$temp/lab-mode.json"
transition_step() {
  node - "$transition_model" "$transition_journal" "$transition_marker" \
    "$new_sha" "$new_digest" "$old" "$1" <<'NODE'
"use strict";
const fs=require("node:fs"),path=require("node:path");
const M=require(process.argv[2]);
const [journalFile,markerFile,sha,digest,old,action]=process.argv.slice(3);
const known=["begin","candidate","incompatible","failed","recovered"];
if(!known.includes(action))process.exit(71);
const atomic=(file,data)=>{
 const draft=file+".next";
 const fd=fs.openSync(draft,"wx",0o600);
 try {fs.writeSync(fd,JSON.stringify(data)+"\n");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(draft,file);
 const dir=fs.openSync(path.dirname(file),"r");
 try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
};
const all=keys=>Object.fromEntries(keys.map(k=>[k,true]));
const read=()=>JSON.parse(fs.readFileSync(journalFile,"utf8"));
if(action==="begin"){
 if(fs.existsSync(journalFile)||fs.existsSync(markerFile))process.exit(72);
 const j=M.begin({sha,digest,old_app_id:old,old_worker_id:old,nonce:M.nonce(),
   proof:{build_run_id:"1",consumer_run_id:"2",certificate_run_id:"3",
     admission_run_id:"4",admitted:true,activation_authorized:false,
     production_activated:false}});
 atomic(journalFile,j);atomic(markerFile,j);
}else if(action==="candidate"){
 const j=M.ready(read(),all(M.WITNESSES));
 atomic(journalFile,j);
 atomic(markerFile,M.commit(j,all(M.WITNESSES)));
}else if(action==="incompatible"){
 try {M.releaseToSource(read(),{...all(M.RECOVERY),old_schema_checksum_compatible:false});process.exit(73);}
 catch(e){if(!String(e.message).includes("recovery_witness_missing"))throw e;}
 if(!fs.existsSync(markerFile))process.exit(74);
}else if(action==="failed"){
 atomic(markerFile,M.markRecoveryRequired(read()));
}else if(action==="recovered"){
 if(M.releaseToSource(read(),all(M.RECOVERY))!==null)process.exit(75);
 fs.unlinkSync(markerFile);
 fs.unlinkSync(journalFile);
 if(fs.existsSync(markerFile)||fs.existsSync(journalFile))process.exit(76);
}
if(action!=="recovered"&&!fs.existsSync(markerFile))process.exit(77);
NODE
}
transition_step begin || die "Cannot prepare crash-safe lab transition marker"
echo "LAB_TRANSITION_SOURCE_BLOCKED"


dc exec -T mongodb mongosh --quiet --eval '
db.getSiblingDB("ghcr_src").sentinel.insertOne({id:"persist"})' >/dev/null

# Quiesce every application writer before capturing this isolated lab database.
# The immutable old image cannot consume migrations introduced by a newer release.
dc stop app vps-manager >/dev/null
checkpoint="$temp/database-checkpoint.gz"
dc exec -T mongodb mongodump --quiet --db ghcr_src --archive --gzip > "$checkpoint"
[[ -s "$checkpoint" ]] || die "Empty lab database checkpoint"
checkpoint_sha="$(sha256sum "$checkpoint" | awk '{print $1}')"
echo "LAB_CHECKPOINT_CAPTURED"


dcn up --no-build --pull never -d --no-deps --force-recreate --wait --wait-timeout 210 app vps-manager ||
  die "Candidate App/VPS Manager different digest not healthy"
ready && worker_ready || die "Candidate App or VPS Manager readiness failed"
assert_image "$new"
echo "New GHCR App and VPS Manager digest READY"
transition_step candidate || die "Could not prove candidate transition witnesses"
echo "LAB_TRANSITION_ACTIVE_MARKER_PASS"

dc exec -T mongodb mongosh --quiet --eval '
db.getSiblingDB("ghcr_src").coremigrations.insertOne({
 migrationId:"99999999_e2_incompatible",checksum:"0".repeat(64),
 status:"applied",appliedAt:new Date()
})' >/dev/null
if check_old_schema >/dev/null 2>&1; then
  die "Incompatible migration incorrectly permitted downgrade"
fi
ready && worker_ready || die "Schema gate harmed running candidate services"
assert_image "$new"
echo "INCOMPATIBLE_SCHEMA_BLOCKED"
transition_step incompatible || die "Mode marker erroneously re-enabled source after incompatible schema"
dc exec -T mongodb mongosh --quiet --eval '
db.getSiblingDB("ghcr_src").coremigrations.deleteOne({migrationId:"99999999_e2_incompatible"})' >/dev/null
# Code-only rollback remains forbidden for a ledger newer than the old source.
if ! check_old_schema > "$temp/old-schema-audit.log" 2>&1; then
  grep -Fxq 'Rollback blocked: migration_schema_newer_than_source' "$temp/old-schema-audit.log" ||
    die "Unexpected migration incompatibility after fixture removal"
  echo "NEW_MIGRATIONS_BLOCK_CODE_ONLY_ROLLBACK"
fi
# Validate the complete current ledger before any recovery; never erase drift or failed work.
dc exec -T app node -e '
const mongoose=require("mongoose"), migrations=require("./services/migrations");
(async()=>{
 await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});
 const files=migrations.discover(), records=await mongoose.connection.db.collection("coremigrations").find({}).toArray();
 const audit=require("./services/migrationCompatibility").evaluate(files,records);
 if(audit.reason||audit.pending.length)throw Error(audit.reason||"migration_pending");
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>mongoose.disconnect())' ||
  die "Current candidate ledger is not valid for checkpoint recovery"
echo "CURRENT_SCHEMA_VALIDATED"


docker compose -p "$project" -f "$compose" -f "$temp/fail.yml" \
  up --no-build --pull never -d --no-deps --force-recreate vps-manager >/dev/null
sleep 4
if worker_ready; then die "Injected failed VPS Manager unexpectedly healthy"; fi
transition_step failed || die "Candidate worker failure did not block source activation"
ready || die "Manager failure affected healthy candidate app"
# This restores only the unique internal lab database, after all candidate writers stop.
# It is a data checkpoint recovery, never permission to start old code on a newer ledger.
dc stop app vps-manager >/dev/null
printf '%s  %s\n' "$checkpoint_sha" "$checkpoint" | sha256sum --check --status ||
  die "Lab checkpoint checksum changed"
dc exec -T mongodb mongosh --quiet --eval 'db.getSiblingDB("ghcr_src").dropDatabase()' >/dev/null
dc exec -T mongodb mongorestore --quiet --archive --gzip --nsInclude 'ghcr_src.*' < "$checkpoint"
echo "LAB_CHECKPOINT_RESTORED"
check_old_schema >/dev/null || die "Previous image migration audit blocked"
dc up --no-build --pull never -d --no-deps --force-recreate app vps-manager >/dev/null ||
  die "No-build App and VPS Manager restore failed"
healthy=false
for attempt in $(seq 1 35); do
  if ready && worker_ready; then healthy=true; break; fi
  sleep 3
done
[[ "$healthy" == true ]] || die "Previous App and VPS Manager did not regain readiness"
assert_image "$old"
sentinel="$(dc exec -T mongodb mongosh --quiet --eval \
  'print(db.getSiblingDB("ghcr_src").sentinel.countDocuments({id:"persist"}))' | tail -1)"
[[ "$sentinel" == 1 ]] || die "Disposable DB state lost"
transition_step recovered || die "Failed to restore and clear lab transition marker"
echo "STAGE_E3B4B_FAIL_CLOSED_TRANSITION_MARKER_PASS"
echo "STAGE_E3B3_LOCAL_IMAGE_TO_GHCR_ROLLBACK_PASS"
