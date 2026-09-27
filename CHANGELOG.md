# Changelog

## 1.2.0 - Canonical Legacy Frontend
- Mirrored the complete frontend path structure from `first_app.zip`.
- Removed the separately-developed new frontend tree.
- Made `views/themes/default/container.ejs` the active shell.
- Adapted legacy frontend paths to current Auth/CSRF/i18n/realtime APIs without restoring obsolete crypto or banking logic.
- Added legacy frontend path and release hash manifests.

## 1.1.0 - Legacy Frontend Migration
- Restored the legacy Metronic visual shell from `first_app.zip` / `views/themes/default/container.ejs`.
- Migrated required global CSS/JS/font bundles while preserving the current backend and security model.
- Reconnected navigation, notifications, language/theme controls and Auth forms to current APIs.
- Excluded Banking, demo-only navigation and obsolete RSA/AES request crypto.
- Added frontend migration manifest and regression gates.

## 1.0.0 - 2026-09-27

- Final release QA and critical-flow E2E release gates.
- Removed unused legacy static Admin frontend; EJS/Admin v2 is the single implementation.
- Fixed `.env.example` Mongo host to match the Compose `mongodb` service.
- Added release hygiene regression tests and v1.0.0 release checks.
- Banking functionality remains intentionally excluded.

## 0.12.0 - Phase 12

- Added BSON-safe backup v2, guarded restore and automatic rollback checkpoint.
- Added production deployment/rollback guidance for aaPanel, Nginx and Docker Compose.
- Added backup format regression tests and restore safety rules.

All notable changes to QuangIT are recorded here. Releases use Semantic Versioning and Git tags (`vMAJOR.MINOR.PATCH`).

## [Unreleased]

### Added
- Migration completeness checklist and release workflow.
- Maintenance mode driven by dynamic config (`maintenance`, optional `maintenance_retry_after`).
- Release verification script and Git-friendly release documentation.

### Security
- Banking functionality remains intentionally excluded.

## [0.11.0] - 2026-09-27
- Phase 11 checkpoint.
