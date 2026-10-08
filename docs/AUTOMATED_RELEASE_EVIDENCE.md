# R2 — Automated Release Evidence

Core **1.41.1** (foundation 1.41.0), 2026-10-08. Reuses ProviderSmoke, Incident Center and the existing deploy/Full CI pipeline.

## Pipeline

Current cadence: [CI_POLICY.md](CI_POLICY.md). Routine deploy keeps health/readiness and provider checks. Full CI is weekly, requested, or required before major sensitive changes. Certification can remain awaiting_evidence while serving readiness is healthy.

1. Deploy Production pins the CI-verified SHA, builds the image and waits for health/readiness.
2. deploy.sh runs deploy-check inside the running app container: runtime SHA must equal the target, readiness must be true, and enabled live providers must PASS. Provider secrets stay on the VPS. SMTP only verifies connectivity/auth; Telegram only calls getMe.
3. Full CI checks out that exact SHA and validates the checkout, runs release/integration/browser regression on disposable databases, then runs the real production public browser matrix. Runtime SHA/environment are checked before and after the public browser run.
4. Scheduled/manual production Full CI explicitly dispatches Release Evidence at its final always step. The host recorder waits up to 60 seconds for the run to complete before verification. This avoids the workflow_run depth limit in the repository auto-merge → CI → Deploy → Full CI chain. Full CI uses Actions write only to dispatch; the recorder token has Actions read and is passed to SSH without being written to disk.
5. The host PHP verifier independently reads run metadata and attempt-specific jobs from GitHub. It requires the expected workflow path, repository/main branch, SHA-bound run title, completed/fresh run, latest matching run ID and all required successful steps. Skipped checks never count as PASS. A failed/cancelled run records FAIL.
6. Only verified browser evidence is accepted by the release gate. Evidence keeps the workflow completion timestamp, attempt/run ID, runtime core version, SHA and environment; recording an old run does not refresh it.
7. The final gate evaluates all currently enabled providers and browser checks. ready=true is separate from process/load-balancer readiness.

Missing/invalid SHA reports UNKNOWN and cannot be release-ready. Different SHA/version/environment, manual browser assertions, future timestamps and evidence older than seven days cannot satisfy the gate. A failing/stale gate creates a deduplicated Incident with the provider rollback runbook. Read-only dashboard/status reads do not write incidents.

## Manual deploy and retries

Manual/updater and CI deploys keep the runtime/provider checks without dispatching Full CI. Routine deploy does not require a host Actions token. Explicit PHP Full CI dispatch still requires the host token with Actions read/write and fails explicitly if absent. Scheduled/manual production runs certify only the deployed SHA; labeled PR runs skip production browser and the recorder.

Recheck without deploying:

    docker compose exec -T app node scripts/release-smoke.js deploy-check --sha <full-sha>

Request Full CI for the current verified release:

    php scripts/verify-release-evidence.php dispatch <full-sha>

Record a completed run after API verification (host token Actions read):

    php scripts/verify-release-evidence.php record <full-ci-run-id>

The Release Evidence workflow can also be dispatched with run_id to retry API/SSH failures. It never accepts a supplied PASS flag. A stale/superseded run must not overwrite evidence for the new release.

Check final readiness:

    docker compose exec -T app node scripts/release-smoke.js gate --sha <full-sha>

Legacy record-browser-* CLI commands create manual records; they cannot make a release ready.

## Provider HTTP boundary

Auth and release smoke share services/authHttp.js. Fixed provider targets only; redirects are rejected. Response bytes are bounded while streaming to 64 KiB (including dishonest/missing Content-Length); oversized streams abort/cancel immediately. The deadline covers headers and body reads, UTF-8/JSON/object shape are validated, and auth errors remain redacted. Provider smoke preserves expected non-2xx OAuth responses without persisting their tokens.

## Failure and rollback

If provider smoke fails, deployment exits nonzero, records an Incident and leaves the healthy app available. It does not automatically roll back schema/data because an external outage does not justify unsafe database rollback. Repair the failing provider and retry deploy-check/Full CI, or use its documented fallback in PROVIDER_RELEASE_SMOKE.md.

If Full CI/browser fails or is cancelled, verified FAIL evidence blocks release readiness. Fix the issue, deploy the new CI-verified SHA and let the pipeline collect new evidence. Failed GitHub/SSH verification supplies no PASS; retry the evidence workflow once connectivity is restored.

Health/readiness still describe serving capability, not release certification. They expose only version/SHA/environment identity, without credentials; missing SHA does not take login offline. Load balancer rollout remains R8.

Live OAuth smoke proves client credential/connectivity acceptance, not a real user's OAuth login. Disposable browser doubles are regression coverage; a real OAuth user journey needs a separately configured test account.

## Validation

Regression covers streamed/declared oversized responses, slow body abort, invalid JSON/UTF-8; exact SHA/environment/manual/future/stale evidence; UNKNOWN identity, provider failure and Incident; workflow metadata, required step outcomes, skipped/cancelled and stale runs. Mongo integration uses an isolated database. Final DONE requires the new pipeline to finish and production to report ready=true for the deployed SHA.
