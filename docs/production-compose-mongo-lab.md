# #356B — Canonical production Compose blueprint and MongoDB upgrade laboratory

**Status:** Lab evidence and a **non-deployable review template** only. This phase does not authorize production MongoDB upgrades or live container recreation.

## Verified baseline (8 Nov 2026)

| Concern | AWS live baseline | Repo default / risk |
| --- | --- | --- |
| QuangIT release | `6a204aa0a300935c694afb286788cbf0982087e5` | Draft #355/#357 not merged |
| Docker project | `quangitpro`, from `/srv/quangit-production-candidate/compose.json` | Checkout `docker-compose.yml` differs |
| App + VPS Manager | same migration release image, explicit `cutover` and `worker` profiles | source-build/image behavior differs |
| MongoDB | actual binary `7.0.45`, nofile soft/hard `65536`, separate `/data/db` and `/data/configdb` volumes | `mongo:8` is NOT a safe alias for the running binary; root Compose lacks the limit and mounts differ |
| Redis | `8.10.3`, existing Redis volume | root Compose selects another image |
| App environment | 69 keys | 69 keys; two tracing values differ |
| VPS Manager environment | 68 keys | 68 keys; two tracing values differ |

The migration had previously failed with MongoDB WiredTiger errno 24 when the file-descriptor limit was 1024. Therefore any deploy that silently recreates MongoDB is a **hard block**.

## Isolated MongoDB test on `quangpro`

The reproducible script `scripts/ci/mongo-7-to-8-lab.sh` ran **three times** on the authorized Ubuntu 24.04 lab host (x86_64). It used only four new namespaced Docker volumes, `--network none`, no published ports, and generated synthetic `qit356b` data. Other lab projects and production were not modified.

1. MongoDB **7.0.45**, 1,000 synthetic records, four indexes and FCV `7.0`: PASS.
2. A checksum-verified `mongodump --archive --gzip` created from the isolated DB: PASS.
3. Stopped the synthetic 7.0 server, started MongoDB **8.0.34** using the same isolated data/config volumes: all 1,000 documents and four indexes PASS. FCV remained `7.0`.
4. Tested **logical rollback**, not binary downgrade: restored the original MongoDB 7 archive into fresh 7.0 volumes. All data and indexes PASS.
5. Removed only containers/volumes carrying the dedicated lab prefix. End status: `LAB_MONGO_UPGRADE_AND_LOGICAL_ROLLBACK_PASS`, `LAB_CLEANUP_DONE; EXIT=0`.

**Not tested:** a full production-data clone, application schema migrations, user authentication/permissions, MongoDB FCV advancement to 8.0, app+worker deployment, or rollback of user writes that happen after cutover. An in-place binary downgrade is NOT a supported rollback plan; use a pre-upgrade backup and logical restore in an isolated new data directory.

The lab's floating `mongo:8` tag currently selects **MongoDB 8.3.13**. Prefer exact validated MongoDB **8.0.x** version/digest for any future reviewed migration, not floating major `mongo:8`. MongoDB documentation requires a controlled FCV progression.

## Secret-free Compose review template

`scripts/ci/production-compose-template.py` reads a resolved runtime Compose JSON and generates a **review-only** JSON Compose blueprint:

```bash
python3 scripts/ci/production-compose-template.py \
  --input /path/to/secure-current-compose.json \
  --output /path/to/draft-compose.review.json
docker compose -f /path/to/draft-compose.review.json config --no-interpolate --quiet
```

On AWS, the generator successfully externalized **137 environment values** across App and Worker into required `${VAR:?required}` placeholders, leaving four service definitions, the existing named volumes and MongoDB nofile limit intact. It replaced host-specific runtime paths with required `QUANGIT_APP_ROOT`, `QUANGIT_UPDATE_KEY_FILE`, and `QUANGIT_MONGO_INIT_FILE` bindings and externalized image references into `QUANGIT_APP_IMAGE`, `QUANGIT_MONGO_IMAGE`, and `QUANGIT_REDIS_IMAGE`. The generated blueprint was validated using `docker compose config --no-interpolate --quiet`, never activated.

The generator deliberately refuses unexpected services/fields, unknown bind mounts, missing volume declarations, mismatched App/Worker source image, unsafe MongoDB file limits, credential-like environment values appearing in other fields, or overwriting an existing output artifact. It does **not** print secret values.

**Security:** The actual resolved source Compose contains application environment values. Keep the source and any review output root-only, do not commit the source, and never publish values of passwords or SSH credentials. The **generator and synthetic tests** contain no live secrets and are appropriate for review. The draft output is intentionally stored outside the repository, not committed.

## Remaining acceptance gates

- [ ] Define the final authoritative production Compose path and **source/GHCR release image policy**, using immutable image digests and a reviewed environment provisioning mechanism.
- [ ] Verify all mounts, UID/GID, env values (including two tracing exceptions), volumes, DB data format and Fleet updater over a complete lab copy **without** exposing production secrets.
- [ ] Choose an independent logical MongoDB backup/restore plan for real schema changes and perform a complete App + Manager deployment and rollback rehearsal.
- [ ] Update and pass the guard introduced in Draft **#357** against the adopted canonical Compose; today it **correctly blocks** deployment on AWS.
- [ ] Pass Fast CI (not yet certified), validate GitHub Actions target settings with a non-mutating handshake, then enable safe auto-deploy and Fleet `autoUpdate`. Never flip it early.
- [ ] Preserve VPS1's backup and unrelated `host.quangit.pro` / `note.quangit.pro` until separately reviewed.

Links: issue **#356**, prerequisite Draft PRs **#355**, **#357**. This phase is intended to remain a Draft PR stacked on #357, without merge/deploy.

MongoDB reference: https://www.mongodb.com/docs/v8.0/release-notes/8.0/ and https://www.mongodb.com/docs/mongodb-versions/
