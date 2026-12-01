#!/usr/bin/env bash
set -euo pipefail
# Dedicated GitHub runner fixture. Never connect these checks to a production database.
docker run -d --name quangit-full-ci-mongo --network host --memory=1536m \
  --ulimit nofile=65535:65535 "${FULL_CI_MONGO_IMAGE:-mongo:7}" \
  mongod --replSet full-ci --port 27017 --bind_ip 127.0.0.1 --wiredTigerCacheSizeGB 0.25 --oplogSize 128
for attempt in $(seq 1 60); do
  if docker exec quangit-full-ci-mongo mongosh --quiet --eval '
    try { rs.status(); } catch (e) {
      if (e.code === 94) rs.initiate({_id:"full-ci",members:[{_id:0,host:"127.0.0.1:27017"}]});
      else throw e;
    }
    quit(db.hello().isWritablePrimary ? 0 : 1);
  ' >/dev/null 2>&1; then
    # A PRIMARY alone is insufficient: verify rollback before any integration tests.
    docker exec quangit-full-ci-mongo mongosh --quiet --eval '
      const fixture = db.getSiblingDB("app_ci_replica_probe");
      fixture.createCollection("probe");
      const session = db.getMongo().startSession();
      try {
        session.startTransaction();
        session.getDatabase("app_ci_replica_probe").probe.insertOne({_id:"rollback"});
        session.abortTransaction();
        if (fixture.probe.countDocuments({_id:"rollback"}) !== 0) throw Error("rollback failed");
      } finally {
        session.endSession();
        fixture.dropDatabase();
      }
    '
    exit 0
  fi
  sleep 1
done
docker logs --tail 30 quangit-full-ci-mongo
exit 1
