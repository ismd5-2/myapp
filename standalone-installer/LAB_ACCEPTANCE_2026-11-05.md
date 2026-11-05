# Quangpro standalone acceptance — 2026-11-05

This record describes measured lab operations for the existing QuangIT installer.
The private canonical repository is `ismd5/myapp`, immutable ID `1414460988`.
The owner authorized the normal merge pipeline, signed publication and lab
installation. quangit2/test.quangit.pro remains under maintenance. No manual
production, Fleet or Load Balance changes are part of this acceptance.

## Release identity and actual CI

The tested installer/app source is
`6c66c04131e47418558fd332eb4d623d71fd25a8`, core 1.71.1, merged by
[PR #326](https://github.com/ismd5/myapp/pull/326). A later documentation-only
commit does not change the source identity of these artifacts or observations.

| Check                                                                                  | Exact-source result                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR runtime [#42019127585](https://github.com/ismd5/myapp/actions/runs/42019127585)     | PASS on PR HEAD `7ab67bc0bb3790dbf53d1c53afb088073d4ea143`: 152 Node / 337 Python, native compilation, image build, authenticated DB/replica/Redis PubSub, readiness, first-admin, persistence and real backup/restore |
| PR Fast/Native [#42019135708](https://github.com/ismd5/myapp/actions/runs/42019135708) | PASS on the same PR HEAD                                                                                                                                                                                               |
| Main CI [#42020151542](https://github.com/ismd5/myapp/actions/runs/42020151542)        | PASS on merged source `6c66c04`                                                                                                                                                                                        |
| Signed release [#42020747856](https://github.com/ismd5/myapp/actions/runs/42020747856) | PASS on `6c66c04`: external permit, manual/main identity, app/installer Sigstore proofs and immutable OCI export                                                                                                       |

The actual source-free Debian 13 acceptance exposed a Mongo Database Tools edge:
a strong generated root password beginning with `-` was parsed as an option
when supplied as a separate argument. PR #326 attaches it as `--password=VALUE`.
Regression tests execute real shell argument parsing with hostile-looking values;
CI initializes its synthetic root credential with a leading dash and performs
the actual dump/restore. No password is printed or weakened. Readiness and
migration compatibility gates remain mandatory.

Independent root-side staging verified the Actions artifact SHA-256, clean
exact-source snapshot, publisher signature, both real Sigstore bundles and all
18 OCI blobs. The signed app digest is
`sha256:f5dec7e305c9f3955b453cf1d7d9b2ea8a46429f2631ffb49bbbfd98fbad58d4`.

| Public artifact        | SHA-256                                                            |
| ---------------------- | ------------------------------------------------------------------ |
| `release.zip`          | `797f6690af44c77885ffd5b83001e0f0f4d54d2dfe6bc526860f5a5f003b5bfa` |
| `statement.json`       | `d26ce7bd30b3df3eaba2cdc451b372d986c3a113534a346a40124fffcc66d1f6` |
| Bootstrap              | `90ca8c34845755787e3283e350db42459fbb28fc59561eda8e80bb44f37ea97f` |
| Checksum-pinned client | `910aa9c1d372b623fbde15c0db49657ddc94b31019ac7befb17716c56c048ca0` |

The independently approved publisher DER SPKI pin is
`d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448`.
Its private key stays on quangpro. The public read-only mirror serves exactly
the original signed app digest. MongoDB and Redis retain their approved official
immutable digests. New-owner evidence never reuses an old-owner issuer.

A separate cloud-side anonymous HTTPS check downloaded all eight public release
objects plus the bootstrap/client, matched the measured hashes, verified the
external Ed25519 signature and independently approved DER pin, and confirmed
the signed statement's ZIP, receipt, source and app-digest bindings. It supplied
no GitHub credential and followed no redirects. Root staging and the actual
guest consumers separately perform the mandatory Sigstore verification.

## Fresh installation matrix

All twelve fresh final-source cases passed. The signed packet binds 156 raw log
files and twelve unique guest identities. The lab channel is active at source
`6c66c04131e47418558fd332eb4d623d71fd25a8`. The additional normal public command and the existing native-lab preserving
upgrade also passed.

| OS profile                | Fresh system Nginx | Fresh real aaPanel |
| ------------------------- | ------------------ | ------------------ |
| Ubuntu 22.04              | PASS               | PASS               |
| Ubuntu 24.04              | PASS               | PASS               |
| Ubuntu 26.04              | PASS               | PASS               |
| Debian 12                 | PASS               | PASS               |
| Debian 13                 | PASS               | PASS               |
| AlmaLinux 9.8 / Enforcing | PASS               | PASS               |

Signed packet `attestation.json` SHA-256:
`5bb9fb4347888b7c7d8ab04c0f17c2c83dca90fe8e869d7f2adcc557e2a457a6`.
The 64-byte `attestation.sig` SHA-256 is
`26193cd1cbcc5ccec0d38c7b81a123bf95ed8ea85c7b3f884df960276e58935b`.

The first final-source Ubuntu 24.04 aaPanel attempt stopped while verifying
the previous signed rollback release, before changing the app image. A separate
read-only recheck of the same unchanged release passed. That partial case and
its full guest disk/data/logs are retained separately and are not counted as
a complete matrix case. The entire case subsequently passed on a fresh guest;
no signature, readiness, restore or rollback gate was relaxed.

Each completed case has a unique fresh guest identity on an unchanged verified
official base. Real terminal installation downloads only public HTTPS artifacts;
it receives no GitHub credential or source checkout. Candidate QA selects the
same exact signed source. Each case requires all of these actual operations:

- CA-verified public HTTPS, exact source SHA and compatible-migration readiness;
- first-admin login and explicit browser password verification;
- a different recreated app container retaining session, uploaded file and nine volumes;
- isolated MongoDB restore comparing every logical collection/count/index;
- all still-valid Redis values and absolute expiries, with no short-TTL exclusion;
- negative controls rejecting deliberate corruption in both restore-target databases;
- clean restore-target restart and unchanged source database start times;
- rollback between two different genuinely signed app images, preserving data.

The rollback baseline is canonical
`c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e`, signed by
[release #41993611117](https://github.com/ismd5/myapp/actions/runs/41993611117),
app digest `sha256:6a61abb633bf6d0e941fe3ed3be924c88a7efe6d45c472d2ea8863d87123c9f2`.
The migration tree bytes match. Earlier-SHA successes and failed guests remain
historical records and are never counted toward the final-source matrix.

Actual vendor aaPanel and vendor Nginx are installed in each aaPanel guest.
The panel database owns a pre-existing canary site; its configuration bytes and
HTTP body are compared immediately before and after QuangIT installation.
AlmaLinux remains SELinux Enforcing with active auditd, enabled kernel audit,
zero lost records and zero QuangIT/Docker/runtime AVC denials. The actual
pre-installer audit inode and prefix bytes must remain intact.

In the completed AlmaLinux aaPanel case, vendor `site_total` had 204 pre-existing
execute-denial events before QuangIT and 65 later events with the exact same
signature. No new foreign signature was accepted and no global SELinux
relaxation was applied. This is not a claim of zero foreign AVCs or acceptance
of every aaPanel component.

## Private evidence and retained data

Receipts and raw logs remain root-private on quangpro under
`/var/lib/quangit-installer-matrix/`. Every completed case retains its 13 raw
files: the real Phase 5 report and twelve named check logs, each SHA-256 bound
to its case receipt. Guest identities, terminal transcript hashes, vendor
receipts and source/restore-target volume identities remain available.

Completed, stopped guest disks are retained using lossless Zstandard archives.
Before replacing a raw QCOW2 file, an independent full decompression verifies
its original byte count and SHA-256. `cold-disk-archive.json` records both disk
and archive hashes and the required read-only backing-image path/hash. All
official backing images remain retained. This preserves the exact physical
guest disk bytes and the source/restore-target volumes inside them; it does
not prune Docker volumes. Never remove the backing images before recovery.

The integrity signature records these automated lab observations. It does not
claim independent human review or production certification; the packet retains
`productionCertified=false` and `readyToDeploy=false`.

## Existing native lab and production boundary

The native lab at https://lab.quangit.pro now runs the signed `6c66c04` image,
core 1.71.1. Project `qit-standalone-qa-4c2acdc9` retains both existing users,
unchanged user records before the smoke login, the same nine named-volume
identities, credentials, original Nginx bytes and distribution routes. A private
backup was successfully restored into separate MongoDB/Redis target volumes.
The old local image and rollback Compose remain retained. Migration tree SHA-256:
`363ce7e8b0cae5dece732c62ef7bb410368d3cafb8a8a69fcdae2e0885f53040`.
Existing-admin login, explicit browser password verification, exact-SHA public
HTTPS and compatible migrations passed after upgrade. Stable private config and
backup/receipt are under `/srv/quangit-lab-live`, outside temporary storage.

The extra fresh Ubuntu 24.04 normal-public case passed all the same runtime,
data/restore/negative-control/two-signed-image rollback checks. Its actual command
had no candidate/experimental flags, required no GitHub credential/source
checkout, and began without a private lab marker. The marker was created only
after normal local consent. This thirteenth case is separate from the twelve-case
signed packet. Its raw disk, data and evidence remain retained.

Receipt SHA-256 values:

- Normal-public installation: `0e7d0618e1d5bf4df6f5816e1bad649b6dae933f20e8039d7405919997ecb4ef`.
- Existing-native-lab upgrade: `980b34158863ebee1d4e45e57755ee1c7b0a40c05315995068d6dd60509063c9`.

All twelve completed matrix disks have verified byte-exact cold archives. The
failed partial guest remains separately retained and uncounted. Every owned
matrix host vhost/renewal configuration and the exact temporary hostname-hash
fixture were retired after verification; unrelated sites were untouched.
A separate cloud-side final HTTPS probe confirms the app page HTTP 200, exact-SHA
readiness/migrations and active lab channel; anonymous account access still
returns HTTP 401. Public installer downloads do not disable application auth.

The separate protected Phase 16 volumes are never used as restore targets:
`qit-phase16-db-lab_mongo_data`, `qit-phase16-db-lab_mongo_config`,
`qit-phase16-db-lab_redis_data`. Their identity and database start times are
compared throughout the authorized lab operations.

The authorized normal production deployment for `6c66c04` stopped at
`fleet_rollout_incomplete` in
[run #42020710134](https://github.com/ismd5/myapp/actions/runs/42020710134).
This operational gate was retained; lab release success does not certify
production rollout. No manual Fleet/Load Balance repair or maintenance-host
change was performed.
