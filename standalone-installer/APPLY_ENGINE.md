# Standalone Docker Apply Engine — Phase 4 LAB PREVIEW

**Status: experimental lab only. Not production-certified, not shipped as a public installer.** This file documents the only code path that may start Docker services. It is independent of `deploy.sh`, VPS Fleet / Load Balance / VPS Manager and aaPanel enrollment. The repository pull request must remain **Draft** until a separate explicit production release plan has passed CI and end-to-end acceptance.

## What is implemented

`apply_engine.py` consumes a separately verified release stage and a freshly prepared Phase 3 candidate. Before any Docker resource is created, it:

1. Requires `--apply --experimental-lab`, an **exact domain + 40-character commit confirmation**, a root-owned private lab authorization marker in real mode, and root execution.
2. Acquires a nonblocking single-installer lock; refuses existing installation directory, Compose containers, network or volume ownership.
3. Rehashes the entire release and checks the exact commit/digest-pinned images; reruns the host/aaPanel/Nginx and port preflight.
4. Compares the candidate Compose/plan/Mongo bootstrap/Nginx preview with the trusted generators. Rejects unexpected files, symlinks, permissive file modes, conflicting database passwords, changed ACLs, non-isolated ingress or enabled Fleet mode.
5. Requires Docker Engine + Compose plugin already installed; validates Compose syntax (`config --quiet`). **It does not install Docker, Nginx, aaPanel or packages.**
6. Creates `/srv/quangit-standalone` as a private, create-only installation tree, with owner manifest and atomic install journal. Pulls only three immutable image references; rechecks host ports/project ownership; invokes Compose `up -d --wait`.
7. Checks local readiness on `127.0.0.1:<chosen-port>/api/system/ready`; on post-create failure stops **only** the four named standalone services, retains all named volumes, credentials, journal and containers for recovery.

**No Nginx changes, HTTPS issuance, public domain activation, Docker prune/down/volume deletion, automatic update, database rollback, or VPS Fleet orchestration occur.** The generated Nginx snippet is review-only. Successful local readiness does **not** mean public HTTPS or end-to-end production certification.

## Manual use on an isolated disposable lab VPS only

Prerequisites: Ubuntu 22.04/24.04/26.04, Debian 12/13 or AlmaLinux 9.x x86_64 (preflight-supported, lab-only, not real-runtime certified), adequate memory/storage, no existing standalone application, Docker Engine with Compose already available, an approved release ZIP whose SHA-256 was independently verified and the application/MongoDB/Redis OCI images independently built and pinned by digest. Phase 2 staging and Phase 3 `--prepare` must have succeeded; refer to `DISTRIBUTION.md` and `DEPLOY_ENGINE.md`. **Do not use existing QuangIT production VPS or any production aaPanel host.**

After operator review, create an explicit lab marker on **the lab VPS only**:

```bash
sudo install -d -m 0700 /etc/quangit
printf 'QUANGIT_STANDALONE_LAB_ONLY=1\n' | sudo tee /etc/quangit/standalone-lab.marker >/dev/null
sudo chmod 0600 /etc/quangit/standalone-lab.marker
```

Invoke the lab executor using the independently trusted 40-character release SHA. Replace the example domain and paths:

```bash
sudo python3 standalone-installer/apply_engine.py \
  --stage /home/operator/verified-release \
  --prepared /home/operator/compose-review \
  --commit <verified-40-character-commit> \
  --domain app.example.com \
  --apply --experimental-lab \
  --confirm 'INSTALL-STANDALONE:app.example.com:<verified-40-character-commit>'
```

The operator must verify the Compose application image really came from the intended CI-built release. The release `commit` string in a manifest alone is **not** a cryptographic signature; separate ZIP SHA/signing and image provenance are required. This executor uses registry-backed digest pulls only; offline Docker TAR loading is deliberately blocked pending certification.

## State and recovery

- `/srv/quangit-standalone/owner.json`: installation identity, project, release SHA.
- `/srv/quangit-standalone/state.json`: `prepared`, `installing`, `ready-local` or `failed`, step and generic error code. Never contains passwords/JWT.
- `/srv/quangit-standalone/compose.json`: pinned Compose, secrets under mode `0600`, directories mode `0700`.
- `/srv/quangit-standalone/nginx/review-only.conf`: **not activated**.

A failed install **never automatically destroys Mongo/Redis/runtime volumes**. Do not remove a failed directory and rerun as an implicit migration; review Docker logs and the journal in isolation, take backups and use a separate reviewed recovery procedure. No automatic `--resume` / data rollback is claimed.

## Verification evidence and open gates

- Isolated fixture tests: `node --test test/unit/standaloneApplyLab.test.js`; fake Docker CLI simulates first install, existing-resource guards, secret tampering, Nginx conflicts, idempotency and failure recovery.
- Python syntax: `python3 -m py_compile standalone-installer/{distribution,package,deploy_engine,apply_engine}.py`; Bash syntax: `bash -n standalone-installer/*.sh standalone-installer/lib/*.sh`.
- **Not yet run on an independent Docker/aaPanel lab VPS.** No real Mongo/Redis boot, Docker Compose spec/health compatibility, TLS, aaPanel virtual-host creation, secure DNS/firewall, verified backup/restore, external HTTP/WebSocket or HTTPS acceptance evidence.
- Enable production only in a **separate follow-up PR** after end-to-end lab evidence, signed/pinned release, exact CI head certification, rollback/restore, ingress/TLS and ownership review. Draft PR stays Draft; do not trigger auto-merge/deploy.
