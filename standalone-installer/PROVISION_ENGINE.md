# QuangIT Standalone — first-install Docker OS Provisioner (Phase 7 LAB preview)

This lab-only component **can provision Docker Engine + Compose on a *fresh*,
explicitly authorized disposable host** with Ubuntu 22.04/24.04/26.04,
Debian 12/13, or AlmaLinux 9.x (x86_64). It is independent of QuangIT VPS Fleet,
Load Balance and the existing production `deploy.sh`. This phase does **not**
install the QuangIT app or configure Nginx/aaPanel/SSL. The installer is not
production-certified; **keep PR #310 Draft and do not merge.**

## Safety gates

* The default entry point is `--dry-run`. There is **no unattended default apply**.
  The separate executable `os_provision.py --apply` is supported only for a
  disposable lab with `--experimental-lab`, root, and an existing root-owned,
  private lab marker containing exactly `QUANGIT_STANDALONE_LAB_ONLY=1`.
* A full OS/domain confirmation and **SHA-256 digest of the freshly reviewed
  plan** must match at apply time. The host is preflighted again while locked.
* Only a previously absent Docker Engine is provisioned. If Docker or its
  Compose plugin already exists, or if old Docker data/config, an existing
  Docker package repository, an incompatible system package, a Fleet data
  directory/service/container or an existing provisioning receipt is found,
  the apply **fails closed**. It never upgrades/removes/replaces any installation.
* The Docker CE and CLI packages must use an explicitly approved exact
  version string including their package epoch; other required dependencies
  are installed from Docker's **signed** official repository. Package removal
  is prohibited in the APT path. No shell, `curl | bash`, prune or fleet action.
* A **root-owned private Docker public-key file** must be supplied. Its SHA-256
  is pinned separately, and the *primary* GPG fingerprint is checked before any
  system trust change. Docker's known public fingerprints are currently:
  * Debian/Ubuntu: `9DC858229FC7DD38854AE2D88D81803C0EBFCD88`
  * AlmaLinux (Docker CentOS RPM repository): `060A61C51B558A7F742B77AAC52FEB6B621E9F35`
  The operator must independently verify these values using official Docker
  documentation and confirm key provenance. The script deliberately **does not
  fetch a remote key** or infer trust from the fetched repository itself.
* Keyring and `.sources` / `.repo` are created under separate QuangIT-owned
  names with exclusive create flags: no overwrites or changes to other sites.
  `gpgcheck=1` is mandatory for DNF and APT uses a scoped `Signed-By` key.
* SELinux on AlmaLinux is not disabled. No firewall or port changes are made.
* A private audit receipt is stored at `/var/lib/quangit-standalone-provision`
  and retained on failure. Partially installed packages are **not automatically
  rolled back**; a human reviews the receipt and package-manager history.
  Never remove a volume, existing Docker metadata, repo or other app data as
  part of recovery.

## Review existing Docker (safe on VPS 3)

```bash
python3 standalone-installer/os_provision.py \
  --domain lab3.example.com --dry-run --json
```

On an existing Docker/Compose host, `action` must be `reuse-existing` and no
packages or host services are modified. The prior VPS 3 AlmaLinux 9.8 host
already had Docker 29.9.2 and Compose v5.7.0; a new Docker install would be
**blocked** there, not performed.

## First-install on a disposable *fresh* lab VPS only

1. Obtain a Docker repo signing public key independently, verify the official
   fingerprint, store it as root-owned mode `0600` in a private directory.
   Independently record its SHA-256 (do not trust a hash from the same unsigned
   download). Ensure `gpg`, OS package manager, root access, and a working
   trusted package repository environment are already present.
2. Independently inspect and choose an **exact available** `docker-ce`
   package version for your OS (including the package epoch, for example
   `5:29.x.y-1~ubuntu.24.04~noble` or `3:29.x.y-1.el9`). The following commands
   are templates; never use fabricated example versions as actual release pins.
3. Review the plan without writing anything:

```bash
sudo python3 standalone-installer/os_provision.py \
  --domain lab.example.com --dry-run --json \
  --engine-version 'EXACT-EPOCH:VERSION-RELEASE' \
  --key-sha256 '64_HEX_FROM_INDEPENDENT_TRUSTED_CHANNEL'
```

4. On the *disposable lab only*, place the existing root-owned private marker:

```bash
sudo install -d -m 0700 /etc/quangit
printf 'QUANGIT_STANDALONE_LAB_ONLY=1\n' | sudo tee /etc/quangit/standalone-lab.marker >/dev/null
sudo chmod 0600 /etc/quangit/standalone-lab.marker
```

5. Explicitly approve that plan. Use the exact `approvalDigest` from the
   reviewed dry-run and the OS/version/domain from the same report:

```bash
sudo python3 standalone-installer/os_provision.py \
  --domain lab.example.com --apply --experimental-lab \
  --engine-version 'EXACT-EPOCH:VERSION-RELEASE' \
  --trusted-key /root/docker-official-key.asc \
  --key-sha256 '64_HEX_FROM_INDEPENDENT_TRUSTED_CHANNEL' \
  --approve-plan '64_HEX_APPROVAL_DIGEST' \
  --confirm 'INSTALL-DOCKER-LAB:ubuntu:24.04:lab.example.com'
```

The command creates only its own Docker repository/key and, after all safety
checks pass, installs signed Docker packages and starts the Docker daemon.
It does not add users to the privileged `docker` group. There is no automatic
`systemctl enable`, app deployment, Nginx edit or HTTPS issuance. On success,
run the separate **signed-release** Docker application acceptance flow.

## Tests and acceptance boundaries

`python3 -m unittest discover -s standalone-installer/tests -p test_os_provision.py`
exercises fixture-only APT/DNF guarded flows, digest/key mismatches,
unsupported OS, Fleet ownership, existing data, strict repository scoping,
no-overwrite and simulated Docker reuse. No fixture may run real APT/DNF/RPM.
`test/unit/standaloneProvision.test.js` runs this suite in the project's
Node Fast CI. Actual fresh-host package provisioning has not yet been run on
Ubuntu/Debian/AlmaLinux lab hosts. On VPS 3, only the **reuse-existing
preflight** is allowed; it is not a test host for first-time provisioning.

Official documentation (verify against currently published versions):

- https://docs.docker.com/engine/install/ubuntu/
- https://docs.docker.com/engine/install/debian/
- https://docs.docker.com/engine/install/centos/

## VPS 3 retired — 2026-11-04

**The owner deleted VPS 3 after the historical preflight receipts above.** The machine is no longer available or authorized as a test target. Earlier Docker/SELinux observations remain historical only, not current inventory or acceptance. Never attempt to reconnect, repurpose its credentials, or move the lab workflow to VPS 1/2. Complete future live acceptance only on a newly approved disposable independent VPS; in the meantime tests run in the assistant's isolated container and PR remains Draft.

The new `workflow.py` orchestrates verified sources and review-only Compose staging; it does not call `os_provision.py --apply` or `apply_engine.py --apply`. See [WORKFLOW.md](WORKFLOW.md).
