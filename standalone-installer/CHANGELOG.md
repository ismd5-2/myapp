## 1.166.1 · VPN controller on new hosts

- Install and verify the systemd timer by default after HTTPS verification for online, offline and resumed installations.
- Use `QUANGIT_VPN_ENABLED=0` to skip provisioning. Incompatible images or timer failures leave HTTPS available and report `pending`.

## Verified channel rollout and automatic updates

- Verify current-main CI and Lab before requesting an independently signed build.
- Stage verified installer and OCI evidence. Activate the channel after a fresh
  HTTPS installation and setup check for the exact signed commit.
- Add enrollment and app-only automatic upgrades for compatible Standalone hosts.

## Public and private GitHub release support

- Select release evidence transport using the live repository visibility.
  Public Actions artifacts carry portable candidate evidence. Private sources
  retain the full Actions and private draft paths.
- Bind current publishing to `ismd5-2/myapp` while verifying accepted
  historical releases against their original issuer and image namespace.

## Full-services profile preview

- Add a read-only online installer preview for the planned host Nginx, the base
  Standalone services and an optional VPS Manager based on the signed app image.
  Fleet enrollment and candidate activation remain pending.
- Allow checks and dry runs to pin the approved Git commit independently of the
  channel pointer. Report the verified ZIP SHA-256 and expected runtime image refs.
- Add a lab-only checkpoint probe for exact-image readiness and preservation of
  database containers and volumes during app upgrade, reboot and rollback.

## Standalone 1.72.3 Ubuntu lab delivery — 2026-11-10

The public `lab.quangit.pro/install.sh` channel serves existing signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` / core 1.72.3; unrelated later main
changes do not rebuild or replace that artifact. Exact-source runtime passes
155 Node/385 Python; main CI/quangpro and signed release 42842399773 pass.
Owner-selected acceptance is Ubuntu 24.04 LTS x86_64 with clean system Nginx on
quangpro only, not a new multi-OS/aaPanel matrix.

Actual HTTPS failure/retry, normal public curl → bash, existing web `/setup`,
backup/isolated restore, corruption controls, restart and two-signed-image
rollback pass. Original 6c66 recovery through the new public client preserves
account/secrets/nine volumes/DB starts. Browser observer failures, real form/201
and separate Chrome postflight evidence are retained explicitly. Native lab's
two users/nine volumes/ingress and Phase16 volumes/DB starts are unchanged.
No manual production/Fleet/LB change or Full CI; the b86 production attempt
stopped at its Fleet gate without bypass. [Measured evidence](LAB_ACCEPTANCE_2026-11-10.md).

## 1.71.1 — canonical GitHub identity, 2026-11-05

The owner confirmed transfer of the same private repository to `ismd5/myapp`,
immutable repository ID `1414460988`, and resolved Actions Billing availability.
Current CI, GHCR namespace, publication permits and signed SLSA inputs now bind
that canonical identity and ID. The publisher key/pin and immutable upstream
Node/Mongo/Redis approvals stay unchanged. Historical issha-1 release evidence
keeps its original issuer; new builds do not accept an arbitrary old-name signer.
GitHub app integrations use the new name, normalize the explicitly configured
old alias, and reject cached old-repository PASS. Readiness/migrations remain
mandatory. Final exact-head CI, new-owner signed publication and its full fresh
OS/aaPanel matrix/default command/live lab upgrade are still delivery gates.

## Standalone long-hostname Nginx regression — 2026-11-05

Signed84e5f5f9 completed real Alma9+aaPanel install, HTTPS, persistence,
isolated Mongo/Redis restore, corruption controls and two-signed-image rollback.
The next clean-Alma case exposed Nginx's default server_names_hash bucket64
limit for a valid long hostname. Size only an unconfigured hash inside the new
owned vhost, retain that setting through ACME/TLS, and honor every existing
operator/aaPanel directive. Keep a private actionable error for an explicitly
undersized existing setting. Native clean-Alma Nginx and public ACME-route
regression passed; CI now compiles the real253-character case too. Final-source
fresh matrix is still pending; older-SHA results remain historical evidence.

## Standalone native SELinux compilation — 2026-11-05

Real Alma9+aaPanel recovery testing obtained its CA certificate, then exposed
checkmodule's required output-basename match: module ismd5_standalone cannot
be compiled as policy.mod. Match the .te/.mod/.pp filenames and add a real
native compilation gate on the disposable CI runner, without loading any host
policy. Regression tests preserve the one-port allow rule and reject failed
compilation before policy installation/port labeling. Full final-source matrix
and live lab upgrade remain pending; retain original failed disks and data.

## 2026-11-05 — independent Docker CE/CLI epochs

- Fix actual AlmaLinux9 DNF installation: select matching CE/CLI version-release
  from the same verified official metadata, preserving CE3 and CLI1 epochs.
- Bind both exact package pins to the approved plan; reject a missing or
  mismatched CLI before creating the owned repository or package journal.
- Add regressions for native RPM epoch differences, incomplete pairs, architecture
  filtering, one-catalog APT selection and CLI approval/command integrity.

# Standalone Installer history

## v0.1.0 — 2026-11-03

- Initial read-only Bash TUI and Docker Compose dry-run planner.
- Ubuntu/aaPanel/Nginx/port/resource/ownership conflict detection.
- JSON report, explicit exit codes and isolated fixture-based unit tests.
- No installation/apply mode, no VPS Fleet or Load Balance integration.

## 0.2.0-preview — 2026-11-03

- Introduces independently SHA-256-pinned online HTTPS ZIP retrieval, checksum-checked offline ZIP preparation, exact-commit GitHub Developer source, CLI and terminal source selection, and reproducible release ZIP packaging.
- Adds optional Docker image tar inventory and immutable OCI registry digest metadata; no image pull/load/build or app installation is performed. Offline package completeness is not deployment certification.
- Archive traversal, symlink, duplicate entries, altered bytes, overwrite, unpinned registries and unsafe source URLs fail closed. Phase 1 aaPanel/Nginx dry-run remains the host gate. Production deploy and VPS fleet are untouched.

## 0.3.0-preview — 2026-11-03

- Add deploy_engine.py with verified staged-release inputs, exact commit and registry digest checks, automatic read-only host preflight and no-apply Docker Compose generator.
- Generate private MongoDB/Redis credentials, isolated volumes/networks, default-disabled Fleet topology and a review-only aaPanel/new-site Nginx proxy candidate. Add targeted tests. **Do not use generated artifacts for production deployment** until tested with real Docker/Mongo/Redis/HTTPS and backup/restore drills.


## 0.4.0-lab-preview — 2026-11-03

- Add explicit LAB-ONLY Docker Apply Engine with private marker, exact domain+SHA confirmation, process lock, dual preflight, prepared-secrets integrity checks and owned-resource inventory; no blind overwrites.
- Docker Compose pull/up requires digest-pinned images; local readiness journal and non-destructive service stop on failed startup. No automatic Nginx/aaPanel edits, HTTPS, package installation, Docker prune or database deletion. Production remains untouched and uncertified.
- Add simulated Docker integration tests; real Docker/Mongo/Redis/aaPanel/HTTPS acceptance remains pending.

## v0.5.0-preview — 2026-11-03

- Add read-only lab acceptance inspector with strict root-owned marker and install manifest, container ownership labels, healthy service inventory, immutable image verification and authenticated Mongo/Redis probes.
- Optional Nginx/aaPanel existing-site static proxy review and explicit HTTPS GET (no redirects); backup/restore and effective Nginx/TLS readiness remain unverified.
- Add 24 isolated fixture acceptance tests and a Node Fast-CI entry point. No actual VPS, production, Nginx or Docker mutations. PR stays Draft.

## 0.6.0-preview — 2026-11-04

- Exact profile support: Ubuntu 22.04/24.04/26.04, Debian 12/13,
  AlmaLinux 9.x (x86_64), with package manager and Docker repository hints.
- Detect Docker Compose, preserve SELinux Enforcing, detect AlmaLinux httpd
  and block Fleet/Load Balance domain and resource conflicts.
- New read-only apt/dnf dependency planner and cross-distro fixture tests;
  real AlmaLinux 9.8 preflight and Docker Compose config PASS on VPS 3.
- No package installation, container startup, Nginx write, TLS or
  production deployment. PR remains Draft.

## 0.7.0-preview — 2026-11-04

- Add opt-in root/marker-gated first-install Docker provisioning for Ubuntu, Debian and AlmaLinux disposable lab hosts with plan-SHA approval and exact OS/domain confirmation.
- Check independently pinned signing-key SHA-256 plus upstream GPG fingerprint, use scoped APT Signed-By or DNF gpgcheck=1 repo, require explicit Docker CE/CLI package versions and refuse existing Docker/Fleet state.
- New Python fixtures and Node CI wrapper. 15/15 mocked unit tests passed locally; no real OS package install, real container or VPS3 production change. GitHub CI/real fresh-lab acceptance remain pending.

## 0.8.0-preview — 2026-11-04

- Introduce unified read-only release-to-Compose `workflow.py` for independently pinned online/offline ZIP and exact GitHub commit source review; developer checkout is explicitly source-only.
- Atomic no-overwrite private workspace with verified release, generated Compose candidate and secret-free receipt. Host/port/Fleet checks repeat before output publication; no apply or service mutation.
- New isolated workflow tests 18/18 PASS locally (Node wrapper 1/1). Tests use mock transport and deployment boundaries; real Docker, aaPanel, TLS, database restore and signed release remain pending.
- VPS 3 was deleted by the owner. Preserve historical VPS 3 receipts but never use it for further tests.

## 0.9.0-preview — 2026-11-04

- Add `release_candidate.py` for verifiable, owner-private, no-overwrite release evidence candidate and independent Ed25519 public-key DER SHA-256 signature verification.
- Bind exact Git `origin`/clean `HEAD`, `Dockerfile`, `package-lock.json`, verified ZIP and immutable OCI digests for app/Mongo/Redis. Fail closed on malformed ZIP, changed payload, unsigned evidence, wrong publisher key or wrong Git source.
- Local isolated fixture suite 21/21 PASS with real ephemeral OpenSSL Ed25519 signatures; Node test wrapper 1/1 PASS. No container, CI registry, actual release signing/publishing or VPS accessed. No source/image build provenance or production certification claimed.

## 0.10.0-preview — 2026-11-04

- Add a workflow_dispatch-only, main-exact-SHA, environment-reviewed GHCR application image build lane with no push/PR/workflow_run release triggers, no automatic production deployment and no `latest` image tag.
- Add a separate Dockerfile requiring pinned official Node 22 Alpine digest; Buildx provenance+SBOM, GitHub OIDC Sigstore attestation, and strict gh attestation verification of OCI digest/repository/workflow/source ref+commit.
- Add source/allowlist safety gate with external administrative enable switch, private immutable-digest receipt and mocked test suite: 20/20 Python + 1/1 Node wrapper PASS locally. No actual Docker build, image push, GitHub attestation, signed release or VPS contacted.
- Phase 9 release-candidate signature must still be reconciled with the new standalone Dockerfile and external dependencies before any final signed product release.

## 0.11.0-preview — 2026-11-04

- Add private, no-overwrite local release publisher candidate + signed-seal + independent Ed25519/SHA-256 verifier, binding exact Git HEAD, source checksums including standalone `Dockerfile.release`, ZIP payload and GHCR app receipt.
- Explicit separation of an untrusted JSON receipt from real GH attestation re-verification (optional `--require-oci`); upstream Mongo/Redis signatures and real registry availability remain unverified. No release upload, Docker deploy, data mutation or production certification.
- New isolated Python fixture suite **24/24 PASS**, Node wrapper **1/1 PASS**, real temporary Ed25519 signature tests, mock `gh`; no VPS or live Docker/registry used. PR stays Draft.

## 0.12.0-preview — 2026-11-04

- Add offline and optional online signed-release publication audit; validate GHCR app attestation and all three remote immutable registry digests and linux/amd64 availability.
- Add private no-overwrite review receipt and 10 committed mock-backed smoke fixtures; 27 expanded local tests passed separately. No actual registry build, publication, deployment or VPS modification.

## 0.13.0-preview — 2026-11-04

- Add read-only, offline `certification_matrix.py` generating 12 fresh Ubuntu/Debian/AlmaLinux × clean/aaPanel scenarios; verify genuine Ed25519 reviewer signatures bound to exact commit, 12 required checks per scenario, Phase 5 JSON, and file SHA-256 inventory.
- Require backup/restore into a separate lab target, effective Nginx, HTTPS, Mongo/Redis, app readiness, rollback and source provenance evidence; never claim signed assertions prove real host operations or production certification.
- 29/29 isolated Python fixture tests and Node test wrapper 1/1 PASS. No VPS3, VPS1/2, production, Docker registry or live server changed; Fast/Full CI and real distro matrix remain pending.

## 0.14.0-preview — 2026-11-04

- Add a strict, no-Docker, offline backup/restore evidence verifier for hypothetical lab MongoDB/Redis archive SHA-256, RDB header, collection/key data fingerprints, original/restore volume identity, rollback/no-volume-deletion assertions and new receipt exclusivity.
- Unit tests 40/40 Python + 1/1 Node wrapper pass on synthetic test data. **The test Mongo archive and Redis RDB header are synthetic, not real backups**. Real source snapshot collection, Mongo/Redis restore execution and fresh lab certification are pending.
- Keep Draft PR #310 unmerged; no VPS3 (deleted), VPS1/2, Fleet, Load Balance, GitHub Release or production changes.

## 0.14.1-lab-fix — 2026-11-04

- First read-only Ubuntu 24.04.5 x86_64 preflight on newly authorized lab `quangpro`: PASS, 0 blockers; available ~7 GiB RAM, ~184 GiB disk; no Docker/Compose/Nginx/aaPanel/Fleet found, proposed loopback :39080. Test domain `lab.example.com` is synthetic, not DNS/TLS acceptance.
- Real `os_provision.py --dry-run` initially failed because `os_dependencies.build_report` stripped the exact `osSupported/packageManager/dockerRepo/codename` host fields expected by `validated_host`. Restore those validated fields and add cross-module integration tests.
- Missing lab marker used to leak an uncaught `ApplyError` traceback (exit 1); now returns controlled fail-closed exit 3 without touching host resources.
- Re-ran Phase 7 fixture suite **17/17 PASS** and Node test wrapper **1/1 PASS** on the new lab, plus provision dry-run PASS after fix. No Docker package install, containers, Nginx or production changes. A full signed release and real VPS install acceptance remain pending.

## 0.14.2-lab-smoke — 2026-11-04

- Real Ubuntu 24.04.5 lab `quangpro`: Docker 29.9.2/Compose 5.7.0/Buildx 0.38.1 installed and verified under separate prior owner approval. Existing standalone `deploy_engine.py` generated a valid private **synthetic** Compose candidate; Docker Compose `config --quiet` passed.
- Ran a real offline `FROM scratch` static BusyBox container with no network, no volumes, no capabilities, read-only rootfs and UID 65534; succeeded after correcting a local test-binary execute-permission mistake. Removed exact image; verified 0 containers, 0 volumes and 0 images remained.
- GHCR anonymous manifest read returned HTTP 403; app image signature, release digest and real Mongo/Redis runtime are NOT yet verified. No production/Fleet/Nginx changes; no app deployment. See [LAB_DOCKER_SMOKE_2026-11-04.md](LAB_DOCKER_SMOKE_2026-11-04.md).

## 0.15.0-preview — 2026-11-04

- Authorized Ubuntu 24.04.5 lab `quangpro`: actual digest-pinned Node 22 Alpine OS-dependency layer build PASS and secure nonroot runtime probe `NODE_RELEASE_BASE_SMOKE_PASS`. Only owned test tag removed, 0 containers/volumes/tagged images remain.
- Added a **Draft PR #310-only GitHub Actions full-source Dockerfile build-preview**: `pull_request` only, same-repo exact PR branch, SHA-specific checkout, read-only permissions, no production credentials, no registry login, `push:false`, `load:false`, no image artifact or public release. Three local static safety tests PASS. **Actual GitHub Actions build result not yet claimed**.
- Live Github private clone from the lab failed without credentials; GHCR anonymous read returned HTTP 403. No secrets copied to lab; publication/provenance, app/Mongo/Redis runtime, TLS and backup/restore remain pending. Keep PR Draft.

## 0.15.1-preview — 2026-11-04

- Discovered Draft PR #310 has `mergeable_state=dirty`, so GitHub did not run the initial `pull_request` image-preview check. Instead, restrict the non-publishing preview to code pushes on **only** `feat/standalone-installer-core-dryrun`, guarded by a read-only GitHub API check for PR #310 Draft state and matching exact SHA.
- Preview has **no image push** (`push:false`), no image artifact, no SSH, no production permission and no GitHub Release. Changed safety tests **3/3 PASS** locally; the actual GitHub Actions run remains to be verified.

## 0.16.0-lab-dbfix — 2026-11-04

- Fix three blockers discovered on `quangpro` in real MongoDB/Redis Compose tests: shell-entrypoint command must be an argv list, MongoDB root secret file requires private RAM-only tmpfs for UID 999 access, MongoDB replica key must use standard Base64 (not URL-safe).
- PASS: genuine digest-pinned official MongoDB 7.0.45 and Redis 8.10.3 pulled, two services healthy, replica bootstrap completed, Mongo app user authenticated canary write/read, Redis ACL positive + disabled default user negative. No database ports published.
- Extend isolated Deploy Engine fixture tests to **23/23 PASS**. Dedicated lab volumes retained for future restore testing. No app image, GitHub Release, signed OCI attestation, SSL or production deployment occurred. Keep PR #310 Draft.

## 0.17.0-preview — 2026-11-04

- Upgrade strictly guarded Draft PR branch-only Docker preview from build-only to **local-runner-only** real app integration: Buildx `load:true`, `push:false`, exact SHA local tag, no artifact and no registry publication.
- Run the actual `deploy_engine` generator to create a private CI Compose project, MongoDB/Redis pinned digest startup, `mongo-init` and ISMD5 app `/api/system/ready` over localhost. Both CI networks internal, database ports private, restart disabled and targeted cleanup. PR #310 remains Draft/unmerged.
- This change has **not yet established success of the real runtime integration step** until the exact-head GitHub run passes. Existing `quangpro` lab containers and 3 volumes retained unchanged. External OCI provenance, signed release, production, HTTPS and backup/restore gates remain pending.

## 0.17.1-lab-migrationfix — 2026-11-04

- Actual GitHub Actions isolated app runtime: build, MongoDB/Redis health and replica bootstrap PASS; app EXITED with independently extracted **`migration_maintenance_required`** (runs #41784293704 and #41784891647). Not a DB/cache connectivity fault.
- Preserve original historical migration file bytes/checksum. Pin exact original SHA-256 of index-only `20261012_001_commerce_access.js` in the **compatibility resolver**, without weakening the default unknown/destructive migration gate or enabling automatic rollback.
- Add independent no-dependency unit tests for pinned allowed migration and tampered/unknown denial; execute them before image build on the isolated branch-only CI workflow. New full app runtime acceptance pending next successful exact-HEAD run.
- Disable automatic Docker Buildx build-record artifact upload in this nonpublishing preview (`DOCKER_BUILD_RECORD_UPLOAD=false`); earlier run #41784293704 had created a non-OCI build-record artifact, not a deployable image. No GHCR image/artifact or production deployment is authorized.
## Unreleased follow-up — 2026-11-04

- Real restored-RDB regression reproduced Redis shutdown exit 137 and lost clone mutations on a root-owned data directory. Explicit nonrecursive `/data` ownership/mode repair fixes persistence; require both database shutdowns clean before restart comparison. No lab VPS volumes are modified.

- Continue the verified P0 `641e156` / Actions #41806573160 baseline. Patch the Gaxios dependency subtree, add installed-image HTTP checks and live npm audit.
- Add actual synthetic CI MongoDB archive/RDB backup and separate empty-target restore, BSON/index/binary-safe data comparison, clone mutation rejection and database restart recovery. New source/target volumes retained until runner disposal; no VPS access or application rollback certification.
- Repair read-only main-head API authentication in the disabled manual OCI release gate; preserve all publication approvals. Consolidated operational acceptance: [REMAINING_ACCEPTANCE.md](REMAINING_ACCEPTANCE.md).
