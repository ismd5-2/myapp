# Android Automation S2 — Server Workflow Engine and Admin API

## Status / isolation

This is a server-side **draft** stacked on S2A PR #133 and S1 PR #132. All changes are under `services/`, `models/`, `routers/`, `test/` and `docs/`. **Nothing inside `android/agent/` is edited, rebuilt or deployed.** Another workstream owns the APK.

S2 provides strictly validated **declarative workflow** import: JSON, a safe YAML subset, and JavaScript files containing only a static `export default { ... }` **JSON object literal**. The JavaScript text is parsed as JSON and **never evaluated**. Arbitrary JavaScript statements, functions, expressions, loops, package imports or `eval` remain **disabled** until a separately hardened/isolated JS execution service exists. The executable domain-specific conditional and finite-loop forms are `ifText` and `repeat` in the workflow schema.

## Admin HTTP API (requires existing auth + admin policy)

Mounted under `/api/admin/android-automation`. No production deployment has been performed.

| Method | Route | Meaning |
|---|---|---|
| GET | `/capabilities` | Current supported Agent operations and supported import formats | 
| POST | `/validate` | Validate JSON workflow without importing or running it | 
| GET | `/runs` | Up to 20 redacted run receipts for the current operator's login session |
| GET | `/runs/:runId` | Redacted single run receipt for the same operator/session |
| GET | `/` | Paginated metadata-only script catalog, 20 per page; `cursor` |
| GET | `/:id?revision=N` | Script at current or retained prior revision |
| GET | `/:id/export?format=json\|js` | Download source text for a retained revision; JS export is a static JSON module |
| POST | `/import` | Import JSON workflow or safe `{format, source}` (JSON/YAML/static JS); initially disabled |
| PUT | `/:id` | Compare-and-swap workflow/source edit with `expectedRevision`; **disables** modified script pending approval |
| POST | `/:id/enabled` | Explicit enable/disable with `expectedRevision` |
| POST | `/:id/run` | Run an **enabled**, matching revision on specified `deviceId` |

Mutations and execution require **recent reauthentication** and existing `android.write` admin permission. Read operations require `android.read`. Imports, edits, enable/disable and runs are audit-logged (script ID / digest only, not extracted screen text). API endpoints rate-limit import/edit/run. The execution response may contain selected screen text; keep it within the authorized session, never log or forward by default.

Example import body:

```json
{
  "workflow": {
    "formatVersion": 1,
    "id": "demo_inspection",
    "title": "Example inspection",
    "scopes": ["ui.read", "ui.control"],
    "steps": [
      {"type": "readText", "selector": {"resourceId": "abc.xyz:id/status"}, "output": "status"},
      {"type": "tapElement", "selector": {"text": "Details"}},
      {"type": "sleep", "ms": 750}
    ]
  }
}
```

Enable: `{"expectedRevision":1,"enabled":true}`. Run: `{"revision":1,"deviceId":"<existing Android device Mongo ObjectId>"}`.

## Source import examples and limitations

```json
{
  "format": "yaml",
  "source": "formatVersion: 1\\nid: demo_import\\ntitle: Demo Import\\nscopes:\\n  - ui.read\\nsteps:\\n  - type: readText\\n    selector:\\n      text: Ready\\n    output: status"
}
```

A `.js` source file may contain `export default {"formatVersion":1,"id":"...","title":"...","scopes":[...],"steps":[...]};` and nothing else. This format is intentionally **not a JavaScript sandbox**. It is suitable for editing a declarative workflow in a code editor and re-importing without modifying APK or Admin Dashboard source. It **cannot** execute general JavaScript code. YAML is limited to safe two-space indentation, maps, arrays and scalars; advanced YAML tags, aliases, anchors, comments after values and flow constructs are rejected. Unknown fields, executable commands and unsupported operations fail validation.

## Conditions and finite loops

Alongside `command`, `sleep`, `readText` and `tapElement`, the S2 JSON runner supports:

```json
{
  "type": "ifText",
  "selector": {"resourceId":"abc.xyz:id/status"},
  "operator": "equals",
  "value": "Active",
  "then": [{"type":"tapElement","selector":{"text":"Details"}}],
  "else": [{"type":"sleep","ms":1000}]
}
```

```json
{
  "type": "repeat",
  "times": 3,
  "steps": [{"type":"sleep","ms":500}]
}
```

Validation is recursive (max depth 4), finite (repeat 1–10), and checks worst-case expanded steps (60) and sleep budget (30 seconds). The `ifText` decision uses a fresh, authorized UI inspection. Scripts cannot contain arbitrary JavaScript, eval, shells, loops without a declared upper bound or unapproved HTTP destinations.

## Run receipts and privacy

S2 stores a minimal MongoDB `AndroidAutomationRun` record for each attempted execution. A run stores the workflow ID/revision, device reference, operator/session binding, state (`running`, `succeeded`, `failed`, `unknown`), the latest step path/type/status, safe failure category and timestamps. Records expire automatically after seven days. On success the API returns the original `runId` and any selected outputs **only to the authorized caller**; those outputs are **never stored in run receipts**.

The `/runs` endpoints require `android.read` plus the **same actor and authentication session** that initiated the run. Explicit `android.write` and recent reauthentication are required to execute; no separate scope was silently granted.

After a server crash, unfinished receipts older than the 120-second runtime deadline plus 60-second grace are reconciled to `unknown` when that operator retrieves run history. This is scoped to the originating actor and login session; it does not retry the device action. Never infer that a stale `running` means success. No automatic retry is allowed after an unknown device outcome.

## Live execution safety

- Authorized session and existing device control lease must be present or claimable; it is never stolen from another session.
- A **MongoDB-backed exclusive device script lease**, bounded to 135 seconds, prevents concurrent S2 workflows across server instances. Only the same lease token may release it.
- During an active script lease, the normal manual Android command API is fenced, including commands from **the same login session**. A trusted internal non-serializable request proof is required for commands from the active script runner; client-supplied request bodies, headers or parameters cannot provide that proof.
- Both `ui.read` and `screen.read` script operations require a live `android.read` grant in addition to `android.write`. The active AuthSession and the script's enabled/revision state are rechecked before returning extracted text.
- The engine checks active AuthSession, admin grants, matching connection ID, script enable state and script revision before each dispatch. A script disabled/revised mid-run cannot send further commands.
- All commands pass through existing `androidDevices.dispatch`, which preserves command auditing, authenticated device transport, controller lease, single in-flight command and replay checks.
- Each command first returns `running`; S2 waits for the persisted `AndroidCommand` receipt to become `succeeded`. A `failed`, `unknown`, disconnect or timeout **stops the script**; never assume delivery equals success and never automatically retry a possibly performed click.
- Each UI inspection uses a command-specific, session-bound `automationSnapshot` lookup. Snapshots are not persisted in script/run history and tapElement is bound to the snapshot identifier; the APK must still verify UI freshness.
- Workflow limits: 60 steps, 128 KiB JSON, 30 seconds total sleep, 120 seconds runtime. Unknown properties and commands are denied. Password nodes are redacted by the existing S1 protocol.
- Cancelling HTTP disconnect prevents scheduling **further** steps. It cannot undo an already dispatched device operation; its outcome may remain unknown.
- JS execution, arbitrary shell, general HTTP/webhook endpoints, automation of OTP/money transfer and disabling of TLS protections are not enabled.

## Tests and acceptance

Targeted Node tests:

```sh
node --test test/unit/android-automation-contract.test.js \
  test/unit/android-automation-workflow.test.js \
  test/unit/android-automation-device-host.test.js \
  test/unit/android-automation-scripts.test.js \
  test/unit/android-protocol.test.js
```

### Latest isolated VPS1 validation (2026-10-21)

- Focused S1/S2 tests passed: **40/40** before the latest screenshot-grant regression test, which must be rechecked before approval.
- Syntax, Prettier, project static checks and release hygiene passed in an isolated archive. No production working-tree files were modified.
- The repository's `ci-fast.js` path was invoked in an isolated snapshot using local `npm`/`npx` compatibility shims because neither binary is installed on VPS1. It ran the broad unit suite due the changed `routers/index.js`. Result: **777 passed / 44 failed / 821 total**. Examples include missing `@aws-sdk/client-s3`, `@simplewebauthn/server`, `postcss-value-parser` and a Worker `--permission` incompatibility with the installed Node 22.12.0. These failures are not conclusively attributed to S2; they require a clean dependency-complete CI environment and comparison against the base branch. **Fast CI is not PASS.**
- GitHub PR workflows are not triggered for this stacked Draft PR; a proper server CI acceptance run remains required.

Remaining integration gates:
1. Check complete Fast CI / GitHub PR checks.
2. Run a controlled Android Agent + server acceptance test **after** the other APK workstream is finalized and user explicitly authorizes integration.
3. Validate multi-instance Mongo locking, actual ADB UI snapshot timestamps, stalled commands, stale session, disconnect and busy device at runtime.
4. Add a production-ready isolated JavaScript interpreter/container and reject dynamic code until then.
5. Build Script Manager GUI, packages, visual editor, scheduler/webhooks in subsequent phases; do not claim these exist merely because the API is mounted in source.

**Do not merge/deploy as a production-ready unrestricted script automation system before those gates pass.** No Full CI has been requested.
