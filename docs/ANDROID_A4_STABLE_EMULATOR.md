# A4 stable emulator acceptance — 24/10/2026

The installed native 0.5.1-Morphe APK completed **12/12 guest UI checks in one unattended run**, exit 0, status PASS, with no cleanup errors or observed ANR. Evidence: [results](evidence/android-a4-stable-20261024/results.json), [installation identity](evidence/android-a4-stable-20261024/apk-device.json), [installation](evidence/android-a4-stable-20261024/install.txt) and the twelve PNG/XML pairs in that directory. The result includes the exact runner SHA-256. Light English, dark Vietnamese and landscape screenshots were visually inspected; fields, labels and scrollable controls remain readable.

This supersedes the pending unattended smoke in ANDROID_A4_EMULATOR.md. Those earlier partial/assisted runs and system ANRs remain historical evidence. A first attempt on this new AVD stopped before mutation because Android had no persisted night-mode key; [initial-blocked.json](evidence/android-a4-stable-20261024/initial-blocked.json) preserves it. The runner now snapshots the effective Android night mode and restores the unset key correctly.

## Reproducible QA environment

VPS2 quangit2, isolated worktree native-a4-emulator-20261024. Official AOSP API35 x86_64 image revision2, Emulator37.2.12, KVM, display320×640 at160dpi. A new disposable AVD avoids reusing the old unstable data image. Two virtual CPUs, software graphics, guest Vulkan disabled and30Hz vsync. Requested2048MiB is raised by the emulator to **2560MiB actual guest RAM**. The configured2G data partition becomes **5.8G actual guest /data**; it is not a2G measurement. The default10G partition could not reserve space on this host. No native Gradle build ran alongside the smoke.

```bash
printf 'no\n' | /opt/android-sdk/cmdline-tools/latest/bin/avdmanager create avd \
  -n native-a4-stable-api35 -k 'system-images;android-35;default;x86_64' \
  -p /opt/ismd5/native-a4/avd/api35-stable
```

Before first launch, set `hw.lcd.vsync=30` and `disk.dataPartition.size=2G` in that AVD's config.ini. Then start it:

```bash
/opt/android-sdk/emulator/emulator -avd native-a4-stable-api35 -port 5562 \
  -no-window -no-audio -gpu software -feature -Vulkan \
  -memory 2048 -cores 2 -no-snapshot -no-boot-anim -no-metrics
```

Wait for `adb -s emulator-5562 shell getprop sys.boot_completed` to return1. This disposable QA image has window/transition/animator animation scales set to0 through `settings put global`; this is a functional QA baseline, not a startup/animation performance result.

```bash
bash scripts/android-native-a4-device-gate.sh \
  --apk /opt/ismd5/artifacts/ismd5-native-0.5.1-morphe-debug.apk \
  --profile review --serial emulator-5562 --install \
  --out /opt/ismd5/native-a4/evidence/new-stable-install
python3 -B scripts/android-native-a4-emulator-smoke.py \
  --serial emulator-5562 --out /opt/ismd5/native-a4/evidence/new-stable-smoke
/opt/android-sdk/platform-tools/adb -s emulator-5562 emu kill
```

Each evidence path must be new. The emulator was stopped after acceptance to release host resources; SDK, image, AVD and raw evidence remain available. APK bytes are unchanged: package com.ismd5.app, code13, SHA-256 d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16, preserved Morphe signer8D:85:DB:A6:…:38:60. No new APK version is needed for test-tool changes.

## Runner guarantees and limits

The runner refuses physical devices and unfinished boot, checks the installed package/API, records partial/failure/blocked results, and exits0 only after all twelve named checks and successful settings restoration. It restores original locale, night mode, rotation and radio settings. UI assertions are scoped to the native package, stale hierarchy files cannot pass, and known System UI/Quickstep ANRs become BLOCKED without dismissing the dialog. Application ANRs remain FAIL. Atomic stop/start avoids a launcher-resume gap. Keyboard visibility is polled; landscape swipes use the observed scroll container margin. Origin ICMP readiness is a project-specific prerequisite, not HTTP health proof.

The test suite covers stale/wrong-package hierarchies, system/app ANRs, incomplete matrices, cleanup failure, original/unset-state restoration, physical-device refusal and evidence collisions. Ten Python regressions run through the Node test harness and Fast CI selection.

## Verified App Links

[Public DAL](evidence/android-a4-stable-20261024/public-assetlinks.json) retains original A3 and Morphe native fingerprints plus the TWA binding. [Android state](evidence/android-a4-stable-20261024/app-links.txt) reports quangit.pro verified for the installed Morphe signer. An [implicit VIEW/BROWSABLE launch](evidence/android-a4-stable-20261024/implicit-link.txt), without an explicit package or reset token, delivered to com.ismd5.app/.MainActivity. No user link selection was forced and no password-reset request was submitted.

## Remaining A4 scope

Update after this guest run: the positive foreground12→13 installer route passed separately; see [ANDROID_A4_UPDATER_ACCEPTANCE.md](ANDROID_A4_UPDATER_ACCEPTANCE.md). The following paragraph records the scope still pending at the time of this guest smoke, not a claim that the later installer test is missing.

Physical-phone acceptance, authenticated login/permissions/session revocation, live CAPTCHA/2FA/approval and a higher-version update through Android's installer remain pending. Native push/passkey are not implemented; production release signing remains separate. No credentials or administrative writes were submitted. A guest emulator PASS does not complete those rows. No Full CI was requested.
