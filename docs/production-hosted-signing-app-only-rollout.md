# #356E3 — Trusted hosted release signing and App-only production safety

**Status 10 November 2026:** implementation prepared as a Draft PR only. Signing of a new image, production SSH identity and production rollout **are not certified**.

## Exact production state and blockers

AWS production is on `ip-172-31-31-107` (EIP `54.251.95.15`), active git SHA `6a204aa0a300935c694afb286788cbf0982087e5`, HTTPS 200, TLS valid and AWS health audit 31/31 PASS. Fleet `autoUpdate=false` revision 3. The retired `app.quangit.pro` website remains intentionally absent.

The GitHub Actions deployment target is *not trusted yet*: the token used for read-only GitHub Secrets/Variables metadata returned HTTP 403, so values for `SERVER_HOST`, `SERVER_PORT`, `SERVER_USER`, `SERVER_SSH_KEY`, `QUANGIT_PRODUCTION_HOSTNAME` and `QUANGIT_PRODUCTION_APP_DIR` are not independently verified. On AWS, `sshd` permits public-key SSH and disables password authentication for root; root authorized keys have forced-command and source-restriction options. `ubuntu` can execute `sudo -n id -u` as UID 0 when run locally, but this does **not** prove the configured GitHub deploy key can authenticate as `ubuntu` or `root`. Never infer authorized SSH login from the existence of a local root shell. **Do not change `SERVER_USER` or deploy secrets automatically.**

The repository's default Compose still conflicts with the actual live AWS Compose. The former has no certified one-step Mongo/Redis data-plane migration. Preserve all eight production volumes and MongoDB `nofile=65536`.

## 1. Release signature produced only AFTER successful trusted build

Previous GitHub workflow `.github/workflows/portable-build-ghcr.yml` used a self-hosted Docker builder to build, push, validate GHCR cache and perform multiple lab rollback checks. It exported a SHA/digest artifact but did not create a cryptographically verifiable GitHub artifact attestation. BuildKit `provenance: mode=min` / SBOM is not the same as a verified signature.

The revised **manual/main-only** release workflow adds a separate `sign-release` job:

1. `verify-release` establishes the exact tested `main` SHA and source/CI gates.
2. `build` (existing self-hosted `quangit-builder`) pushes an immutable GHCR digest, checks the private registry, cross-release App/Worker rollback and other build tests. The job exports only `steps.publish.outputs.digest`. It **does not** receive `id-token:write` or `attestations:write`.
3. **After build success**, a **disposable GitHub-hosted** `sign-release` job gets `id-token:write`, `attestations:write`, `packages:write`, and `contents:read`, with no production SSH credentials. It checks the exact `main` SHA and hashes the raw registry manifest bytes against the build output.
4. `actions/attest@v4` signs the actual OCI index digest `ghcr.io/ismd5/myapp@sha256:...` with GitHub's identity and publishes the attestation to the registry. The signing job independently invokes `gh attestation verify` requiring the exact SHA, GitHub OIDC issuer, trusted signer workflow and SLSA provenance predicate.
5. Only if this verification **succeeds** can `dispatch-independent-evidence` execute. Neither the signing job nor the independent evidence dispatcher performs production deployment.

The existing `ghcr-signed-provenance-gate.sh` now safely supports **both** the pinned, previously published release for historical read-only checks and an exact `TARGET_SHA` + `IMAGE_DIGEST` pair for future CI-signed releases. Partial or malformed parameters fail closed. This avoids mistakenly validating a future release against historical digest `acda4069...`.

**Still unresolved:** the existing build workflow uploads its run-scoped release artifact using `actions/upload-artifact@v4`. GitHub Actions artifact-storage quota was previously exhausted, so future release builds may fail **before** the hosted signing step. We have not deleted historical evidence, bypassed the artifact requirement or falsely marked release signing certified.

## 2. App and VPS Manager only — protect the entire data plane

New read-only script `scripts/ci/production-app-only-oci-scope.py` creates:

`docs/examples/quangit-production-app-only-oci.review.json`

This is derived *only* from the pinned, secret-free audited AWS Compose blueprint (canonical SHA-256 `3984c77b8f95a19f763eb5e467ad4aa333b06fb3eae9f17cc617713f2fe52ce0`). It replaces only the **App** and **VPS Manager** image fields with previously verified GHCR OCI digest `sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9`. No other service field is allowed to change:

- MongoDB service: exact current image placeholder, `mongodb_data`, `mongo_config_data`, Mongo init mount, command, replica-set settings, health check and `nofile=65536` retained.
- Redis service: exact current image placeholder, `redis_data`, append-only persistence, command and health check retained.
- All eight named volume declarations, App/Worker environment **key inventory**, localhost-only public App binding, Compose profiles `cutover` + `worker`, and security options unchanged.
- All actual secret values remain external placeholders. The file is under `docs/examples/` and must **never** be used directly as an active production Compose file.

The script checks candidate identity and contents, rejects overwriting review files, refuses Mongo/Redis or other service changes, and compares the existing AWS Docker runtime to the audited blueprint **read-only**. `--production-admission` always fails closed until signed provenance, SSH target attestation and tested rollback/health transactions are certified. It does not call `docker pull`, `docker compose up`, `docker restart`, SSH or Git deployment operations.

**Important:** There are two deliberately different review designs:
- #356E2's *full-stack immutable reference* changes Mongo/Redis image references and the proposed Mongo-init bind. That transition is **not** safe to apply directly to production.
- #356E3's *App-only reference* freezes Mongo/Redis definitions unchanged, so any eventual authorized app-only upgrade can avoid database recreation. It still needs a signed release, reviewed runtime environment substitution and a transactional rollback implementation before activation.

## 3. PR-safe CI separation and evidence

`.github/workflows/production-signed-app-only-review.yml` runs on PRs with **`contents:read` only**. It runs structural/negative tests for signer permissions, source SHA and OCI digest validation, mutable image rejections, database volume/mount drift, and exact candidate regeneration. It does **not** sign, publish, fetch private GHCR images, access production SSH or deploy. The actual manual `portable-build-ghcr.yml` signing job can only run for an exact approved `main` release after merge and successful self-hosted build.

Acceptance before production auto-deploy:
1. Obtain verified GitHub Actions AWS SSH principal and authorized-key fingerprint without exposing private credentials; perform the **approved, main-only, read-only** SSH handshake.
2. Run a new trusted `main` build and verify signed GitHub/Sigstore attestation for its **own** OCI digest (including private registry access and signer identity). Address artifact storage quota without throwing away required release evidence.
3. Rehearse future App-only transaction using signed exact image digest and **no Mongo/Redis recreation**, with pre/post container IDs, synthetic DB/Redis/uploads verification, readiness checks and rollback. A previous #361 GHCR-backed full-stack lab passed, but it did not execute the future production transaction.
4. Run Fast CI, review the stacked Draft PRs, and approve an explicit production release. Only then consider merging, switching the single deployment mode or re-enabling Fleet `autoUpdate`.

**No production data, Docker, DNS, Fleet or GitHub Secrets have been modified in this phase.**
