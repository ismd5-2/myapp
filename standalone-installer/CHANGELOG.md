# Standalone Installer history

## v0.1.0 — 2026-11-03

- Initial read-only Bash TUI and Docker Compose dry-run planner.
- Ubuntu/aaPanel/Nginx/port/resource/ownership conflict detection.
- JSON report, explicit exit codes and isolated fixture-based unit tests.
- No installation/apply mode, no VPS Fleet or Load Balance integration.

## 0.2.0-preview — 2026-11-03

- Introduces independently SHA-256-pinned online HTTPS ZIP retrieval, checksum-checked offline ZIP preparation, exact-commit GitHub Developer source, CLI and terminal source selection, and reproducible release ZIP packaging.
- Adds optional Docker image tar inventory and immutable OCI registry digest metadata; no image pull/load/build or app installation is performed. Offline package completeness is not deployment certification.
- Archive traversal, symlink, duplicate entries, altered bytes, overwrite, unpinned registries and unsafe source URLs fail closed. Phase 1 aaPanel/Nginx dry-run remains the host gate. Production deploy and VPS fleet are untouched.

## 0.3.0-preview — 2026-11-03

- Add deploy_engine.py with verified staged-release inputs, exact commit and registry digest checks, automatic read-only host preflight and no-apply Docker Compose generator.
- Generate private MongoDB/Redis credentials, isolated volumes/networks, default-disabled Fleet topology and a review-only aaPanel/new-site Nginx proxy candidate. Add targeted tests. **Do not use generated artifacts for production deployment** until tested with real Docker/Mongo/Redis/HTTPS and backup/restore drills.
