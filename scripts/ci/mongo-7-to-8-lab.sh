#!/usr/bin/env bash
# Isolated synthetic MongoDB 7.0 -> 8.0 lab and logical rollback.
# No production data, no published ports, no existing containers/volumes changed.
set -Eeuo pipefail
umask 077
prefix="${QIT_LAB_RUN_PREFIX:-qit-356b-migration-20261108}"
base="${QIT_LAB_OUTPUT_DIR:-/srv/quangit-356b-lab-20261108}"
[[ "$prefix" =~ ^[a-z0-9][a-z0-9_-]{6,55}$ ]] || { echo "BAD_LAB_PREFIX"; exit 3; }
[[ "$base" = /srv/* && "$base" != *"/../"* ]] || { echo "BAD_LAB_OUTPUT_DIR"; exit 3; }
mkdir -p "$base"
chmod 0700 "$base"
archive="$base/synthetic-mongo7.archive.gz"
log="$base/run-log.txt"
v7="${QIT_LAB_MONGO7_IMAGE:-mongo:7.0.45}"
v8="${QIT_LAB_MONGO8_IMAGE:-mongo:8.0.34}"
names=("${prefix}-v7" "${prefix}-v8" "${prefix}-rollback")
vols=("${prefix}-mongo" "${prefix}-config" "${prefix}-rollback-mongo" "${prefix}-rollback-config")
cleanup() {
  rc=$?
  set +e
  for c in "${names[@]}"; do
    docker rm -f "$c" >/dev/null 2>&1 || true
  done
  for v in "${vols[@]}"; do
    docker volume rm "$v" >/dev/null 2>&1 || true
  done
  leaked=0
  for c in "${names[@]}"; do
    test -z "$(docker ps -a --filter name="^/$c$" --format "{{.Names}}")" || leaked=1
  done
  for v in "${vols[@]}"; do
    ! docker volume inspect "$v" >/dev/null 2>&1 || leaked=1
  done
  if test "$leaked" -ne 0; then
    echo "LAB_CLEANUP_INCOMPLETE"; rc=7
  else
    echo "LAB_CLEANUP_DONE; EXIT=$rc"
  fi
  exit "$rc"
}
test "$(hostname)" = "${QIT_LAB_EXPECT_HOST:-quangpro}"
test "$(df -Pk / | awk 'NR==2{print $4}')" -gt 8388608
for c in "${names[@]}"; do test -z "$(docker ps -a --filter name="^/$c$" --format '{{.Names}}')"; done
for v in "${vols[@]}"; do ! docker volume inspect "$v" >/dev/null 2>&1; done
test ! -e "$archive"
test ! -e "$log"
exec > >(tee "$log") 2>&1
echo "START_SYNTHETIC_LAB $(date -Is)"
actual7="$(docker run --rm --network none --entrypoint mongod "$v7" --version | head -1)"
actual8="$(docker run --rm --network none --entrypoint mongod "$v8" --version | head -1)"
echo "$actual7";echo "$actual8"
test "$actual7" = "db version v7.0.45"
test "$actual8" = "db version v8.0.34"
# Install cleanup only after collisions were excluded: never delete preexisting lab volumes.
trap cleanup EXIT
for v in "${vols[@]}"; do docker volume create "$v" >/dev/null; done
start_mongo() {
  local container=$1 image=$2 dbvol=$3 cfgvol=$4
  docker run -d --name "$container" --network none --restart no --ulimit nofile=65536:65536 \
    -v "$dbvol:/data/db" -v "$cfgvol:/data/configdb" \
    "$image" mongod --bind_ip 127.0.0.1 --quiet >/dev/null
  for i in $(seq 1 40); do
    if docker exec "$container" mongosh --quiet --eval 'db.adminCommand({ping:1}).ok' 2>/dev/null | grep -qx '1'; then break; fi
    sleep 1
  done
  docker exec "$container" mongosh --quiet --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(5);'
  echo "STARTED $container"
}
verify_dataset() {
  local name=$1 stage=$2
  docker exec "$name" mongosh --quiet --eval '
  const d=db.getSiblingDB("qit356b");
  const n=d.events.countDocuments({});
  const names=d.events.getIndexes().map(x=>x.name).sort();
  const fcv=db.getSiblingDB("admin").runCommand({getParameter:1,featureCompatibilityVersion:1}).featureCompatibilityVersion.version;
  if(n!==1000 || names.length!==4)throw Error("synthetic_data_mismatch");
  print(JSON.stringify({records:n,indexes:names.length,fcv,checks:"pass"}));
  '
  echo "VERIFIED_DATA_AND_INDEXES $stage"
}
start_mongo "${names[0]}" "$v7" "${vols[0]}" "${vols[1]}"
docker exec "${names[0]}" mongosh --quiet --eval '
const d=db.getSiblingDB("qit356b");
const docs=Array.from({length:1000},(_,i)=>({tenant:"tenant-lab",item:i,group:i%7,kind:i%2?"active":"inactive",value:"sample-"+i}));
d.events.insertMany(docs);
d.events.createIndex({tenant:1,item:1},{unique:true});
d.events.createIndex({group:1});
d.events.createIndex({kind:1},{partialFilterExpression:{kind:"active"}});
if(d.events.countDocuments({})!==1000)throw Error("seed_failed");
'
verify_dataset "${names[0]}" "MongoDB7_before_upgrade"
docker exec "${names[0]}" mongodump --quiet --db qit356b --archive --gzip > "$archive"
gzip -t "$archive"
sha256sum "$archive" > "$archive.sha256"
sha256sum -c "$archive.sha256"
docker stop --time 25 "${names[0]}" >/dev/null
start_mongo "${names[1]}" "$v8" "${vols[0]}" "${vols[1]}"
verify_dataset "${names[1]}" "MongoDB8_0_after_upgrade"
docker exec "${names[1]}" mongosh --quiet --eval '
const fcv=db.getSiblingDB("admin").runCommand({getParameter:1,featureCompatibilityVersion:1}).featureCompatibilityVersion.version;
if(fcv!=="7.0")throw Error("FCV_RAISED_UNEXPECTEDLY:"+fcv);
print("FCV_STILL_7_0_NO_POINT_OF_NO_RETURN");
'
docker stop --time 25 "${names[1]}" >/dev/null
# Rollback uses a fresh MongoDB 7 volume and the logical backup, NEVER binary downgrade.
start_mongo "${names[2]}" "$v7" "${vols[2]}" "${vols[3]}"
docker exec -i "${names[2]}" mongorestore --quiet --archive --gzip < "$archive"
verify_dataset "${names[2]}" "MongoDB7_logical_rollback"
echo "LAB_MONGO_UPGRADE_AND_LOGICAL_ROLLBACK_PASS"
