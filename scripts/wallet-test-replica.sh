#!/usr/bin/env bash
set -euo pipefail
docker run -d --name quangit-wallet-ci --network host --memory=512m --ulimit nofile=65535:65535 "${FULL_CI_MONGO_IMAGE:-mongo:7}" mongod --replSet wallet-ci --port 27018 --bind_ip 127.0.0.1 --wiredTigerCacheSizeGB 0.25
for attempt in $(seq 1 45); do
  if docker exec quangit-wallet-ci mongosh --quiet --port 27018 --eval 'try { rs.status(); } catch (e) { if (e.code === 94) rs.initiate({_id:"wallet-ci",members:[{_id:0,host:"127.0.0.1:27018"}]}); else throw e; } quit(db.hello().isWritablePrimary ? 0 : 1)' >/dev/null 2>&1; then
    exit 0
  fi
  sleep 1
done
docker logs --tail 30 quangit-wallet-ci
exit 1
