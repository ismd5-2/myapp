# Android Agent Automation — S2A: bounded workflow foundation

> Historical foundation document. Current S2 behavior and acceptance: [ANDROID_AUTOMATION_S2_SERVER.md](ANDROID_AUTOMATION_S2_SERVER.md).

**Status:** implementation and tests on a stacked branch based on S1 (PR #132). **Not connected to production routes, not running on any device, and not an arbitrary JavaScript interpreter.**

This increment implements the first part of S2 safely: a strict, declarative **JSON workflow validator and sequential runner**. No APK or Dashboard changes are required for the source addition; actual scheduling/import UI and server wiring are separate work.

## Example workflow

```json
{
  "formatVersion": 1,
  "id": "check_app_demo",
  "title": "Inspect and tap a demo application",
  "scopes": ["ui.read", "ui.control"],
  "steps": [
    {
      "type": "readText",
      "selector": { "resourceId": "abc.xyz:id/state" },
      "output": "state"
    },
    {
      "type": "tapElement",
      "selector": { "resourceId": "abc.xyz:id/details" }
    },
    { "type": "sleep", "ms": 1000 }
  ]
}
```

Selectors are exact by default, can select by resourceId, text, class or contentDescription and optionally use contains/match or a specific occurrence. Ambiguous results fail rather than clicking a random target. Every tapElement takes a **fresh UI snapshot** and submits a snapshot-bound tap; the Android device must still revalidate the snapshot when executing.

### Supported steps

- `command`: only S1 advertised operations, validated with the existing Android wire protocol.
- `readText`: fresh inspection; non-password text into a run-local named output (never included in telemetry).
- `tapElement`: fresh inspection, resolve a unique clickable+enabled element, issue snapshot-bound tap.
- `sleep`: bounded local pause.

Not yet available: app.isForeground, app.launch/ensureForeground, conditions and branches, loops, JS/YAML import, HTTP or webhooks, OCR, scheduler, UI builder, APK-side offline runtime.

## Boundaries / execution contract

`validateWorkflow(input)` validates version, IDs, title, declared scopes, step types and argument bounds. Max 60 steps, 10 seconds per sleep, 30 seconds total sleep and 128 KiB serialized import. Unknown keys and operations, prototypes, duplicate outputs and missing permission declarations are rejected.

`runWorkflow(input, host)` requires trusted `authorize` and `dispatch` callbacks plus a UUID runId; it **never** talks to devices directly or treats declared scopes as permission grants. For every command (including implicit inspection for reads/taps), `authorize` must confirm the actual authenticated user's grant. The dispatch adapter MUST enforce the existing Android device service's authenticated session, device authorization, active connection fencing, control lease, one-in-flight limit and audit. All actions are serialized. Cancellation and runtime deadlines stop scheduling further actions; a timed-out device action's outcome can be **unknown**. It is never automatically retried.

`onEvent` receives only runId, scriptId, index, step type and started/completed status; it is not passed UI text, password fields, command args or screenshots. The `outputs` result may include personal data and must stay inside the authorized run context; it is not safe to persist blindly or forward to a webhook. The underlying S1 selector excludes password nodes but cannot classify every other sensitive text field.

This module does **not** constitute a safe JavaScript sandbox. Do not pass untrusted JavaScript to Node `vm` or `eval`. Later S2B requires a separately isolated runner with resource limits, API allowlists and secret isolation; imports must require approval of scopes and destinations. Dangerous financial/account actions must require explicit user consent.

## Tests / deploy

Targeted test command:

```sh
node --test test/unit/android-automation-workflow.test.js test/unit/android-automation-contract.test.js test/unit/android-protocol.test.js
```

Fast CI according to the project's `scripts/ci-fast.js` on the branch; do **not** run Full CI.

Before integration: add a device-session-bound dispatcher and per-run authorization store, plus e2e tests for revoked grants, UI changes, multi-device locking, stale snapshots, lost connections, and unknown acknowledgements.

**Do not merge into production or present this as a complete Script Manager until those connections are implemented and verified.**
