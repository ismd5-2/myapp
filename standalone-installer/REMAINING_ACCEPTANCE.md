# Standalone installer delivery status — 2026-11-05

This continues the existing installer on private repository `ismd5/myapp`,
immutable repository ID `1414460988`. The owner authorized normal merges,
the existing production pipeline, signed publication and lab work on quangpro.
The active lab is `lab.quangit.pro`; quangit2/test.quangit.pro is maintained.

## Current verified source

PR324 merged as `c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e` (core1.71.1).
On exact PR HEAD66ecbf2f, [runtime41992221764](https://github.com/ismd5/myapp/actions/runs/41992221764)
passed152/152 standalone Node and336/336 Python tests, actual SELinux/Nginx
compilation, Docker build, dependency/security audit, authenticated MongoDB
replica set/Redis PubSub, exact-SHA HTTP readiness with compatible migrations,
first-admin login/upload/container-restart and isolated backup/restore/restart.
[Fast/Native41992231250](https://github.com/ismd5/myapp/actions/runs/41992231250)
passed1462/1462 Node tests without skips; applicable browser workflows passed.
[MainCI41993235871](https://github.com/ismd5/myapp/actions/runs/41993235871) passed.
Billing is resolved; earlier zero-step Billing failures are historical.

New CI, permits and SLSA provenance bind the canonical name and immutable ID.
Images use `ghcr.io/ismd5/quangit-standalone`; the approved publisher key and
immutable Node/MongoDB/Redis inputs remain unchanged. Historical issha-1 proofs
retain their issuer. New builds do not relabel or relax checks to accept them.

PR324 also fixes valid long hostnames on clean system Nginx. The real compiler
regression uses two vhosts, private temporary paths and a disposable loopback
listener: bucket64 fails, generated sizing and compatible existing tuning pass.
It leaves explicit operator/aaPanel settings intact. The executable PR-context
regression tests GitHub's actual array shape and rejects wrong repo/ID/SHA,
branch or ambiguous PRs.

## Delivery gates still to execute on the final candidate

The first canonical signed release provides a real rollback baseline. A second
canonical release records current operator documentation and the public client
pin; its own current-head/main CI and signatures are required. Both retain the
same migration bytes. Source staging and independent sealing do not activate a
public channel.

Run all12 fresh OS/aaPanel cases on the final signed candidate. Every case must
prove public terminal installation, exact-SHA CA HTTPS and migrations, admin
login/explicit browser access, recreated-container session/file persistence,
all nine volume identities, isolated Mongo/Redis backup/restore, all still-valid
Redis keys/absolute expiries, deliberate target-corruption rejection and
rollback between two genuinely different signed releases. Preserve raw logs,
unique guest identities and every disk/volume. Earlier-SHA cases are history.

For AlmaLinux require Enforcing, active auditd, enabled audit with zero lost
records and zero task-runtime AVCs. Foreign AVC signatures must already exist
in the actual pre-installer baseline; new signatures require review. Verify
existing aaPanel site configuration and HTTP content before/after installation.

After reviewing/integrity-signing the real12-case evidence, activate the
owner-authorized lab channel. Then run an additional fresh Ubuntu24 installation
using the normal public command: no candidate/experimental flags and no
pre-created lab marker. This is separate from the12-case packet.

Upgrade the existing native lab only after those gates. Preserve its project
`qit-standalone-qa-4c2acdc9`, current users/records, nine named volumes and secrets.
Verify a private backup in an isolated restore target, identical migration bytes,
old-image rollback, exact-SHA HTTPS readiness and existing admin access. Stable
private configuration belongs under `/srv/quangit-lab-live`. Never cut over to
an empty guest database. Until that receipt exists, the engineering lab remains
4c2acdc9/core1.70.2 and is not the final installer delivery.

Always preserve the separate Phase16 volumes `qit-phase16-db-lab_mongo_data`,
`qit-phase16-db-lab_mongo_config` and `qit-phase16-db-lab_redis_data`, including
source database start times. No Fleet/Load Balance or quangit2 maintenance
resources are changed. Automated lab evidence does not claim independent human
review or production certification.
