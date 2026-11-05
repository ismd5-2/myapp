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

Owner confirmed Actions Billing resolved and canonicalismd5/myapp. Earlier
zero-step failures below happened before transfer. The current source includes
the identity migration and its335Python/152Node regressions; native Node/PHP8.4
repository/cache/link checks passed10/10 with zero skips. Fresh current-head
GitHub acceptance remains the authority for availability and merge eligibility.

# Standalone installer delivery status — 2026-11-05

This continues the existing installer. The owner has authorized normal merges,
the existing production pipeline, signed publication and lab work on quangpro.
The active lab hostname is `lab.quangit.pro`; quangit2/test.quangit.pro remains
under maintenance. This supersedes historical Draft-only/no-deploy instructions
for PR310. Current PR324 remains Draft until its exact-head checks can run.

## Verified results

- PR323 merged as `84e5f5f970f85cad5e1ea66a64651e620259132b`. Exact-head runtime
  [41976487865](https://github.com/issha-1/myapp/actions/runs/41976487865),
  Fast/Native41977054620 and main CI41977300303 succeeded. Production pipeline
  41977518599 succeeded; external readiness returned HTTP200, that exact SHA,
  healthy subsystems and compatible migrations.
- Actual signed release
  [41977562932](https://github.com/issha-1/myapp/actions/runs/41977562932) succeeded.
  Quangpro independently verified the artifact digest, exact clean source, both
  Sigstore image/ZIP proofs and external publisher signature. Eighteen OCI blobs
  are staged at digest `sha256:4432e2232bf062b1bca6565dde436400ba17f9d1cfcd849244b47df32e9a2467`.
  This confirms the owner's repository variable is enabled. The default public
  channel is still unavailable; staging never activates it.
- A fresh Alma9.8 + actual aaPanel installation of84e5 passed the public HTTPS
  terminal command, all six runtime acceptance checks, first admin, explicit
  Admin-browser verification, container recreation/session/file persistence,
  isolated Mongo/Redis restore, all still-valid Redis keys/expiries, deliberate
  target-corruption rejection and rollback between two different signed images.
  All nine volumes and source DB starts were retained. Raw13-log evidence and
  the stopped guest disk are private under the corresponding completed case.
- SELinux remained Enforcing with active auditd, zero lost audit records and
  zero QuangIT-runtime AVC denials. The aaPanel `site_total.service` execution
  denial already occurred118 times before QuangIT and60 times during its
  observation window. Read-only offline review of the archived disk confirmed
  this baseline; no global policy relaxation was applied. This does not certify
  every aaPanel component or independent human/production acceptance.
- The following clean-Alma84e5 attempt exposed system Nginx's default64 hash
  limit for a valid long hostname. App/database readiness and admin succeeded;
  the owned site rolled back and all data was retained. PR324 sizes only an
  unconfigured hash in the owned vhost and preserves explicit system/aaPanel
  tuning. Exact proposed-code native Alma tests then passed Nginx compilation,
  public ACME, actual CA HTTPS, renewal scheduling and one-port SELinux policy,
  retaining existing-site hashes. That recovery/component result is **not** a
  fresh final-source matrix case.
- Candidate implementation72ef15c6 passed152/152 standalone Node and333/333
  Python tests, static/hygiene, format and YAML/shell/embedded-Python checks.
  Its six OS profiles also have read-only verified official matching Docker
  CE/CLI29.9.3 pairs, preserving RPM CE3/CLI1. Metadata checks are not OS runtime
  certification. The actual proposed Nginx module SHA256 is
  `5b89e56ea1fa22d506a6636d9dace4060a97cef9e66ec17b764fb86f0028e5a3`.

The native CI compiler code was also executed on Alma using the proposed
module. Both actual SELinux compilation and Nginx's253-character hostname
regression passed. The Nginx fixture includes a second default vhost so its
hash is genuinely built; single-vhost Nginx can skip that lookup. Directive
parsing distinguishes comments, quoted/unquoted values and an actual directive.
These checks do not replace GitHub's required exact-head CI.

## Current blocker and remaining delivery gates

[PR324](https://github.com/issha-1/myapp/pull/324) runtime run41981662265 was
rejected before runner assignment or any test step by the account's Actions
Billing/spending gate. The owner must resolve account availability; see the
[private-repository GitHub guide](GITHUB_PRIVATE_RELEASE.md). No readiness,
migration, signature or required-check bypass is used.

Once Actions is available, run the current exact PR HEAD acceptance, then
Fast/Native CI, merge and main CI. Publish/seal the new exact-main signed release.
Its complete fresh12-case OS/aaPanel matrix must run on that release; prior-SHA
cases remain historical evidence. Retain all disks, logs and volumes.

After reviewing the real matrix, integrity-sign/audit its evidence without
claiming independent human or production certification, activate the authorized
lab download channel, and test an additional fresh normal public command with
no candidate/experimental flags or pre-created private lab marker. Then upgrade
the existing native lab project with private backups/isolated restore and the
same nine volumes/credentials, preserving its existing users. Do not replace
lab.quangit.pro with an empty guest database.

The existing lab app still runs4c2acdc9/core1.70.2; do not call it the new signed
installer delivery. Its project is `qit-standalone-qa-4c2acdc9`. The reviewed
upgrade moves its private configuration to `/srv/quangit-lab-live`, retains the
legacy project/volume names, verifies compatible migration bytes, user-record
identity and public exact-SHA readiness, and preserves the old image for rollback.

Always preserve the separate project volumes `qit-phase16-db-lab_mongo_data`,
`qit-phase16-db-lab_mongo_config` and `qit-phase16-db-lab_redis_data`, including
the source database start times. No Fleet/Load Balance resources or quangit2
maintenance services are changed by this work.
