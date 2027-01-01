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
