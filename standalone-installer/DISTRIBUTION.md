# QuangIT Standalone — Online / Offline / Developer transport (v0.2 preview)

This is **artifact verification and isolated staging, NOT application installation**. It does **not** start Docker, create users, change `/etc`, change aaPanel/Nginx, install packages, or run scripts obtained from a bundle. Use only on an isolated test VPS or review environment. The existing `install.sh` remains read-only and checks host compatibility separately.

## Choose a source (interactive terminal)

```bash
bash standalone-installer/launcher.sh
```

It offers **Online (HTTPS)**, **Offline ZIP**, and **Developer GitHub**. It then runs the existing Docker-mode read-only host preflight. Supply a *new* application domain, never one already managed by aaPanel. The developer source is restricted to GitHub HTTPS/SSH URLs or an absolute local Git repository. The remote GitHub repository may be private; configure appropriate SSH/read-only access beforehand. Never place tokens or passwords in a URL or command line.

## Online bundle

The public release service must publish an immutable ZIP and an independently trusted SHA-256. This preview does **not** publish URLs or release artifacts, nor does it provide signed manifests. HTTPS alone is not enough to protect against a compromised release origin; operators must verify the ZIP checksum from a trusted, independent source.

```bash
python3 standalone-installer/distribution.py --source online \
  --url https://releases.example.com/quangit-standalone-1.69.7.zip \
  --sha256 <64-character-trusted-sha256> --verify

# Stages files to a fresh directory, NEVER executes them:
python3 standalone-installer/distribution.py --source online \
  --url https://releases.example.com/quangit-standalone-1.69.7.zip \
  --sha256 <64-character-trusted-sha256> \
  --prepare --target /tmp/quangit-test-stage-1697
```

The `releases.example.com` URL is illustrative and is not currently hosted. Only HTTPS downloads and HTTPS redirects are accepted; every bundle file is checked against the manifest's SHA-256. This preview uses downloaded temporary files during verification but changes no system configuration.

## Offline ZIP

```bash
python3 standalone-installer/distribution.py --source offline \
  --bundle /home/ubuntu/quangit-standalone-1.69.7.zip --verify

python3 standalone-installer/distribution.py --source offline \
  --bundle /home/ubuntu/quangit-standalone-1.69.7.zip \
  --prepare --target /home/ubuntu/quangit-staged
```

Offline staging does not require Internet, Docker, Node.js, MongoDB, or Nginx. The ZIP must contain `manifest.json` with hashes for every file. Archives are rejected on path traversal, symlink entries, duplicates, unsupported compression, missing data, hash mismatch, excessive size, or target overwrite.

**A ZIP containing only installer scripts is not a fully offline application distribution.** A complete offline payload needs three verified image archives (QuangIT App, MongoDB, Redis), compatible with the target machine. The tool reports `offlinePayloadComplete=true` only when all three archives are *present and checksum-verified*. This is an archive-content signal, **not** proof that Docker image loading or the application deployment works. It does not run `docker image load`.

## Developer GitHub (exact commit)

```bash
python3 standalone-installer/distribution.py --source developer \
  --repo git@github.com:issha-1/myapp.git \
  --commit <exact-40-character-sha> \
  --prepare --target /home/ubuntu/quangit-source-preview
```

This fetches a pinned commit into a temporary Git checkout, confirms the commit identity, and creates a non-executable snapshot in a **new** destination. `.git` metadata and remote credentials are not copied. It does not run source code, `npm`, or Docker. `--verify` fetches and checks in temporary storage without retaining a checkout.

## Creating a ZIP release

Run from a checked-out, CI-reviewed application commit. The packaging script does not call GitHub, publish registry images, build Docker images, sign artifacts, or contact a VPS.

```bash
python3 standalone-installer/package.py \
  --root . --version 1.69.7 \
  --commit <exact-40-character-git-sha> \
  --output /tmp/quangit-installer-preview.zip

# To include independently verified image archives for eventual offline deployment:
python3 standalone-installer/package.py \
  --root . --version 1.69.7 \
  --commit <exact-40-character-git-sha> \
  --app /tmp/quangit-app.tar \
  --mongodb /tmp/mongodb.tar \
  --redis /tmp/redis.tar \
  --output /tmp/quangit-complete-preview.zip
```

The packager produces reproducible ZIP entry names, ordering and timestamps. It prints the release ZIP SHA-256 and size to stdout. The release publisher must verify exact-head CI status, record pinned Docker image digests, publish an authenticated signed release, and distribute the artifact checksum via a trusted channel. This separate step is **not implemented** in v0.2.

## Safety, ownership, and future installation gates

- `--verify` and `--prepare` are the only artifact operations. No `--apply`, no `sudo`, no service mutations, and no load-balance hooks.
- `--prepare` only writes to an **unused** staging directory with an existing parent; refuses production/system paths including `/etc`, `/usr`, `/var`, `/www`, `/opt`, `/root`.
- The source checkout never receives elevated permissions. Staged files have owner-only permission `0600` (not marked executable); treat them as untrusted until operator review.
- The host `--dry-run` can detect existing aaPanel Nginx but intentionally never writes vhosts or touches other websites.
- The next execution phase requires a separate `--apply` PR, stronger distribution trust (signature verification), Docker image digest pinning, authenticated isolated MongoDB, staged Nginx/aaPanel config with diff/backup/`nginx -t`/rollback, exclusive resource ownership, tests on pristine and aaPanel test VPS, and explicit operator confirmation.
- Keep this work on a **Draft** PR; the repository's auto-merge workflow can trigger production deployment after a normal merge.

## Verification

```bash
bash -n standalone-installer/launcher.sh
python3 -m py_compile standalone-installer/distribution.py standalone-installer/package.py
node --test test/unit/standaloneDistribution.test.js
```

## Registry-backed online deployment (metadata only in v0.2)

The release builder can record immutable image digests for all three services. Docker will eventually pull these from the registry during an explicitly approved `--apply`; **v0.2 does not pull, load, or run any image**. Unpinned tags such as `:latest` are rejected. The actual digests must come from the successful signed CI release for exactly the selected commit; replace all placeholders below with real published immutable digests.

```bash
python3 standalone-installer/package.py \
  --root . --version 1.69.7 --commit <exact-40-character-sha> \
  --registry-app ghcr.io/owner/quangit@sha256:<64-hex-image-digest> \
  --registry-mongodb docker.io/library/mongo@sha256:<64-hex-image-digest> \
  --registry-redis docker.io/library/redis@sha256:<64-hex-image-digest> \
  --output /tmp/quangit-online-preview.zip
```

An online bundle may include registry image references without offline image TAR archives; `registryImagesPinned` reports whether every service reference is immutable. An offline bundle must include the archive bytes for deployment without network access. Credentials for private registries stay in the operator's Docker credential store; never place them in the manifest.
