# Standalone installer delivery

## Setup and recovery update — 2026-11-10

The 1.72.1 update replaces the terminal plan/long confirmation with y/n, moves
first-admin creation to the existing web `/setup`, removes installer display
branding and resumes recognized failed owned installations on their original
signed release. Local checks pass: 154 Node and 366 Python tests, static checks,
release hygiene and shell syntax. Exact-head CI, signed publication and actual
fresh/error/retry acceptance remain required before activating this update.
The public source below remains the older measured release until those gates pass.

[Recovery instructions](RECOVERY.md).

## Measured delivery — 2026-11-05

The existing installer has completed its authorized online-installation lab
acceptance on private canonical repository `ismd5/myapp`, ID `1414460988`.
The tested signed source is `6c66c04131e47418558fd332eb4d623d71fd25a8`, core 1.71.1.
Later documentation commits do not change this artifact/runtime identity.

## Completed delivery gates

- PR #326 runtime [42019127585](https://github.com/ismd5/myapp/actions/runs/42019127585): 152 Node/337 Python, native compilation, build, authenticated DB/replica/Redis PubSub, exact-SHA readiness/migrations, login/persistence and real isolated restore PASS.
- Exact-head Fast/Native [42019135708](https://github.com/ismd5/myapp/actions/runs/42019135708) and merged-source main CI [42020151542](https://github.com/ismd5/myapp/actions/runs/42020151542) PASS.
- Canonical signed publication [42020747856](https://github.com/ismd5/myapp/actions/runs/42020747856), independent artifact/source/dual-Sigstore/publisher/OCI verification and credentialless public HTTPS transport PASS.
- All twelve fresh OS/system-Nginx/real-aaPanel cases PASS on the same final source, with 156 hash-bound raw logs and unique guest identities; evidence integrity signature verified.
- Additional fresh Ubuntu 24.04 normal public command PASS without candidate/experimental flags, a pre-created marker, GitHub login or source checkout; full persistence/restore/negative controls/two-signed-image rollback PASS.
- Lab channel activated on the tested source. Existing https://lab.quangit.pro upgraded with a verified private backup/isolated restore, both users and the same nine volume identities retained; exact-SHA HTTPS, compatible migrations and existing-admin verification PASS.
- Protected Phase 16 volume identities/database starts unchanged; task-owned temporary host routes/renewals/hash fixture retired. Every guest disk, source/restore-target volume and private raw proof remains retained.

Read [the complete measured record](LAB_ACCEPTANCE_2026-11-05.md),
[terminal commands](ONLINE_INSTALL.md), [OS scope](OS_SUPPORT.md), and
[GitHub configuration](GITHUB_PRIVATE_RELEASE.md). Root runs the HTTPS script;
public installer downloads require no application/GitHub login. Account/admin
routes retain authentication. Readiness, migrations, signed provenance and
ownership checks remain mandatory. AlmaLinux remains Enforcing; documented
pre-existing vendor AVC signatures are not called zero foreign AVCs.

## Separate production boundary

The authorized normal production attempt for `6c66c04` stopped at
`fleet_rollout_incomplete` in [42020710134](https://github.com/ismd5/myapp/actions/runs/42020710134).
It was not bypassed. quangit2/test.quangit.pro remains under owner maintenance;
no manual production/Fleet/Load Balance changes were performed. Lab success is
not production-rollout certification or independent human acceptance. The signed
lab packet retains `productionCertified=false` and `readyToDeploy=false`.
