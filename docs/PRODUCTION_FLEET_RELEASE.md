# Production Fleet release runbook

## Admission and retry
Production dispatch accepts the existing workflow automation or an authorized human collaborator. An App dispatch must match both the bot login and bot user ID in the repository's verified App identity variable (ISMD5_EDITOR_APP_IDENTITY, with the existing QUANGIT_EDITOR_APP_IDENTITY fallback). App and bot IDs are not fixed in the source. After repository transfer or App reinstallation, refresh the identity through the verified host workflow; do not override the release gate or insert IDs in the source.

Require the exact main SHA's successful CI and eligible system Lab evidence, PR provenance, repository protection and production environment branch restrictions. A stale target or missing evidence blocks rollout.

## Bounded long release
Each Fleet release hook has a 60-minute command budget. The local root deploy controller may extend drain to 55 minutes, leaving five minutes for the other hook operations. Remote or ordinary Fleet drain remains limited to 120 seconds. The workflow uses a 240-minute SSH timeout and 250-minute job timeout. Capacity reservation is verified for up to four hours for local root deploy only; other operations retain the one-hour maximum. The controller checks that main has not changed before activating the candidate.

The old Fleet helper is restored after begin, including error recovery. Never bypass the drain, readiness, rollback or data-store invariants. Check the numeric FLEET_DRAIN_COUNTS logs (HTTP, jobs, cron, add-ons, background and outbox) to identify lingering work. Timeout and invalid lease diagnostics are explicit; raw command output is not forwarded. Verify recovery before retrying. If recovery is unverified, stop and investigate.

## Disk and verification
Confirm Docker's filesystem has at least 4 GiB available before deployment. Inspect Docker usage and retained source images; do not automatically prune data volumes, containers or images. Review retention with operator approval when disk remains tight. Verify the exact deployed SHA, app and VPS manager health, unchanged data services and the terminal release status after the production workflow succeeds.

Use affected tests and required checks; do not dispatch Full CI for this change. No manual deployment or gate bypass.
