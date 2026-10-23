# A4 Android emulator evidence — 24/10/2026

Historical assisted runs. The new unattended 12/12 PASS, current runner behavior and reproducible stable AVD profile are recorded in [ANDROID_A4_STABLE_EMULATOR.md](ANDROID_A4_STABLE_EMULATOR.md).

## Environment / Môi trường

VPS2 quangit2, isolated branch test/native-a4-20261024. Android Emulator37.2.12.0 (build16428233), official AOSP API35 x86_64 image revision2, KVM acceleration. AVD native-a4-api35 at /opt/ismd5/native-a4/avd/api35; display320×640 at160dpi. One requested virtual CPU; emulator raised guest RAM to2560MiB despite the1024MiB request. Stop the disposable emulator after acceptance to release host memory.

APK: com.ismd5.app, 0.5.1-Morphe, code13, 11,441,455 bytes. SHA-256 d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16. Signer 8D:85:DB:A6:96:24:48:7C:8E:F8:6B:84:9B:4C:58:F5:1F:72:38:83:31:08:06:2E:EB:89:C5:96:0D:6C:38:60. This patch changes tooling and website DAL only, so it uses the existing byte-verified APK and does not invent a new APK version.

## Observations / Quan sát

The emulator is an actual Android runtime running the installed APK, separate from prior Robolectric rendering fixtures. No login credentials, test accounts, registration, password-reset request or administrative mutation were submitted. The only live API calls were guest/bootstrap reads.

Initial boot needed several minutes and showed a System UI ANR under host load. The first app launch showed Connection failed; an explicit Try again reached the server-confirmed IsMD5 login screen. Neither startup performance nor that initial system state is certified PASS. APK installation succeeded, but the first immediate installed-version probe failed closed; a subsequent normal install and package query confirmed code13. Evidence is retained rather than treating these attempts as success.

The credential-free smoke subsequently checked cold guest launch, Forgot password/Back without sending email, en light/dark, vi dark, scrolling a narrow landscape form, guest process restart, offline failure with Try again and no administrator lane, and explicit retry after reconnection. Keyboard evidence checks Android input visibility before/after Back. Raw runs and their partial/final results remain under /opt/ismd5/native-a4/evidence. The landscape swipe initially touched the input and opened the IME; manually dismissing it and swiping the card margin completed that check. The reusable script now uses that margin. The repeat run also needed an explicit retry after network availability returned; the script now waits for a successful origin reachability probe rather than a fixed four-second delay. This is assisted emulator acceptance, not a claim that every recorded run was unattended. Completed result files/screenshots are copied alongside this document; original partial runs are retained on VPS2.

Verified App Links initially reported legacy_failure, matching the absent Morphe certificate in public DAL. The additive website binding in this PR preserves the original A3 and TWA bindings. Final public DAL/Android verification is a post-CI deployment gate; do not force Android's user selection to manufacture verification.

## Reproduce / Chạy lại

Provision the official emulator and AOSP API35 image through the existing SDK manager; installed package versions are stated above. Create a disposable AVD outside the source checkout, then run:

```bash
/opt/android-sdk/emulator/emulator -avd native-a4-api35 -port 5560 \
  -no-window -no-audio -gpu swiftshader -memory 1024 -cores 1 \
  -no-snapshot -no-boot-anim -no-metrics

bash scripts/android-native-a4-device-gate.sh \
  --apk /opt/ismd5/artifacts/ismd5-native-0.5.1-morphe-debug.apk \
  --profile review --serial emulator-5560 --install \
  --out /opt/ismd5/native-a4/evidence/new-install

python3 scripts/android-native-a4-emulator-smoke.py \
  --serial emulator-5560 --out /opt/ismd5/native-a4/evidence/new-smoke
```

The smoke script refuses physical devices, requires completed boot and a new absolute evidence directory, and is intended for this disposable320×640 emulator. It changes locale/night mode/rotation/network and restores online/default display settings in finally. It never supplies an identifier or submits a form. It records UI labels and screenshots, not authenticated acceptance.

A physical phone, authenticated permissions/session revocation, live CAPTCHA/2FA/approval, native push/passkey, higher-version updater installation and production release signing remain separate pending rows in ANDROID_A4_ACCEPTANCE.md. No Full CI was requested.

## Recorded result / Kết quả đã ghi

Twelve distinct guest UI checks have observed PASS evidence across assisted runs: run02 completed9 checks, run03 recorded11 before its final reconnect check timed out. Do not report run03 or an unattended full smoke as PASS. The network-readiness wait was added after that failure; a fresh unattended full run remains pending. Evidence preserves each source run: [results.json](evidence/android-a4-20261024/results.json), [run02](evidence/android-a4-20261024/run-02-results.json), [partial run03](evidence/android-a4-20261024/run-03-partial-results.json), [APK/device receipt](evidence/android-a4-20261024/apk-device.json), and PNG/XML files in the same directory. Local gate/mobile tests10/10, branding/feed/builder regressions10/10 and Fast CI PASS. These are not physical-phone or authenticated-account results.
