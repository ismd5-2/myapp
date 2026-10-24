# A4 updater consent, integrity and recovery — 24/10/2026

Nine scoped checks passed in an operator-driven API35 emulator run. The sender was the existing **0.5.0-Morphe/code12**, upgrading to the public **0.5.1-Morphe/code13**. This advances A4 acceptance of the12→13 chain; it does not certify0.5.1's separate close-during-download fix, physical phones, authenticated sessions or all A4. **A4 remains open; A5 has not started.** No product source, public feed, APK bytes or signer changed.

## Environment and identity

The stable native-a4-stable-api35 AVD/emulator-5562 used the environment in [ANDROID_A4_STABLE_EMULATOR.md](ANDROID_A4_STABLE_EMULATOR.md), with no concurrent native Gradle build. The authorized fresh baseline [preflight](evidence/android-a4-consent-20261024/baseline-preflight.json) verified package com.ismd5.app, code12, SHA-2568688e68a50b00546fb9dfc5e96d8240ea160cf21a0e875865539977df63cba3d and preserved Morphe signer8d85dba69624487c8ef86b849b4c58f51f7238833108062eeb89c5960d6c3860. Only this disposable native app was uninstalled/reinstalled. No Agent, NotifyVN, TWA or physical device was changed.

[Results](evidence/android-a4-consent-20261024/results.json), PNG/XML pairs and package/hash receipts preserve both successful and failed observations. Raw evidence remains at `/opt/ismd5/native-a4/evidence/consent-20261024` on VPS2. The installed candidate was read with pm path/adb pull and independently verified using SHA-256 and apksigner: [installed-verification.json](evidence/android-a4-consent-20261024/installed-verification.json), exact hash d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16,11,441,455 bytes, unchanged signer. No adb install was used for the upgrade.

## Observed checks

| Check | Evidence | Result |
| --- | --- | --- |
| Deny notification permission | 03/05 prompt;06 ready;denied-notification-download-complete.txt | Download eventually completes and verifies while POST_NOTIFICATIONS remains granted=false/USER_FIXED; no permission grant manufactured |
| Withhold install-source permission | 07 settings;08 returned UI;after-install-source-deny.txt;install-source-before-deny.txt | Back without enabling the source returns to native Ready; code12 remains installed |
| Reject damaged cached APK | tampered-apk-sha256.txt;09 toast PNG;10 native hierarchy;tamper-top-activity.txt | App reports invalid APK and stays in MainActivity before opening settings/installer |
| Recover through normal UI | 11 settings;12 release reoffered;recovered-apk-sha256.txt | Close, Check for updates and Download update fetch a valid candidate again |
| Real percent/MB layout | 13 initial0%;15 XML32%/3.5 of10.9MB and PNG100%/10.9 of10.9MB | Real installed APK renders the circle and byte labels; screenshot visually inspected |
| Cancel Android confirmation | 19 consent;20 native Ready;after-installer-cancel.txt;after-cancel-apk-sha256.txt | Cancel leaves code12 and the valid cached candidate intact |
| Retry installation | 21 renewed consent;22 installing;23 App installed | Explicit Install update reopens Android confirmation; explicit Update completes to13 |
| Retain benign test data | before-installer.txt;after-retry-package.txt;installed-verification.json | First-install time unchanged; marker file retained after cancellation and successful upgrade |
| Reopen native app | 24 XML/PNG | Guest login returns after Android Open |

The cache fault was deliberate: one byte was appended **only** to the disposable app's `cache/native-update/update.apk`, changing its size/hash. Public artifacts and signing keys were untouched. This validates rejection of that damaged candidate before installer handoff; it does not replace distinct signer/package/version-mismatch device tests. The invalid ready state shows a toast; recovery was performed by closing the updater and checking again through App settings. Do not claim an automatic corrupt-cache repair.

XML and PNG captures are sequential, not one atomic frame. In15, the hierarchy recorded32% and the subsequent screenshot recorded100%; both are retained as observed. No animation speed or download throughput guarantee is inferred.

## Failures and limits retained

The initial cold ActivityManager launch returned timeout, followed by a Loading screen and then the update offer. Startup performance is not certified. Two download-error states are preserved in04 and14. The first occurred around notification denial; the second occurred with cellular as the default network under the configured console profile1024:1024. Root cause is unresolved; no assertion is made that denial caused the error. Retrying later completed with notifications still denied and on normal network. This is recovery evidence, not a clean-network reliability PASS.

The console reported1,024,000bits/s in each direction, but that is a configured profile, not a measured throughput result or proof that WiFi traffic was shaped. The cellular default network is recorded in network-mobile.txt. Before the second retry, the emulator was restored to full speed and WiFi. At completion, original WiFi/mobile-data settings1/1 were restored and console status returned unlimited0/0bits/s; [network-restored.txt](evidence/android-a4-consent-20261024/network-restored.txt) records it. Only this emulator was stopped; SDK/image/AVD/evidence remain available.

Several transient null hierarchy captures failed and were retried at stable states, without reading stale XML. One tap correctly refused an absent native target during automatic Settings handoff. This run is operator-driven; it is not another unattended suite result.

## Reproduce and remaining gates

Start the stable AVD, wait for completed boot and use the existing gate with the0.5.0 APK, explicit review profile, authorized --fresh-install, serial emulator-5562 and a new evidence directory. Follow the observed labels/packages above through UIAutomator-visible clickable ancestors. Capture fresh hierarchy and screenshots. Deny notification permission through Android; Back out of Install unknown apps without enabling it. Record installed version and AppOps. In the disposable app only, inject the cache fault, record the hash, tap Install and confirm rejection, then use normal UI to recheck/redownload. Later allow only this app as an install source, Cancel at Android's actual update confirmation, verify version12/cache hash, retry explicitly and choose Update. Verify installed13 bytes/signer, firstInstallTime, benign marker and guest reopen. Restore networking in cleanup and stop only the QA emulator.

Still pending: physical-phone acceptance; dedicated-account login/register/reset/permission/session-revocation and retention; live CAPTCHA/2FA/approval; current13 close-during-transfer device coverage; distinct signer/package/version mismatch; release signing and the generic system label Application. Native push/passkey are unimplemented. No credentials, OTPs or administrative writes were submitted. These gaps prevent declaring A4 complete or moving to A5. No Full CI requested.
