# Android Automation S2 — workflow engine

Updated 2026-10-21. This release consolidates S1 #132, S2A #133, S2 server #135 and uncertain-receipt fencing #138 onto main's Android Agent **0.6.1/code8** baseline. It does not change the APK. S3's Dashboard Script Manager remains separate in #137.

## Implemented

- Versioned Mongo script catalog: import, schema validation, edit with revision CAS, enable/disable, export and retained revisions. New or edited scripts are disabled until explicitly enabled.
- JSON and safe YAML workflows: command, readText, fresh snapshot-bound tapElement, sleep, ifText and bounded repeat.
- Executable JavaScript in a dedicated QuickJS WebAssembly interpreter in a worker. Code receives only a serialized step bridge; it has no Node process, environment, filesystem, network, package loader or host object.
- Every JavaScript bridge call reuses the JSON validator, declared scopes, live session/grant checks, device ownership, receipt gating and cumulative budgets. A script cannot catch a failed or uncertain command and continue dispatching.
- Mongo device leases work across processes. Manual commands, even from the same login session, cannot overlap an active script. Uncertain dispatch retains the lease until expiry.
- Minimal run receipts, scoped to actor AND login session, expire after seven days; screen text, selectors, screenshots, code and outputs are never stored in run history. Stale runs reconcile to unknown, never retry.

## Use

Admin API base: `/api/admin/android-automation`.

| Method / route | Behavior |
|---|---|
| GET /capabilities | Supported operations, formats and interpreter |
| POST /validate | Check import/schema without running device actions |
| GET / | Cursor catalog, 20 rows per page |
| GET /:id?revision=N | Current or retained revision |
| GET /:id/export?format=json or js | Downloadable source envelope |
| POST /import | Import disabled script |
| PUT /:id | Save new revision with expectedRevision; disables script |
| POST /:id/enabled | Explicit enabled flag with expectedRevision |
| POST /:id/run | Run matching revision on deviceId |
| GET /runs and /runs/:runId | Current operator AND login-session receipts |

Read routes require android.read. Mutations require android.write, recent reauthentication, CSRF for cookie authentication and audit. Execution also requires android.read through the catalog and for UI/screen reads. Import/edit/run are rate limited. Validation checks schema; JavaScript syntax and program behavior are checked inside the interpreter at execution.

Import a workflow object using `{workflow: ...}`, or a file using `{format:"js",source:"..."}`. A JavaScript file begins with one JSON metadata line:

```js
// @automation {"formatVersion":1,"id":"demo_inspection","title":"Demo inspection","scopes":["ui.read","ui.control"]}
const status = api.readText({resourceId:"example.app:id/status"});
if (status === "Ready") api.click({resourceId:"example.app:id/details"});
for (let i=0; i<3; i++) api.sleep(250);
```

api methods are **synchronous within QuickJS**, while device operations are awaited and serialized by the host. Do not use async/await, Promise jobs or imports. Supported calls:

- api.readText(selector): sanitized text; password nodes excluded.
- api.click(selector): new inspection plus snapshot-bound tap.
- api.sleep(ms): bounded delay.
- api.command(operation,args): existing advertised Android command.
- api.step(step): any validated JSON workflow step, including ifText/repeat.

JSON export retains the JavaScript source in a javascript field alongside formatVersion, id, title and scopes; steps and javascript cannot be mixed. Legacy `export default <JSON object>` files remain compatible. Imported JS is not executed during validation or saving.

Enable body: `{expectedRevision:1,enabled:true}`. Run body: `{revision:1,deviceId:"<registered device ObjectId>"}`. Reusing an uncertain run is deliberately unsupported; inspect the device before starting a fresh run.

## Limits and failure handling

60 executed steps, 30 seconds total sleep, 10 seconds per sleep, 120 seconds wall time, 128 KiB import. JavaScript has a 2-second interpreter execution-time budget excluding device waits, 8 MiB QuickJS allocation accounting plus a **hard 16 MiB fixed WebAssembly linear-memory ceiling**, 256 KiB interpreter stack and at most two workers per application process. Worker termination prevents loops from blocking the web-server event loop.

The fixed WASM ceiling is required even with QuickJS allocation limits: the memory-exhaustion regression covers allocations that can bypass interpreter accounting. Node worker heap limits alone do not bound WebAssembly memory.

Before each dispatch: verify active AuthSession, current grants, enabled/matching script revision, matching connection ID, script lease and control lease. Every command goes through androidDevices.dispatch and waits for its persisted AndroidCommand receipt. Cancellation, disconnect, missing receipt, changed connection or deadline stop dispatching. An error after possible dispatch is recorded as unknown and preserves the script lease. No automatic retry.

HTTP disconnect cancels further steps; it cannot undo a delivered action. Outputs are returned only to the still-authorized initiating session and are not written to receipts or audit metadata.

No HTTP/webhook destination access, shell, scheduler, OCR or offline APK engine is part of S2. Those belong to later phases. S3 UI is not included in this release.

## Verification

Local VPS1 in isolated Docker environments, separate from production data:

- QuickJS interpreter regressions: 10/10 pass, including live read/branch/click, no Node escape, infinite loop, hard-memory exhaustion/recovery, scope/protocol limits, 60-step budget, uncertain outcome, cancellation unsupported async jobs and redacted malformed bridge errors.
- Mongo/API acceptance: 2/2 pass, no skip. Includes two real child processes racing for a Mongo lease, stale-token fencing, actual HTTP authentication/CSRF/recent-auth, revision race, real Socket.IO agent protocol fixture, persisted grant revocation mid-run, receipt completion, unknown result, manual fencing and session-private history.
- Full related unit suite / Fast CI and exact-head GitHub checks are recorded in the release PR.
- The Socket.IO agent fixture is not a physical Android device. Physical 0.6.1 acceptance must be reported separately from these test results.
- No Full CI was requested or run.

Run related tests:

```sh
node --test test/unit/android-automation-*.test.js test/unit/android-protocol.test.js
MONGO_URI=mongodb://127.0.0.1:27017/app_ci node --test --test-concurrency=1 test/integration/android-automation-mongo.test.js
```

The integration tests only accept the exact disposable app_ci URI and use app_ci_s2_* databases. The dedicated Android Automation GitHub workflow runs them with a disposable Mongo 7 service (Mongo 8 currently refuses the runner kernel 6.19, upstream SERVER-121912); local acceptance uses Mongo 8. They must never be pointed at production.
