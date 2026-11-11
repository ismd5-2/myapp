# GitHub ownership migration acceptance — 2026-11-11

The existing private repository is **isbase64/myapp**, unchanged repository ID
**1414460988**. This is a transfer of the original project, PRs, releases and Git
history, not a fork or replacement. The connected new-owner account is
`isbase64`, user ID341030988. Current delivery source includes the separate
DOCTYPE fix merged as `1c3071f7fcd82b8c509c9ae4496782be95f8aaa3` (PR379).
This document preserves that source and records the account migration evidence.

## Reviewed source and authorization

PR376 (`8c6c6867b8726e2e8d164b04a9c4cdc8e60eb65f`) migrated live repository,
actor, namespace and provenance bindings. PR377
(`000534384e4905ba61ac9c4fb9d66c0ad9a8510e`) supplied canonical context to
installed host CI helpers. PR378
(`9390b6dc06d9ed805cffefaecee6dfd2120489a7`) added isolated old-package reads
and verified new-owner host credential delivery. All three passed their actual
exact-head GitHub CI/quangpro gates and ordinary merges.

PR379 was created by the previous owner `ismd5`. The unchanged owner-only release
gate correctly rejected main1c3071's production and build admission as
`Merged commit has no approved PR provenance`; production was not contacted by
those rejected jobs. A new-owner acceptance PR based on that complete current
source must pass its own exact-head CI/quangpro checks and normal merge, followed
by fresh main CI/lab and runtime evidence. Historical results below do not
certify the new merged SHA. No actor record is rewritten and no gate is relaxed.

## Measured evidence for migration source9390b6dc

All rows refer to exact source
`9390b6dc06d9ed805cffefaecee6dfd2120489a7`, before PR379. They remain historical
when later main changes land.

| Check                                   | Actual result                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Final PR378 CI/lab                      | 43069958338 / 43069958324 SUCCESS; 1,613/1,613 unit, 6/6 DB, 1/1 Chromium; zero failures/skips       |
| Main CI/lab                             | 43070755149 / 43071090522 SUCCESS                                                                    |
| Regular GHCR build/cache/private pulls  | 43071098558 SUCCESS, including authenticated old-package access and all three rollback/recovery labs |
| Independent read-only evidence consumer | 43073467753 SUCCESS                                                                                  |
| Read-only certificate preflight         | 43073595089 SUCCESS                                                                                  |
| Inert production admission              | 43073732577 SUCCESS; admitted=true, activation_authorized=false, production_activated=false          |

The new regular application image is
`ghcr.io/isbase64/myapp@sha256:7754d6e81653d0761f3d528dfb18a305e6359c2ea2209b689adb7d1dfa186c7d`.
Its verified private admission receipt binds all four exact run IDs, source SHA
and digest. Private Draft Releases and authenticated hosted retention receipts
were exercised successfully with read-only consumers. Builders retain their
separate permissions and never receive Contents write or the production SSH key.
This admission is image lineage evidence, not a production activation.

The legacy regular rollback pair remains original
`b851379fa3f09b6f9eca0d05b477e61dd34b7aea` /
`ghcr.io/ismd5/myapp@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660`,
with source label `https://github.com/ismd5/myapp`. No historical image is rebuilt,
relabelled or made public. The owner confirmed `GHCR_LEGACY_READ_TOKEN`; actual
registry authentication and original digest/labels/platform checks passed.

## Host credential and production boundary

Source9390b6dc production43071094787 correctly stopped when its job did not receive
`QUANGIT_UPDATE_GITHUB_TOKEN`; the installed host CI gate returned
`github_ci_unavailable`. The owner subsequently confirmed saving that repository
secret. A fresh eligible current-main production workflow must prove the pinned
SSH-stdin delivery, new-owner/repo/current-main identity and the same installed
CI verifier before any atomic credential rotation or source activation.

As last measured, production is HTTP200/ready on
`6020875e6ad8d50bbc88b88cd4b4cf74fc23b722`, migrations compatible. The credential
helper preserves old bytes privately and all Fleet, mode, capacity, data-plane,
exact-SHA readiness and migration checks. No manual production/Fleet/Load Balance
change or GHCR activation was performed. Record the fresh pipeline and runtime
result in the acceptance PR; do not borrow source9390's proof for a later SHA.

## Frozen standalone release and protected lab

The public installer remains signed **b86/core1.72.3**, commit
`b86cf76334dcf05e128007b7035eeab832ebba88`, app digest
`sha256:340575df56d4cff0522c51116871f23dc1256ad6462fb549ba6fc670349eda23`.
It retains its original `ismd5/myapp` issuer and independently pinned publisher
key. The new source client independently verified this real historical release's
signature and provenance after transfer. No b86 rebuild or publication was needed.

Served bootstrap/client SHA-256 remain
`4b6c332d9ae3f69edf76ccf483c69f9a637a224dc5458ad46fa6cd7d72f09c3d` /
`23b2346e89cea98be35a779922acdac84ed0c524bdefae2b8f3600a7ea8dfa04`.
Anonymous HTTPS and latest.json still resolve to b86. Native lab remains
HTTP200/ready on original6c66, migrations compatible, with two users/nine volumes.
The complete postflight snapshot equals the retained baseline: native account
fingerprints, nine volume definitions, ingress, three Phase16 volumes/DB starts,
private-key metadata and served channel unchanged. Snapshot SHA-256:
`e950ebf0f6edb63d97c0bdde408e3dcde4a3304a67a702d1e665e7d7956af6e6`.

Acceptance scope is **Ubuntu24.04 LTS x86_64 on quangpro only**. No Full CI,
new VM, OS matrix, AlmaLinux/Debian/other Ubuntu acceptance or agent delegation.
Previously owner-authorized VM storage cleanup is already complete; the deleted
cold images are intentionally unavailable, while historical logs, receipts,
screenshots, application backups, signed artifacts and private keys are retained.

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

The terminal asks domain/y-n; the existing HTTPS `/setup` creates the first admin
on a fresh installation. Existing owned failures resume the original signed
release and retain account/secrets/volumes. Native lab already has users, so its
setup is closed. See [operations and secret setup](GITHUB_OWNER_TRANSFER.md) and
[measured Ubuntu installer delivery](../standalone-installer/LAB_ACCEPTANCE_2026-11-10.md).
