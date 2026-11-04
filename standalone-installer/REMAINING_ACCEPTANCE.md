# Standalone Installer — consolidated acceptance, 2026-11-04

## New owner authorization: merge, production pipeline and test delivery

**Latest verified state:** PR #310 merged at `4f9bed56` after successful exact-head
CI. Main CI #41820129061 and production deploy #41820334074 attempt 2 passed;
production readiness returned HTTP 200 with that exact release SHA. Remote
Desktop Commander now accesses quangpro and quangit2. Real DB backup/restore into
new project `quangit-dr-52957cc956ad` passed, retaining both source and target
volumes; source data and container start times remained unchanged. Receipt SHA256:
`40c4df467509e2b9f82ce199c2143c74aa4b841af9bfdb469ea849e584522588`.
The Build Center contains a source/preflight preview, not a signed installer.

The owner now requests a public terminal installer instead of manual source
downloads. [ONLINE_INSTALL.md](ONLINE_INSTALL.md) describes the dedicated public
entry point. Its channel is explicitly unavailable until approved publisher
signing inputs and an attested image receipt exist. Current tool access cannot
dispatch workflows or inspect/administer repository environment/variable
settings; their actual configured state is unknown. Do not infer approval,
invent a trusted signing key or substitute Android signing material. Earlier
no-access/no-merge statements below describe the historical state and are
superseded by these verified outcomes. Signed app installation, full application
rollback, HTTPS ingress and the actual 12-case OS/aaPanel matrix remain pending.

The owner now requests completing acceptance, merging PR #310 and delivering a
test through `test.quangit.pro`, and has explicitly approved the normal
production pipeline after merge. This supersedes the earlier Draft/no-merge
approval restrictions in historical notes below. All exact-head CI, signed
publication and real lab/data-preservation gates remain in force; authorization
does not substitute for evidence.

Main `32466a18` is being integrated with an ordinary merge, retaining both sides
of the four documentation conflicts. No rebase/reset/force-push is used. Keep
the PR Draft while the branch-only runtime preview runs, then use normal PR CI
before an authorized merge.

Public HTTPS read-only verification found that `test.quangit.pro/` serves the
authenticated Build Center (`/login`). Its source supports authenticated ZIP
uploads/downloads; no replacement of that service is necessary for installer
distribution. A browser app demo is a different deployment and requires a
reviewed route/vhost that preserves existing APK/feed/login endpoints. No new
installer URL is verified yet.

This session currently has no lab/test-host SSH configuration, SSH agent,
managed credentials or callable Remote Desktop Commander integration. The
available integration catalog did not locate that provider. No release signer
or independently approved public-key pin is configured here either. Real VPS
installation, signed publication, ingress, actual VPS restore/app rollback and
the OS/aaPanel matrix remain **unverified**, not PASS. Never use production
workflow SSH secrets as a substitute for lab identity or expose them in logs.

This continues Draft PR [#310](https://github.com/issha-1/myapp/pull/310).
It is not a new installer or authorization to publish/deploy. Keep the PR
Draft, unmerged, without rebase/reset/force-push. VPS1/2, deleted VPS3,
Fleet/Load Balance and existing Nginx sites are outside scope.

## Verified baseline and current changes

Baseline `641e15693c24a9655dbe749e261f34e5004805e9` passed
[Actions #41806573160](https://github.com/issha-1/myapp/actions/runs/41806573160):
135 Node / 208 Python tests, full-source build, authenticated databases,
replica initialization, scoped Redis Pub/Sub/shared counters, Docker healthy,
loopback HTTP 200 and exact release identity. Historical migration bytes and
the checksum-pinned compatibility gate are unchanged.

The current source adds:

- A scoped `gcp-metadata` → `gaxios` **7.1.6** patch override. The original
  gaxios 7.1.3 pins rimraf 5, glob 10 and minimatch 9; the patch removes that
  subtree. npm originally reported five Moderate findings, with underlying
  advisories GHSA-3g3m-2fjr-6pw4 and GHSA-g3hv-75wg-m249. Fresh npm audit
  reports zero findings as of this review. No risk acceptance is substituted
  for the patch. The built image must pass a real local HTTP Gaxios test and
  a live `npm audit --omit=dev --audit-level=moderate`; advisory availability
  can change later. This is not a complete OS/container CVE scan or SBOM audit.
- An actual, synthetic-only Mongo/Redis backup/restore rehearsal on the
  disposable GitHub runner, **after** full app readiness. See below.
- A private-repository release-gate correction: credentialless checkout is
  followed by a read-only, step-token-authenticated GitHub API comparison with
  current main, instead of an unauthenticated private Git fetch. The release
  lane remains manual/main-only, administratively disabled and environment
  reviewed; this change does not execute it.
- An actual restore/restart regression exposed Redis 8's conservative entrypoint
  permission repair: the ACL file makes it skip ownership repair on a root-owned
  restored data directory. Reads/readiness can succeed while RDB writes fail;
  shutdown is then killed (exit 137) and the previous RDB is reloaded. The
  generator now sets ownership/mode **only on `/data` itself** before privilege
  drop, without recursive chown/chmod. The exact source-AOF → restored-RDB
  reproduction changed from lost clone mutations/exit 137 to all six binary-safe
  key fingerprints retained/exit 0. CI must also prove clean shutdown for both DBs.

## What the new CI restore drill establishes

`ci_backup_acceptance.py` requires GitHub-hosted runner identity, exact repo,
Draft branch and source SHA, the fixed private runner staging path and an
unaltered generated Compose configuration. Docker uses the explicit local
Unix socket. It refuses resource collisions and external volumes/binds beyond
the generator's private secret/bootstrap files.

Both the **source and target** are new independent CI projects, with internal
networks and no published ports. Neither is the app's runtime project or the
VPS lab project. Mongo has the generated authenticated replica set; Redis has
the generated ACL. Seed data is quiesced, synthetic, and nonexpiring.

The drill runs real `mongodump --archive --gzip`, Redis SAVE, `mongorestore`
into an empty target Mongo database, and RDB loading into a new empty target
Redis volume. Redis's target uses RDB without AOF so an empty new AOF cannot
mask the restored data. Archive SHA-256 values are logged, never data or secrets.

Fingerprints compare BSON type-preserving canonical records, collection
counts and indexes, plus binary-safe Redis strings/hashes/lists/sets/sorted
sets. A deliberate clone mutation must change both fingerprints. Restarting
only the target databases must preserve its changed data and volume identities;
the original source data, volume identities and container start times must
remain unchanged. Cleanup stops only the newly owned containers/networks and
never removes named volumes; the ephemeral runner later destroys its storage.

Required markers: `CI_DR_MUTATED_CLONE_REJECTED` and
`CI_DR_TARGET_DATABASES_CLEAN_SHUTDOWN`, then `QUANGIT_CI_BACKUP_RESTORE_PASS`
at the same SHA as the runtime readiness
marker and successful workflow conclusion. Fixture tests alone are insufficient.

This does **not** certify production dataset consistency, expiring keys,
streams/modules, a full application image/schema rollback, HTTPS/aaPanel,
VPS backups or the real OS matrix. It does not generate fake Phase 13/14
operator attestations or claim an independently signed acceptance packet.

## Concrete remaining operational gates

| Operation | Inputs/approval required before execution | Acceptance |
| --- | --- | --- |
| Lab OCI/ZIP publication | Independently approved exact source SHA, pinned real Node/Mongo/Redis digests, registry permissions and private-attestation support, protected release environment with reviewers, authorized external Ed25519 signer/public-key pin | Verify source/digest-bound OCI provenance + SBOM review, signed publisher ZIP and all three real registry digests via existing publisher/publication auditors |
| App cold install on `quangpro` | Explicit app-install approval, verified signed release, confirmed domain/DNS/TLS and reviewed create-only ingress proposal | Exact-SHA readiness, auth/migrations/setup/admin/upload persistence, loopback-only app and no DB host ports; no changes to other sites |
| Real VPS restore / app rollback | Approved synthetic fixture and separate empty project/volumes, verified backups and compatible prior image/schema, reviewed command plan | Compare pre/restore/post fingerprints and volume IDs, prove original data unchanged, run Phase 14 audit + independent review; never restore over source |
| Real OS / aaPanel matrix | Authorized clean snapshots per case and reviewer signing key/pin | Actual 12 scenarios in CERTIFICATION_MATRIX.md, including SELinux Enforcing, ingress, HTTPS, restore and rollback; fixtures cannot mark cases PASS |
| Branch integration | Review conflicts against fresh main and independently approve resolution on the feature branch | Ordinary merge of main **into feature** with reviewed per-file conflict resolutions and exact-head CI; never force-push, merge into main or mark Ready as part of this task |

The release workflow currently requires its approved source to exist on main.
It is therefore **not executable for this Draft branch without a separately
reviewed release-path decision**. Do not merge this PR or quietly relax its
source-ref trust policy to work around that constraint.

Preserve these volumes on `quangpro`, unchanged:
`qit-phase16-db-lab_mongo_data`, `qit-phase16-db-lab_mongo_config`,
`qit-phase16-db-lab_redis_data`. This work does not connect to that host.

Final commit, CI run and exact-head results are recorded in PR #310 after
verification. Source preparation/CI success does not approve the operations above
and does not make the product production-ready.
