# Android Automation S3 — Script Manager UI (server only)

**Status:** Draft UI implementation stacked on S2 PR #135, which itself depends on S2A #133 and S1 #132. This is not a production deployment; another workstream owns the Android Agent APK. No file under `android/agent/` may be edited or merged from this workstream.

## Navigation

Admin Dashboard → **Android Agent** → **Automation Scripts**. The shared AdminModuleRegistry lazily loads `public/js/admin/automation.js` for the `automation` view; access requires the existing `android.read` administrative grant. Mutating actions require `android.write` and server-side recent authentication.

All visible labels use editable `android_automation.*` i18n keys in `locales/vi.json` and `locales/en.json`. UI follows Metronic compact cards, table styles, dynamic lazy module loading, and infinite scroll (80% threshold).

## Implemented frontend

- Paginated script list and searchless stable latest version metadata.
- Code editor using a text area (JSON, limited YAML and static JS module), local file import up to 128 KiB, client-side JSON syntax check, server-side `/validate`, import to the versioned server catalog.
- Existing script opening, compare-and-swap editing, revision preview, export to JSON / static JS source, enable/disable with confirmation and recent auth.
- Device selector using existing Android device list, explicit run confirmation, no blind retry on unknown device action, run result shown only in this page without persisting outputs to browser storage.
- Operator/session-scoped run history via S2 API; disabled controls for users without `android.write`.
- No `innerHTML` injection, no JavaScript execution in the browser editor, no changes to Android APK or Android wire protocol.

## Source import limitations

JS source import supports only a static `export default <JSON object>` module; the server does **not execute** arbitrary JavaScript. YAML parser intentionally accepts a safe, limited subset and rejects advanced tags/aliases. Full JS sandbox is an outstanding S2 infrastructure/security gate.

## Tests

```sh
node --test test/unit/android-automation-dashboard.test.js \
  test/unit/android-automation-import.test.js \
  test/unit/android-automation-workflow.test.js \
  test/unit/android-automation-scripts.test.js \
  test/unit/android-automation-run-history.test.js \
  test/unit/android-automation-lease-guard.test.js \
  test/unit/android-automation-device-host.test.js \
  test/unit/android-automation-contract.test.js \
  test/unit/android-protocol.test.js
```

**53/53 targeted tests PASS** in isolated source copy from this branch; Node syntax and changed-file Prettier checks PASS. No Full CI. A browser-backed Admin acceptance test and clean GitHub Fast CI are still needed; the previous broad unit suite on VPS1 was blocked by incomplete Node dependencies.

## Pre-merge gates

- Complete S2 safety/runtime review and clean Fast CI.
- Browser acceptance for upload/preview/revision enable/run/history with mocked Android transport, including cancellation and unknown states.
- Check user/role permissions on live Admin Dashboard and MongoDB consistency under concurrent edits.
- Do not integrate with Android APK, run actions on a real device, or deploy production until the other APK workstream finishes and the user explicitly approves integration.

S4 Visual Workflow Builder, S5 Scheduler/Webhooks, S6 packages and S7 offline/multi-device orchestration are still separate stages. This S3 UI is a source-only functional foundation, not a completed product deployment.
