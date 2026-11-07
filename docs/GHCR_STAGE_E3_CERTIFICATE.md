# Stage E3B1 — Automatic read-only GHCR production certificate

**Scope:** proof-chain verification only. This change DOES NOT deploy to VPS1 or enable GHCR pull-only production.

## Motivation and verified baseline

- Exact main commit at implementation: `47cf95e7996e9b08a513004754a416d33af230de`.
- Main CI, full quangpro VPS3 Lab and Build `42363891717` completed successfully.
- Build's migration-safe two-digest rollback proof passed.
- Independent hosted certificate consumer `42364674692` succeeded; artifact ID `13571576128`, not expired.
- VPS1 is still source-build production, HTTP 200 and core services healthy. Fleet gate allowed.
- Actual VPS1 Docker free filesystem was ~6.85 GiB, below the Stage E3A conservative 8-GiB threshold. **The capacity block remains active.** Neither this workflow nor its certificate overrides it.

## Evidence chain

1. The trusted GHCR Build publishes an immutable release SHA/digest artifact only after the publish, cache, private-pull, disposable app/database and **cross-version rollback** checks succeed.
2. A separate read-only GitHub-hosted consumer validates that exact builder run and publishes an independent JSON certificate containing `sha`, `digest`, `build_run_id` and `consumer_run_id`.
3. Only after that verifier succeeds, a **separate** hosted, short-lived `actions:write` dispatcher triggers the preactivation workflow with the exact source SHA. The verifier itself retains read-only permissions. The dispatcher does not check out code or touch VPS1.
4. `.github/workflows/ghcr-production-certificate.yml` runs on GitHub-hosted `ubuntu-latest` with `contents:read` and `actions:read` only. It checks the current tip of main, uses `ghcr-release-gate.sh` to validate the original builder E2 steps and digest, then uses `ghcr-independent-production-gate.sh` to verify independent-consumer jobs and the actual uploaded independent JSON. Both SHA and immutable digest and both run IDs must match. A missing/stale/mismatched/failed run is rejected.
5. The workflow uploads a **read-only preactivation record** with `production_activated:false`. This is evidence for a future guarded deployment controller, not itself a deployment permission.

The independent certificate checker uses the GitHub Actions API, a short-lived read token and a temporary artifact extraction directory. It has **no production SSH, Docker, GHCR write, database, Fleet, secrets transport, or deployment calls**.

## Mandatory separate Stage E3B2 production activation

Do not enable image-mode production until:

- A larger production disk or reviewed non-destructive capacity change provides at least 8 GiB free while retaining the prior known-good image, the 2-GiB capacity lease and backups. Re-run Stage E3A read-only preflight.
- An opt-in GHCR deploy implementation preserves existing production `flock`, Fleet gate/hooks, capacity reservation, baseline and schema compatibility checks, `npm run check:deploy`, MongoDB/Redis health, app + vps-manager readiness, and provider smoke verification.
- GHCR read tokens are limited to one job and transferred without exposing them to logs/argv/checked-in files or persistent Docker credentials.
- The previous image is retained and restored **without building** only after a compatible migration audit. Unsupported or partially applied schema changes must fail closed.
- Wrong digest/auth denial, low disk and unhealthy candidate are exercised on a disposable VPS3 environment. The final activation PR passes Fast CI and full VPS3 Lab. Only then allow automatic merge/deploy as authorized.

No change in this stage to `deploy.sh`, `docker-compose.yml`, real VPS1 data, or the source-build deployment route.
