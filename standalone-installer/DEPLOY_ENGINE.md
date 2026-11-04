# QuangIT Standalone — Docker Deployment Engine v0.3 Preview

**Status: configuration generator and safety gates only. Not an installer. No `--apply`.**

This increment introduces `deploy_engine.py`. It consumes a pre-verified staged release from `distribution.py`, checks an *independently trusted full commit SHA*, validates every staged file checksum and immutable OCI digest, reruns the **read-only** host preflight (including aaPanel/Nginx/port/domain conflicts), and optionally generates a **new** private Compose configuration staging folder. It never starts Docker, pulls images, installs packages, writes system/aaPanel vhosts, issues certificates, opens ports, updates `main`, or uses any Fleet/Load Balance bootstrap.

## Preconditions

- Ubuntu 22.04/24.04/26.04, Debian 12/13 or AlmaLinux 9.x x86_64 according to standalone OS preflight. Actual Docker/Mongo/Redis/SELinux and ingress acceptance remains pending.
- A previously verified and staged distribution with `release-manifest.json`, complete file digests and **all three** app/Mongo/Redis OCI `@sha256:` image references. Installer-only ZIPs, a source-only Developer Git checkout, or a ZIP with image TARs but no registry digest metadata are rejected. No real registry images have been published or validated by this increment.
- The pinned commit is supplied out of band by the release operator (not inferred from the stage). The stage must be placed in a private directory. This check does not replace a signed release manifest or independently verified ZIP hash.
- The domain must be new and not already present in Nginx virtual hosts. Unknown listener ownership, missing permission to audit Docker or aaPanel using an unsupported server type blocks the plan.

## Commands

```bash
# 1. Verify + stage a signed/pinned distribution in a new, private temporary folder.
# This example uses an existing offline ZIP (not currently published).
python3 standalone-installer/distribution.py --source offline \
  --bundle /path/to/trusted-release.zip \
  --prepare --target /home/operator/qit-release-preview

# 2. Host plan only: no writes, no secrets created.
python3 standalone-installer/deploy_engine.py \
  --stage /home/operator/qit-release-preview \
  --commit <40-character-trusted-commit> \
  --domain new.example.com --dry-run

# 3. Create generated files in a previously nonexistent directory only.
python3 standalone-installer/deploy_engine.py \
  --stage /home/operator/qit-release-preview \
  --commit <40-character-trusted-commit> \
  --domain new.example.com --prepare \
  --output /home/operator/qit-compose-review
```

**Do not run `docker compose up` using this preview output.** Database bootstrap, Docker image provenance, user/data migration behavior and application feature parity have not yet been verified on isolated real Docker hosts. `--apply` is deliberately unsupported.

Generated output:

```text
qit-compose-review/
├── compose.json                    # Compose spec in JSON form (YAML-compatible)
├── plan.json                       # Source pin + host preflight summary
├── mongo-bootstrap.js              # Single-node auth/replica-set *candidate*
├── nginx/
│   └── review-only.conf            # New domain HTTP proxy candidate; NO TLS
├── secrets/
│   ├── app.env                     # App URL, Mongo/Redis URI, JWT, TOTP
│   ├── mongo-root-password
│   ├── mongo-app-password
│   ├── mongo-keyfile
│   ├── redis-password
│   └── redis.acl
└── ROLLBACK.txt
```

All generated files are `0600`; output directory is `0700`. The tool refuses existing targets, symlinked parents, world-writable parents, and known production directories. It creates all files under a temporary private directory and publishes the stage through one rename. It prints **no secrets** to stdout.

### Standalone separation

- Compose project is `quangit-standalone`. Runtime services are `app`, `mongodb`, `mongo-init`, `redis`; there is no `vps-manager`, Fleet agent, update SSH bridge, NFS mount or LB proxy. App binds only to loopback (`127.0.0.1:39080–39099`) in the proposed Compose. MongoDB/Redis are on an internal Docker network with no host-published ports.
- MongoDB candidate uses keyfile-based replica-set access and separate application credentials. Redis candidate uses an ACL hash and disables the default account. Secrets are unique per preview and must never be committed or included in downloadable ZIPs.
- aaPanel/Nginx integration remains **preview only**, including port selection. It creates no server blocks or certificates. The included HTTP vhost snippet is **not ready for public authentication traffic**; a later phase must obtain and validate TLS and use create-only aaPanel-compatible integrations with backup, diff, `nginx -t`, reload, and rollback.
- Named database, upload, addon, custom-code, Redis and backup volumes are isolated. Data rollback must be assessed separately from application image rollback, especially after schema migration.

### Remaining release/production gates

1. Publish independently signed, CI-attested bundles and image digests; evaluate remote registry trust, auth and architecture compatibility.
2. Run `docker compose config` against actual Docker Compose, validate Mongo initial enrollment/auth, Redis ACL, Node app readiness, application migrations, and back up/restore on **isolated clean approved-profile VPS**.
3. Repeat on a **separate aaPanel test VPS** with both free and existing conflicting domains; verify aaPanel config compatibility, HTTPS issuance/renewal, WebSocket and upload routes. Do not mutate unrelated aaPanel websites.
4. Implement a transactionally guarded `--apply` engine: root ownership record/locks, rechecked port/domain ownership, pinned image pull/load, Docker Compose up, health and smoke checks, confirmed first-admin bootstrap, backup checkpoint, rollback if safe, and idempotent resume/uninstall.
5. Native mode remains out of scope for this Docker increment. Do not mark the Draft PR ready or merge; the GitHub repository auto-merge path can trigger production deployment.

## Tests

```bash
python3 -m py_compile standalone-installer/deploy_engine.py
node --test test/unit/standaloneDeployPlan.test.js
node --test test/unit/standaloneInstaller.test.js
node --test test/unit/standaloneDistribution.test.js
```

This stage **does not** certify actual MongoDB/Redis startup or Docker Compose installation; test fixtures do not substitute for a real isolated server. Always keep production resources untouched.

## Phase 4 lab apply

`apply_engine.py` is the separate opt-in **experimental lab** execution path. It revalidates the Phase 3 prepared output, installs only the standalone Docker Compose project on a disposable Docker-ready approved-profile lab host, checks local readiness and stops only its own services on failure while retaining all data. It **does not** install Nginx, change aaPanel/SSL, or certify production; it is forbidden on production VPS. See [`APPLY_ENGINE.md`](APPLY_ENGINE.md) for exact gates and recovery limitations.

## Phase 16 — Real Mongo/Redis runtime corrections on the authorized lab

The live isolated `quangpro` test identified three defects in the candidate Compose output: Docker Compose scalar `command` is argv-split under `sh -ec`, MongoDB root `_FILE` secret cannot be read after official entrypoint drops to UID 999, and Base64 URL-safe Mongo keyfiles may contain unsupported characters. `build_compose` now emits single-argument command lists for all shell-entrypoint services and copies the root secret into container **private tmpfs** with mongodb ownership while preserving the host's `0600` file. `generate_secrets` now uses strict Base64 for Mongo replica keyfiles. **23/23 Deploy Engine Node fixture tests PASS**, and genuine MongoDB/Redis, replica bootstrap, app Mongo credentials and Redis ACL reached healthy status on a separate lab project. The actual application image has NOT been run. See [LAB_DB_SMOKE_2026-11-04.md](LAB_DB_SMOKE_2026-11-04.md). Never remove retained lab volumes until an isolated backup/restore drill is complete.
