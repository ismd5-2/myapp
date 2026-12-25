# Standalone installer delivery

> **2026-12-25** — Standalone 1.72.3 has been withdrawn. Its archived release and
> tag have been removed. These records describe past installations. The new
> [GitHub channel](ONLINE_INSTALL.md) requires fresh signed evidence and acceptance.

## Historical setup and recovery delivery — 2026-11-10

The lab download channel now serves signed **core 1.72.3** source
`b86cf76334dcf05e128007b7035eeab832ebba88`, app digest
`sha256:340575df56d4cff0522c51116871f23dc1256ad6462fb549ba6fc670349eda23`.
Exact-source runtime passed **155 Node/385 Python**, main CI/quangpro passed,
and [signed release #42842399773](https://github.com/ismd5/myapp/actions/runs/42842399773)
passed. Later unrelated main changes are not rebuilt into this signed installer.

The owner's new scope is **Ubuntu 24.04 LTS x86_64, clean system Nginx, quangpro
only**. Actual fresh recovery faults, ordinary public curl → bash, real Chrome
`/setup`, backup/isolated restore, corruption rejection, restart and two-different-
signed-image rollback pass within that profile. Original 6c66 recovery through
the b86 public bootstrap retains its account, secrets, nine volumes and DB starts.
The two fresh instances' 26 raw logs, recovery and protected-data receipts are
integrity-signed as scoped Ubuntu evidence, not a twelve-OS matrix. Original
post-submit browser observer failures and separate successful observations are
explicitly retained in the [complete measured record](LAB_ACCEPTANCE_2026-11-10.md).

Terminal display is neutral, default confirmation is y/n without JSON or a copied
SHA phrase, and account creation uses the existing web form. Native lab remains
6c66 with its two users/nine volumes and unchanged ingress; protected Phase16
volumes/database starts are unchanged. No Full CI or other OS was run for this
scoped completion. The b86 ordinary production run stopped at its existing Fleet
gate and was not bypassed; this is lab delivery, not production certification.

[Install commands](ONLINE_INSTALL.md), [recovery](RECOVERY.md),
[current versus historical OS scope](OS_SUPPORT.md),
[GitHub owner guide](GITHUB_PRIVATE_RELEASE.md).

## Historical evidence

The November 5 record below belongs to the previous signed source. Its twelve-
profile and native-upgrade results do not certify b86 on those other profiles.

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
It was not bypassed. ismd52/test.quangit.pro remains under owner maintenance;
no manual production/Fleet/Load Balance changes were performed. Lab success is
not production-rollout certification or independent human acceptance. The signed
lab packet retains `productionCertified=false` and `readyToDeploy=false`.
