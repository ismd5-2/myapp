> Historical pipeline through 0.6.x. For Android Agent 0.7.0 and later use [GitHub Actions and Releases](ANDROID_AGENT_OTA.md). Do not start the old VPS2 timer for this channel.

# Android Agent release pipeline (VPS2)

One-time setup on VPS2:
- Dedicated, root-owned worktree: `/opt/ismd5/worktrees/agent-release-main`, tracking `origin/main`.
- Keep the original Agent signing key and certificate **only on VPS2** at `/opt/ismd5/signing/android-agent/`. Do not upload them to GitHub or the Build Center.
- Install `ops/android-agent-release/*.service` and `*.timer` to `/etc/systemd/system/`.
- Run `systemctl daemon-reload` then `systemctl start ismd5-android-agent-release.service` for a one-time release.
- Only enable `systemctl enable --now ismd5-android-agent-release.timer` **after** verifying the first signed release.

Automatic release procedure:
1. Fetch main into the dedicated VPS2 worktree. Only code present on `main` is eligible.
2. Validate that Android Agent source exactly matches `origin/main` and compare its versionCode with the signed v0.6.9 reference.
3. If this version is already published and its signature and manifest are valid, exit without rebuilding.
4. Run Gradle unit tests, Android lint and assemble.
5. Sign with the original local identity. Verify the package, versionCode, versionName and pinned SHA-256 signer fingerprint (`bf4eefeb8c705aed4c474c4d5722208484ae92cc1ac7dc1a73dbef3f200880fd`).
6. Publish atomically to `/opt/ismd5/artifacts/ismd5-android-agent-X.Y.Z-debug.apk`, refresh the Build Center catalog and write a non-secret release manifest.
7. `test.quangit.pro/api/updates/android-agent/latest.json` serves the newest approved APK through its existing HTTPS OTA endpoint.

Check local readiness:
```bash
ANDROID_AGENT_RELEASE_WORKTREE=/opt/ismd5/worktrees/agent-release-main \
  node scripts/android-agent-release.cjs check
```

View job results:
```bash
systemctl status ismd5-android-agent-release.service
journalctl -u ismd5-android-agent-release.service -n 100 --no-pager
systemctl list-timers 'ismd5-android-agent-release*'
```

Do not replace the signer merely to bypass a build failure. Different Android signing certificates prevent in-place installation over an existing package, which risks losing Agent settings and ADB pairing identity. A new signing identity requires a separate, explicitly planned migration.

The pipeline does **not** install APKs silently on user devices. Android itself requires the user's confirmation. On-device verification of ADB auto-start and control restoration remains a release acceptance step.

Future applications (NotifyVN and ismd5 Native) should have their own pinned package, signing identity and independent release service; never reuse the Agent's private key for different apps by accident.

## Android Agent0.6.5 / protected Build Center — 2026-10-21

The build verifies upstream libadb3.1.1 AAR SHA-256 e6fcb495a20a507ca4a125afc9c554e838a84b3a15fbcc29f7deafd0f88bbb58, removes exactly its AdbConnection and nested Builder classes and compiles the patched source. Do not restore the upstream class alongside it. OPEN waits use acknowledgement state and a10s deadline; license notices remain in APK assets.

Build/test in /opt/ismd5/worktrees/agent-adb-stream-eof on VPS2 ismd502 with Java17, SDK35/Build Tools35.0.0 and Gradle8.9. Preserve the existing private signing certificate, compare it against0.6.3/0.6.4, verify package com.ismd5.agent/version0.6.5/code12 and SHA-256. The interactive shell remains open only through the bounded Binder attachment wait and closes in finally; the detached bridge uses the same fixed command and no extra permission.

After exact-head CI gates, place the signed APK directly under /opt/ismd5/artifacts/ and run ismd5-publish-apks.service. Verify /srv/ismd5-build-center/public/builds.json and downloads file checksums; anonymous HTTPS APK download must remain401. New APKs belong to https://test.quangit.pro, not production /custom/. Keep Build Center credentials and signing files outside Git/output.

Install the same-certificate update over0.6.4 without clearing data. Enable Wireless debugging and press Start server. Pair only if Android revoked the stored identity. Record physical initial start, stop/start, both select popups and UI control separately; automated protocol/UI fixtures do not certify phone behavior. No Full CI.

## Android Agent0.6.4 / VPS2 — 2026-10-21

Build and native tests run on ismd502 in /opt/ismd5/worktrees/agent-pair-start using Java17, SDK35/Build Tools35.0.0 and Gradle8.9. Private Agent signing files stay under /opt/ismd5/signing/android-agent with directory0700/files0600, outside Git. Preserve this certificate for APK updates; compare it against0.6.3 before publishing. APK delivery has moved to the authenticated https://test.quangit.pro Build Center; the old /custom/ flow is historical.

The Android11+ system starter uses nohup/setsid before the fixed app_process entrypoint. No new Android permissions or external Shizuku installation is required. Install0.6.4 over0.6.3, retaining data and Android paired-device entry. Re-enable Wireless debugging if Android turned it off, then Start server. Pair again only for revoked/lost identity. Notification warning/settings use the existing channel and respect user/OEM settings; OEM-only popup switches are not fully observable.
