# #356E — AWS production identity and Compose data-plane certification

**Status: Review-only safety gate. Deployment and auto-update remain BLOCKED.**

## Verified baseline: 9 November 2026

| Item | Observed state |
| --- | --- |
| Production hostname | `ip-172-31-31-107` |
| AWS public EIP | `54.251.95.15` |
| Application checkout | `/www/wwwroot/quangit.pro` |
| Active release | `6a204aa0a300935c694afb286788cbf0982087e5` |
| Active Compose project | `quangitpro` |
| Running Compose source | `/srv/quangit-production-candidate/compose.json` |
| Docker Compose profiles | `cutover` for App; `worker` for VPS Manager |
| Production services | App, VPS Manager, MongoDB and Redis: healthy |
| MongoDB binary and limit | 7.0.45; `nofile` soft/hard 65536 |
| SSH port and public host fingerprint | `22`, ED25519 `SHA256:jl5QElCaBfumLRgMnVauzSCGnFaLsQfJQ66YyRLGFNI` |
| Production HTTP/TLS | HTTPS 200, valid TLS |
| Fleet auto-update | Disabled, revision 3 |
| Obsolete Standalone `app.quangit.pro` | Fully decommissioned; no active DNS/containers/volumes |
| Draft PR prerequisites | #355 → #357 → #358 → #359 → #360 → #361 (unmerged) |

The production SSH fingerprint was read **from the active AWS host's public ED25519 SSH host key**, not from an untrusted `ssh-keyscan` of a guessed address.

## Fail-closed GitHub deployment target

The legacy `Deploy Production` workflow contained a dangerous hostname default, `interdata.1701093923` (old VPS1), if the repository variable was missing. The new `production-aws-target-guard.py` removes that ambiguity and requires all GitHub settings to match an explicit, reviewed allowlist:

| GitHub Actions setting | Required value |
| --- | --- |
| Secret `SERVER_HOST` | `54.251.95.15` |
| Secret `SERVER_PORT` | `22` |
| Secret `SERVER_USER` | `root` |
| Secret `SERVER_SSH_KEY` | **Must be the separately approved AWS login private key** (never printed or copied) |
| Variable `QUANGIT_PRODUCTION_HOSTNAME` | `ip-172-31-31-107` |
| Variable `QUANGIT_PRODUCTION_APP_DIR` | `/www/wwwroot/quangit.pro` |
| SSH host fingerprint | Pinned in verified workflow as `SHA256:jl5QElCaBfumLRgMnVauzSCGnFaLsQfJQ66YyRLGFNI` |

The guard runs on GitHub-hosted infrastructure **before** `appleboy/ssh-action`. A wrong or absent secret/variable blocks the workflow before any SSH login. The SSH action additionally pins the exact SSH host fingerprint. Remote shell fallbacks for old VPS hostname or an unset checkout path were removed. Neither the guard nor its unit tests prints a rejected secret value.

**Known blocker:** GitHub's REST API returned **403** when trying to read repository Variables/Secrets metadata from the existing AWS GitHub token. Therefore the actual current values of these GitHub settings **have NOT been confirmed**. No GitHub secrets or variables have been changed. Until the approved settings are validated, **the deployment target is not certified**.

## Optional read-only AWS handshake

`.github/workflows/production-aws-readonly-attestation.yml` has two strictly separated jobs:

- On pull requests, only offline unit tests run, with `contents:read`. **No production SSH or secrets are accessed.**
- After a reviewed workflow is on the repository's default `main` branch, a manual `workflow_dispatch` may run a **read-only** AWS SSH identity check. That job is restricted to `main`, repeats the pre-SSH allowlist check, verifies the trusted host fingerprint, confirms four container labels/health, Mongod `nofile=65536`, Fleet services, release SHA and local HTTPS readiness. It performs no `git fetch/reset`, build, deploy, Docker restart, DNS operation or database mutation.

**The manual SSH handshake has not been run and is not claimed PASS.** Do not move the workflow to `main` or run it without completing the PR review / approval procedure.

## Compose data-plane contract (read-only, two distinct outcomes)

`scripts/ci/production-aws-compose-review.py` uses the already-reviewed, **secret-free** `docs/examples/quangit-production-portable.review.json` blueprint from Draft #359. The tool checks the actual AWS Compose source without dumping environment values. It verifies:

- All four service definitions and the exact eight production named-volume declarations;
- Environment **key inventory** for App (69 keys) and Worker (68 keys), not their secret values;
- App/Worker profiles, ports, commands, mounts, access modes, and same application image;
- MongoDB's two separate volumes and `nofile >=65536`, Redis volume and the currently staged read-only MongoDB initialization file;
- Actual healthy Docker container labels, image identity, mounts, and MongoDB ulimit via the existing fail-closed target guard.

**Important profile fix:** Docker Compose without explicitly enabling `cutover` and `worker` returns only MongoDB/Redis services; the original guard missed this. Both the new review tool and existing `production-target-compose-guard.py` now explicitly resolve **both profiles** before validating the production runtime.

Observed AWS outcomes (no service modification):

```
python3 scripts/ci/production-aws-compose-review.py \
  --blueprint docs/examples/quangit-production-portable.review.json --review-live
# PASS: live AWS data-plane matches secret-free blueprint; REVIEW ONLY

python3 scripts/ci/production-aws-compose-review.py \
  --blueprint docs/examples/quangit-production-portable.review.json --admission-live
# BLOCKED: live image is not pinned to a verified OCI manifest: app
```

**Review PASS is not admission PASS.** Source App/Worker images still reference local `quangit-migration-*` tags. The MongoDB init bind also points into temporary migration staging, which admission forbids. The repository root Compose still differs from the running AWS Compose and is correctly blocked by #357's original safety gate. Never bypass it.

## Remaining acceptance for #356E2 and production CI

1. Complete an **independent, non-mutating GitHub AWS target handshake** with reviewed SSH identity and settings. No inferred `SERVER_HOST`.
2. Approve an immutable OCI image mapping and a stable MongoDB init-file source, while preserving actual Mongo/Redis volumes, UID/GID, backup and ulimit. Rehearse any data-plane migration on an isolated lab copy before applying production Compose changes.
3. Ensure source deploy and GHCR deploy cannot both run, with one verified deployment mode; keep App/Worker-only updates isolated from MongoDB/Redis.
4. Complete provenance/signature verification and Fast CI for the stacked PRs. GitHub Actions artifact storage may be full; use Job Summary for small evidence rather than deleting backups.
5. Only after all checks are green and explicitly reviewed should a merge, production deploy or Fleet auto-update reactivation be considered.

**Do not merge/deploy/restart production from this document.**
