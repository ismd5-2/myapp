# QuangIT Standalone — real Docker/Compose smoke on lab quangpro (2026-11-04)

**Evidence scope:** Operator-authorized, disposable Remote Desktop Commander device `quangpro` (Ubuntu Server 24.04.5 LTS x86_64, KVM). This report is *NOT* application release certification, signed OCI provenance, or production acceptance. No other VPS (including production VPS 1/2) was accessed. Former VPS 3 was deleted and not used.

## Approved Docker installation — previously executed

- Installer source: Draft PR #310, baseline commit `43c5bbe8f72f5abdc0ad476945b3abc13bd3581c`.
- Docker Engine and CLI: **29.9.2**; Docker Compose: **v5.7.0**; Buildx: **v0.38.1**; containerd: **2.4.2**.
- Docker daemon and containerd active; Docker start-on-boot enabled.
- Docker signing-key SHA-256: `1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570`. Primary official Docker fingerprint validated: `9DC858229FC7DD38854AE2D88D81803C0EBFCD88`.
- Approval digest of pinned Docker package provisioning: `acf592d7078af5ddfca1844029a1c5e5b243a5f8337e39580c4184764d57b2bf`; `/var/lib/quangit-standalone-provision/state.json` reports `docker-ready`.
- Temporary lab-authorization marker removed after provisioning. No standalone application directory or Fleet resources were created.

## Step 1 — actual Docker Compose implementation validated

- Reused the unchanged `standalone-installer/deploy_engine.py`, `distribution.py` and read-only host preflight in a root-private temporary directory on the lab machine.
- Created a **synthetic, private review output**, *not* a verified release; image references were explicitly dummy `sha256:aaaa...`, `bbbb...`, `cccc...` and **must never be pulled or deployed**.
- Generated `compose.json`, `plan.json`, secrets, candidate Nginx HTTP snippet and Mongo bootstrap using `deploy_engine.make_plan()` and `deploy_engine.prepare()`.
- The installed Docker Compose **5.7.0** returned success for `docker compose -f .../compose.json config --quiet`.
- Confirmed four service names: `app`, `mongo-init`, `mongodb`, `redis`; app proposed bind `127.0.0.1:39080:3000`; `backend.internal=true`; MongoDB/Redis have **no published host ports**.
- No Compose `pull`, `up`, `down`, external ingress, TLS, volume or package mutation performed.

## Step 2 — *real*, fully offline, isolated Docker container smoke

- On this exact lab host, confirmed `/usr/bin/busybox` is a **statically linked**, installed x86_64 executable. SHA-256: `dbac288c29ba568459550a2da9e7ae0ded6b1fc728ee9fad3044c44e62d6ac14`.
- Built a disposable scratch image locally, `FROM scratch` + `COPY busybox /busybox`, with `docker build --network none --pull=false`. **No remote registry image was used.**
- Initial run failed as the smoke fixture had copied BusyBox mode `0600` (no execute bit). This was a *test-fixture permissions error*, not a Docker engine defect. Changed copied BusyBox permission to `0755` and rebuilt without cache.
- The subsequent real container run succeeded and printed `LAB_CONTAINER_RUNTIME_PASS`, with `--rm --network none --read-only --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 64m --cpus 0.25`.
- Removed **only the smoke image/tag** afterward. Verified **0 containers, 0 volumes, 0 images** remaining. Host application path `/srv/quangit-standalone` remains absent.

## Step 3 — OCI application image trust gate (BLOCKED)

- Repository `issha-1/myapp` returned **no GitHub Releases** on public release-list GET; PR #310 remains Draft; main was `78440ec08fde1f4625cd07dc6d135c66336d890e` when checked.
- Read-only check of `ghcr.io/issha-1/quangit-standalone:sha-78440ec08fde1f4625cd07dc6d135c66336d890e` with `docker buildx imagetools inspect` returned HTTP **403 Forbidden** obtaining an anonymous GHCR token.
- No `/root/.docker/config.json` exists on lab; **403 means unavailable without authorization, not proof an image is absent**. No GHCR credentials were requested, copied, printed or stored.
- No signed/attested QuangIT application OCI digest has been independently confirmed for this lab. The manual release workflow on the Draft PR was not dispatched; no unapproved image was pulled/run.

## Remaining acceptance gates

1. Independently approve and verify one QuangIT application image digest, provenance, registry availability and matching source SHA via an authorized, non-production image publishing process. Keep Draft PR unmerged; merging to main could trigger production deployment.
2. Independently review approved MongoDB and Redis upstream immutable image refs; validate linux/amd64 and upstream provenance.
3. Verify the real signed ZIP/Ed25519 publisher trust and prepare **real** Compose secrets, distinct from this synthetic preview. Never use the dummy digest config for `up`.
4. With separately reviewed permissions, run app/Mongo/Redis health/auth tests, aaPanel/Nginx TLS route, backup + isolated restore and rollback drills on this **disposable lab only**.
5. Complete Phase 13 signed, independent cross-distro and ingress acceptance; **do not certify production** based on a single Ubuntu host.

**Bottom line:** Ubuntu Docker runtime **PASS** and real Compose config validation **PASS**; **application/runtime/HTTPS/backup certification remains BLOCKED/PENDING**. No Fleet, Load Balance, production VPS, or production data was changed.

## Actual standalone runtime base-layer smoke — 2026-11-04

After the earlier BusyBox smoke, an additional **real Docker build and container run** on `quangpro` tested the exact `Dockerfile.release` OS prerequisite layer with a digest-pinned official Node 22 Alpine base (index `sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914`). `apk add chromium git bash nano python3 php84 php84-cli` succeeded; inside a non-root, no-network, read-only container the test returned `NODE_RELEASE_BASE_SMOKE_PASS` with Node 22.23.4, npm 10.9.9, PHP 8.4.27, Python 3.14.10, Git 2.54.0 and executable Chromium browser binary. The test initially failed during a *post-build inspect template* using an unavailable field; corrected inspect and actual runtime smoke passed. The exact test image tag was removed; 0 containers, 0 volumes, 0 tagged images remain. This did NOT run the actual private QuangIT app, `npm ci`, MongoDB/Redis, HTTPS or backups. See [BUILD_PREVIEW.md](BUILD_PREVIEW.md).
