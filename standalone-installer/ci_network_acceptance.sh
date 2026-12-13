#!/usr/bin/env bash
# Regression for CI-only bridge publishing. This synthetic HTTP listener is NOT
# app readiness; the real application must separately pass every readiness gate.
set -Eeuo pipefail
test "${GITHUB_ACTIONS:-}" = true
[[ "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$ ]]
[[ "${GITHUB_REPOSITORY_ID:-}" =~ ^[1-9][0-9]{0,15}$ ]]
case "${GITHUB_REF:-}" in
  refs/heads/feat/standalone-installer-core-dryrun|refs/heads/feat/standalone-complete-install|refs/heads/feat/standalone-private-release-permit|refs/heads/feat/standalone-setup-recovery|refs/heads/feat/standalone-private-evidence-transport|refs/heads/feat/standalone-recovery-checkpoint) ;;
  *) exit 3 ;;
esac
test "${SOURCE_SHA:-}" = "${GITHUB_SHA:-}"
[[ "$SOURCE_SHA" =~ ^[a-f0-9]{40}$ ]]
test "$APP_IMAGE" = "ismd5-pr310-ci:$SOURCE_SHA"
test -n "${RUNNER_TEMP:-}"
legacy=qit-pr310-net-ci-internal
frontend=qit-pr310-net-ci-frontend
for name in "$legacy" "$frontend"; do
  if docker network inspect "$name" >/dev/null 2>&1; then exit 3; fi
  if docker container inspect "$name" >/dev/null 2>&1; then exit 3; fi
done
python3 - <<'PY'
import socket
with socket.socket() as probe:
    probe.bind(('127.0.0.1', 39081))
PY
cleanup() {
  set +e
  for name in "$legacy" "$frontend"; do
    docker container rm -f "$name" >/dev/null 2>&1
    docker network rm "$name" >/dev/null 2>&1
  done
}
trap cleanup EXIT
docker network create --driver bridge --internal "$legacy" >/dev/null
docker network create --driver bridge "$frontend" >/dev/null
for name in "$legacy" "$frontend"; do
  docker run -d --name "$name" --network "$name" --init --read-only \
    --cap-drop ALL --security-opt no-new-privileges:true \
    -p 127.0.0.1:39081:3000 "$APP_IMAGE" \
    node -e 'require("node:http").createServer((req,res)=>res.end("network-probe")).listen(3000,"0.0.0.0")' >/dev/null
  listening=0
  for i in $(seq 1 30); do
    if docker exec "$name" node -e 'fetch("http://127.0.0.1:3000",{signal:AbortSignal.timeout(1000)}).then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then
      listening=1; break
    fi
    sleep 0.2
  done
  test "$listening" = 1
  status="$(curl --noproxy 127.0.0.1 --silent --max-time 3 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:39081 || true)"
  if test "$name" = "$legacy"; then
    test "$status" = 000
    echo CI_INTERNAL_FRONTEND_PUBLISH_FAILURE_REPRODUCED
  else
    test "$status" = 200
    echo CI_GENERATED_FRONTEND_LOOPBACK_PUBLISH_PASS
  fi
  docker container rm -f "$name" >/dev/null
done
