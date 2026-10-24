# A4 native updater acceptance — 24/10/2026

The real APK completed a foreground **0.5.0-Morphe/code12 → 0.5.1-Morphe/code13** upgrade on the stable AOSP API35 emulator through the app's public HTTPS feed and Android's normal installer. This was an operator-driven UI acceptance run, separate from the earlier unattended12-check guest smoke. No `adb install` was used for the upgrade to13. The only fresh installation was the authorized disposable0.5.0 baseline.

[Result receipt](evidence/android-a4-updater-20261024/results.json), PNG/XML pairs and [installed APK verification](evidence/android-a4-updater-20261024/installed-apk-verification.json) preserve the observed flow. Ready/install-consent/install-success screenshots were visually inspected. Raw evidence remains on VPS2 at `/opt/ismd5/native-a4/evidence/updater-20261024`; the emulator was stopped after acceptance.

## Environment and identity

Use the reproducible stable AVD profile in [ANDROID_A4_STABLE_EMULATOR.md](ANDROID_A4_STABLE_EMULATOR.md): native-a4-stable-api35, emulator-5562, official API35 AOSP x86_64 rev2, Emulator37.2.12, KVM,320×640/160dpi, software rendering, guest Vulkan off,30Hz, two CPUs and2560MiB actual guest RAM. Animation scales0; no parallel heavy build. This is functional QA, not performance measurement.

| Artifact | Identity |
| --- | --- |
| Baseline | com.ismd5.app,0.5.0-Morphe/code12,11,690,048 bytes |
| Baseline SHA-256 | 8688e68a50b00546fb9dfc5e96d8240ea160cf21a0e875865539977df63cba3d |
| Candidate/installed | com.ismd5.app,0.5.1-Morphe/code13,11,441,455 bytes |
| Candidate/installed SHA-256 | d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16 |
| Shared signer SHA-256 | 8d85dba69624487c8ef86b849b4c58f51f7238833108062eeb89c5960d6c3860 |
| Public feed | https://test.quangit.pro/api/updates/native/latest.json |

The gate verified the baseline before fresh installation; [preflight](evidence/android-a4-updater-20261024/baseline-preflight.json) and [installation](evidence/android-a4-updater-20261024/baseline-install.txt) are retained. An earlier preflight was blocked while Android boot was incomplete, with no installation attempted. It remains in `/opt/ismd5/native-a4/evidence/updater-install-050`. No original A3/Agent/TWA key or binding was changed.

## Observed sequence

| Step | Evidence | Outcome |
| --- | --- | --- |
| Open0.5.0 and discover feed | 01-update-offer.xml/png | Version0.5.1 offered |
| Tap Download update | 02-download-permission.xml/png | Normal notification consent shown; Allow selected |
| Verify download and request install-source permission | 03-after-notification-permission.xml/png; downloaded-apk-sha256.txt | Own-app cached APK hash matches public candidate; Allow from this source selected in Android Settings |
| Return and tap Install update | 04-ready-to-install.xml/png | Explicit install action required after permission handoff |
| Android stages APK and asks permission | 05-android-update-confirmation.xml/png;06-android-update-consent.xml/png | Android asks “Do you want to update this app?”; Update selected |
| Installer completes | 08-installed.xml/png;after-package.txt | App installed; code13 and installerPackageName=com.android.packageinstaller |
| Tap Open | 09-reopened.xml/png | Native guest login screen returns |
| Check status and manually recheck | 10/11/12 XML/PNG | Current version0.5.1-Morphe; You are up to date |

The installed base.apk was located with Android `pm path`, pulled read-only and independently checked with SHA-256 and apksigner. Its bytes and signer match the downloaded candidate. Both the before/after package snapshots have the same firstInstallTime. A benign file marker created in the disposable app's files directory before Update survived; this certifies retention of that local test file, not an authenticated session or all settings. On reopen, updater state became current, the old manifest was removed and the cached downloaded APK was cleaned up.

## Reproduce

Start the stable AVD and wait for sys.boot_completed=1. On this disposable emulator only, with fresh-install deletion already authorized:

```bash
bash scripts/android-native-a4-device-gate.sh \
  --apk /opt/ismd5/artifacts/ismd5-native-0.5.0-morphe-debug.apk \
  --profile review --serial emulator-5562 --fresh-install \
  --out /opt/ismd5/native-a4/evidence/new-updater-baseline
/opt/android-sdk/platform-tools/adb -s emulator-5562 shell am start -S -W \
  -n com.ismd5.app/.MainActivity
```

Confirm the public feed still advertises a higher compatible version; do not edit production metadata to manufacture the expected result. Follow the observed UI actions above, capturing fresh hierarchy/screenshots at stable states. Select only this native app's notification/install-source controls. The test used observed package/label/clickable bounds, not hard-coded global coordinates. Never suppress Android's installation consent or use adb install for the upgrade being certified. Query installed version, verify installed bytes/signer, reopen, then check current status. Stop only this QA emulator when finished. Each gate invocation needs a new output directory.

## Limits and remaining work

Later consent/cancel/retry/cache-integrity and actual progress rendering evidence is recorded in [ANDROID_A4_UPDATE_CONSENT.md](ANDROID_A4_UPDATE_CONSENT.md), scoped to the legacy12→13 chain. The original run limitations below remain historical; current13 close-during-download and physical/auth/provider acceptance are still open.

- UIAutomator returned a null root during the initial cold transition, immediately after Update and immediately after Open. These snapshots failed rather than reusing stale XML; later stable captures supplied the evidence. This run is not claimed unattended.
- The transfer completed before a progress-ring/MB screenshot was captured. Actual animation/progress layout during transfer, notification progress and download performance are not certified here.
- This run validates the positive foreground12→13 route. It does not device-test0.5.1's close-during-download fix, permission denial, installer cancellation/retry or corrupt/mismatched APK rejection. Existing unit coverage remains separate evidence.
- Android's system label is still “Application”, while the server-driven native UI shows IsMD5. Record this as branding polish before a production release; this documentation-only acceptance does not change APK bytes or labels.
- Physical phone, authenticated session retention/login/permissions/revocation, live CAPTCHA/2FA/approval and production release signing remain pending. Native push/passkey remain unimplemented. No credentials or administrative writes were submitted. A4 remains open; no Full CI requested.
