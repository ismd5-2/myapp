#!/usr/bin/env bash
# QuangIT phase #356C — offline full-stack candidate/rollback rehearsal.
# Runs ONLY on an explicitly authorized lab host, with new namespaced
# volumes and a Docker "internal" network. No production data/secrets/ports.
set -Eeuo pipefail
umask 077
project="${QIT_LAB_PROJECT:-qit356c$(date +%s)}"
host="${QIT_LAB_EXPECT_HOST:-quangpro}"
dir="${QIT_LAB_OUTPUT_DIR:-/srv/qit356c-lab-$project}"
base_image="${QIT_LAB_BASE_APP_IMAGE:?preexisting local base app image required}"
candidate_image="${QIT_LAB_CANDIDATE_APP_IMAGE:?preexisting local candidate app image required}"
mongo_image="${QIT_LAB_MONGO_IMAGE:?preexisting local MongoDB 7.0 image required}"
redis_image="${QIT_LAB_REDIS_IMAGE:?preexisting local Redis 8 image required}"
[[ "$project" =~ ^qit356c[a-z0-9]{6,35}$ ]] || { echo 'BLOCKED_UNSAFE_PROJECT_NAME';exit 3; }
[[ ( "$dir" == /srv/qit356c-lab-* || "$dir" == /tmp/qit356c-lab-* ) && "$dir" != *"/../"* ]] || { echo 'BLOCKED_UNSAFE_LAB_DIR';exit 3; }
test "$(hostname)" = "$host"
test "$(df -Pk / | awk 'NR==2{print $4}')" -gt 6291456
test ! -e "$dir"
for image in "$base_image" "$candidate_image" "$mongo_image" "$redis_image";do
  docker image inspect "$image" >/dev/null
done
test "$base_image" != "$candidate_image"
for name in mongodb redis app vps-manager; do
  test -z "$(docker ps -a --filter "name=^/${project}-$name-1$" --format '{{.Names}}')"
done
for suffix in mongo_data mongo_config redis_data uploads;do
  ! docker volume inspect "${project}_$suffix" >/dev/null 2>&1
done
! docker network inspect "${project}_private" >/dev/null 2>&1
mkdir -m 0700 "$dir"
config="$dir/compose.json"
log="$dir/lab.log"
armed=0
cleanup() {
  rc=$?
  trap - EXIT
  set +e
  if test "$armed" -eq 1;then
    docker compose -p "$project" -f "$config" down --remove-orphans >/dev/null 2>&1
    for suffix in mongo_data mongo_config redis_data uploads;do
      name="${project}_$suffix"
      if docker volume inspect "$name" >/dev/null 2>&1;then
        actual="$(docker volume inspect "$name" --format '{{index .Labels "com.docker.compose.project"}}' 2>/dev/null)"
        if test "$actual" != "$project";then
          echo "REFUSE_REMOVING_VOLUME_WITH_WRONG_LABEL $name" >&2
          rc=8
        else
          docker volume rm "$name" >/dev/null 2>&1 || rc=8
        fi
      fi
    done
    test -z "$(docker ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}}')" || rc=8
    test -z "$(docker volume ls --format '{{.Name}}' | grep "^${project}_" || true)" || rc=8
  fi
  rm -f "$config"
  if test "$rc" -eq 0;then
    echo 'ISOLATED_STACK_CLEANUP_PASS'
  else
    echo "ISOLATED_STACK_CLEANUP_OR_TEST_FAILED rc=$rc"
  fi
  exit "$rc"
}
# The output directory did not exist before this run. The project namespace
# and its volumes have been checked for collisions. Cleanup is now safe.
trap cleanup EXIT
exec > >(tee "$log") 2>&1
echo "START_ISOLATED_STACK $project $(date -Is)"
echo '== Create root-only synthetic Compose; no production credentials =='
QIT_LAB_CFG="$config" QIT_LAB_PROJECT="$project" \
QIT_LAB_BASE_IMAGE="$base_image" QIT_LAB_MONGO="$mongo_image" QIT_LAB_REDIS="$redis_image" \
python3 - <<'PY'
import json,os,secrets
name=os.environ["QIT_LAB_PROJECT"]
app_image=os.environ["QIT_LAB_BASE_IMAGE"]
def service(image,**kwargs):
 return dict(image=image,pull_policy="never",restart="no",networks=["private"],security_opt=["no-new-privileges:true"],**kwargs)
env={
 "APP_NAME":"QuangIT isolated acceptance lab",
 "APP_URL":"http://app.qit356c.invalid",
 "HOST":"0.0.0.0","PORT":"3000","NODE_ENV":"production",
 "RELEASE_SHA":"a"*40,
 "MONGO_URI":"mongodb://mongodb:27017/quangit?replicaSet=app-rs",
 "REDIS_URL":"redis://redis:6379","REDIS_PREFIX":name+":",
 "JWT_SECRET":secrets.token_hex(32),"TOTP_ENCRYPTION_KEY":secrets.token_hex(32),
 "CACHE_DRIVER":"redis","REALTIME_DRIVER":"redis",
 "VPS_FLEET_PRIMARY":"false","CLUSTER_EXPECTED_NODES":"1",
 "RATE_LIMIT_STORE":"redis","RATE_LIMIT_FAIL_CLOSED":"false",
 "TRACING_ENABLED":"false","TRUST_PROXY":"false",
}
health_app=["CMD","node","-e","fetch('http://127.0.0.1:3000/api/system/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
health_worker=["CMD","node","scripts/vps-worker-health.js"]
deps={"mongodb":{"condition":"service_healthy"},"redis":{"condition":"service_healthy"}}
j={
"name":name,
"services":{
 "mongodb":service(os.environ["QIT_LAB_MONGO"],command=["mongod","--replSet","app-rs","--bind_ip_all","--oplogSize","128"],volumes=["mongo_data:/data/db","mongo_config:/data/configdb"],ulimits={"nofile":{"soft":65536,"hard":65536}},healthcheck={"test":["CMD","mongosh","--quiet","--eval","db.adminCommand({ping:1}).ok"],"interval":"5s","timeout":"5s","retries":12,"start_period":"10s"}),
 "redis":service(os.environ["QIT_LAB_REDIS"],command=["redis-server","--appendonly","yes","--appendfsync","everysec"],volumes=["redis_data:/data"],healthcheck={"test":["CMD","redis-cli","ping"],"interval":"5s","timeout":"4s","retries":12}),
 "app":service(app_image,command=["node","--require=/app/instrumentation.js","server.js"],environment=env,volumes=["uploads:/app/public/uploads/site"],depends_on=deps,healthcheck={"test":health_app,"interval":"5s","timeout":"4s","retries":12,"start_period":"20s"}),
 "vps-manager":service(app_image,command=["node","scripts/vps-fleet-worker.js"],environment=env,depends_on=deps,healthcheck={"test":health_worker,"interval":"5s","timeout":"5s","retries":12,"start_period":"20s"}),
},
"networks":{"private":{"internal":True,"driver":"bridge"}},
"volumes":{n:{} for n in ("mongo_data","mongo_config","redis_data","uploads")}
}
with open(os.environ["QIT_LAB_CFG"],"x") as f:
 json.dump(j,f,indent=2)
os.chmod(os.environ["QIT_LAB_CFG"],0o600)
assert all("ports" not in x for x in j["services"].values())
print("PRIVATE_LAB_CONFIG_READY: no published ports, isolated internal network, random secrets")
PY
docker compose -p "$project" -f "$config" config --quiet
armed=1
echo '== Start isolated MongoDB and Redis only =='
docker compose -p "$project" -f "$config" up -d --pull never mongodb redis
mongo="${project}-mongodb-1"
redis="${project}-redis-1"
app="${project}-app-1"
worker="${project}-vps-manager-1"
for i in $(seq 1 35);do
 test "$(docker inspect "$mongo" --format '{{.State.Health.Status}}')" = healthy && test "$(docker inspect "$redis" --format '{{.State.Health.Status}}')" = healthy && break
 sleep 2
done
test "$(docker inspect "$mongo" --format '{{.State.Health.Status}}')" = healthy
test "$(docker inspect "$redis" --format '{{.State.Health.Status}}')" = healthy
test "$(docker network inspect "${project}_private" --format '{{.Internal}}')" = true
for n in "$mongo" "$redis";do bindings="$(docker inspect "$n" --format '{{json .HostConfig.PortBindings}}')";test "$bindings" = null || test "$bindings" = "{}";done
echo "INTERNAL_NETWORK_NO_PUBLISHED_PORTS_PASS"
docker exec "$mongo" mongosh --quiet --eval 'rs.initiate({_id:"app-rs",members:[{_id:0,host:"mongodb:27017"}]})' >/dev/null
for i in $(seq 1 25);do
 is_primary="$(docker exec "$mongo" mongosh --quiet --eval 'db.hello().isWritablePrimary' 2>/dev/null || true)"
 test "$is_primary" = true && break
 sleep 1
done
test "$is_primary" = true
echo 'DB_PRIMARY_READY_ON_INTERNAL_NETWORK'
echo '== Seed synthetic marker into isolated MongoDB + Redis =='
docker exec "$mongo" mongosh --quiet --eval 'const d=db.getSiblingDB("quangit");d.qit356c_markers.insertOne({_id:"rehearsal-only",value:"synthetic-intact"});if(d.qit356c_markers.countDocuments({})!==1)quit(3);'
docker exec "$redis" redis-cli SET "${project}:synthetic" "isolated-persisted" >/dev/null
verify_data() {
 test "$(docker exec "$mongo" mongosh --quiet --eval 'db.getSiblingDB("quangit").qit356c_markers.findOne({_id:"rehearsal-only"}).value' | tr -d '\r')" = "synthetic-intact"
 test "$(docker exec "$redis" redis-cli GET "${project}:synthetic" | tr -d '\r')" = "isolated-persisted"
 echo "SYNTHETIC_DB_REDIS_PERSISTENCE_PASS $1"
}
verify_data "baseline"
before_mongo="$(docker inspect "$mongo" --format '{{.Id}}')"
before_redis="$(docker inspect "$redis" --format '{{.Id}}')"
health_check() {
 local label="$1"
 for i in $(seq 1 40);do
  app_health="$(docker inspect "$app" --format '{{.State.Health.Status}}' 2>/dev/null || true)"
  worker_health="$(docker inspect "$worker" --format '{{.State.Health.Status}}' 2>/dev/null || true)"
  test "$app_health" = healthy && test "$worker_health" = healthy && break
  sleep 3
 done
 echo "LAB_STACK_HEALTH $label app=$app_health worker=$worker_health"
 case "$label" in candidate) expected_image="$candidate_image";; baseline|rollback) expected_image="$base_image";; *) echo BAD_STAGE;return 3;;esac
 image_id="$(docker image inspect "$expected_image" --format '{{.Id}}')"
 test "$(docker inspect "$app" --format '{{.Image}}')" = "$image_id"
 test "$(docker inspect "$worker" --format '{{.Image}}')" = "$image_id"
 for c in "$app" "$worker";do bindings="$(docker inspect "$c" --format '{{json .HostConfig.PortBindings}}')";test "$bindings" = null || test "$bindings" = "{}";done
 test "$app_health" = healthy
 test "$worker_health" = healthy
 test "$(docker inspect "$mongo" --format '{{.Id}}')" = "$before_mongo"
 test "$(docker inspect "$redis" --format '{{.Id}}')" = "$before_redis"
 test "$(docker inspect "$mongo" --format '{{.State.Health.Status}}')" = healthy
 test "$(docker inspect "$redis" --format '{{.State.Health.Status}}')" = healthy
 verify_data "$label"
 bytes="$(docker exec "$app" node -e 'process.stdout.write(require("fs").readFileSync("/app/public/uploads/site/qit356c-synthetic.txt","utf8"))')"
 test "$bytes" = "synthetic-upload-preserved"
 echo "SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS $label"
 docker exec "$app" node -e 'fetch("http://127.0.0.1:3000/api/system/ready").then(async r=>{let j=await r.json();if(r.status!==200||!j.ready)process.exit(3); console.log("INTERNAL_APP_READY_HTTP_200")}).catch(()=>process.exit(4))'
}
echo '== Start isolated baseline App and Manager =='
docker compose -p "$project" -f "$config" up -d --pull never --no-deps app vps-manager
docker exec "$app" node -e 'require("fs").writeFileSync("/app/public/uploads/site/qit356c-synthetic.txt","synthetic-upload-preserved")'
health_check baseline
echo '== Replace ONLY isolated app/worker images with locally cached candidate =='
QIT_LAB_CFG="$config" QIT_CANDIDATE_IMAGE="$candidate_image" python3 - <<'PY'
import json,os
p=os.environ["QIT_LAB_CFG"];j=json.load(open(p))
for n in ("app","vps-manager"):
 j["services"][n]["image"]=os.environ["QIT_CANDIDATE_IMAGE"]
with open(p,"w") as f:json.dump(j,f,indent=2)
PY
docker compose -p "$project" -f "$config" up -d --pull never --no-deps --force-recreate app vps-manager
health_check candidate
echo '== Roll back ONLY App + Manager to the baseline image =='
QIT_LAB_CFG="$config" QIT_BASE_IMAGE="$base_image" python3 - <<'PY'
import json,os
p=os.environ["QIT_LAB_CFG"];j=json.load(open(p))
for n in ("app","vps-manager"):j["services"][n]["image"]=os.environ["QIT_BASE_IMAGE"]
with open(p,"w") as f:json.dump(j,f,indent=2)
PY
docker compose -p "$project" -f "$config" up -d --pull never --no-deps --force-recreate app vps-manager
health_check rollback
echo 'LAB_FULL_STACK_APP_WORKER_MONGO_REDIS_ROLLOUT_ROLLBACK_PASS'
