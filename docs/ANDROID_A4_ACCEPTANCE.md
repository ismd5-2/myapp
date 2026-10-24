# Android Native — A3 scope and A4 acceptance

## Current scope / Phạm vi hiện tại

As of 24/10/2026, the first A3 Dashboard increment is implemented: 23 permission-filtered read groups, users search/activity and guarded ordinary-user name/status editing, Website basic preferences, SEO drafts and announcements. See ANDROID_A3_USERS.md, ANDROID_A3_USER_CONTROLS.md, ANDROID_A3_SITE_PREFERENCES.md, ANDROID_A3_SEO_DRAFT.md and ANDROID_A3_ANNOUNCEMENT.md. The current APK adds the approved Morphe appearance and verified APK updates.

Phạm vi A3 đầu tiên đã có mã và kiểm thử; bắt đầu A4 cho bản này. Không đồng nghĩa toàn bộ API quản trị đã chuyển sang Android. Role/permission administration, financial writes, backup/restore, Docker and HTML-only addon UI remain later work. Native passkey and push are not implemented.

## Fresh installation decision / Quyết định cài mới

The owner explicitly accepted a fresh native installation without preserving old app data on 24/10/2026. Use the preserved Morphe signer (review profile, 8D:85:DB:A6:…:38:60), package com.ismd5.app, versionCode13 / 0.5.1-Morphe. Missing original A3 private key no longer blocks fresh-install development. The old pin remains historical and is not claimed compatible with this APK.

Nếu điện thoại còn A3 ký khóa cũ, gỡ riêng ứng dụng native đó rồi cài bản Morphe; dữ liệu cục bộ/phiên đăng nhập của ứng dụng sẽ bị xóa và cần đăng nhập lại. Không gỡ Android Agent, NotifyVN hoặc TWA. Bản Morphe0.5.0/0.5.1 cùng chữ ký nên có thể cập nhật bằng install -r. Không cần tạo thêm khóa. This remains a debug testing chain, not a production release-key acceptance.

## Device gate / Kiểm tra thiết bị

The gate uses VPS2 SDK paths and a supplied APK, validates signature/package/version before touching a device, rejects absent/ambiguous authorization, and writes a new evidence directory. Default is read-only. Example:

```bash
bash scripts/android-native-a4-device-gate.sh \
  --apk /opt/ismd5/artifacts/ismd5-native-0.5.1-morphe-debug.apk \
  --profile review --serial emulator-5560 \
  --out /opt/ismd5/native-a4/evidence/preflight-01
```

Add --install for a normal compatible installation, or --fresh-install only when deletion of this native app's data has been authorized. Each invocation needs a new --out directory. A failed/colliding preflight must never trigger uninstall. APK identity evidence, installation result and Android App Links state are separate files. An app-links.txt file is a diagnostic, not proof of verification.

For a real phone, connect an authorized ADB device and use its actual serial. Never use Chrome viewport or Robolectric output as real-phone acceptance. Do not record credentials, OTP, reset tokens, cookies or private account screenshots in Git.

## A4 matrix / Ma trận nghiệm thu

| Check | Evidence | Status |
| --- | --- | --- |
| Kotlin core and Compose unit tests | 73 core +9 app tests, VPS2 recovery build | PASS, automated |
| APK build/lint/package/signature | VPS2 verified0.5.1 APK; recovery receipt | PASS, local build |
| Gate identity/authorization/no unintended deletion | 7 gate +3 mobile/DAL invocation/HTTP tests | PASS, local |
| Android emulator | API35 x86_64, KVM, installed real APK | PASS, unattended12/12 on stable API35 AVD |
| Physical Android phone | ADB model/API and actual interactions | PENDING DEVICE |
| Guest cold start/offline/retry; vi/en, light/dark, narrow screen | Android screenshots and UI hierarchy | PASS, stable unattended run; historical boot issues retained |
| Back/keyboard/rotation/guest process restart | Android interactions | PASS for guest state; authenticated state not tested |
| Login/register/reset/2FA/approval; permission expiry/logout/revoke | Dedicated test accounts and server evidence | PENDING TEST ACCOUNTS |
| Verified App Links for Morphe signer | Public DAL matching APK, pm get-app-links and actual navigation | PASS, emulator verified + implicit link delivery |
| CAPTCHA handoff/replay/expiry | Live provider and sanitized account evidence | PENDING PROVIDER/ACCOUNT |
| Compatible Morphe update | Actual same-signer12→13 foreground upgrade through Android confirmation; installed bytes checked | PASS on API35 emulator; consent/recovery subset below; phone/current-client matrix pending |
| Update consent/cancel/retry/cache integrity | Operator-driven legacy12→13 chain, nine scoped checks; docs/ANDROID_A4_UPDATE_CONSENT.md | PASS for recorded subset; two transport errors retained, cause unresolved |
| Original-A3 in-place update | Lost original signer | NOT REQUIRED for accepted fresh-install path |
| Native push/passkey | Platform integration | NOT IMPLEMENTED |
| Production release signing | Dedicated release-key/distribution process | PENDING |

The website DAL response now includes the Morphe fingerprint alongside the original A3 fingerprint, preserving the separate TWA binding. Original certificate pins and private keys are unchanged. Public deployment and Android verification passed on the stable API35 emulator; see ANDROID_A4_STABLE_EMULATOR.md for DAL, Android verification and implicit-link evidence. A fresh installation does not make a mismatched DAL binding valid. Explicit deep-link launch by package is routing-only and must not be reported as verified App Links.

## A4 exit gate / Điều kiện chuyển sang A5

A4 is still OPEN; A5 has not started. The recorded guest/upgrade checks do not substitute for physical-phone and dedicated-account/live-provider acceptance. Current13 close-during-transfer and other explicitly pending device/signing rows remain separate. Do not advance stages by relabeling missing evidence as PASS.

## Evidence

See docs/ANDROID_A4_UPDATE_CONSENT.md for consent/cancel/integrity/recovery and retained failures. See docs/ANDROID_A4_UPDATER_ACCEPTANCE.md for the operator-driven12→13 upgrade and its limits. See docs/ANDROID_A4_STABLE_EMULATOR.md for the unattended12/12 run, exact APK, environment, App Links proof and limitations; ANDROID_A4_EMULATOR.md preserves earlier assisted attempts. CI/Fast checks certify their own scope only; A4 remains open while physical-phone and authenticated/live-provider rows are pending. No Full CI requested.
