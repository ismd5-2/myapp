# Android Agent Automation — S1 API Contract

> Historical foundation document. Current S2 behavior and acceptance: [ANDROID_AUTOMATION_S2_SERVER.md](ANDROID_AUTOMATION_S2_SERVER.md).

Status: S1 foundational code on a separate branch. Script execution and imports are **not** enabled by this change. It does not require an APK update or production deployment.

## Existing capabilities

The standalone Android Agent com.ismd5.agent supports UI inspection, screenshots, element/coordinate tapping, swiping, Unicode input, navigation and stopping its Network Inspector. There is already an authenticated Android device transport on the server. S1 introduces a versioned **server-side adapter** in services/androidAutomationContract.js, which normalizes script-facing names to the existing command validator.

| Script API | Existing wire command | Future script permission |
| --- | --- | --- |
| ui.inspect | inspect | ui.read |
| screen.capture | capture | screen.read |
| ui.tap | tap | ui.control |
| ui.tapElement | tap_element | ui.control |
| ui.swipe | swipe | ui.control |
| ui.typeText | text | ui.input |
| navigation.back | back | ui.control |
| navigation.home | home | ui.control |
| navigation.recent | recent | ui.control |
| network.stop | network_stop | network.manage |

The capabilities manifest is version 1. Script-facing permissions in the manifest are *metadata for the future executor*, not real grants. The adapter does not authenticate or dispatch device commands. Future engine code MUST submit the normalized commands through the existing device service, preserving authenticated session, android.write grant, recent authorization, control lease, one-in-flight constraint, audit log and replay/connection fencing.

## Selector API

locateElement(snapshot, selector) searches an already validated UI snapshot. A selector must contain a nonempty resourceId, text, contentDescription or class. It supports exact or contains matching, enabled/clickable checks, and an explicit occurrence index when there are duplicates. Unknown properties and regex expressions are rejected. Ambiguity is an error, never a random click. Password elements are excluded. The helper readText returns redacted, nonempty visible text. tapFromSnapshot returns a tap_element command bound to a snapshotId and elementId, and the Android Agent still verifies a fresh UI snapshot at execution time.

No script should hold snapshots indefinitely or assume it can control a device using a received snapshot alone. The future engine must bind snapshots to the device, run ID, active connection and authorized session; stale snapshots must fail, not silently hit a different element.

## Not yet supported

The following are listed as planned rather than implemented: app.isForeground, app.launch, app.ensureForeground, ui.waitFor, ui.scrollIntoView, screen.ocr, network.getFlows, http.send, script.sleep. They require server-side orchestration, additional Android API and/or explicit per-script permissions. The Agent will NOT accept an arbitrary shell command. Network Inspector currently exposes only network metadata; it does not decrypt HTTPS.

## Next phase S2

1. Versioned package manifest for JavaScript/JSON/YAML scripts with import validation and requested scopes.
2. Restricted VPS JavaScript runtime with execution deadlines and no direct shell, filesystem, process, module loading, network or raw device socket.
3. Server-side authorization for each action, device locks, cancellation, bounded loops/steps and explicit approval for sensitive operations. No raw passwords, tokens, notification bodies, screenshots or UI trees in persistent logs.
4. Clear run results for success, failure and unknown outcomes; no automatic retry of non-idempotent device actions.
5. Tests for malicious imports, stale snapshots, app-switches, revoked access, disconnections and failed actions.

## Validation

Targeted: node --test test/unit/android-automation-contract.test.js test/unit/android-protocol.test.js

Fast CI: node scripts/ci-fast.js (on a checkout of this branch with a fresh origin/main).

No Full CI. Physical Android testing is still needed for UI behavior. Do not merge or deploy if CI is failing.
