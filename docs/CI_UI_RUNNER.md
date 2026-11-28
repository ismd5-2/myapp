# Isolated UI runner — candidate

This role intentionally runs only the seven distinct non-database browser
files selected by scripts/ci-ui-tests.js lab. Hosted UI keeps standalone and
replica MongoDB coverage. No shared host Docker socket, database, directories,
production credential, or runner group privilege is added.

## VM and capacity

The UI lifecycle reuses the already-proven single Admission host slot, lock,
read-only base and restricted GitHub proxy, but creates a fresh writable guest
and SSH key. It changes the guest role marker to ui only after browser smoke
succeeds and registers a unique qit-ui-<16 hex> ephemeral runner with the
quangit-ui-isolated label. The Admission queue cannot launch it. The role
shares the systemd slot: concurrent UI/Admission guests are not supported.
2 vCPU, 3072 MiB guest RAM, 3800 MiB host memory limit, 16 GiB writable virtual
disk; requires at least 4800 MiB available host RAM before boot and 20 GiB
free disk. These are candidate limits, not a full CI capacity guarantee.

## Offline UI media

On VPS3, root-only preparation directory:
 /var/lib/quangit-ci-admission/admin/ui-candidate
Read-only QEMU ISO:
 /var/lib/quangit-ci-admission/vm/ui-tools.iso
Root-owned 0600 expected ISO SHA file:
 /var/lib/quangit-ci-admission/admin/ui-candidate/ui-tools.sha256

Chrome for Testing headless shell 154.0.8037.57, official HTTPS download:
https://storage.googleapis.com/chrome-for-testing-public/154.0.8037.57/linux64/chrome-headless-shell-linux64.zip
Observed zip SHA256:
5a6979d0ab7cf952ea575d35164e7bdce4872b2ced8f8a215c8f8e8eda00ee09
The checksum is a local pin of the official TLS download, not a separately
published vendor signature. Ubuntu noble packages were downloaded using APT's
existing authenticated repository metadata and isolated empty status/cache;
no packages were installed on the host. The media contains 70 deb files,
Chrome zip, locked npm cache and SHA256SUMS. The npm cache was built from the
candidate lockfile in a fresh unprivileged home with empty user/global npmrc,
public npm registry, no secrets and ignored install scripts; an offline npm ci
passed on the host. Only _cacache was included, not logs/config/credentials.
The guest must verify media hashes and exact package-lock SHA before offline
npm ci. The browser is launched as unprivileged qitrunner inside KVM; the
existing tests use --no-sandbox, so the VM boundary is essential.

The initial guest installation attempted APT with local files and hit an
init/systemd-sysv dependency conflict; it failed closed and removed its
overlay. The revised guest installer extracts package payloads into private
browser library paths, never upgrades or downgrades the OS, rejects replacing
core runtime libraries, and verifies ldd plus real headless DOM rendering.
No guest network access is broadened to fetch packages. The media is a
locally prepared candidate and is not yet an independently restored LDR asset.

## Routing and activation

The UI scope job requires both QUANGIT_UI_LAB_READY and QUANGIT_LAB_DR_READY,
plus QUANGIT_UI_RUNNER_LEASE bound to the exact PR/head/base/run/attempt and
UI runner ID. Admission leases do not match UI. The isolated job verifies
the actual assigned runner metadata, role, KVM, no Docker socket or host
shares, no sudo, and exact locked dependencies. Missing/expired lease defaults
to hosted; dispatch without a PR lease stays hosted. The hosted DB workload
runs only after lab success or skip and omits only the seven proven files
after lab success. Failed lab blocks the workflow. Queue role-specific
provision/lease/watchdog and live official routing remain separate cutover
work. No readiness flag or lease has been set.

Root-only candidate CLI (three scripts colocated with ci-admission-lifecycle.py):
 python3 ci-ui-lifecycle.py probe
 python3 ci-ui-lifecycle.py run --credential-file /root/quangit-admission-admin.token
 python3 ci-ui-lifecycle.py status
 python3 ci-ui-lifecycle.py recover --credential-file /root/quangit-admission-admin.token

Never copy old credentials or writable VM disks. The owner-managed token is
used only by the Lifecycle host API; the guest gets a short-lived registration
token. No automatic scheduling or production activation is performed here.

## Local VM acceptance

Unregistered guest probe: 111.38 seconds, VM_BOOT_PASS, VM_TOOLS_PASS,
UI_GUEST_TOOLS_PASS, VM_PREFLIGHT_PASS, VM_CLEANUP_PASS, exit 0.
ISO SHA256 cbc78cea3d4120839b3e7715fd7b93ad9c7a4def016212367afe96d7e9a3c999;
package-lock SHA256 233904c851a7cad3caa835cf51dd0c93a3782ae3a364b21e937c5dc5b8f2dd8a.
File digests: ops/ci-ui-media.sha256. Local regression 164/164 (targeted,
not Full CI); role lease, runner metadata and test union fixtures passed.
Actual UI GitHub job acceptance is tracked separately.


## Live isolated UI acceptance — 2026-11-27 ICT

- PR #474 targeted ci/ui-runner-ready, not main; corrected probe head
  b59bc22e11be6a23d3cf886f085f0c5f04251c62. Initial probe YAML produced
  two zero-job validation failures before runner execution; removing the
  case-insensitive duplicate NO_PROXY/no_proxy environment declaration
  resolved the issue. Check-suite diagnostic access was unavailable, so
  the exact validator message was not independently retrieved.
- GitHub run 45881309312, attempt 1, job 140121049715, runner ID 26
  (qit-ui-65edfc850d20431a), completed success, all seven steps successful,
  duration 133 seconds by GitHub timestamps. Exact private checkout,
  npm ci --offline with the pinned lock, KVM/role/no-sudo/no-host-shares
  and all seven distinct real browser files passed. The probe required
  zero failures and zero skipped tests. No MongoDB tests were moved.
- UI lifecycle completed in 266.92 seconds with exit 0, observed remote
  runner disappearance and local credential removal, stopped the VM,
  deleted writable overlay/seed/temporary SSH key, and cleared journal.
  Post-run status active=false, overlay=false, state=null. Loopback SSH
  listener closed and both existing runner listener PIDs remained present.
  No OOM recorded in observed cgroup snapshots during browser testing.
- PR closed without merge. No official lease/readiness or production
  operation, LDR implementation, or Full CI role validation. Actual
  role-specific queue integration and official routing still require
  acceptance before cutover. The 133-second test job is not measured
  billed-minute savings. The read-only media remains a local asset
  pending independent recovery/provenance and patch review.

### Shared queue integration candidate

The Admission queue/reservation implementation now supports --role ui.
The UI workflow, label, prefix, job name, lease variable and readiness
are distinct from Admission; both share one FIFO/VM slot. UI lifecycle
requires an explicit matching --queue-role ui when called with a queue key.
This is local source/test acceptance, not a live official UI reservation.
No readiness flag changed. See CI_CUTOVER_CHECKLIST.md for limitations.
