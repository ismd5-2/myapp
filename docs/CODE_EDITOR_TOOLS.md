# Code Editor: Git, terminal and Node.js debugger

## Sensitive actions from 1.106.5

Starting a terminal or debugger, sending terminal input, importing sandbox changes, exporting the whole workspace, publishing and applying require verification in the last five minutes on this session and trusted Admin device. Use a Passkey with user verification or a password with an active authenticator code. Set up a method in your account first if neither is available. A cancelled prompt sends no command. Stop and interrupt remain available after the verification expires. Saving a draft does not renew verification.

Save remains draft-only; Push GitHub remains one explicit batch. Git adds readonly Monaco diffs against the deployed baseline, confirmed per-file discard and the latest 20 commits from the deployed Git SHA. Discard of an added file deletes its saved draft after confirmation. Export/copy anything needed first. Authenticated branch/PR/checks/merge/deployment remain in the existing batch publisher.

## Terminal and debugger

Require layout.code and system.write, recent authentication, CSRF and an audit intent to start the workspace. Every terminal socket input/resize checks both current grants, valid session and recent authentication; commands are not logged. Commands, stdin, output and expressions are not copied into audit metadata. The host accepts only fixed editor-tools ID/action commands through fingerprint-pinned forced SSH. Account bindings and session ids are server-generated.

Start workspace snapshots saved text drafts into a non-root offline Docker container using the exact running app image. Shell, Node.js, npm, Bash, PHP CLI and Git are available. Downloads and remote Git operations are unavailable without network; existing application dependencies are readable in /app/node_modules. The shell uses a real PTY with xterm.js; direct keyboard input, arrow keys, Tab, Ctrl+C, resize and nano are supported. On touch keyboards, tap Ctrl then a letter to send that combination (Ctrl then O saves; Ctrl then X exits nano). The line-input fallback also supplies input to a waiting program. Interrupt/restart terminates the foreground program and shell, resetting the directory while retaining workspace files.

Stop workspace removes the disposable container. Leaving the editor attempts to stop its session. Maximum 2 containers; each has a 60-minute absolute lifetime and 15-minute unobserved idle expiry, 384 MiB RAM, 0.5 CPU, 64 processes, 128 MiB workspace and 32 MiB temporary tmpfs. Base filesystem is readonly, capabilities dropped, no-new-privileges, no published port, host credential, Docker socket or production writable volume. Private source staging is removed after the agent confirms its copy.

Start workspace copies eligible saved text files at the root and under routers, services, middleware, models, views, locales and public or Admin JS/CSS. Full Admin has no snapshot file count, input size or batch quota. The container still needs enough memory and writable space for its copy. Only delegated snapshots are limited to 1,000 files, 2 MiB each and 12 MiB total. Starting a workspace never creates a Git commit. Output retains 64 KiB. Changes remain disposable until Import file into draft: one named UTF-8 file (256 KiB for delegated accounts), no links/traversal/internal metadata, revision comparison against snapshot/last import and history backup. Save unsaved tabs first. Import never pushes; deletions are performed in the editor. Restart workspace to load newer saved drafts.

Debugger uses real Node.js Inspector inside that container. Select a saved .js/.cjs/.mjs entry; click the Monaco glyph gutter to toggle breakpoints before Start. Initial inspector pause appears first; Continue reaches requested breakpoints. Continue/Pause, Step over/into/out, top-frame local variables, up to20 call frames, paused-line highlight and expressions are supported. New breakpoints apply on next debugger start. Stop debugger kills only that process group. No production/browser attach or PHP/Xdebug support.

Realtime uses private account Socket.IO snapshots, filtered on every emission by both current grants, session validity and expiry. Browser HTTP is initial/manual/reconnect synchronization and actions only, without periodic AJAX polling. Host reconciliation is server-side. .tools.json is blocked from ordinary reads/writes/search/download/archive.

## Verification and recovery

Run node --test test/unit/code-editor-tools.test.js and related editor tests. The runtime test executes an actual PTY shell (TTY detection, resize and Ctrl+C) and Node Inspector, asserting breakpoint/step/locals/evaluation. Browser matrix covers Git diff/history and terminal/debugger UI with controlled host transport; this is separate from Docker isolation acceptance. Host tests inspect limits, mounts and network and run actual shell/debugger operations.

Connection unavailable: refresh, then stop/start if the container expired. Import conflict: preserve both contents and resolve explicitly; there is no forced overwrite. Debugger entry must exist in the snapshot; production services/credentials are intentionally unavailable. Use a self-contained entry to debug isolated code. Exact CI/deployment/runtime evidence belongs to the feature PR. No Full CI is dispatched.

EJS files use Monaco tokenization for HTML tags and EJS-delimited JavaScript, while server diagnostics compile EJS without executing it. JavaScript and CSS use existing Monaco diagnostics and Prettier validation/formatting; JS debugging is Node.js only. Runtime is offline and never contains production secrets or production writable mounts.
