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
Review a patched image and full lock for actual connected roles. Prepare
three verified public tool archives and a reviewed lock. Create a new empty
0700 directory directly under /tmp, with at least 20 GiB free and 4 GiB
available RAM. Confirm no other managed guest is starting; the probe does
not coordinate the existing lifecycle manager's lock.

    python3 scripts/ci-lab-guest-probe.py --image-dir /tmp/ldr-image --release RELEASE_DATE --digest IMAGE_SHA256 --archives /private/tool-archives --lock /private/toolchain-lock.json --source-sha EXPECTED_SHA --work /tmp/ldr-probe

Without --apply only the signed image is checked; after capacity/scope review,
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

Use the previous signed-image guest command, adding --role ui --ui-bundle
/private/ui --ui-manifest /private/ui/manifest.json and a reviewed
toolchain lock including the browser pin. First plan without --apply.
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

## 3. Approved archive and R2 transport (not yet authorized for live use)

Create a dedicated private bucket named quangit-ci-lab-dr only after owner
approval; no production backup credential or prefix reuse. Scope separate
upload and read-only restore identities to that destination. Real provider
permissions, endpoint and conditional writes must be tested. Keep the age
recovery identity off the old lab and R2; the backup host uses only its public
recipient. Keep a separate independent Ed25519 signing key outside the lab.
Never paste keys into chat, store them in Git or use secrets in arguments.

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
The current code has mock tests, not live provider acceptance.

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

For a Full CI offline rehearsal, add --role full-ci and
--docker-bundle /private/docker-debs --docker-manifest
/private/docker-lock.json to the signed-image/browser probe command.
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
or activated. The observer timeout is 180 seconds, so actual multi-backup
R2 readback volume/cadence must be validated before enabling.
Use independently approved read-only distribution of signed report.json
to the consumer; do not move observer or restore private keys to lab.
Missing heartbeat is Unknown, not a confirmed physical shutdown.
All reports retain readinessAuthorized:false. Real cross-host, certificate
lifecycle, backup restore, full CI and independent disaster drill remain
pending; do not open gates.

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
Do not activate gates. The existing general guest probe still needs
shared lifecycle lock and host workspace hardening before connected
or runtime trials.
