# Lab DR operator runbook — candidate, not activation authorization

The original CI_LAB_DISASTER_RECOVERY.md remains the mandatory acceptance
contract. This runbook covers candidate tools only. The real offsite location,
owner-controlled independent signing/decryption keys, selected data, retention
budget and independent replacement host are not yet approved or configured.
Do not run apply commands on production or on the old lab without that review.
No automatic readiness writes, merge, deployment, runner registration or
destructive retention are included in these tools.

## 1. Protect source and inventory before making changes

On the existing lab, run the read-only inventory and retain detailed output
only locally. The cached remote-tracking refs are not live GitHub proof.
Review dirty, unknown, and no-HEAD trees with the owner, verify approved commits
against GitHub, then push only reviewed changes to a private branch. Do not
archive all of /srv, /home, Docker volumes, runner credentials or VM overlays.

    python3 scripts/ci-lab-inventory.py
    python3 scripts/ci-lab-dr.py preflight --network

Preflight is not role readiness. Use a clean compatible replacement host,
Ubuntu 24.04 x86_64, KVM API, time sync, outbound DNS/TLS, capacity and one
managed guest at a time. Existing resources must be reviewed. Do not stop
existing services to gain capacity.

## 2. Verify a fresh source tree and pinned inputs

Obtain the canonical private repository identity (ID 1414460988), approved
commit SHA, Git tree SHA and registry blob SHA independently from GitHub.
Clone through an approved read-only credential on the clean host. Do not
reuse runner registration, lifecycle admin or production deployment credentials.
The local source verifier requires an exact clean checkout, including no
ignored or untracked files; run it before installing dependencies.

    node scripts/ci-lab-bootstrap.cjs verify-source /private/source-check.json
    node scripts/ci-lab-bootstrap.cjs verify-inputs /private/input-check.json
    node scripts/ci-lab-policy.cjs role-plan /private/role-plan.json

Source input: checkout path; expected object containing repositoryId,
repository (current canonical owner/myapp), sha, tree, registryBlob.
Input check: artifactDir, expectedSha, lock (schema:1, repositoryId, sourceSha,
inputs array with id/version/sha256/source). See ops/ci-lab-inputs-observed.json
for partial observed public pins, not an approved lock. Fill missing Ubuntu,
browser and Docker inputs, verify current upstream provenance/signatures and
obtain patched base. The verifier reads actual artifact bytes and compares
SHA-256; OCI pins are only references, not proof of a local image.

### Materialize the pinned portable toolchain (offline)

After independent upstream verification, prepare a private 0700 archive
directory containing runner.tar.gz, node.tar.xz and gh.tar.gz. Use a reviewed
lock JSON with repositoryId, sourceSha and exact id/version/sha256/source
records, as described above. Create a separate empty private 0700 prefix
owned by the intended guest toolchain user. Do not extract or run a runner
as root on a live host. The tool performs no network access, apt operations,
runner registration, service start or readiness updates.

    python3 scripts/ci-lab-toolchain.py --lock /private/toolchain-lock.json --source-sha EXPECTED_SHA --archives /private/tool-archives --prefix /private/toolchain-prefix

Only after reviewing the plan, repeat with --apply. The tool builds a
content-addressed directory and verifies per-entry digests/modes/links on
repeat. Changed existing trees are rejected without overwrite. A receipt
is local evidence, not a signature. Use a dedicated owner-controlled prefix,
allow at least 4 GiB free initially, and do not share it with other writers.
After interruption, inspect any .materialize-lock or .stage-* before taking
manual corrective action. No automatic cache deletion is provided.
The actual same-host rehearsal recreated the three tools from verified
local archives; fresh-host dependency download, system packages, complete
guest boot and real runner job acceptance remain required.

    node scripts/ci-lab-bootstrap.cjs fixture-recipe /private/fixture-plan.json

Fixture input: lock, expectedSha, role, project (qit-ldr-<unique-id>),
ports with distinct mongo/redis values >=1024. Generated Compose JSON is for
Full CI or shared role inside the isolated environment only, with ephemeral
tmpfs data and loopback ports. Do not run it on production or expose ports.
Admission/UI cannot use a Docker socket. Fresh host package application,
portable guest image build, egress policy, and shared/builder/Admission/UI/Full
CI role provisioning remain to be independently implemented/validated. Use
the existing isolated runner lifecycle runbook; never copy its old identity,
private SSH key, .runner, .credentials, known_hosts or writable overlays.

### Same-host offline Admission rehearsal (not independent recovery)

Use the dated Ubuntu release and digest in ops/ci-lab-inputs-observed.json.
Fetch the versioned image, SHA256SUMS and SHA256SUMS.gpg from the official
release directory into a private 0700 directory. Verify signature against
the trusted Ubuntu cloudimage keyring; do not substitute an unsigned image.
The signed checksum manifest must list the image and exactly one matching
`amd64.release.PREVIOUS.CURRENT.image_changelog.json` entry. Use its
CURRENT build date for `--release`.
Review a patched image and full lock for actual connected roles. Prepare
three verified public tool archives and a reviewed lock. Create a new empty
0700 directory directly under /tmp, with at least 20 GiB free and 4 GiB
available RAM. Both LDR probes acquire the existing Admission lifecycle
lock before preparing a guest and hold it through teardown. A fresh host
needs the reviewed compatible lock and VM directories. Provision these
only during reviewed host bootstrap. Preserve the live lock and journal.

    python3 scripts/ci-lab-guest-probe.py --image-dir /tmp/ldr-image --release RELEASE_DATE --digest IMAGE_SHA256 --archives /private/tool-archives --lock /private/toolchain-lock.json --source-sha EXPECTED_SHA --work /tmp/ldr-probe

Without --apply the image, role inputs and capacity are checked. After capacity/scope review,
repeat with --apply in a fresh empty workspace. This root-host command starts
QEMU after dropping to a checked unused numeric UID with KVM group, sandbox,
no NIC, no monitor, no host filesystem mount; no host user creation or
runner registration. It installs and checks the toolchain as non-root inside
the guest. QEMU has a bounded execution timeout. The local 227.44-second
success includes offline networkd and snapd delays; do not confuse it with
RTO, an exact GitHub job or connected guest readiness. The writable overlay
and temporary base copy are disposable; the final helper restores private
ownership and preserves serial/seed/ISO evidence. If interrupted, inspect
and reconcile only this workspace/process. Do not change old runner services.

Chrome and five Docker package observations are now documented, but not a
complete package closure or UI/Full CI acceptance. Do not start Full CI on
quangpro if the required host reserve is unavailable.

### Offline UI and native fixture candidate

Prepare a private UI bundle containing chrome.zip, debs/ with the exact
reviewed package set, and manifest.json with schema, repositoryId,
browserVersion, browserSha256 and packages (file/package/version/arch/
sha256/bytes). See ops/ci-lab-browser-packages-observed.json for observed
pins, not a complete independently approved package lock.

    python3 scripts/ci-lab-ui-inputs.py verify --bundle /private/ui --manifest /private/ui/manifest.json

The standalone browser inputs can be checked in a guest plan. For apply,
use the assembled dependency bundle, its pinned receipt and the separate
patch review described below. First plan without --apply.
UI needs 3072 MiB guest plus 2048 MiB available host reserve, 30 GiB
free disk and a free managed guest slot. Do not reduce these guards
or stop existing services to obtain capacity. Actual browser smoke must
run non-root without disabling sandbox. Missing package closure, version
mismatch or browser failure blocks success.

For native fixtures, prepare a separately reviewed bundle with bin/
containing mongod, mongosh, redis-server and redis-cli, owner-only
executable regular files; manifest.json includes schema:1, repositoryId,
sourceSha, binaries array (name, version, sha256 of actual executable,
source). Verify upstream packages/signatures, version compatibility and
runtime dependencies independently; OCI digests alone are not native
binary pins. Add --fixture-bundle /private/fixture --fixture-manifest
/private/fixture/manifest.json to the UI command. The fixture probe is
restricted to non-root offline UI VM and verifies child listener ownership
before synthetic CRUD, stops its own children, and leaves only disposable
guest data. Browser success alone never certifies fixture success.
No real UI/fixture guest run has been accepted yet.

## 3. Approved archive and R2 transport

Create a dedicated private bucket named quangit-ci-lab-dr only after owner
approval; no production backup credential or prefix reuse. Scope separate
upload and read-only restore identities to that destination. Real provider
permissions, endpoint and conditional writes must be tested. Keep the age
recovery identity off the old lab and R2; the backup host uses only its public
recipient. Keep a separate independent Ed25519 signing key outside the lab.
Never paste keys into chat, store them in Git or use secrets in arguments.

### Set up the Cloudflare destination for VPS3

The Cloudflare account that already hosts production R2 can also host the
lab bucket. In **R2 Object Storage** choose **Create bucket**. Use
`quangit-ci-lab-dr`, Standard storage and the default jurisdiction, which
matches the endpoint used by the transport. Keep public access disabled
and leave the production bucket and its configuration untouched.
[Cloudflare bucket setup](https://developers.cloudflare.com/r2/buckets/create-buckets/)

From **R2 Object Storage → Account Details → API Tokens → Manage**, choose
**Create Account API token**. Select **Object Read & Write** for upload and
limit it to the lab bucket. Create a second token with **Object Read only**
and the same bucket scope. Save each token's S3 **Access Key ID** and
**Secret Access Key** when Cloudflare shows them. Record the account ID
from the R2 S3 endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
[Cloudflare R2 tokens](https://developers.cloudflare.com/r2/api/tokens/)

For the approved synthetic readback, prepare `/root/quangit-ci-lab-dr-r2`
on VPS3 with mode `0700` and create `upload.json` and `restore.json` there
using a private editor with `umask 077`. Each file must have mode `0600`,
be owned by the account that runs the CLI and have no symlink in its path.
Use this template with the upload values and use `"purpose": "restore"`
with the distinct read-only values in the second file. Set `approved` to
`true` only after approving the lab destination, cost and synthetic data.

```json
{
  "schema": 1,
  "accountId": "<32-character Cloudflare account ID>",
  "bucket": "quangit-ci-lab-dr",
  "purpose": "upload",
  "approved": true,
  "accessKeyId": "<S3 access key ID>",
  "secretAccessKey": "<S3 secret access key>"
}
```

Confirm approval and share only the VPS3 paths when ready. The first live
stage writes a small encrypted synthetic fixture and checks its SHA-256
after reading it with the read-only credential. Independent recovery and
the complete marker still require the separate host and key custody below.

### Pack, stage and recover

Use a fresh owner-only directory (0700), with only explicitly approved
UTF-8 synthetic/redacted files and an allowlist mapping path to role
(synthetic-fixture, redacted-config, approved-evidence). Limits: 16 MiB per
file, 64 MiB payload, 500 entries. Secret-pattern checks are defense in depth,
not a guarantee; owner review and approved data export are mandatory.
No raw database dump, production data, binary or blind volume archive.

    python3 scripts/ci-lab-archive.py pack --source /private/stage \
      --destination /private/archive --allowlist /private/allowlist.json \
      --source-sha EXPECTED_SHA --backup-id APPROVED_ID --recipient PUBLIC_AGE_RECIPIENT

Archive directory must be empty before pack. A failed operation may leave a
partial private directory; never consume or automatically delete it. Retry
in a fresh directory only before upload; once a backup ID may have reached
R2, reconcile the exact original ciphertext, never replace its bytes.

Prepare owner-only 0600 JSON files for operator use (not in Git):
- id.json: backupId, sourceSha, sha256 (independently expected ciphertext hash).
- upload.json and restore.json: schema:1, accountId, bucket, purpose
  (upload or restore), approved:true, accessKeyId, secretAccessKey. Separate
  identities and the same approved account/bucket are required.
- observer-public.txt: pinned Ed25519 SPKI DER public key encoded as base64.

Only after destination, data, permissions and budget approval:

    node scripts/ci-lab-r2-cli.cjs stage /private/id.json /private/upload.json \
      /private/restore.json /private/archive --apply

Transport uses conditional create-only writes, separate reader verification,
bounded download and SHA-256. This yields uploaded-readback-only, not a
complete backup. Provider conditional semantics:
https://developers.cloudflare.com/r2/api/s3/conditional-operations/
The owner-approved synthetic test verified create-only upload and readback
on Cloudflare R2. Use separate approval for persistent assets or schedules.
[Provider evidence](CI_LAB_DR_IMPLEMENTATION.md#cloudflare-r2-synthetic-upload-and-readback--2026-11-27-utc)

On an independent host using only read credentials, empty private destination
and independently accessible decryption identity:

    node scripts/ci-lab-r2-cli.cjs fetch-staged /private/id.json /private/restore.json /private/download --apply
    python3 scripts/ci-lab-archive.py restore --source /private/download \
      --destination /private/restored --allowlist /private/allowlist.json \
      --source-sha EXPECTED_SHA --backup-id APPROVED_ID --identity-file /private/recovery-identity

Check per-file hashes, exact manifest, source tree and functional fixture
consistency; record times, independent host evidence and operator approval.
Restore remains staging-only: no automatic publish into a running service.
For complete marker, the independent verifier prepares a signed envelope
(schema:1, payload:base64 of exact JSON bytes, signature:base64 Ed25519
signature of those bytes). Proof payload fields: schema:1,
type:lab-dr-restore-verification, repositoryId:1414460988, bucket,
backupId, sourceSha, cipherSha256, bytes, createdUtc, uploadVerifiedUtc,
restoreVerifiedUtc (UTC ISO with millisecond precision), manifestVerified,
fixtureVerified, fromOffsite, independentHost (all true only after actual proof).
The independent signer must inspect evidence; this repository does not
automatically sign or certify operator-entered claims.

    node scripts/ci-lab-r2-cli.cjs publish-complete /private/id.json /private/upload.json \
      /private/restore.json /private/signed-proof.json /private/observer-public.txt --apply

The marker is created only after proof verification and ciphertext readback.
It is an attestation, not LDR-09 or CI activation. For historical restore
use fetch-complete with id, restore config, empty destination, pinned public key
and --apply, then repeat archive decryption/fixture checks.

## 4. Scheduling, retry and catalog

The scheduler supports daily UTC IDs and owner-selected prechange IDs.
A private config includes schema:1, repositoryId:1414460988, expected
(source-check expected object), checkout, stageDir, allowlistFile, workRoot,
uploadConfig, restoreConfig (absolute private paths), public age recipient,
maxLocalBytes (explicit approved budget) and enabled:false initially.
Work root must be private, dedicated and disjoint from source and input.
Use a reviewed exact source checkout before dependency installation.

    node scripts/ci-lab-scheduled.cjs daily /private/schedule.json
    node scripts/ci-lab-scheduled.cjs prechange /private/schedule.json CHANGE-ID

Without --apply these are plans only. After separate approval set enabled:true
and use --apply. The candidate persists state.json and locks duplicate
executions, reuses existing ciphertext on retry, fails closed on changed SHA,
partial archive, stale lock or budget violation. A crash can leave a lock or
state.next; reconcile owned state manually before retry. It never deletes old
backups or creates a complete marker. No scheduler/timer installed or enabled.
After live acceptance configure an operator-reviewed daily timer (UTC, one
job at a time) and keep pre-change backup as a required external control.
The cache/rebuild budget and immutable toolchain mirror still require review.

    node scripts/ci-lab-policy.cjs catalog-plan /private/catalog.json

Catalog input points can be derived from signed marker readback. Keep the
independent observer's signed report and backup catalog off the lab. Policy
proposes 7 daily, 4 weekly, 3 monthly and protects latest recorded good point.
Never delete automatically. Owner approval and separate retention authority
are required. Unverified, stale or malformed records are not usable proof.

## 5. Task Center / System Health

Candidate adapter lab-dr-observer is default off. Mount a local, read-only
signed report on the independent control plane, not a mount that disappears
with the old lab. Set LDR_OBSERVER_ENABLED=true, LDR_OBSERVER_REPORT_FILE
(absolute local file), and LDR_OBSERVER_PUBLIC_KEY (pinned base64 SPKI DER)
only after review and application integration acceptance. The report envelope
uses the same signature format as above, with payload fields schema:1,
repositoryId:1414460988, generatedAt (UTC ISO milliseconds), labStatus
(online/offline/unknown), points, tasks. See services/labDisasterRecovery.js
for strict task/result enum. Limit 100 records per group, heartbeat <=15 min.
Report unavailable/stale is unknown, offline is warning. No arbitrary
commands, retry, cancel, resume or credential fields through Admin UI.
A candidate one-shot independent publisher is now available:

    node scripts/ci-lab-observer-publish.cjs /private/input.json /private/observer-key.pem /private/restore-public.txt /private/restore.json /private/report-output --apply

Inputs must be private, output directory 0700 and separate from keys.
Input schema:1, repositoryId:1414460988, observedAt (ISO UTC milliseconds),
labStatus, backups (up to 10 independently expected backupId/sourceSha/sha256
identities), tasks (only unverified results, no caller-supplied success).
Use "-" instead of restore config only for an empty backup list.
Observer Ed25519 signing private key is distinct from restore proof key.
The publisher reads complete markers and ciphertext through the read-only
client, validates signature and integrity, signs a report, atomically
replaces report.json, refuses replay, and never signs restore proof or
changes readiness. Old observations become unknown after five minutes;
readback failure leaves previous report to expire. Keep the signing key
on an independent control plane; use approved read-only distribution to
the consumer. Key rotation requires a reviewed handoff, not overwrite of
an existing report with an unrelated key. Do not schedule or enable yet.
Actual independent heartbeat collection, transport, scheduling and live
DB/browser/R2 acceptance are pending.
The signed report is operator attestation only, not automatic LDR sign-off.

## 6. Final independent drill and acceptance

When a separate KVM host is unavailable, VPS3 can exercise archive
recovery with synthetic data in a clean disposable guest. Use an
offline VM, a separate writable overlay and read-only transfer media.
Keep the original fixture out of the guest. Verify the restored files
against digests recorded before packing. A wrong identity must leave
the restore destination empty. Temporary test identities and media
belong only to the rehearsal and are removed afterwards.

Record this as a same-host rehearsal. An offsite readback alone is a
transport check. The complete marker and LDR-08/09 acceptance require
the separate host and actual offsite restore evidence specified below.

Record a verified before-change recovery point and measure RPO from approved
last source/config change to offsite verified backup. Start a stopwatch for
actual recovery on a clean independent machine with no original disk, services,
SSH access or local credentials. Verify private GitHub source/tree/registry,
all approved fixtures, all required runner roles using fresh identities,
real non-main job evidence for each role, remote deregistration and disk
teardown. Verify unavailable-lab hosted fallback where permitted; mandatory
shared lab release evidence still blocks production. Test interrupted upload,
corrupt archive, wrong key, expired credential, duplicate job, insufficient
KVM/RAM and stale evidence. Measure actual elapsed bootstrap/admission and
all-role recovery against <=2h/<=4h targets. No estimated or synthetic time
counts as real RTO. RPO <=24h config and RPO 0 pushed source are targets.

Only after actual offsite restore, independent host proof and all mandatory
evidence, obtain explicit owner sign-off and role-by-role activation approval.
The LDR readiness flag remains off during this candidate. Do not merge, deploy,
relax gates or retire compatibility workflows on the strength of this runbook.

## Follow-up: signed native pins, Full CI daemon probe and heartbeat

Use ops/ci-lab-native-binaries-observed.json for the observed MongoDB
8.0.38/mongosh 2.14.3/Redis 8.12.0 package and executable hashes.
Re-fetch vendor key and signed repository metadata, verify pinned
fingerprint, signature, index hash and size, then package identity,
hash and size before extracting the regular executable bytes without
maintainer scripts. Review Redis key trust independently and complete
runtime dependencies. Rebind reviewed manifests to the exact intended
source SHA; observations are not approval to install. No host DB use.

For a Full CI offline plan, the standalone Docker inputs can be checked
with --role full-ci, --docker-bundle and --docker-manifest. An apply
requires the assembled dependency bundle and current patch review below.
Manifest schema:1, repositoryId:1414460988, sourceSha, packages array
with file/package/version/arch/sha256/bytes/source/depends. The five
observed Docker packages and their fresh signed-index verification
are recorded in ops/ci-lab-docker-packages-signed-observed.json.
Complete the offline dependency closure and version/security review.
Plan verifies input bytes and capacity separately; do not use --apply
if capacityPass is false. Full CI needs 4 vCPU, 6144 MiB guest plus
2048 MiB reserve and 50 GiB free. Quangpro cannot fit this profile.
UI requires 3072+2048 MiB. Neither profile was booted in this increment.
The guest-only Docker smoke validates its dedicated Unix daemon and
Compose version, not an actual container or CI job. The boot-created
disposable marker is mandatory; never create this marker on a host.
Do not run the helper on a persistent or connected guest. Actual
install, teardown, OCI fixture and connected CI acceptance are pending.

Heartbeat collector (one-shot, not yet deployed):
- Lab has its own Ed25519 heartbeat key, distinct from observer and
  restore-proof keys. Private key stays on the lab, not in a backup.
- Prepare owner-only output/inbox directories; deliver heartbeat.json
  atomically to an independently operated inbox over an approved
  authenticated transport. Transport and timer are not provided here.
- Collector config schema:1, repositoryId:1414460988, labId,
  heartbeatPublicKey, observerPublicKey, restorePublicKey (base64 DER
  SPKI), backups (approved expected backup identity array).
- Commands, on the correct respective machines only:

    node scripts/ci-lab-heartbeat.cjs emit LAB-ID /private/lab-key.pem /private/heartbeat-out --apply
    node scripts/ci-lab-heartbeat.cjs collect /private/collector.json /private/inbox/heartbeat.json /private/collector-out --apply

The collector writes input.json for ci-lab-observer-publish.cjs.
Its previous observedAt is a local replay watermark; preserve this
state on the independent control plane. A missing, stale, invalid
or older heartbeat is unknown, never proof of shutdown; a fresh
signature proves recent signer activity, not runner readiness.
Do not auto-enable any gate. Real independent deployment and key
custody remain owner-reviewed operations.

## Follow-up: upstream fetch, dependency closure and independent schedule

Prepare owner-only keyring and output directories. Review the actual upstream
signer fingerprints via trusted vendor channels; do not trust a key solely
because it accompanies an archive. Convert the observed pin evidence into
a reviewed lock containing only schema, repositoryId, sourceSha and
repositories (each id, fingerprint, pins of package/version/sha256).
Place <id>.gpg in the private key directory. Supported repository IDs:
mongo, redis, docker, ubuntu-updates-main, ubuntu-updates-universe,
ubuntu-security-main, ubuntu-security-universe. No mutable latest or
automatic version selection; reapprove changed pins.

    python3 scripts/ci-lab-upstream.py --lock /private/upstream-lock.json --source-sha EXPECTED_SHA --keys /private/keyrings --out /private/empty-output

Repeat with --apply only after review. The verified/ output contains
repository metadata, downloaded packages and receipt. A stale/missing
pin or signature mismatch blocks publication; no apt install/update.
See ops/ci-lab-upstream-pins-observed.json for ten actual package checks.

Dependency closure requires an authorized export of /var/lib/dpkg/status
from the exact pristine signed image guest, with independently established
snapshot provenance. The signed image package manifest is not that export.
Do not use host dpkg status as a substitute. Prepare an owner-only directory
with exact reviewed .debs and a lock containing schema:1, repositoryId,
sourceSha, baseImageSha256, statusSha256, packages (file/package/version/
arch/sha256/bytes). Run:

    python3 scripts/ci-lab-closure.py --lock /private/closure.json --source-sha EXPECTED_SHA --bundle /private/debs --status /private/base-status --workspace /private/empty-work

A solver pass on supplied snapshot is not proof of guest boot, runtime,
or image provenance. Obtain remaining dependency packages, validate
exact-head inputs and run actual guest provisioning before acceptance.

Heartbeat transport uses private network mTLS with separate TLS client/
server keys and CA; do not reuse heartbeat/observer/restore signing keys.
Receiver config contains schema:1, repositoryId:1414460988, bind (private
IPv4 or loopback), port, clientFingerprint (uppercase SHA256 hex without
colons), collector (previous heartbeat config). Sender config contains
schema:1, repositoryId:1414460988, host, port. Each TLS directory holds
owner-only key.pem, cert.pem, ca.pem. Review certificate identity and
firewall before deployment; use a dedicated CA, authenticated private
route, and controlled certificate rotation. Test commands:

    node scripts/ci-lab-heartbeat-transport.cjs receive /private/receiver.json /private/server-tls /private/inbox --apply
    node scripts/ci-lab-heartbeat-transport.cjs send /private/sender.json /private/client-tls /private/heartbeat.json --apply

Do not start receiver on production or current lab as a persistent service
without separate owner approval. Loopback mTLS was exercised with temporary
certificates only.

Independent one-shot cycle config common fields: schema:1, repositoryId,
enabled:false, role ("lab" or "observer"), stateDir.
Lab fields: labId, heartbeatKey, heartbeatDir, transportConfig, tlsDir.
Observer fields: collectorConfig, inboxFile, collectorDir, observerKey,
restorePublicKeyFile, restoreConfig ("-" only for empty backup catalog),
reportDir. Paths are absolute and output/state directories disjoint.
Run the plan first:

    node scripts/ci-lab-observer-cycle.cjs /private/cycle.json

Only after owner review, set enabled:true and use --apply on the intended
machine. Receiver and collector should run under the same dedicated
non-root identity on the independent control plane, with lab emitter
on the separate lab host. Use reference units in ops/ldr-systemd after
review of dedicated service user, code/config paths, private state,
enable markers and network policy. Timers default to a 60-second delay
after the previous cycle; no overlapping cycle lock. No unit was installed
or activated. The observer unit timeout is 180 seconds. The catalog readback now has a
45-second aggregate deadline. A stalled read keeps the previous signed
report to age normally. Measure real readback volume and cadence before
enabling any unit.
Use independently approved read-only distribution of signed report.json
to the consumer; do not move observer or restore private keys to lab.
Missing heartbeat is Unknown, not a confirmed physical shutdown.
All reports retain readinessAuthorized:false. Real cross-host, certificate
lifecycle, backup restore, full CI and independent disaster drill remain
pending; do not open gates.

Task Center projects the lab observations through its existing durable
journal. The consumer needs a reviewed journal path outside the database
restore scope and a separate journal HMAC key. A missing journal can leave
System Health able to read the report while Task Center reconciliation is
degraded. Check the adapter's latest attempt and prior successful timestamp
before treating its persisted tasks as current.

## Follow-up: clean-image status and minimal dependency candidates

On the isolated lab only, with the existing Admission lifecycle lock and
no active VM or pending journal, create a private empty directory under
/tmp and plan the export:

    python3 scripts/ci-lab-base-status.py --image-dir /private/signed-image --release 20261017 --digest EXPECTED_IMAGE_SHA256 --work /tmp/private-empty

Apply only when the original Admission capacity gate passes (2 GiB guest
plus 2 GiB reserve). The tool exports base-status and receipt.json from
a disposable offline guest; do not substitute host package state.
Same-host snapshot evidence is not independent disaster recovery proof.

For exact runner, Node, gh and optional browser input pins, use the
schema:1 repositoryId/sourceSha/inputs lock (id/version/sha256/source):

    python3 scripts/ci-lab-archive-fetch.py --lock /private/toolchain-lock.json --source-sha EXPECTED_SHA --out /private/empty-archives

Review then add --apply. Output verified/ holds actual pinned bytes and
receipt.json; no vendor-signature claim beyond existing pins.

See ops/ci-lab-closure-candidates-observed.json for minimal candidates:
26 UI, 30 UI with native vendor package dependencies, 31 Full CI.
The 35 unique package rows and role membership can be used to construct
a reviewed closure manifest with schema/repositoryId/sourceSha,
baseImageSha256/statusSha256, and exact six-field package rows
(file/package/version/arch/sha256/bytes). Verify the intended image and
status snapshot and all package bytes. The original 70-deb browser
bundle may conflict with the image systemd family; do not blindly
upgrade individual system packages or downgrade them. Candidate
selection retains base versions and is not a patch-compliance decision.
Reconcile security updates before approving a new lock.

Upstream fetch now also supports ubuntu-base-main and ubuntu-base-universe
from the fixed Noble release pocket. Historical signed release metadata
is accepted only for that pocket and is not evidence of current
security patches. Freshness/Valid-Until enforcement remains on mutable
repositories. Build exact pin locks and reviewed keyrings as above;
the actual 26 Ubuntu packages were re-fetched. Runtime, OCI, UI,
connected CI, independent observer and R2 acceptance are still pending.
Do not activate gates. See the continuation below for the shared lifecycle
lock, reviewed bundle interface and prerequisites for any further guest run.

## Minimal role bundle and security review

Use the local receipts generated by `ci-lab-upstream.py` after signed APT
index verification and by `ci-lab-archive-fetch.py` after byte verification.
The bundle review is operator-pinned JSON with `schema:1`, `repositoryId`,
`sourceSha`, `role` (`ui` or `full-ci`), `baseImageSha256`,
`statusSha256`, `observedSha256`, `archiveReceiptSha256`,
`upstreamReceiptSha256` in the same order as the input roots, and
`nativeSha256`. Set `nativeSha256` to null for the ordinary UI or Full
profile. For the UI native comparison, pin the native observation file
digest and supply the file with `--native`. Review all observed pins,
the source SHA, the originating receipts and trust anchors before
providing the review digest from independent custody.

    python3 -B scripts/ci-lab-dependency-bundle.py --review /private/bundle-review.json \
      --review-sha256 REVIEW_SHA256 --source-sha EXACT_HEAD \
      --observed ops/ci-lab-closure-candidates-observed.json \
      --archives /private/verified-tool-archives --upstream /private/verified-ubuntu \
      --status /private/base-status --output /private/empty-bundle-output

Pass additional `--upstream /private/verified-vendor` for profiles that
need it. Plan only reads inputs. Add `--apply` for reviewed local
assembly with APT simulation and no package installation. The assembler
validates copied bytes, requires a transaction limited to the exact new
packages, writes strict role-specific manifests and publishes `verified/`
only after all checks. On retry provide `--existing-receipt-sha256` using
the independently retained first output digest. After interruption,
inspect the dedicated destination before attempting a new empty stage.

For guest planning add `--dependency-bundle /private/bundle-output/verified`
and `--bundle-receipt-sha256 RECEIPT_SHA256`. Use the bundle's
`toolchain.json` for `--lock`. Supply the original verified tool archives
with `--archives`. Legacy bundle paths are supported for plan inspection.
UI and Full CI apply require the assembled bundle plus `--patch-review`,
`--patch-review-sha256`, `--base-status` and `--security-inrelease`.

The patch review pins the exact `schema`, `repositoryId`, `sourceSha`,
`role`, `imageRelease`, `baseImageSha256`, `statusSha256` and
`bundleReceiptSha256`. It also carries `decision` set to
`approved-for-offline-rehearsal`, `reviewedAt`, `expiresAt`,
`securityPublishedAt` in UTC seconds, `securityReleaseSha256`,
`signerFingerprint`, reviewed Ubuntu Security Notice URLs in `advisories`
and `minimumVersions` by package. Compare the proposed and prior verified
base/role manifests with the current signed Noble security index and record
each changed version, relevant advisory, reason and required smoke test.
Review the complete glibc and systemd family before issuing the pin. The
validator requires a signed Noble security InRelease and exact date, a base
released within 90 days, metadata no older than 14 days, a review window at
most 14 days, version floors and coherent versions of the checked families.
For standalone `ci-lab-patch-review.py`, provide the same private signed
image directory with `--image-dir`. It verifies the image digest and the
release date against the signed manifest before checking the bundle.
Review dates or version floors alone cannot establish patch compliance.
The October 17, 2026 image meets the base-image age limit as of November 28.
For UI and Full rehearsal, verify the signed image, export its actual package
status, assemble the exact bundle and obtain an owner-pinned review of the
package floors against current Noble security metadata.

Review vendor package/archives and keys separately, particularly Redis.
For OCI fixtures require the intended platform-specific Linux amd64 manifest
digest, exact config and layer descriptors including size and SHA-256,
verified local content and permitted redistribution. The guest accepts
only a reviewed offline artifact under its own Docker socket and data
root once the role is authorized. Host RepoDigests observations alone
leave portable OCI verification open. No host pull or guest fixture
runtime is part of the dependency-bundle command.

    node scripts/ci-lab-bootstrap.cjs verify-oci /private/image-check.json

The input contains `layout`, `lock`, `expectedSha` and `image` (`mongo` or
`redis`). Each private OCI layout holds one Linux amd64 platform manifest
matching the source-bound image digest. The verifier reads the exact local
config and layer bytes, checks descriptor sizes and rejects extraneous
blobs, linked inputs and external descriptors. It performs no extraction,
daemon import, startup or verification of the unpacked root filesystem.

For rollback, revalidate a previously approved exact input set against
current metadata, floors and expiry before selecting it. If it fails the
review, leave the role disabled and keep the existing hosted fallback
and release checks. Use isolated smoke for new image/closure changes,
then collect real browser, native fixture and guest-only Docker proof as
applicable. Each role still needs independent LDR and exact-head job evidence.

## Cache and independent observer operations

Rebuild from the canonical private Git reference and verified upstream
inputs. Treat any mirror as optional. Index cache entries by repository ID,
role, image SHA-256, source tree/lock digest, toolchain/platform and content
digest. Establish owner, redistribution policy and byte/egress budget
before publishing a mirror. Revalidate bytes and provenance on cache read.
Keep only approved class C data in the recovery archive and keep class E
outside both the archive and cache. Eviction and last-good retention remain
owner-reviewed. A cache miss follows the verified upstream acquisition path.

On TLS rotation, provision distinct new TLS keys and a reviewed private
endpoint. Validate the new certificate chain and exact client pin using
temporary credentials first. Coordinate sender and receiver pin changes
as one reviewed rotation. Keep heartbeat, observer and restore signing
keys separate from TLS keys. Treat delivery failures as unknown after
expiry. Distribute only the signed report via the approved read-only
consumer path. Preserve private observer state and inspect interrupted
lock/inbox files on that control plane before retrying. Never synthesize a
fresh healthy report after a failed R2 readback.

### Observer lock recovery

The Linux observer components use `/usr/bin/flock` from util-linux.
Confirm it is present in the reviewed host image. These processes keep
an empty mode-0600 `*.flock` file in each private state directory. Leave
that file in place during normal operation. The kernel releases the
lock when its holder exits, including after SIGKILL. A busy lock means
another process holds it. Check the process and use the next scheduled
attempt once it exits.

The previous versions use `.cycle-lock`, `.transport-lock`,
`.heartbeat-lock` and `.observer-lock` as sentinels. Upgrade the
observer components together in a reviewed maintenance window after
checking that all previous writers have exited. The new code denies
access while any relevant old sentinel is present. Preserve that
sentinel for operator review of the interrupted operation before moving
it out of the state directory. Preserve and verify the existing signed
inbox and report and the collector watermark. Temporary files left by
an ungraceful exit are outside the publication filenames and should be
reviewed separately. If state is invalid or freshness expires, leave
health unknown and readiness closed.
