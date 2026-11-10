# GHCR Stage E3B4B/2B — Guard every direct source-build deploy under exclusive lock

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Main baseline and live proof

PR #351 merged as `ec57e7c59e1aba7b2e55d7d4ff2f9986941b7ef3`. Fast CI, full VPS3 Lab, immutable GHCR Builder, independent Consumer, preactivation Certificate and no-deploy Admission all completed successfully for this exact commit. The verified immutable GHCR release manifest from Builder `42383053946`, artifact `13578488632`, contains digest `sha256:c08d53a97e92b21718e5e8b1737de02ac75c33e49da6025e6dfcfd303e6e6f64`. This exact SHA/digest was used for live E3A and E3B4A read-only checks, not any mutable registry tag.

VPS1 `interdata.1701093923` remains source-built, App/VPS Manager/MongoDB/Redis healthy, Fleet `allowed:true`, `quangit.pro` HTTP/2 200. Docker root is `/var/lib/docker`. It has **8,445,244 KiB** available on the Docker filesystem, with over 1.5 million inodes free. E3A's **8,388,608 KiB (8 GiB) floor** is technically met, with just **~55 MiB** of margin. The verified live E3A check returned `GHCR E3 PREFLIGHT READY`, and E3B4A produced a `plan_only` JSON report confirming unchanged MongoDB/Redis, persisted volumes, app mounts, published ports, project identity and three no-build pinned GHCR image services. Both checks made **no changes to production**. Full registry pull and 2-GiB capacity lease remain a separate admission gate: this thin margin is **not** enough evidence to activate safely.

## Security hole addressed by this change

The prior Stage 2A GitHub Actions source deploy checks a root-owned GHCR mode marker **before** changed-file classification, but older installed/direct `deploy.sh` or `scripts/update-agent.php` could invoke `deploy.sh` directly. This left a time-of-check/time-of-use window between the outer workflow guard and source-build's exclusive lock.

This change places an unconditional **fail-closed check inside `deploy.sh` immediately after successful `flock -n 9`** on the existing `/tmp/quangit-deploy.lock` and **before** reading Fleet, checking out source, performing backup migrations, reserving capacity or starting any Docker build:

- Absence of `/www/server/app-update/ghcr-production-mode.json` permits the legacy source-build deployment.
- **Any marker presence**, including malformed/unknown or symlinked (even a dangling symlink), refuses source-build deployment.
- The future GHCR transaction **must use the very same exclusive lock**, recheck proof/capacity and install its root-owned marker atomically while holding the lock. This serializes a racing source deploy either before activation or after marker creation, never through both regimes.
- All `scripts/update-agent.php` direct `runDeploy()` calls use the host `RUNTIME_DIR/deploy.sh`, so updating that installed entrypoint is necessary. GitHub Actions outer source guard remains as defense in depth.

No GHCR mode marker is created in this PR. There is **no ability to activate GHCR, log into registry, pull an image, change Compose state, alter database or delete backups** in the new deploy code.

## Actual QA on `quangpro`

Unit tests extract the **real shell block** from `deploy.sh` into an isolated temporary copy with only lock/marker paths replaced. They verify:
1. Correct execution order: exclusive lock acquired, fail-closed marker checked, before Fleet, source checkout and Docker build.
2. Source deployment is allowed when no marker exists; disallowed when the marker is present, malformed or a dangling symlink.
3. Simulated GHCR activator holds the same exclusive lock, attempts source deployment fail while held, then activation sets a marker and subsequent source deploy remains blocked. No production command is invoked.
4. The legacy `scripts/update-agent.php` runDeploy function delegates to the same protected `deploy.sh`.
5. GitHub workflow source guard remains and no GHCR activation command is introduced.

On VPS3, the new five tests plus E3B4A contract, Stage 2A marker/real Compose tests all PASS (**18/18**). Bash syntax and Prettier PASS after source formatting. All tests are temporary and isolated; no VPS3 Docker project, persistent volume or GitHub runner was modified by the lock test.

## Host installation / activation caveats

**Repository merge does not prove that the actual installed `/www/server/app-update/deploy.sh` has already been replaced.** A future activation must verify checksum/contents of the installed root-owned deploy entrypoint and ensure all direct source deploys use this protected code; if the source deployment sync fails or installs an older script, fail closed. Existing GitHub automation may attempt a source-build deploy because `deploy.sh` changed, so inspect its exact CI/host result rather than assuming success; do not delete rollback images to create space.

**This PR is NOT a pull-only runtime activator.** The subsequent phase still needs a pinned admission check on host, mutually exclusive root-owned marker/transaction state, GHCR credentials via transient Docker config and stdin, trusted digest provenance, Fleet gate+release begin/end, host 2-GiB capacity lease and enough postpull space, code-editor baseline migration, real App/VPS Manager/Addon Permissions no-build rollout, health/readiness, provider smoke, rollback migration checksum audit and real image-ID rollback on failure. These require fault injection in disposable lab and at least a substantial storage margin on production. The mode marker must never be written as `activation_complete:true` before all runtime and Fleet checks succeed.

No production GHCR activation should occur merely because 8 GiB free was observed once.
