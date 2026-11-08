# Production target Compose safety gate — phase #356A

**Status: draft / deploy-blocking by design.** This is a fail-closed safety guard, not approval to run a production deployment.

## Why

On 8 November 2026, `quangit.pro` moved from VPS1 to AWS EC2 at Elastic IP `54.251.95.15`. The live Compose project was created from `/srv/quangit-production-candidate/compose.json`; the Git checkout at `/www/wwwroot/quangit.pro` contains a different default Compose project. Running ordinary source deployment against that default file could recreate the production MongoDB/Redis containers and change their persistent mounts. In particular, the live MongoDB container runs with `nofile=65536`, whereas the unmodified repository Compose has no corresponding limit; the migration previously failed with WiredTiger errno 24 at the lower limit.

## Guard behavior

`scripts/ci/production-target-compose-guard.py` is read-only. It:

1. Requires the expected `quangitpro` project and all four critical services (app, vps-manager, mongodb, redis).
2. Identifies the real Compose configuration file from the **running Docker containers' project labels**; rejects mismatched, missing or multiple configurations.
3. Compares the complete, resolved Compose service, network, volume, secret and config definitions against the checkout's **default** `docker compose config --format json`. It compares environment values privately but reports only changed field names, never credential contents.
4. Requires MongoDB's declared and actual `nofile` soft/hard limit to be at least 65,536; checks that production containers are healthy.
5. Confirms running image IDs, declared named volumes, bind mounts and read-only attributes against the currently active Compose contract.
6. Returns non-zero whenever the target is not certified. There is **no skip flag**.

The GitHub production workflow loads the guard directly from the exact CI-verified Git SHA and runs it **before** GHCR/source-mode guard, build, checkout change, or no-op fast return. `deploy.sh` uses the same guard for direct entry points. Both reject ordinary source deploys that change any root Compose file: those require a separate, reviewed data-plane migration.

### Safe tests (no deployment)

```bash
python3 -m py_compile scripts/ci/production-target-compose-guard.py
node --test test/unit/production-target-compose-guard.test.js
node --test test/unit/deploy-script.test.js
node --test test/unit/ghcr-production-compose-contract.test.js

# Expected to exit 2 (BLOCKED) while repository Compose differs from live AWS:
python3 scripts/ci/production-target-compose-guard.py --app-dir /www/wwwroot/quangit.pro
```

The fixture test mode `--fixture-candidate <json> --fixture-runtime <json>` is strictly offline and does not query Docker; it tests only the Compose comparison contract.

## Release / operational constraints

- This guard should **not** be merged and used as a substitute for repairing the actual Compose/image/runtime drift. It deliberately blocks today's AWS production source deployment until a reviewed solution matches the live data plane.
- MongoDB **major-version migration** and image changes must be tested on a lab copy of data and volumes, not on the active production database. A Docker image tag is not evidence of the running mongod binary version.
- Keep PR #355 Draft and Fleet `autoUpdate=false` until Issue #356 has successful lab deploy + rollback, Fast CI and verified GitHub target settings.
- The deployed application release and standalone `app.quangit.pro` remain unchanged in this phase. No `docker compose up`, GitHub deploy, DNS switch, merge or production schema migration is part of this phase.
- Restore-point and incident evidence are on the AWS host at `/srv/quangit-production-candidate/CUTOVER_RESULT_20261108.md` and `MIGRATION_STATUS.md`.

Related: #355 and #356.
