# Android Morphe appearance preview — 2026-10-23

This opt-in preview restyles NotifyVN and Android Agent with native Android views: rounded gradient cards, neutral light/dark surfaces, subtle background circles, pill navigation and consistent touch targets. It is inspired by Morphe Manager's visual organization, using original ismd5 branding and independently written view helpers; no Morphe code or assets are copied.

## Source and versions

- Agent: based on origin/main 47556d7, version 0.6.9 → 0.6.10-morphe-preview (code 17).
- NotifyVN: imports the current VPS2 source from /opt/ismd5/src/notifyvn-reader, version 0.1.13 → 0.1.14-morphe-preview (code 15). The earlier /opt/notification-reader Compose experiment is not used.
- Development/build: VPS2 quangit02, isolated worktree feat/android-morphe-preview-20261023.

## Review

NotifyVN: Home, History and Settings keep their existing actions. Appearance retains system/light/dark modes and preset/custom accent selection. Agent: Connection, Network Inspector, Notifications and Settings keep their existing actions. Settings → Appearance offers system/light/dark and a custom #RRGGBB accent; Cancel never changes the color.

Configuration stores, signing certificates, ADB identity, pairing, TTS, histories and background work remain compatible with the current apps. Install over the current app with the same signing certificate; do not clear app data. These builds are opt-in downloads, not a stable-feed update.

## Validation

Build each project separately with JDK17, SDK35 and Gradle8.9:

```sh
ANDROID_HOME=/opt/android-sdk /opt/gradle/gradle-8.9/bin/gradle --no-daemon --max-workers=1 :app:testDebugUnitTest :app:assembleDebug :app:lintDebug
```

AgentUiTest renders all four tabs in day/night and Vietnamese narrow configuration. MorphePreviewTest renders all three NotifyVN screens in light/dark. Existing native regression suites cover pairing, configuration, notification filters, templates, update and privacy behavior. Rendered screenshots are UI evidence, not physical-device acceptance of ADB, notification listening or audio. Validation results and artifact links are recorded after the build completes.

No Full CI or production web deployment is part of this preview.

## Results — VPS2, 23/10/2026

- Agent native regression suite: 75 tests, 0 failures/errors/skips; final UI/appearance recheck: 11 tests, 0 failures/errors/skips. Final assembleDebug and lintDebug PASS.
- NotifyVN: 46 tests, 0 failures/errors/skips; final assembleDebug and lintDebug PASS. Includes navigation and simulated system-bar/keyboard insets.
- Local Fast CI: 11 targeted Node tests PASS, static checks and release hygiene PASS. GitHub merge/deploy checks are not claimed by this opt-in preview.
- Both APK signatures match their respective preceding 0.6.9 / 0.1.13 builds. Stable update feeds remain unchanged. The next stable versions must use versionCode above 17 (Agent) and 15 (NotifyVN) to update preview installs.
- Physical phone ADB, notification/audio and OEM rendering acceptance remain pending.

![Light/dark native UI renders](images/android-morphe-preview.png)

- [notifyvn-0.1.14-morphe-preview.apk](https://test.quangit.pro/downloads/notifyvn-0.1.14-morphe-preview.apk) — SHA-256 a421ac3aae166ed611f1e7de5be1a34a5f2c6ef298a3e3a3ff903e7c4197b94b
- [ismd5-android-agent-0.6.10-morphe-preview.apk](https://test.quangit.pro/downloads/ismd5-android-agent-0.6.10-morphe-preview.apk) — SHA-256 cdc22ec88216221f9ae7d0796a17124c870c36537e11ae29442fb4ef250b8023

Distribution verification: local signed APK hashes and the generated Build Center catalog entries match. Download endpoints require a valid user login; authenticated HTTPS byte comparison was not completed because the saved login credential was rejected (401). No access policy or stable feed was changed.
