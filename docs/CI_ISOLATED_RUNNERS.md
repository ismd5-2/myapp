# CI isolated runner cutover (GitHub Free, private repository)

## Safety invariants

- Repository stays private. Never expose its source or workflow credentials to enable branch protection.
- Do not repurpose the two existing VPS3 runners (quangpro-ci-01 and quangit-builder-quangpro).
- Each new runner belongs to an independently provisioned, disposable KVM guest with a dedicated role. Do not mount host paths, pass a host Docker socket, use host networking, share deploy credentials, or expose the guest to inbound traffic. Do not put secrets in cloud-init images.
- Register only a one-job ephemeral runner. Destroy its writable disk after the job. A fresh runner must be registered for the next job; do not leave a stale readiness flag when no runner is listening.
- Admission and UI guests must not have Docker socket access. Full CI can use a Docker daemon **inside its guest** only. No remote Docker contexts.
- Use guest firewall and host-side egress controls to block private/management networks, host services, production destinations and cloud metadata. Allow only the outbound GitHub Actions and package/image endpoints needed for that role. Restricted QEMU networking with no external access is for the local isolation probe, not a registered runner.
- Capacity on VPS3 is shared. Start at most one new VM at a time until load, RAM, storage, and existing runner availability have been measured during representative jobs. Do not stop or reconfigure existing services to free capacity.

## Role contract

| Role | Guest marker content | Custom label | Repository variable |
| --- | --- | --- | --- |
| Admission | admission | quangit-admission-isolated | QUANGIT_ADMISSION_RUNNER_READY |
| UI | ui | quangit-ui-isolated | QUANGIT_UI_LAB_READY |
| Full CI | full-ci | quangit-full-ci-isolated | QUANGIT_ISOLATED_FULL_CI_READY |

All readiness variables must remain unset or false until the corresponding VM, registration, egress controls, and one-job acceptance tests have passed. The existing hosted fallback stays active.

## Provisioning sequence

1. Build a clean, patched Ubuntu KVM guest with a non-root runner account, local storage, Git, Node.js 22, and the dependencies for the official Linux x64 Actions runner. Admission additionally needs GitHub CLI; UI and Full CI need Chromium or Chrome and the locked package dependencies. Full CI needs its own local Docker daemon. Admission/UI must not be able to use a Docker socket.
2. Create a root-owned marker at /etc/quangit-ci-isolated-runner containing exactly the selected role followed by a newline (mode 0644, non-writable by the runner). Run the guest preflight and verify that the actual QEMU launch, firewall and storage isolation match the invariants above. A marker is an additional guard, not proof of isolation.
3. In the repository Settings > Actions > Runners > New self-hosted runner, choose Linux x64 and follow the GitHub-generated download and checksum verification commands inside the guest. Do not reuse an old archive without verifying its official checksum.
4. Generate a short-lived runner registration token from the same page, only after the guest is ready. Enter it inside the guest, not in ChatGPT, logs, repository files, cloud-init, or an environment file. As the non-root runner account, use the official config.sh with the private repository URL, a unique runner name, the single custom label for its role, --ephemeral, and --unattended. Then run run.sh. The default self-hosted/Linux/X64 labels are retained. The token is for registration, not the read-only audit PAT. Never add all three role labels to one runner.
5. Verify the runner in the GitHub UI and run a non-deploying acceptance job after the candidate is available in the appropriate workflow ref. Require the role checks and real evidence steps to pass, and confirm that GitHub deregisters the ephemeral runner after the job. Destroy the writable guest disk. Build a repeatable secure registration/lifecycle process before enabling routing for ordinary PRs.
6. Enable only the variable for the proven role after authorized cutover. For Admission, confirm both hosted and isolated routing outcomes and compare the entire CI workflow conclusion; a pending or failed gate must not be mergeable through either Auto Merge or Code Editor. Confirm that changing the variable during a run does not change the snapshotted admission route.
7. Rollback: unset the role readiness variable for subsequent runs, cancel only the affected test run if needed, and rerun CI on the same SHA with the hosted fallback. Do not bypass an incomplete release gate. For Full CI, select hosted explicitly; an invalid isolated request fails before starting full regression. Revoke unused registration tokens.

## Limitations

GitHub Free private repositories lack the same enforceable protection features as protected private repositories on paid plans. Application admission gates cannot prevent every manual administrative merge. Keep the production release gate independent. Do not remove the old compatibility workflows or make admission entirely event-driven until the real migration and evidence checks pass.

The read-only audit token is enough to inventory repository runners, not register a new runner. Registration is an explicit owner action. This document does not authorize changing visibility, billing, main, or production.

## Local KVM proof (VPS3)

A disposable Ubuntu 24.04 guest booted under KVM with 2 vCPU, 2 GiB RAM and a private copy-on-write disk. The first fully offline launch reached the kernel but timed out waiting for systemd network-online. A second guest using QEMU restricted user-mode networking completed cloud-init and powered off successfully. Its assertions confirmed KVM virtualization, the guest hostname, absence of a Docker socket, absence of 9p/virtiofs mounts and host production directories, and failure to connect to TCP port 22 on the QEMU host gateway. The observed guest memory was 1966 MiB total and 1656 MiB available at probe completion. This demonstrates basic isolation under that restricted configuration, not Internet egress isolation, runner registration, actual workflow execution, or Full CI capacity. The test did not mount or modify any existing VM/runner disk. No readiness variable was enabled.
