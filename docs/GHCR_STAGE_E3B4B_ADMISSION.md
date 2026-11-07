# GHCR Stage E3B4B — Certified Admission Before Production Cutover

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Scope of this PR: E3B4B/1 (hosted evidence admission only)

The prior E3B4A read-only cutover plan is merged. The **next mandatory security boundary** is binding a production admission decision to **the exact single immutable GHCR release** proven by the Build, independent Consumer and preactivation Certificate workflows. No mutable tag or unverified artifact can substitute for the proof.

`scripts/ci/ghcr-production-admission-gate.sh` performs only read-scoped GitHub API and artifact operations:
- Requires exact current main SHA, immutable digest, successful Builder run ID, matching independent Consumer run ID and **a specific Certificate workflow run ID**. All are strict input types and ID formats; malformed or stale values block.
- Requires the preactivation run to be `completed/success`, with exact SHA/branch/event/title and trusted action actor. A bounded polling window handles the existing workflow's dispatcher race but never accepts `pending` or `in_progress` evidence.
- Verifies the required successful hosted Certificate job/steps and downloads the artifact **from that exact run**, never the latest similarly named artifact.
- Checks artifact fields `sha`, `digest`, `build_run_id`, `consumer_run_id`, `preflight_run_id` and **`production_activated:false`** against the independently verified inputs. Rechecks current main at the end; any discrepancy blocks.
- Emits `admitted=true` only after full verification, and **always emits `activation_authorized=false`**. Does not touch Docker, SSH, Fleet, credentials, production disk, backups or database.

The new GitHub-hosted `ghcr-production-admission.yml` workflow repeats independent exact-main Builder + Consumer verification, checks the **pinned preactivation run**, and uploads `quangit-ghcr-admission-<sha>` artifact containing `admitted:true`, `activation_authorized:false`, `production_activated:false`. It has only `contents: read` and `actions: read` permissions.

The existing `ghcr-production-certificate.yml` gains a **separate post-success dispatch job** with only `actions: write`. It dispatches this new read-only admission with the exact certificate run ID. The original verifier remains `contents: read` + `actions: read` and is not given write permissions. Neither workflow is attached to `deploy.yml`. The script is excluded from the ordinary source-build changed-file classifier.

## Lab acceptance

The new unit tests mock `gh api`, `gh run download` and API job evidence. They verify positive immutable proof, wrong build/consumer/preflight IDs, wrong SHA/digest, stale main, untrusted actor, malicious branch, wrong event, failed/in-progress runs, missing steps/artifacts, `production_activated:true`, bad bounds and completion races. All mock artifacts are ephemeral. CI also checks Bash and workflow YAML.

## Actual production activation (E3B4B/2) — STILL BLOCKED / NOT IMPLEMENTED HERE

The admission JSON is **not a cryptographic capability**, and a host must never authorize activation based solely on user-supplied JSON. A future trusted GitHub-hosted activation job must repeat the API proof validation and provide a secure, short-lived GHCR read token over authenticated transport; any on-host command must require a separate root-owned activation allowlist and cannot skip the live E3A/E3B4A preflight.

Before enabling real pull-only production, retain the actual running local source-build App **and VPS Manager image IDs** without deleting rollback images; hold the **exclusive** deployment lock and host 2-GiB capacity lease; rerun Fleet `--gate`, preserve the code-editor baseline and MongoDB/Redis volumes, authenticate privately and pull by immutable digest, verify source/revision/amd64, run `npm run check:deploy` build-free, and perform release hooks, real App+worker readiness, provider smoke and migration compatibility. On failure, stop the candidate worker, check **actual old-source migration checksum history**, and restore both previous images **without build** only if compatible; otherwise leave the worker stopped and require operator recovery. Persist the active GHCR Compose overlay **outside the checkout**, while preventing the original source-build auto-deploy from accidentally recreating an older App. This is substantial deployment logic requiring a separate full lab fault-injection suite and review before wiring.

The new admission workflow **does not implement any of those runtime changes**. Its purpose is to close the identity/provenance boundary before that work, not to suggest production readiness.

## Live constraints

On 7 November 2026, VPS1 `interdata.1701093923` still ran the older source-built application and returned HTTP 200. App, VPS Manager, MongoDB and Redis were healthy; Fleet `allowed:true`. The 30-GiB root filesystem had only **~6.9 GiB free**, below E3A's **8-GiB mandatory minimum**. Do not delete backups or the running/rollback image to reach that floor. Expand provider disk safely (recommend at least 50 GiB), or migrate production to a larger host; rerun all preflight and exact-main proof checks after the change. Nothing in E3B4B/1 changes this BLOCK status.

The runbooks and code should not confuse **evidence admission** with **permission to activate**: the latter is deliberately false everywhere in this phase.
