## Private repository release update — 2026-11-04

The owner keeps the repository private on its current plan. The publication
candidate uses externally signed short-lived permits and public Sigstore
image/ZIP provenance; private-repository Required reviewers and GitHub artifact
attestation APIs are not required. The original administrative enable,
manual/current-main, exact-source and independent publisher checks remain.
See [GitHub configuration](GITHUB_PRIVATE_RELEASE.md). Historical references
below to the unavailable environment-review lane describe the earlier design.

Use `--distribution-host lab.quangit.pro` for the reviewed lab transport during
quangit2 maintenance. The bootstrap and Python client accept only that host or
the default `test.quangit.pro`; both retain the same independently pinned key
and all provenance checks. Signed app mirrors may use either approved host at
the identical original digest. The standalone read-only distribution service
has no account/upload/write APIs and the app's existing routes remain separate.
An unavailable channel still exits before host-service changes.

The **Archive signed Standalone Lab release** workflow stores the existing public
Lab release and exact OCI graph as a GitHub pre-release. The tag on `main`
records archive publication. The signed statement records the original source
commit. The workflow checks
the publisher signature, signed file hashes and both Sigstore proofs before
exporting the image by digest. The archive includes the original evidence and
checksums for recovery. Installation endpoints still require a running registry
and the signed channel distribution files.

If the GitHub runner cannot retrieve the existing public channel, the owner
can select `quangpro` in the archive workflow. That runner reads the existing
public OCI layout from disk and prepares a temporary artifact using read-only
repository permissions. The GitHub runner independently
verifies the signed files and OCI graph before it publishes the release.
If publication fails after the source artifact is uploaded, enter that
completed run ID in `artifact_run` to verify and publish the existing artifact.

# Public terminal installation

The active lab entry point is `https://lab.quangit.pro/install.sh` while
quangit2/test.quangit.pro is under maintenance. Select this transport explicitly
with `--distribution-host lab.quangit.pro`. The user
downloads one small script and runs it; no Git checkout or manual ZIP extraction
is required. The bootstrap downloads a checksum-pinned client, verifies the
publisher signature and independently verifies GitHub provenance for **both the
installer ZIP and app image before importing code from the package**.

## Availability

The lab channel is active on signed source
`b86cf76334dcf05e128007b7035eeab832ebba88` (core 1.72.3). The current release's
owner-selected lab scope is Ubuntu 24.04 LTS x86_64 with system Nginx on quangpro;
it is not a new twelve-OS/aaPanel certification. Exact-source CI, signed release,
real HTTPS recovery and all within-profile data/rollback gates remain required.
The existing native lab app remains on `6c66c04`, with its two users and nine
volumes retained; activating the download channel does not upgrade that app.
See [measured evidence](LAB_ACCEPTANCE_2026-11-10.md).

The repository stays private as `isbase64/myapp`, immutable ID `1414460988`.
Publication remains manual/main-only with the independently signed permit and
separate app/installer Sigstore proofs. The original bootstrap default remains
`test.quangit.pro`; during its maintenance use the explicit lab transport below.
No paid private-repo reviewers or GitHub artifact-attestation API is required.

## Terminal installation

```bash
# Run in a root shell on the server where the new app will be installed.
URL=https://lab.quangit.pro/install.sh
if command -v curl >/dev/null 2>&1; then
  curl --fail --show-error --silent --proto '=https' --tlsv1.2 -o install.sh "$URL"
else
  wget --https-only --max-redirect=0 -O install.sh "$URL"
fi && bash install.sh --distribution-host lab.quangit.pro
```

With curl installed, the same root command is:

```bash
curl -fsS https://lab.quangit.pro/install.sh -o install.sh && bash install.sh --distribution-host lab.quangit.pro
```

For the current measured release, use a fresh Ubuntu 24.04 LTS x86_64 server,
and a new app hostname with DNS pointing to that server. HTTP/HTTPS ports must
be reachable for ACME and the app. The distribution hostname above hosts the
download; enter your own new app hostname when prompted. See the exact
[supported OS profiles and ownership checks](OS_SUPPORT.md). Non-root operators
can use `sudo bash` for the final step; a root shell needs no sudo package.

Use `--domain app.example.com` to supply the domain in advance. `--check` verifies
the release without installing; `--dry-run --domain ...` previews the host plan.
An unavailable or unverified release exits 3 before host-service changes. Download
TLS verification is always enabled. The example's aaPanel `ipssl` option is not
implemented; this installer uses a DNS hostname and a CA-verified certificate.

Python 3, OpenSSL and curl or wget are bootstrap prerequisites. The provenance
verifier is downloaded into private temporary storage with pinned archive and
executable SHA-256 values. Portable GitHub-signed bundles allow verification
without a private-source repository login. The app's read-only HTTPS mirror
serves the **identical immutable digest** as GHCR; MongoDB/Redis retain official
digest-pinned public image references. No GitHub/GHCR account is needed by the
new installation's public transport.

After verifying the release, the terminal asks for the domain and one **y/n**
confirmation. The default display contains no JSON plan or domain/SHA phrase.
It collects no administrator fields or password. The session then:

1. Reuses working Docker/Compose, or checks for conflicting packages/data/repos,
   validates the official Docker primary GPG fingerprint and installs an exact
   stable CE/CLI version through the signed official APT/DNF repository.
2. Rechecks host/resource ownership and applies the existing isolated Compose
   engine. App binds loopback; database ports stay unpublished. Readiness requires
   HTTP 200, ready:true, exact SHA and compatible migrations/healthy subsystems.
3. Leaves first-administrator creation to the existing web `/setup` middleware;
   no account or password is supplied to the installer.
4. Reuses system/aaPanel Nginx, or installs Nginx on an unoccupied clean host.
   Creates only its own vhost, validates domain reachability through an ACME
   challenge and obtains a certificate using Certbot webroot.
5. Validates Nginx before reload and verifies public HTTPS at the exact app SHA.
   Creates scoped certificate-renewal units and preserves all existing sites.
6. Prints the HTTPS `/setup` URL. The user creates the first administrator in
   the browser, using the existing form, CSRF/origin checks and setup protections.

A temporary HTTP vhost serves only ACME challenges and returns 503 elsewhere.
Certbot's Nginx rewrite mode is never used. HTTPS failure removes only the exact
unchanged owned vhost; app volumes and recovery records remain. Existing project,
site, certificate or renewal-unit ownership blocks instead of being overwritten.
Firewall settings and SELinux enforcement are preserved. Enforcing hosts label
only the new private bind tree and use a dedicated proxy-port policy.

This installs a new project or resumes a recognized failed installation on its
original authenticated release. [Recovery](RECOVERY.md) retains existing accounts,
secrets and volumes; an unknown installation is never taken over. The low-level
`--experimental-lab` path remains available to an operator for local app apply
without the new admin/HTTPS session; it still requires the existing private lab
marker and exact confirmation. Never label that local-only result HTTPS-ready.

## Public service and release artifacts

The Build Center handler serves only `/install.sh`, the fixed client/channel
paths and these release files below a 40-character commit path:

- statement.json, publisher.sig, publisher-public.pem;
- image-receipt.json, release.zip;
- app-manifest.json, attestation.jsonl, installer-attestation.jsonl.

Root: `/srv/quangit-standalone-public`, root-owned 0755 with public files 0644.
The separate digest-only registry supports GET/HEAD for `/v2/` and
`/v2/quangit-standalone/{manifests,blobs}/sha256:<64hex>`. It reads only registered,
fully hash-verified OCI content. No catalog, tag listing, writes, arbitrary paths,
symlinks, account data or private signing files are exposed. Existing Build
Center accounts, APKs, uploads, catalogs and private downloads keep their auth.

The manual release lane builds/attests the app, exports and validates its exact
OCI graph, checks release hygiene, packages/attests the installer ZIP, and exports
the two cryptographic bundles plus a credentialless shallow exact-source snapshot.
Its private Actions artifact contains the source snapshot and OCI archive for
the publisher; these are not served by the generic installer file route.

The publisher prepares/seals/verifies the real ZIP and receipt through the
existing `release_publisher.py`. Optional portable evidence is included in the
canonical signed statement and sealed checksums. The original publisher API and
legacy operator receipts remain compatible; the public client requires both
portable provenance bundles. The verifier enforces repo, signer workflow,
source commit, main ref, private GitHub Sigstore trust and GitHub-hosted runner.

The dedicated signer lives at
`quangpro:/var/lib/quangit-standalone-publisher/signing-v1/`.
Private key remains 0600, outside Git, CI, packages and public storage. Initial
DER SPKI pin, obtained through the separate management channel:

`d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448`

Signer initialization/healthcheck is not publication or independent acceptance.
Never repurpose APK keys or production credentials. Root-script client hashes
must be updated in the same reviewed commit when its bytes or pin change.

Stage only a verified sealed release and the verified OCI graph. The mirror's
atomic inventory retains previous digests for rollback; staging does not enable
the installer channel. Activate `latest.json` atomically only after the actual
release and required real acceptance, with schemaVersion 1, status ready and the
exact commit. Preserve original Build Center source additions, including its
newer OTA routes, when deploying the two scoped handler calls/modules. Back up
the original server and restart only its service; no test-host TLS/vhost rewrite
is required.

For operator QA before public activation, `--candidate-commit FULL_SHA
--experimental-lab` selects one exact signed release. It requires a pre-existing
private root-owned lab marker before download; it never creates that authority
or relaxes either signature/provenance check. Candidate mode runs the complete
admin/HTTPS session and never changes the public channel. A normal fresh install
uses the active channel and requires no manually prepared marker.

## Verification scope

Regression tests cover real fixture Ed25519 signatures, tampering, ZIP paths,
both pre-import provenance boundaries, registry redirect credential isolation,
digest-identical mirror handling, cancellation/ownership/HTTPS rollback, actual
loopback first-admin requests and strict readiness.

The dedicated `standalone-install-acceptance.yml` runs only on the installer
feature branch, with read-only repository permissions and an exact open-PR head
gate. It builds an ephemeral app, authenticates Mongo/Redis, exercises first-admin
setup/login/uploads/restart and actual isolated database restore. It never
publishes, uses SSH/production keys or claims real CA/OS certification. Final
exact-head results belong to the PR. Real cold install, HTTPS, full application
rollback remain separate measured acceptance. This release uses the owner-selected
Ubuntu 24.04 scope; historical multi-OS results are not relabeled as this release
passing a full matrix.
