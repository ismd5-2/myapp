# Terminal setup and recovery delivery — 2026-11-10

## Frozen signed source and CI

The installer/app release is core **1.72.3**, signed source
`b86cf76334dcf05e128007b7035eeab832ebba88`, from private canonical
`ismd5/myapp`, repository ID `1414460988`. Its immutable app digest is
`sha256:340575df56d4cff0522c51116871f23dc1256ad6462fb549ba6fc670349eda23`.
Subsequent unrelated main changes and this documentation do not replace that
signed installer, rebuild it, or change its tested artifact identity.

- [PR #365](https://github.com/ismd5/myapp/pull/365): neutral installer display,
  y/n confirmation without JSON/long phrases, existing web `/setup` instead of
  terminal credentials, and original-release recovery with data retained.
- [PR #366](https://github.com/ismd5/myapp/pull/366): private draft evidence
  transport, boot-enabled freshly installed Docker/system Nginx, idempotent
  recovery of the original owned Nginx configuration.
- [PR #367](https://github.com/ismd5/myapp/pull/367): Chromium import-dialog
  observer synchronization; original cancellation/data assertions remain.
- [PR #369](https://github.com/ismd5/myapp/pull/369): durable recovered-readiness
  checkpoint before HTTPS, nine-volume preservation and five recovery regression
  cases. Final head is `3e6a25c7b8aa9a307625b3ca03e6bb8d977820e2`.
- [Runtime #42838496310](https://github.com/ismd5/myapp/actions/runs/42838496310):
  **155 Node/385 Python PASS**, native compilation, build, authenticated DB,
  replica set/Redis PubSub, exact-SHA readiness/compatible migrations, real web
  setup/login/persistence, backup and isolated restore.
- Exact-head [Fast/Native #42839649821](https://github.com/ismd5/myapp/actions/runs/42839649821)
  and [quangpro #42839649526](https://github.com/ismd5/myapp/actions/runs/42839649526)
  SUCCESS; merged-source [main CI #42840640088](https://github.com/ismd5/myapp/actions/runs/42840640088)
  and [quangpro #42840990106](https://github.com/ismd5/myapp/actions/runs/42840990106)
  SUCCESS on exact `b86cf763`.
- [Signed manual release #42842399773](https://github.com/ismd5/myapp/actions/runs/42842399773)
  SUCCESS on exact `b86cf763`, with all permit/source/provenance/image gates.
  No Full CI or extra OS matrix was dispatched for this completion.

## Private evidence and independent staging

The signed release used `evidence_transport=private-draft-release` after Actions
Artifact storage was exhausted. Private draft release `440534314` retains asset
`731903335`, 686,796,016 bytes, API digest
`sha256:23eb1428061bbf11dfa2bbddb329b3ef090a9866f23a09adb5d8dcded639b834`.
The digest was checked before extraction. The draft was not published and no
account budget, repository visibility or historical artifact was changed.
Optional workflows with Artifact quota errors are not claimed all-green.

Independent quangpro staging checked clean exact source, both real Sigstore
bundles, publisher Ed25519 signature/pin and the complete 18-blob OCI graph before
staging eight immutable public release files. Approved publisher DER pin:
`d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448`.
Signing keys stay private on quangpro. Public consumers need no GitHub account,
source checkout, application login or private registry credential.

## Owner-selected Ubuntu-only acceptance

The owner's latest instruction superseded the earlier proposed twelve-profile
rerun: **Ubuntu 24.04 LTS, x86_64, clean system Nginx, on quangpro only**.
No new AlmaLinux, Debian, other Ubuntu version or aaPanel test was run after this
scope change. The earlier interrupted Alma attempt was safely stopped and all
its data retained; it is not counted as PASS or investigated further here.
Historical twelve-case results belong to `6c66c04` and remain historical.

The new evidence is explicitly `standalone-ubuntu24-lab-evidence-v1`,
`fullTwelveOsMatrixClaimed=false`, `productionCertified=false`,
`readyToDeploy=false`. It does not change the generic twelve-case verifier's
contract or claim independent human/production certification. It checks all
within-profile requirements and the same 13 hash-bound raw logs (twelve checks
plus the real phase-5 receipt).

| Observation                                                                      | Source                | Result                                              |
| -------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------- |
| Fresh Ubuntu 24.04 candidate; actual HTTPS failures and recovered checkpoint     | b86                   | PASS                                                |
| Fresh Ubuntu 24.04 normal public curl → bash; real Chrome `/setup`               | b86                   | PASS, split browser observation as documented below |
| Retained Ubuntu 24.04 original-release recovery through the new public bootstrap | 6c66 app / b86 client | PASS, one original account/nine volumes retained    |

The fresh candidate uses a client copied from independently verified signed
source and public signed release/image downloads; it is not mislabeled as the
ordinary bootstrap proof. Its real fault sequence is: owned outer proxy returns
503 → installation fails after local readiness → inject the owned pre-readiness
failed checkpoint → second actual CLI still fails HTTPS but durably records
`ready-local`/`health` → restore only the exact owned route → third actual CLI
succeeds. Secrets, all nine volumes and database starts remain identical.

Both fresh cases passed authenticated app login, explicit browser verification,
container recreation with upload/session retention, real backup/isolated restore,
Mongo counts/indexes, every still-valid Redis record/expiry, actual target
corruption rejection, clean target restart and rollback in both directions
between two **different signed images**, C1 and b86. The older signed rollback
baseline is `c1cf44ebbe57a2ce1e62f484c53d4e911927bf1e`. No short-TTL exclusion,
readiness shortcut, migration bypass or placeholder PASS log is allowed.

### Actual browser observations and QA-only repair

Real Chrome renders the existing setup page in vi/en at widths 320, 390 and 1280,
checks overflow, submits the form and verifies setup closes after the first user.
Blank-form screenshots are retained privately; credentials enter Chrome over
stdin, never command arguments or public logs.

The candidate's additional **QA outer proxy** initially omitted WebSocket upgrade
headers; the installed application's Nginx already had them. Only that hash-owned
QA site was corrected. The original browser then really created exactly one
administrator (`POST /api/setup` HTTP 201 and Mongo count verified), but its CDP
response-body observer raced page navigation. A read-only fetch/navigation probe
reproduced the ProtocolError. Original screenshots/server evidence were retained;
a separate real-Chrome postflight checked setup closure/login, then full runtime
acceptance checked authentication. The normal-command observer avoids rereading the navigated response body, but
its original run still ended with a post-submit `AssertionError`; the helper did
not record which assertion failed. This original failure is retained, not called
an uninterrupted browser PASS or diagnosed as another ProtocolError. Its actual
three blank-form screenshots, exactly one Nginx POST 201, one persisted QA user,
and separate real-Chrome `/setup`-closed/login-HTTP200/no-JS-error postflight were
verified before continuing full runtime acceptance. The copied postflight receipt's
CDP-race description is candidate boilerplate; the final signed packet explicitly
clarifies the normal case. No account was deleted/reset or form resubmitted to
hide either harness issue. No application or signed-release bytes changed.

### Signed scoped packet and channel

Core QA toolset SHA-256:
`62bbc878f6265c48f54e5c1b298c0340d9700d02c40a7cb2cba385726775cfe0`.
The independently reviewed candidate packet binds raw logs, actual recovery,
install/runtime receipts, screenshots and QA repair evidence. Its canonical
statement SHA-256 is
`32fb76cc1f851172ad8fa270b7dc94396f5c17a61deba598212bb2655b29fea4`;
Ed25519 signature file SHA-256 is
`d6eb2d80894868e3c5a45c09af8b76c7b8a2bba55e89b2cda9ddb74e688dfa94`.
The integrity signature is verified against the independently approved pin; it
records automated lab observations, not independent human review.

After that review, both served bootstrap/client pairs and `latest.json` were
updated with exact old-hash checks and an atomic rollback path. The old 6c66
channel bytes remain in private backup, and old signed release/image objects
remain available for original-release recovery. Root's real public bootstrap
`--check --json` independently verifies b86; an external anonymous HTTPS check
verifies eight public objects, publisher signature/pin and default channel,
without redirects or credentials. Current bootstrap SHA-256:
`4b6c332d9ae3f69edf76ccf483c69f9a637a224dc5458ad46fa6cd7d72f09c3d`;
client SHA-256:
`23b2346e89cea98be35a779922acdac84ed0c524bdefae2b8f3600a7ea8dfa04`.

## Data preservation and production boundary

Final baseline comparison PASS: native lab retains **two identical user
records, all nine identical volume identities, unchanged ingress bytes**, HTTPS
HTTP 200 on exact original `6c66c04` and compatible migrations. The three
`qit-phase16-db-lab` volumes and database start times are unchanged. Both fresh
QA guests and the legacy Ubuntu clone were shut down cleanly; only their exact
owned host routes were retired. The legacy clone retains all disk/volume bytes.

The final Ubuntu-only delivery packet rechecks **26 raw logs from two fresh
Ubuntu 24.04 instances**, the separate original-release recovery receipt and
protected-data comparison, and verifies its Ed25519 integrity signature. It does
not count those instances as two OS profiles or twelve passing matrix cases.
Canonical final statement SHA-256:
`caa57781c7f2436bfcc81046dcd5b92344ae2da3761fabbe91d0088f2bcab9c3`;
signature-file SHA-256:
`6ad4e92e06c4b93af8b8089ae624159750bf5ca01248e804b5f7b1713bd29671`.
Private root evidence remains under
`/var/lib/quangit-setup-recovery-qa/ubuntu24-173/ubuntu24-delivery-b86cf76334dcf05e128007b7035eeab832ebba88`.
This packet preserves the initial browser-observer failures and clarifies their
split observations instead of claiming the original scripts ran uninterrupted.

The existing native `https://lab.quangit.pro` app remains on original `6c66c04`;
download-channel activation is not an app upgrade. The scoped test guests do not
receive the host Docker socket or production credentials. Historical disks,
volumes, secrets, backup data and signing keys are preserved. Lossless archival
of known stopped historical QA disks checks full decoded size/SHA and retained
read-only backing-image SHA. A newly created disposable fresh-test disk is
removed only after full acceptance, private backups/evidence and clean shutdown;
this disposal is not applied to native or historical data.

The b86 ordinary production attempt
[42840995568](https://github.com/ismd5/myapp/actions/runs/42840995568) stopped at
the existing Fleet gate: `Fleet deploy gate remains blocked; source was not changed.`
It was not bypassed. This describes that exact release attempt, not subsequent
unrelated main pipelines. quangit2/test.quangit.pro remains under owner maintenance.
No manual VPS1/2, production, Fleet or Load Balance operation was performed.

## Try the public installer

Run on the new Ubuntu 24.04 server as root, with your own app domain pointing to
that server:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

Enter the app domain, answer y/n, then open the printed HTTPS `/setup` URL to
create the first account. For a recognized failed installation, use its original
domain and answer y to resume the original authenticated app, preserving data.
The existing lab app already has accounts, so its `/setup` is intentionally
closed. [Curl/wget and checks](ONLINE_INSTALL.md), [recovery](RECOVERY.md),
[owner's GitHub configuration](GITHUB_PRIVATE_RELEASE.md).

## Subsequent owner-authorized VM cleanup — 2026-11-10

After acceptance, the owner explicitly requested deletion of the VM backups.
The reviewed cleanup removed 25 cold QCOW archives, six OS base images and 39
seed images, reclaiming 80.63 GiB (free space rose from 11.52 to 92.16 GiB).
No VM was running; exact file identities were checked before each removal.
The prior byte-exact VM archival observations describe their state at acceptance;
those whole-VM backups are now intentionally unavailable for restoration.

Before/after checks preserve native user records, all nine native volume
identities, native ingress, Phase16 volumes/database starts, host private keys,
the signed release and the public channel. Logs, receipts, signatures,
screenshots and application backup evidence remain. The cleanup receipt and
per-file journal are retained privately under
`/var/lib/quangit-setup-recovery-qa/vm-cleanup-2026-11-10/`.
This housekeeping does not revoke historical execution evidence, create another
OS test, rerun acceptance or rebuild signed b86.
