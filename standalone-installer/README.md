# QuangIT Standalone Installer

The public terminal flow downloads a small verified bootstrap, then prepares
Docker, authenticated private MongoDB/Redis, the first administrator and a new
HTTPS site. End users need no Git/source checkout or GitHub login. Existing
Nginx/aaPanel sites, secrets, named volumes and migration/readiness gates are
preserved. Native/ARM installation remains outside this Docker/x86_64 scope.

See [ONLINE_INSTALL.md](ONLINE_INSTALL.md) for commands and
[GITHUB_PRIVATE_RELEASE.md](GITHUB_PRIVATE_RELEASE.md) for operator setup on
`ismd5/myapp` (repository ID1414460988). The active lab transport is
`lab.quangit.pro` while quangit2 is maintained. **The default download channel
is unavailable until the current signed candidate and real final matrix are
accepted**; see [current delivery status](REMAINING_ACCEPTANCE.md).

## Historical low-level components

The notes below document the read-only planner and the incremental executor
components. Their phase-era release/approval status is historical; use the
current online flow and delivery record above for actual release availability.

This is a **standalone, read-only Docker Compose installation planner**, entirely separate from the production `deploy.sh`, `scripts/vps-bootstrap.sh`, VPS fleet manager, Load Balance, and existing aaPanel websites.

**Phase 1 does not install QuangIT.** It never runs package installers, starts/stops containers, changes Nginx, edits aaPanel sites, opens ports, edits files, or connects to a production database. The interactive terminal menu only previews a proposed deployment. Native installation is intentionally disabled.

## Usage

```bash
# Safe on a VPS; no root/sudo required if service and socket metadata are readable.
bash standalone-installer/install.sh --dry-run --mode docker --domain new.example.com

# JSON report for automation
bash standalone-installer/install.sh --dry-run --mode docker --domain new.example.com --json

# Interactive terminal (TTY)
bash standalone-installer/install.sh

# Tests, executed on an isolated fixture filesystem
node --test test/unit/standaloneInstaller.test.js
```

Exit codes: `0` = dry-run has no detected blockers; `2` = invalid/unsupported invocation; `3` = blockers detected. Exit `0` is **not** permission to deploy; checks are a point-in-time preview and do not validate DNS, credentials, network reachability, SSL issuance, application release, or database provisioning.

## Scope and non-interference

- Supported for initial preflight: Ubuntu 22.04 or 24.04, x86_64. Other operating systems fail closed.
- Detects aaPanel directory, aaPanel Nginx executable, system Nginx, alternative HTTP server, HTTP/HTTPS listener owners, conflicting Nginx domain files, existing QuangIT paths, Docker Compose project name, available memory/disk, and first free app port from 39080–39099.
- aaPanel Nginx is reused **only after a future, explicit change approval**; no vhost is created in Phase 1. If Apache/OpenLiteSpeed, an unidentified listener, an occupied domain, an existing QuangIT deployment, or unreadable service inventories are found, the plan blocks.
- Planned Docker project name is `quangit-standalone`; application port binds only `127.0.0.1:<selected-port>`. MongoDB/Redis are private, with separate volumes. These resources are *not* created in Phase 1.
- Inspecting `ss -ltnp` and Docker objects may require privileges on certain hosts. Missing visibility **blocks** rather than guessing compatibility.
- No automatic load-balancer enrollment, no fleet agent, no primary/replica synchronization, and no modifications to existing aaPanel/production deployments.

## Future execution gate (not implemented)

Before enabling installation, implement signed/pinned release verification, namespace ownership manifest, install lock, atomic Nginx/aaPanel site integration with diff/backup/`nginx -t` and rollback, Docker Compose override scoped to the standalone project, MongoDB authentication and backup verification, HTTPS issuance, dry-run vs apply parity, rechecking sockets after obtaining the lock, and test matrix on fresh and aaPanel hosts. Never make `--dry-run` write state.

## Phase 2 preview — verified distribution sources

The non-installing `launcher.sh` adds a terminal choice of online HTTPS ZIP, offline ZIP and pinned GitHub commit. Transport tools can verify or stage an artifact but cannot execute it or modify host services. See [`DISTRIBUTION.md`](DISTRIBUTION.md) for checksummed release packaging, optional Docker image archives and digest-pinned OCI registry metadata. This feature is still a **preview**: no public release URL is active, no full offline application package is published, no Docker install has been performed and production remains unchanged.

## Phase 3 — Docker deployment configuration preview

After an independently verified ZIP is staged, use deploy_engine.py with --dry-run or --prepare to recheck the host, exact release SHA, staged file hashes and all OCI image digests. The planner produces an isolated Compose JSON candidate, Mongo/Redis secrets, an aaPanel/new Nginx review-only snippet and a rollback checklist in a **new private directory**. It is **not** a certified runnable deployment and has no --apply. Read DEPLOY_ENGINE.md for the commands and remaining Docker/aaPanel/HTTPS tests.


## Phase 4 — experimental lab-only Docker apply

`apply_engine.py` adds a strict opt-in lab-only Docker executor with double preflight, immutable image verification, Compose-resource ownership checks, private journal, local health verification and data-preserving failure handling. This is **not** a one-command production installer; Nginx/aaPanel/TLS remain unmodified. Read [`APPLY_ENGINE.md`](APPLY_ENGINE.md). Do not merge this Draft PR into a branch that triggers production deploy.

## Phase 5 — read-only lab acceptance checker

`lab_acceptance.py` is a lab-marker-gated read-only verifier for a **separately authorized Phase 4 disposable lab install**. It inspects exact standalone Docker ownership, immutable image digests, Mongo/Redis authenticated health and local application readiness, with optional static aaPanel/Nginx site review and explicit opt-in public HTTPS verification. It never installs/updates/changes services, and never certifies production. Unperformed real backup/restore and ingress tests remain `pending`. See `LAB_ACCEPTANCE.md` for commands and limitations.

## Phase 6 — Ubuntu / Debian / AlmaLinux profiles

Distro-specific Docker Compose preflight supports Ubuntu 22.04/24.04/26.04,
Debian 12/13 and AlmaLinux 9.x (x86_64). The new
`os_dependencies.py --dry-run` provides apt/dnf Docker repository
instructions for review. Experimental lab-only Docker apply can use an
existing Docker Engine and Compose plugin on those OS profiles.
Automatic Docker dependency installation, live Nginx/aaPanel/TLS,
cross-distro end-to-end acceptance and production rollout are NOT enabled.
SELinux remains unchanged on AlmaLinux. See [OS_SUPPORT.md](OS_SUPPORT.md).

## Phase 7 — guarded Docker package provisioning (disposable lab only)

The new `os_provision.py` can **prepare and, with explicit lab authorization only, provision** a missing Docker Engine and Compose plugin on approved Ubuntu, Debian or AlmaLinux profiles. It requires a trusted local signing key + independently pinned SHA-256, verifies the Docker primary GPG fingerprint, pins Docker CE and CLI package versions, rechecks the host under lock, and creates only its own repository/key paths. Existing Docker or Fleet-related data **blocks**, never triggers uninstall or takeover. It does not install QuangIT, modify Nginx/aaPanel, configure TLS or certify production. Read [PROVISION_ENGINE.md](PROVISION_ENGINE.md) before trying it.

## Phase 8 — single review workflow (no installation)

`workflow.py` now connects independently SHA-256-pinned online/offline ZIP or exact-SHA Developer Git sources to standalone host preflight and Compose candidate staging. Online/offline sources require **both** a trusted ZIP hash and full release commit; developer mode stays source-only. `--dry-run` leaves no persistent files; `--prepare --workspace NEW_PRIVATE_DIR` creates only a private, atomic release/config/receipt review workspace. No `--apply`, Docker, Fleet, Nginx, TLS or OS packages are executed. See [WORKFLOW.md](WORKFLOW.md). **The owner deleted VPS 3; it is no longer a test target.**

## Phase 9 — signed release evidence candidate

`release_candidate.py` prepares a canonical signable statement that binds a clean, exact-commit GitHub-origin checkout (`Dockerfile` and `package-lock.json` hashes), verified release ZIP and all three immutable OCI image digest references. Independent Ed25519 public-key fingerprint pin and real signature verification are mandatory before reporting `publisherSignatureVerified=true`. This **does not** prove OCI image CI build provenance or registry availability and never enables a deployment; `readyToDeploy=false` and `productionCertified=false` are enforced. See [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md). No actual publisher key/signature or public release exists yet; VPS 3 remains deleted.

## Phase 10 — protected, manual GHCR application-image release (NOT active)

The new `.github/workflows/standalone-image-release.yml` (only `workflow_dispatch`) and `oci_release.py` add a strict source/commit/Node-base digest gate, a separate `Dockerfile.release`, Buildx SBOM/provenance, GitHub OIDC/Sigstore attestation and verification before emitting a private digest receipt. MongoDB and Redis are separately pinned by *operator-provided* official digest refs and are **not** verified or republished in this phase. Publication is disabled unless a separately configured repository variable and protected environment review permit it; nothing has run on GHCR. See [OCI_RELEASE.md](OCI_RELEASE.md). This PR **must remain Draft** because a merge into main can independently trigger existing production deployment. VPS 3 is deleted.

## Phase 11 — Local Publisher (signed ZIP, no public upload)

`release_publisher.py` now joins the verified release ZIP and Phase 10 OCI image receipt to a new canonical v2 signed statement binding **`standalone-installer/Dockerfile.release`**, all required build-source checksums and all three digest-pinned image refs. `--prepare` creates a private unsigned candidate; an authorized Ed25519 signer signs it externally; `--seal` checks that signature and prepares a sealed checksum-protected folder; `--verify` rechecks all inputs independently. Optional `--require-oci` invokes `gh attestation verify` on the *app image*, never relying solely on the untrusted JSON receipt. There is no `--publish` or `--apply` and no publicly available release URL. See [PUBLISHER.md](PUBLISHER.md). VPS 3 remains deleted and production is untouched.

## Phase 12 — signed release and online registry publication audit (no publish)

New publication_audit.py verifies the sealed Phase 11 publisher signature offline and optionally checks app GHCR attestation plus remote app/MongoDB/Redis immutable digests and linux/amd64 configuration through read-only gh/crane commands. It never publishes a GitHub Release or installer URL and always denies readiness. See PUBLICATION_AUDIT.md; VPS3 is deleted and PR #310 stays Draft.

## Phase 13 — Offline signed lab evidence matrix (not production certification)

The new `certification_matrix.py` generates a **12-scenario** Ubuntu/Debian/AlmaLinux x86_64 × clean/aaPanel lab acceptance matrix and verifies a separately signed, checksum-bound evidence packet. It refuses incomplete Phase 5 authenticated runtime/HTTPS checks, unsigned or tampered evidence, duplicate instances, non-Enforcing AlmaLinux, untested backup/restore and any implied production approval. Actual lab tests have NOT run; signed evidence is reviewer assertion rather than direct observation. See [CERTIFICATION_MATRIX.md](CERTIFICATION_MATRIX.md). The separate PR stays Draft and VPS 3 is deleted.

## Phase 14 — Backup & Restore evidence audit (no database execution)

The new `backup_rehearsal.py` provides a read-only 3-state Mongo/Redis logical fingerprint and independent archive SHA-256 audit for a future *disposable lab* rehearsal. It strictly refuses reused source/restore volumes, source data drift, unverified backup bytes, missing quiesced-test assertions, failed restore claims and volume-deleting rollback claims. It **does not create backups, run restore commands, or independently verify live Docker**; any passed packet is labelled `offline-evidence-consistent-pending-independent-review` with `readyToDeploy=false`. See [BACKUP_REHEARSAL.md](BACKUP_REHEARSAL.md). No new VPS has been provided yet; deleted VPS 3 and production VPS 1/2 remain out of scope.
