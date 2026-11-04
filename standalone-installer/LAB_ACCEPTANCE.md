# QuangIT Standalone Installer — Phase 5 isolated lab acceptance

**Status:** read-only lab acceptance harness, **not** production certification or production deployment. This is separate from the VPS Fleet/Load Balance bootstrap and must not run on an existing production VPS. Draft PR #310 is deliberately not merged.

## Purpose and prerequisites

`lab_acceptance.py` inspects an existing **Phase 4 LAB-ONLY installation** and checks its local runtime. It does **not** install Docker, create containers, change firewall, configure aaPanel/Nginx, issue certificates, or execute a backup/restore operation. The only Docker operations are read/inventory/image-inspection and authenticated *read-only* probes inside the lab containers. Local HTTP readiness checks do not follow redirects.

Only use it on a disposable Ubuntu 22.04/24.04/26.04, Debian 12/13 or AlmaLinux 9.x x86_64 lab VPS with Docker Engine/Compose already installed and with the Phase 4 explicit lab marker installed by the operator. Obtain independently verified signed release artifacts and immutable image digests before a live Phase 4 trial. The current project has **not** published or verified production OCI images for this flow.

On a separate, disposable lab VPS **after** Phase 4 has reported `ready-local`:

```bash
sudo python3 standalone-installer/lab_acceptance.py \
  --domain lab.example.com \
  --commit <independently-verified-40-character-SHA> \
  --json
```

This tool requires the existing private, root-owned `/etc/quangit/standalone-lab.marker` containing exactly `QUANGIT_STANDALONE_LAB_ONLY=1` and an existing, root-owned private `/srv/quangit-standalone` installation tree. It checks the exact commit and domain against `owner.json`, `state.json`, `plan.json`, Compose, and app environment. It will *never create that marker or installation*.

### Checks performed

| Gate | What it verifies | Failure handling |
| --- | --- | --- |
| Ownership | Phase 4 install is `ready-local`, same install ID/commit/domain, owner-only files, known service inventory and no Fleet mode | Block |
| Compose / Docker | Exactly `app`, `mongodb`, `mongo-init`, `redis`; Compose ownership labels; App/Mongo/Redis running and healthy, mongo-init exited 0 | Block |
| Supply chain | Local Docker image `RepoDigests` match the three immutable digest references from the prepared release | Block |
| Database/cache | Authenticated MongoDB root connection, expected replica-set primary and authenticated Redis `PONG` | Block |
| Application | `http://127.0.0.1:<planned-port>/api/system/ready` returns 200 without redirect | Block |
| Nginx / aaPanel | Optional static review of an **already existing** site under the appropriate config directory, matching new domain and exact loopback upstream | Block or pending |
| HTTPS | Optional external HTTPS GET with normal certificate validation; redirects are refused | Block or pending |
| Backup/restore | **Not implemented in this harness**; separate isolated backup + destructive restore drill remains mandatory | Pending |

Review an existing aaPanel site **without changing it**, only if a lab operator has already created the site using a separate approved process:

```bash
sudo python3 standalone-installer/lab_acceptance.py \
  --domain lab.example.com \
  --commit <independently-verified-40-character-SHA> \
  --nginx-site /www/server/panel/vhost/nginx/lab.example.com.conf \
  --json
```

To opt in to a public HTTPS read-only request **only if DNS points at the lab host**:

```bash
sudo python3 standalone-installer/lab_acceptance.py \
  --domain lab.example.com \
  --commit <independently-verified-40-character-SHA> \
  --check-https --json
```

**Important:** a static Nginx site scan is *not* an active Nginx configuration validation. The actual Nginx binary/config, `nginx -t`/effective vhosts, shared aaPanel panel-managed state, HTTPS issuance/renewal, WebSocket forwarding, public routing, site-ownership proof and ingress rollback require a separately authorized lab review. This harness neither requests nor creates a certificate. `--check-https` makes an outbound network GET; it must be explicitly selected.

### Result semantics

- Exit `0` / `status:pass`: **only the executed requested checks passed**. Mandatory unperformed gates remain in `pending`. This is not complete acceptance, nor permission to deploy.
- Exit `3` / `status:blocked`: a required check failed or the lab marker/install identity is invalid.
- Reports **never** include DB passwords, JWT, Redis auth secrets or Docker stderr, and always include `productionCertified:false` and `hostServicesChanged:false`.
- An independently verified real-Docker lab run and backup/restore drill must be recorded with exact release SHA and non-secret evidence before a production-capable installer can be considered.

## Tests

```bash
python3 -m unittest discover \
  -s standalone-installer/tests \
  -p test_lab_acceptance.py -v

node --test test/unit/standaloneLabAcceptance.test.js
python3 -m py_compile standalone-installer/lab_acceptance.py
```

All unit tests use temporary fixture directories and a fake Docker command layer; they cannot establish real Docker, Mongo, Redis, aaPanel, TLS or backup/restore readiness. This Phase 5 increment does not change `apply_engine.py`, service deployment policy or existing production workflows.

## Outstanding production gates

1. Publish independently signed/versioned release archives and image manifests; verify provenance and actual Docker pulls.
2. Test full cold-start and `docker compose config/up --wait` with actual MongoDB 8 + Redis 8 on a clean disposable VPS.
3. Run the same tests on a second disposable VPS with a **test** aaPanel instance and unrelated website, proving no site/config overwrite.
4. Validate Nginx active config and TLS issuance/renewal, WebSocket, large uploads and DNS with an explicit approved ingress installer and rollback.
5. Prove a full database + uploads/addons/runtime backup and restore onto isolated scratch storage; record recovery receipt and application smoke results.
6. Check exact-head CI and security/rollback evidence before any release; keep PR #310 **Draft** and do not trigger automatic production deploy.

## VPS 3 actual read-only preflight receipt — 2026-11-03

Target: authorized Desktop Commander device `quangit3` (AlmaLinux 9.8 x86_64, SELinux Enforcing). Read-only inventory found Docker 29.9.2 / Compose v5.7.0, ~7.7 GiB available RAM, ~171 GiB disk free, no aaPanel/Nginx or HTTP/HTTPS listeners. One exited Docker container carried `quangit.fleet.managed=true` and Compose project `quangitpro`, with two failed `quangit-fleet-*` systemd services and eight container mounts; these belong to the separate Fleet/Load Balance project and MUST NOT be stopped, pruned, adopted, or removed.

Test-only Bash scripts copied to `/tmp/quangit-standalone-lab-vps3-20261103/`; syntax gate PASS, isolated Node fixture tests **16/16 PASS**. The revised real-host `bash install.sh --dry-run --non-interactive --mode docker --domain lab3.example.com --json` returned **3/BLOCKED** for `Unsupported OS: almalinux 9.8` and `VPS Fleet/Load Balance managed resources detected`; `fleetResourcesDetected=true`, `changesApplied=false`. Post-check Docker container remained exited, Fleet units remained failed, and `/srv/quangit-standalone` remained absent. **No Compose apply, Docker image pull, Nginx installation, service restart, data mutation, TLS issuance, backup or restore test took place.**

AlmaLinux is not yet part of the supported apply matrix. Existing Fleet artifacts on VPS 3 are a separate independent hard blocker. A disposable, Fleet-free AlmaLinux lab machine with SELinux policy validation and a separately pinned real application release is required before attempting non-mock Compose apply. This receipt is not production certification.

## New OS-adapter receipt — 2026-11-04

The earlier VPS 3 BLOCKED receipt was a historical observation. With the
new cross-distro preflight, the live **read-only** check of VPS 3 (AlmaLinux
9.8, Docker 29.9.2, Compose 5.7.0, SELinux Enforcing) returned PASS:
`osSupported=true`, `packageManager=dnf`, Compose installed,
`changesApplied=false`. The distro-specific dependency planner returned
`reuse-existing`, so no package operations were proposed. Unit fixtures
passed: Core 16/16, OS matrix 25/25, Compose plan 20/20, distribution 18/18,
mock Apply 32/32. Real Docker Compose CLI accepted the locally prepared
sample configuration (`docker compose config --quiet` PASS) and no
containers were started. Nothing here certifies app boot, real Mongo/Redis
authentication, SELinux container mounts, TLS or restore.

## VPS 3 retired — 2026-11-04

**The owner deleted VPS 3 after the historical preflight receipts above.** The machine is no longer available or authorized as a test target. Earlier Docker/SELinux observations remain historical only, not current inventory or acceptance. Never attempt to reconnect, repurpose its credentials, or move the lab workflow to VPS 1/2. Complete future live acceptance only on a newly approved disposable independent VPS; in the meantime tests run in the assistant's isolated container and PR remains Draft.

## Phase 13 — external certification evidence contract

`certification_matrix.py --plan --commit SHA` defines 12 required fresh clean/aaPanel distro scenarios. The optional offline `--audit` validates an **independently signed reviewer evidence packet** containing the unchanged Phase 5 JSON (six runtime/static ingress/HTTPS checks), plus original separate proof for Nginx effective config, independent backup/restore and rollback. Every result still sets `productionCertified=false`, `readyToDeploy=false`, `manualAcceptanceRequired=true`: an Ed25519 signature binds the reviewer's assertion, not actual VPS execution. **VPS3 was deleted**. Use a new independently authorized disposable lab only. See [CERTIFICATION_MATRIX.md](CERTIFICATION_MATRIX.md).

## Phase 14 — Backup/restore evidence boundary

`backup_rehearsal.py` adds offline validation of the exact MongoDB and Redis archive hashes, all three logical fingerprints (before, isolated restored clone, original after), distinct Docker volume identities, and successful restore/rollback operator assertions. It refuses missing canary data, count/digest drift or reused source volumes. The tool performs **no actual backup/restore** or independent Docker observation; a passed receipt must still undergo a *real* lab drill plus independent Phase 13 signed review. This does not satisfy the Phase 5 pending `backup-restore-drill` gate by itself. See [BACKUP_REHEARSAL.md](BACKUP_REHEARSAL.md).

## Actual Docker/Compose lab smoke — 2026-11-04

A newly authorized disposable VPS `quangpro` (Ubuntu 24.04.5 x86_64) passed **real** Docker Compose config validation using the generator's synthetic, private output, and a real offline `FROM scratch` BusyBox container run as non-root with no network/caps and a read-only root filesystem. The smoke image was deleted; 0 containers/volumes/images remain. **This does not validate QuangIT/MongoDB/Redis images or backups**. Anonymous GHCR access to the hypothetical main-SHA app tag returned 403 (not evidence of a missing package), so real app deployment is blocked pending independently verified OCI provenance. Full details: [LAB_DOCKER_SMOKE_2026-11-04.md](LAB_DOCKER_SMOKE_2026-11-04.md). Draft PR #310 stays unmerged.

## Real Phase 16 MongoDB/Redis auth smoke (2026-11-04)

Authorized lab `quangpro`: official image digests pinned; isolated project `qit-phase16-db-lab`, MongoDB and Redis **healthy**, replica bootstrap success, authenticated Mongo app canary write/read and Redis ACL canary verified; no host-published DB ports. Three live-discovered Installer bugs have been fixed in `deploy_engine.py` and isolated tests expanded to 23/23. This **does not** imply the real QuangIT app is running, a valid release is signed, backups are restorable, or production is ready. Keep all three owned lab volumes for future backup and restore verification. See [LAB_DB_SMOKE_2026-11-04.md](LAB_DB_SMOKE_2026-11-04.md).
