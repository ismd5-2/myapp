# Admin Code editor v1

Entry: /admin?tab=core&coreTab=codeEditor under Advanced System; legacy /admin?tab=codeEditor remains supported. This feature is independent of UI7/UI8/UI9.

## Behavior

Metronic shell, lazy locally hosted Monaco 0.57.0; account-private server workspace. Browse folders, create files/folders, upload up to 20 files sequentially, rename/move/copy, download files/export draft ZIP, and extract ZIP into a new destination. Existing paths are not overwritten. Only empty folders can be deleted. Multiple tabs retain Monaco models, unsaved edits and view positions. Save uses Ctrl/Cmd+S or toolbar; departure/close warns about unsaved content. File contents are never inserted as HTML or executed.

Syntax check/format use the installed Prettier parser where supported. EJS compile validates generated syntax without rendering. PHP uses php -n -l only when PHP is installed; the production Node image has no PHP and reports unavailable. Unknown types remain editable with truthful unavailable diagnostics. This is syntax checking, not runtime debugging, a PHP language server, EJS IntelliSense or full VS Code extension compatibility. Monaco provides its built-in language features and local search/replace.

Project search is literal case-insensitive, capped at 100 lines. Large/binary/non-UTF-8 files are downloadable instead of editable. Conflict feedback retains local edits and asks for explicit Reload; no force overwrite. Prior versions load into the tab as an unsaved draft; Save commits restoration. Ten prior versions per original path, including pre-delete content, are kept on disk. Renaming migrates path history. No trash/undelete UI in v1; use the authenticated version API or administrator recovery for deleted paths.

## Source drafts versus running source

The original seed endpoint works only on an empty workspace, but the Admin Sync system source control can safely reconcile an existing workspace. It preserves modified draft files, refreshes only untouched files and new deployed files, flags both-sided conflicts and blocks Push GitHub until each conflict is explicitly resolved. Source and Keep draft resolution are chosen per path; choosing deployed content backs up the saved draft in file history. Clear entire draft first exports the regular draft ZIP, requires a typed DELETE confirmation, a server-side workspace revision match and no active publication or terminal workspace. Clearing removes all files, directories, version history and workspace metadata for the current owner only; the downloaded ZIP does not contain hidden metadata/history. Copy system source copies root source/text files plus routers, services, middleware, models, views, locales (excluding runtime), public/js and public/css (individual files up to 2 MiB). It intentionally does not copy the complete Git repository, dependency/vendor tree, secrets, uploads, installed-addon data or Android projects. ZIP exports the workspace contents and is not a full production backup or automatically deployable release.

Editing/saving is real persistent filesystem editing in a private draft. It does not patch the running container, commit Git, run arbitrary commands or deploy. In v2, explicit Push GitHub sends one saved batch through the existing repository/CI/release workflow (CODE_EDITOR_PUBLISH.md). This prevents an in-browser save from silently bypassing concurrent development and existing release gates.

## Authorization and persistence

Every route including vendor/check/format requires auth + layout.code through Permission Engine. This is stronger than system.read/layout.read; it avoids granting source access to monitoring-only administrators. Mutations additionally require recent-auth (5 minutes), global CSRF, route rate limiting and a successfully persisted audit intent. Audit logs exclude file contents/upload payload. Workspaces are addressed only by authenticated user ID; no client-supplied owner/root.

Default root: ADDON_ROOT/code-editor or repository addon-data/code-editor. Existing addons_data Docker volume persists this state across image replacement and is included in runtime backups by services/backup.js. CODE_EDITOR_ROOT is an optional process override for tests/custom deployments, not wired to Compose by default. Keep outside static web roots, preserve node ownership, and back up the volume. Rollback application source retains drafts.

v1 explicitly rejects mutations when CLUSTER_EXPECTED_NODES > 1; shared HA coordination is not implemented. Per-account filesystem locks serialize mutations across requests/processes on the same filesystem. Locks are removed in finally; after abrupt power/process failure, stop all app processes, back up the affected account workspace, verify no writer remains and remove only its .lock directory before restart. Never remove an active lock.

## Limits and archive boundary

UTF-8 editing/check/format: 2 MiB/file. Upload/download file: 12 MiB. Workspace contents: 64 MiB and 4000 entries. History is separate from the workspace content quota and retains up to 10 versions per path; include it in disk monitoring and backups. Search capped at 100 matches. ZIP extraction streams into hidden staging, validates names/types/sizes/count, rejects encrypted/symlink/traversal entries and promotes only the complete extraction. Failure removes staging and the lock. Uploads and file creation use exclusive writes; saves use atomic same-directory rename and SHA-256 compare-and-swap. ZIP is not executed or published.

## Validation

- test/unit/code-editor.test.js: actual temporary filesystem, concurrent saves/CAS, per-owner isolation, history, binary operations, symlink/traversal, ZIP cleanup/export, seed exclusions and parsers.
- test/browser/code-editor.browser.test.js: real app, Mongo37309/app_ci_code_editor/directConnection, actual local Monaco with CSP, vi/en × light/dark × 320/390/1280, file/tab/edit/check/format/save/conflict/history/cleanup and HTTP permissions/CSRF/recent-auth.
- node scripts/check-admin-guides.js plus Fast CI are release gates.
- No Full CI or physical-phone certification requested. Exact local/PR/main/deploy/runtime results are recorded in the release PR, separately from implementation.

Operational examples and all controls are documented in vi/en core_help.codeEditor and available through the contextual guide button.
