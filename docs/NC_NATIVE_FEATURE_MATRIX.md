# Native/web boundary and physical-device acceptance

Owner scope update, 2026-11-14: APK work is deferred to a later mobile release.
This physical-device checklist does not block the web/backend rollout. Native
source checks remain required; no mobile release is certified by this deferral.

Native app: com.ismd5.app, review profile, versionCode 15 / 0.6.0-Morphe.
Preserve the existing review signing certificate; never generate a replacement key.

| Function | Web | Native candidate |
| --- | --- | --- |
| Authentication and trusted Admin entry | Existing complete flow | Existing login/revalidation and native secure session |
| Passkeys | Existing web flow | AndroidX Credential Manager at an explicitly opted-in review origin; review certificate DAL; disabled by default |
| Operational information | Full inspector/search/timeline and resource modules | Typed operation detail and selected existing incident/task/job/backup actions; server grants still apply |
| Important notices | Existing notice center | Bounded security/system inbox, own/allowed-global filtering, mark-read, foreground events |
| Background notifications | Existing configured web channels | No new FCM/background delivery integration or certificate in this batch |
| Configuration / source Studio / host tooling | Full Admin surfaces with their grants | Continue in the appropriate existing surface; no claim of complete native parity |

## Completed build checks

Core/app unit tests, debug assemble, lint and preserved-signer verification passed on
the recorded checkpoint. This is build validation, not physical acceptance. The APK
must be tied to its actual Git/source receipt; a dirty-tree checkpoint must not be
relabeled as a clean final commit.

## Physical acceptance still required

At the latest check, adb devices -l listed no attached device. Keep this item open
until a real phone and matching review APK are available.

| Scenario | Required observation |
| --- | --- |
| Install/update | Package/version and preserved review signer; install or update succeeds without unintended data loss |
| Login/device trust/logout | Valid session reaches granted data; revoked or expired session clears private UI |
| Passkeys at allowed review origin | Actual Credential Manager creation/login and cancellation; unsupported origin remains blocked |
| Important inbox | Own/global-visible items only, mark-read persists; no unrelated private item |
| Network loss/reconnect | Useful error, reconnect refresh, no duplicate mutation |
| Background/foreground | Private transient content cleared while backgrounded; revalidation before protected content returns |
| Rotation/process death | Saved-state restoration does not leak a stale session or repeat an effect |
| Selected action/result | Existing server grant, CSRF/recent-auth and duplicate/unknown-result guards retained |

Foreground notices do not prove background delivery. Do not mark NC8 or the complete
15-part release accepted solely because tests, lint, an emulator or the APK build pass.
