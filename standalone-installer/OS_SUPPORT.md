# QuangIT Standalone Installer — Ubuntu, Debian, AlmaLinux support

**Status: Phase 6 OS-adapter preview.** The read-only host preflight and Docker Compose lab
plan now recognize the exact profiles below. Phase 4 lab apply can use a **previously
installed** Docker Engine and Compose plugin on a separately approved disposable lab
host, but no distro has passed full real Docker + Mongo/Redis + aaPanel/Nginx +
TLS + backup/restore certification. Do not run this on production or merge Draft PR #310.

| OS distribution | Approved profile | Package manager | Docker repository | SELinux |
| --- | --- | --- | --- | --- |
| Ubuntu | 22.04 LTS (Jammy) | apt | docker.com/linux/ubuntu | As configured |
| Ubuntu | 24.04 LTS (Noble) | apt | docker.com/linux/ubuntu | As configured |
| Ubuntu | 26.04 LTS (Resolute) | apt | docker.com/linux/ubuntu | As configured |
| Debian | 12 (Bookworm) | apt | docker.com/linux/debian | As configured |
| Debian | 13 (Trixie) | apt | docker.com/linux/debian | As configured |
| AlmaLinux | 9.x (including 9.8) | dnf | docker.com/linux/centos | Keep Enforcing |

The current supported application architecture is **x86_64** only. The Docker
upstream also has other architectures, but QuangIT image and all dependencies
need their own build/acceptance gate before expanding. Other OS IDs and
versions are blocked even when `ID_LIKE` names a supported family; do not
silently treat Rocky, RHEL or CentOS as AlmaLinux.

## Safe checks (no modifications)

```bash
bash standalone-installer/install.sh --dry-run --mode docker --domain new.example.com --json
python3 standalone-installer/os_dependencies.py --domain new.example.com --dry-run --json
```

The JSON includes the exact OS version, distro package manager, Docker repository
family, Compose presence, proposed loopback binding and SELinux state. The second
command produces a review-only dependency plan. On hosts where Docker and the
Compose plugin already exist, it returns `reuse-existing` and NO package
commands. If Docker exists but Compose is missing, it asks for manual plugin
review rather than modifying the installed engine.

If Docker is absent, `os_dependencies.py` enumerates the official APT or DNF
repository setup and package commands for operator review. **It DOES NOT run
apt, dnf, curl, import keys or install packages**. An operator must verify
repository signing keys and package conflicts independently before any package
installation on a disposable lab host. Never execute arbitrary remote
`curl | bash` scripts. System Nginx package installation and aaPanel proxy
creation remain separate review gates.

## Lab installation when Docker is already present

A verified Stage 2 release with all three immutable app/MongoDB/Redis OCI digests
is required. First run the Phase 3 dry-run and prepare a fresh private staging
directory, then follow [APPLY_ENGINE.md](APPLY_ENGINE.md). The Phase 4 apply
requires a root-owned lab marker and exact commit/domain confirmation;
**no default apply**. The installer never starts a Fleet worker or copies
Fleet credentials and is blocked by detected Fleet-managed services/containers.

For AlmaLinux, SELinux **must remain in its current mode**: the installer
detects it; an unknown state blocks. The preflight's green result is not proof
of Docker secret bind-mount labeling, volume contexts, policy acceptance, or
Nginx/firewalld compatibility. Those require a real dedicated lab test while
Enforcing, including `ausearch` checks for AVC denials and successful
Mongo/Redis/app readiness. No automatic `setenforce 0`, blanket `chcon`
of other apps or disabling firewall rules.

On an aaPanel host, the preview reuses its existing Nginx and blocks domain/
port conflicts. It does NOT edit the existing site or enable TLS. Apache /
OpenLiteSpeed on ports 80/443 causes a blocker rather than another server
competing for those ports. All runtime state is reserved to the
`quangit-standalone` Docker Compose namespace.

## Actual VPS 3 evidence

The `quangit3` host runs AlmaLinux 9.8 x86_64, Docker 29.9.2 and Compose
v5.7.0 with SELinux Enforcing. Before this adapter change, OS policy blocked it;
the new **read-only** preflight reports `osSupported=true`, `packageManager=dnf`,
`compose=installed`, `selinux=Enforcing` and `status=pass` using a proposed
new test domain. Its OS dependency planner selects `reuse-existing`.
This is **preflight-only evidence**, not an app installation or real database
health result. No Docker image was pulled, no standalone resource or Nginx
configuration was created, no Fleet/Load Balance resource was modified.

## Open gates for production readiness

1. Validate the official Docker package signing key out of band, and add safe
   distro-specific, explicit-approved package provisioning for fresh hosts.
2. Publish an independently signed/pinned application release and Docker images.
3. Complete fresh-host and aaPanel-host real Docker/Mongo/Redis/SSL and
   SELinux Enforcing/Ubuntu/Debian acceptance matrices.
4. Prove backup/restore and failure recovery with intact database volumes.
5. Keep PR #310 Draft until a separate rollout approval and exact-head CI gate
   prevent any production deployment by repository automation.

Official references:
- https://docs.docker.com/engine/install/ubuntu/
- https://docs.docker.com/engine/install/debian/
- https://docs.docker.com/engine/install/centos/
## Phase 7 lab-only provisioning gate

The read-only `os_dependencies.py` remains unchanged. The additional
`os_provision.py --dry-run` prints a deterministic approval digest and an
explicit Docker-reuse or first-install plan. The optional `--apply
--experimental-lab` path is **only for a disposable first-install VPS**, and
requires a private lab marker, root, exact package version, separately trusted
Docker signing-key SHA-256 and GPG fingerprint, explicit domain/OS confirmation,
exclusive file creation and a locked audit receipt. **Never run apply on VPS 3:**
Docker and Compose already exist there. It neither migrates Docker nor installs
QuangIT/aaPanel/Nginx/TLS. See [PROVISION_ENGINE.md](PROVISION_ENGINE.md).

## VPS 3 retired — 2026-11-04

**The owner deleted VPS 3 after the historical preflight receipts above.** The machine is no longer available or authorized as a test target. Earlier Docker/SELinux observations remain historical only, not current inventory or acceptance. Never attempt to reconnect, repurpose its credentials, or move the lab workflow to VPS 1/2. Complete future live acceptance only on a newly approved disposable independent VPS; in the meantime tests run in the assistant's isolated container and PR remains Draft.

## Phase 13 matrix acceptance scope

Ubuntu 22.04/24.04/26.04, Debian 12/13, AlmaLinux 9.x (SELinux Enforcing) each require both clean and aaPanel scenarios before any full-distro certification. The tool generates a 12-scenario plan and verifies a cryptographically signed evidence inventory, but it does not install or test the VPS. One authorized lab VM may be reimaged from a clean trusted snapshot between scenarios, with a new isolated lab-instance ID. Signed evidence is not independently verified operational proof; production readiness remains false. See [CERTIFICATION_MATRIX.md](CERTIFICATION_MATRIX.md).

## Live Ubuntu 24.04 preflight receipt — 2026-11-04

Operator confirmed Remote Desktop Commander device `quangpro` as the new isolated lab. Ubuntu 24.04.5 LTS x86_64, 7.8 GiB installed RAM (~7 GiB available) and ~184 GiB free disk; AppArmor active, SELinux not installed. No Docker/Compose, aaPanel, Nginx, QuangIT install or Fleet detected. Official script `install.sh --dry-run --mode docker --domain lab.example.com --json` returned PASS, 0 blockers, `changesApplied=false`; `os_dependencies.py --dry-run` returned `install-after-approval`; corrected `os_provision.py --dry-run` also returned PASS. Phase 7 mocked tests ran **17/17 PASS** on this host with **no host package operations**. GitHub checkout via HTTPS/SSH was not configured on this new VPS; only selected files from the verified Draft PR commit were transferred into a private temporary lab directory via Remote Desktop Commander (no tokens copied). `lab.example.com` is a test-only placeholder; no DNS, ingress or TLS has been configured. Never treat this as real Docker/QuangIT runtime acceptance, and do not use VPS1/VPS2 or the deleted VPS3.
