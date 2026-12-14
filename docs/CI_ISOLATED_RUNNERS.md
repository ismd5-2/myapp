# CI isolated runner cutover

The original exercises below used a private repository on GitHub Free. For current public and private paths, check [repository selection and CI](ISMD5_REPOSITORY.md). Use GitHub-hosted runners for public pull requests and untrusted changes.

## Safety invariants

- Keep the selected repository’s visibility unchanged during cutover. Keep private source and workflow credentials out of public jobs.
- Do not repurpose the two existing VPS3 runners (quangpro-ci-01 and ismd5-builder-quangpro).
- Each new runner belongs to an independently provisioned, disposable KVM guest with a dedicated role. Do not mount host paths, pass a host Docker socket, use host networking, share deploy credentials, or expose the guest to inbound traffic. Do not put secrets in cloud-init images.
- Register only a one-job ephemeral runner. Destroy its writable disk after the job. A fresh runner must be registered for the next job; do not leave a stale readiness flag when no runner is listening.
- Admission and UI guests must not have Docker socket access. Full CI can use a Docker daemon **inside its guest** only. No remote Docker contexts.
- Use guest firewall and host-side egress controls to block private/management networks, host services, production destinations and cloud metadata. Allow only the outbound GitHub Actions and package/image endpoints needed for that role. Restricted QEMU networking with no external access is for the local isolation probe, not a registered runner.
- Capacity on VPS3 is shared. Start at most one new VM at a time until load, RAM, storage, and existing runner availability have been measured during representative jobs. Do not stop or reconfigure existing services to free capacity.

## Role contract

| Role | Guest marker content | Custom label | Repository variable |
| --- | --- | --- | --- |
| Admission | admission | ismd5-admission-isolated | ISMD5_ADMISSION_RUNNER_READY |
| UI | ui | ismd5-ui-isolated | ISMD5_UI_LAB_READY |
| Full CI | full-ci | ismd5-full-ci-isolated | ISMD5_ISOLATED_FULL_CI_READY |

All readiness variables must remain unset or false until the corresponding VM, registration, egress controls, and one-job acceptance tests have passed. The existing hosted fallback stays active.

## Provisioning sequence

1. Build a clean, patched Ubuntu KVM guest with a non-root runner account, local storage, Git, Node.js 22, and the dependencies for the official Linux x64 Actions runner. Admission additionally needs GitHub CLI; UI and Full CI need Chromium or Chrome and the locked package dependencies. Full CI needs its own local Docker daemon. Admission/UI must not be able to use a Docker socket.
2. Create a root-owned marker at /etc/ismd5-ci-isolated-runner containing exactly the selected role followed by a newline (mode 0644, non-writable by the runner). Run the guest preflight and verify that the actual QEMU launch, firewall and storage isolation match the invariants above. A marker is an additional guard, not proof of isolation.
3. In the repository Settings > Actions > Runners > New self-hosted runner, choose Linux x64 and follow the GitHub-generated download and checksum verification commands inside the guest. Do not reuse an old archive without verifying its official checksum.
4. Generate a short-lived runner registration token from the same page, only after the guest is ready. Enter it inside the guest, not in ChatGPT, logs, repository files, cloud-init, or an environment file. As the non-root runner account, use the official config.sh with the verified repository URL, a unique runner name, the single custom label for its role, --ephemeral, and --unattended. Then run run.sh. The default self-hosted/Linux/X64 labels are retained. The token is for registration, not the read-only audit PAT. Never add all three role labels to one runner.
5. Verify the runner in the GitHub UI and run a non-deploying acceptance job after the candidate is available in the appropriate workflow ref. Require the role checks and real evidence steps to pass, and confirm that GitHub deregisters the ephemeral runner after the job. Destroy the writable guest disk. Build a repeatable secure registration/lifecycle process before enabling routing for ordinary PRs.
6. Enable only the variable for the proven role after authorized cutover. For Admission, confirm both hosted and isolated routing outcomes and compare the entire CI workflow conclusion; a pending or failed gate must not be mergeable through either Auto Merge or Code Editor. Confirm that changing the variable during a run does not change the snapshotted admission route.
7. Rollback: unset the role readiness variable for subsequent runs, cancel only the affected test run if needed, and rerun CI on the same SHA with the hosted fallback. Do not bypass an incomplete release gate. For Full CI, select hosted explicitly; an invalid isolated request fails before starting full regression. Revoke unused registration tokens.

## Limitations

GitHub Free private repositories lack the same enforceable protection features as protected private repositories on paid plans. Application admission gates cannot prevent every manual administrative merge. Keep the production release gate independent. Do not remove the old compatibility workflows or make admission entirely event-driven until the real migration and evidence checks pass.

The read-only audit token is enough to inventory repository runners, not register a new runner. Registration is an explicit owner action. This document does not authorize changing visibility, billing, main, or production.

## Local KVM proof (VPS3)

A disposable Ubuntu 24.04 guest booted under KVM with 2 vCPU, 2 GiB RAM and a private copy-on-write disk. The first fully offline launch reached the kernel but timed out waiting for systemd network-online. A second guest using QEMU restricted user-mode networking completed cloud-init and powered off successfully. Its assertions confirmed KVM virtualization, the guest hostname, absence of a Docker socket, absence of 9p/virtiofs mounts and host production directories, and failure to connect to TCP port 22 on the QEMU host gateway. The observed guest memory was 1966 MiB total and 1656 MiB available at probe completion. This demonstrates basic isolation under that restricted configuration, not Internet egress isolation, runner registration, actual workflow execution, or Full CI capacity. The test did not mount or modify any existing VM/runner disk. No readiness variable was enabled.


## Admission runner live acceptance — 2026-11-27 (ICT)

The owner registered runner ID 24, ismd5-admission-20261126174544, with the admission label and ephemeral=true on the canonical private repository. VPS3 hosted a dedicated Ubuntu 24.04.5 KVM guest with 2 vCPU, 2 GiB RAM, 16 GiB virtual disk, a distinct host service user, 2800 MiB host memory limit, loopback-only administrative SSH and restricted QEMU network. Public GitHub API and Git HTTPS passed via a CONNECT-only domain-allowlisted proxy; tested direct HTTPS and requests to production, metadata, gateway, loopback and unrelated domains were blocked. The proxy is not a TLS-inspecting firewall or a general proof against all egress paths. Runner 2.338.2, GitHub CLI 2.106.0 and Node 22.23.5 were verified against published SHA-256 digests before installation.

Evidence:
- Probe PR #472 targeted ci/admission-vm-ready, not main; head b131bb03d3022e3ace3924e7d1ba5910344b99fd.
- Run 45870722047, attempt 1, job 140085123210, runner ID 24: completed success, all six steps successful, 33 seconds (GitHub job timestamps).
- The actual GitHub job verified the guest identity, non-root account, marker and isolation checks, exact private repository checkout, read-only repository/PR/Actions API requests, and ci-free-cutover unit tests.
- PR closed without merge. Main remained 2c6576da700d9636ff71773e736501bd1d24b104.
- After completion, local .runner, .credentials and .credentials_rsaparams were absent and the listener/worker exited. The remote runner inventory could not be independently reread through the connector; do not claim server-side deregistration was verified.
- Stopped only the dedicated VM service and deleted its disposable writable qcow2 overlay. Read-only rebuild inputs and host setup materials retained; loopback SSH port closed. Both preexisting Runner.Listener processes remained present. No guest disk or registration credential is reused.
- No readiness variable enabled, no main merge, no production deploy.

Next gate: build a repeatable one-job VM lifecycle with fresh guest identity, reviewed/patched base image, token issuance narrowly scoped to runner administration, registration and queue handling, automatic cleanup and a verified availability/fallback strategy. An offline or consumed ephemeral runner must not leave admission routing enabled. Run hosted vs isolated exact-head admission on a non-main acceptance scenario with pending/failure/success evidence before ordinary PR routing. Full CI and UI runners remain unproven. Measured 33-second probe duration is not billed-minutes savings.

## Admission lifecycle manager (candidate, not enabled)

Script: scripts/ci-admission-lifecycle.py. Offline fixture tests:
scripts/ci-admission-lifecycle.test.py (via the Node unit test wrapper).
The manager uses the dedicated pre-provisioned VPS3 base, verified tools ISO,
root-owned provisioning templates and restricted proxy; it does not install a
general-purpose host service or modify existing runners.

Commands as VPS3 root, after installing the reviewed candidate into a root-only
directory (no repository or guest write access):

- python3 ci-admission-lifecycle.py probe
  Boot a fresh VM, verify SSH identity against serial console, install tools,
  check GitHub HTTPS and denied network paths, and remove its writable disk.
  No GitHub credential or runner registration is used.
- python3 ci-admission-lifecycle.py run --credential-file /root/ismd5-admission-admin.token
  Register one ephemeral runner, observe it through the repository inventory,
  wait for consumption, and clean it up. Default timeout 1800 seconds.
  This is an explicit one-shot operation, not a daemon or scheduler. Success
  means one runner was consumed and removed, not that its GitHub job passed;
  separately verify the exact run, attempt, job and SHA.
- python3 ci-admission-lifecycle.py status
  Inspect non-secret journal and VM state when the manager lock is free.
- python3 ci-admission-lifecycle.py recover --credential-file /root/ismd5-admission-admin.token
  Recover a persisted interrupted lifecycle. Probe recovery needs no token.
  The remote inventory must verify the same repository ID, name and visibility,
  uniquely generated runner name, matching ID (when known) and custom label.
  Never delete a runner that GitHub reports busy. A failed cleanup retains the
  journal. Do not edit it to bypass the checks.

The management credential is intentionally separate from the read-only audit PAT
and any production deploy credential. The GitHub API for registration and
deletion requires repository Administration write; GitHub does not expose a
runner-only repository PAT permission. Restrict a short-lived fine-grained PAT
to the selected repository only, Administration read/write and Metadata read, with all
unneeded permissions off. The root-owned file must be mode 0600 or 0400 and
must not be a symlink. Never put it in the guest, repository, chat, cloud-init,
shell history or production environment. Only a short-lived runner registration
token is delivered via SSH stdin to the new guest; the host credential is
never passed to subprocesses. Revoke the management token after acceptance.
No real administration credential has been supplied or exercised by this phase.

The manager deliberately does not change the routing/readiness variables or
start a job automatically. GitHub Free cannot enforce all administrator merge
paths. Complete a real managed registration and teardown, a repeatable patched
base image build, queue/availability coordination (one VM at a time), and
hosted-vs-isolated gate acceptance before enabling any readiness flag.
Unexpected host crash or SIGKILL may leave a journal and overlay; recover
explicitly. The transient VM has a one-hour runtime limit; a later recovery
still needs to remove its overlay and reconcile remote registration.

### Local lifecycle acceptance

The final unregistered probe completed in 76.59 seconds on VPS3 with
VM_BOOT_PASS, VM_TOOLS_PASS, VM_PREFLIGHT_PASS and VM_CLEANUP_PASS. The initial
attempts failed closed during guest preparation and removed their overlays;
the final version waits for cloud-init and checks actual filesystem type
inventory rather than relying on findmnt's filter exit code. The probe
workflow now uses explicit mount and sudo rejection conditions as well.
Twelve offline Python lifecycle fixtures and 150 Node regression tests passed.
No runner administration API mutation, actual managed registration, job queue
automation or readiness activation was exercised. The earlier manual ephemeral
job remains independent live evidence for the underlying guest/runner.


## Mandatory lab-loss recovery gate

Before enabling any new runner readiness variable or Admission Shadow, complete
and sign off [Lab Disaster Recovery](CI_LAB_DISASTER_RECOVERY.md). A live runner
probe on the original VPS is necessary but not sufficient: the replacement lab
must recover from GitHub and independently accessible offsite assets, with
fresh runner identities and no access to old host disks or credentials.
Prove per-role recovery, exact-SHA checks and safe failure/fallback when lab is
unavailable. The existing hosted path and mandatory production lab evidence
must stay fail-closed. Never copy old .runner/.credentials, PATs, SSH private
keys, job overlays or production secrets into ordinary snapshots. All new
readiness flags stay disabled during implementation and drills.

## CI completion reservation fence

CI work continues independently of the separate LDR implementation. Do not
enable automatic routing until LDR-09 and role-specific live acceptance pass.
ISMD5_LAB_DR_READY is a separate owner sign-off flag. Admission additionally
requires a lease generated from a verified managed idle runner, valid for the
exact PR, head/base SHA, CI run ID, next attempt and bounded expiry.
The read-only reservation planner and rollback/retirement procedure are in
[CI cutover checklist](CI_CUTOVER_CHECKLIST.md). No readiness variable or
repository lease is set by this candidate. A valid lease does not guarantee
future online capacity; the job checks its actual runner identity, and if it
cannot start the operator must clear routing and rerun hosted. Do not claim
automatic queue reconciliation until it has been implemented and tested.


## Managed Admission lifecycle live acceptance (2026-11-27 ICT)

- Owner-supplied dedicated host-only management credential: private root-owned file mode 0600. Canonical private repository identity and runner inventory passed. Previous ephemeral runner ID 24 was absent; the two established runners IDs 22 and 23 were online and idle.
- Managed VM lifecycle registered ephemeral runner ID 25 (`qit-admission-2aba9a41baaaba90`) automatically through the registration-token API. No manual registration token entered and no production token used.
- Non-main PR #473, head `beb3366a7d8ff924d4da2ede5fa9c758cabaebdb`, targeted `ci/admission-lifecycle-live`. GitHub run 45876868737, attempt 1, job 140106050699, assigned runner ID 25. All six job steps succeeded; job duration 31 seconds. The probe exercised the hardened guest checks, exact private checkout, read-only API and four admission test files (including lifecycle and reservation fixtures).
- Lifecycle process exited 0 in 139.79 seconds, with VM_BOOT_PASS, VM_TOOLS_PASS, VM_PREFLIGHT_PASS, registered runner ID 25, EPHEMERAL_REMOTE_AND_LOCAL_CLEANUP_PASS, VM_CLEANUP_PASS and one_job_consumed. The manager observed remote runner absence after registration and local runner cleanup. Subsequent local status: active=false, overlay=false, state=null, temporary guest key and seed absent, loopback SSH listener closed. Both existing runner listener processes remained present.
- PR #473 closed without merge. No readiness variable, lease, official routing, main merge, production deployment, R2 upload or LDR implementation performed. The probe did not exercise real reservation routing, automatic queue coordination, UI/Full CI capacity or billing savings. A separate post-run runner inventory diagnostic was blocked; remote absence is evidenced by the lifecycle manager's completed observation, not a second inventory query.
- Management token remains owner-managed on VPS3. Revoke or rotate when no longer needed; do not archive in ordinary lab snapshots. A separate read-only credential with Actions/Pull requests read plus Administration read is needed for the live reservation planner if those permissions are not present.

### Queue coordinator candidate

See CI_CUTOVER_CHECKLIST.md for the root-only FIFO, exact-attempt watchdog and
bounded one-shot provisioning interface. Worker ownership is tied to the
Lifecycle journal queue_key; an unrelated manually registered runner cannot
be reserved. Both DR and role readiness are mandatory before provisioning.
A watchdog recommends safe hosted recovery but does not itself modify
GitHub variables, cancel or rerun workflows. The original manually operated
Lifecycle remains supported. Keep all new routing disabled pending LDR and
live queue/reservation, UI and Full CI acceptance.
