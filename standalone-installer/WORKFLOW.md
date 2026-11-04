# QuangIT Standalone — unified release-to-Compose workflow (Phase 8 Preview)

**Status: `--dry-run` / `--prepare` only. No `--apply`, Docker pull/up, package installation, Nginx/aaPanel changes or HTTPS issuance.** Work stays on Draft PR #310. VPS 3 was deleted by the owner and is **not** a test target. VPS 1/2 and production are untouched.

The `workflow.py` interface connects the existing standalone installer components in a single safety-checked flow: (1) host preflight including OS, Fleet, aaPanel/Nginx/domain/port collision audit; (2) transport verification and independently pinned source SHA; (3) exact release commit and immutable OCI image references; (4) re-hash of staged files; (5) Compose preview and optional private, create-only staging; (6) secret-free review receipt. No step launches the application.

## Prerequisites

- Ubuntu 22.04/24.04/26.04, Debian 12/13 or AlmaLinux 9.x, x86_64 (preflight profiles only, not production certification).
- Python 3 with standard library, Bash and the standalone installer sources on an **independent lab machine**.
- A release ZIP with a known trusted SHA-256 obtained separately from the ZIP itself, and an independently trusted **full 40-character application commit**. Do not treat the ZIP manifest's `commit` as proof by itself.
- A verified ZIP must include all three immutable `app`, `mongodb`, and `redis` registry `@sha256:` references. **The current project has not published or certified these images for public standalone installation.** Fake references can pass a syntax-only preview but never authorize Docker execution.
- `--prepare` requires a previously nonexistent directory in an already existing **non-group/world-writable parent**, outside protected system/production locations. It never overwrites an existing directory.

## One-command workflows

Offline ZIP, preview only (ZIP and exact SHA must be supplied separately):

```bash
python3 standalone-installer/workflow.py \
  --source offline --bundle /home/operator/verified-quangit.zip \
  --sha256 '<trusted-64-hex-zip-sha256>' \
  --commit '<trusted-40-hex-release-commit>' \
  --domain lab.example.com --dry-run --json
```

Offline ZIP, create review workspace (no packages or services started):

```bash
python3 standalone-installer/workflow.py \
  --source offline --bundle /home/operator/verified-quangit.zip \
  --sha256 '<trusted-64-hex-zip-sha256>' \
  --commit '<trusted-40-hex-release-commit>' \
  --domain lab.example.com --prepare \
  --workspace /home/operator/qit-new-review
```

Online HTTPS ZIP with independently trusted ZIP hash:

```bash
python3 standalone-installer/workflow.py \
  --source online --url 'https://releases.example.org/quangit-release.zip' \
  --sha256 '<trusted-64-hex-zip-sha256>' \
  --commit '<trusted-40-hex-release-commit>' \
  --domain lab.example.com --dry-run
```

`releases.example.org` is a placeholder, **not** a live official release URL.

Developer GitHub source (exact commit; **source only**, no Compose deployment plan):

```bash
python3 standalone-installer/workflow.py \
  --source developer --repo 'https://github.com/OWNER/REPO.git' \
  --commit '<trusted-40-hex-source-commit>' \
  --domain lab.example.com --prepare \
  --workspace /home/operator/qit-dev-review
```

For private repositories the caller needs already authorized read access. The workflow never includes Git credentials in receipts and never runs downloaded scripts.

## Review directory

```text
qit-new-review/                      # mode 0700; created atomically
├── release/                         # verified files + release-manifest.json
├── config/                          # mode 0700
│   ├── compose.json                  # candidate; not run
│   ├── plan.json
│   ├── mongo-bootstrap.js
│   ├── nginx/review-only.conf        # NEVER installed automatically
│   ├── secrets/                      # owner-private; DO NOT COMMIT OR COPY
│   └── ROLLBACK.txt
└── workflow-receipt.json             # mode 0600; no JWT/passwords
```

Developer source reviews have `source/` rather than `release/` and `config/`. Receipt explicitly says `sourceOnly=true`, `readyForComposePreview=false`, `applyAllowed=false`.

### Security properties

- No default execution: no `--apply` option, and no `docker`, `apt`, `dnf`, `systemctl`, `nginx`, SSL or Fleet command is launched.
- For ZIPs, an isolated snapshot is hashed against the **independently trusted SHA-256**, then manifest payload hashes and exact commit are verified. The prepared files are re-hashed before workspace publication. Online transport requires HTTPS and rejects unsafe redirects through the existing distribution module.
- A clean preflight is required *before any transport*. Host identity/port/aaPanel/Fleet state is rechecked after staging and again before publication. Changing conditions block the workflow.
- `--dry-run` leaves no persistent output or secrets. `--prepare` creates secrets only inside a new private directory and atomically publishes it with Linux `renameat2(RENAME_NOREPLACE)`; it fails closed on destination races.
- No overwrite, no adoption of existing Docker or Fleet resources, no aaPanel/Nginx site write. `readyForComposePreview=true` means **a syntactic candidate exists**, *not* an install or a proven image.
- Local tests are mock-backed and demonstrate workflow control-flow only; actual Docker Engine, MongoDB/Redis startup, signed image provenance, SELinux labels, TLS, backups and restore remain **unverified**.

## Tests

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_workflow.py
node --test test/unit/standaloneWorkflow.test.js
```

The next independent-lab gate is to obtain a real signed/pinned QuangIT OCI release and verify a clean VM's Docker Compose start, MongoDB replica set and Redis authentication, HTTP readiness, Nginx/aaPanel behavior and backup/restore. Never use a deleted VPS or production VPS as a substitute.

## Phase 9 signed release evidence

The separate [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md) describes generating a canonical, unsigned release statement from a clean source commit and pre-verified ZIP, then verifying a real Ed25519 publisher signature against an independently pinned public-key fingerprint. Verification **does not** prove the registry image matches the CI source commit, does not build/publish images and never enables `--apply`. The unified `workflow.py` remains review-only; connecting any signed release to an install requires real OCI build provenance, registry checks and independent test acceptance. VPS 3 has been deleted and will not be reused.
