# Android Agent OTA update — 0.6.7

The Android Agent Settings page has its own update card with manual check, manual download, install via Android package installer, HTTPS feed customization, and separate automatic check/download toggles.

The default feed is https://test.quangit.pro/api/updates/android-agent/latest.json.
The Build Center serves only signed artifacts matching the Android Agent filename + package whitelist. Normal Build Center content remains protected by login.

Behavior:
- Periodic JobScheduler checks every 6 hours when connectivity is available. Checks on app open are throttled to 6 hours.
- Auto-check defaults ON and auto-download defaults OFF. A downloaded update prompts the user with a local notification, not a silent install.
- Feed must use HTTPS; APK must use the same HTTPS origin, matching package, strictly newer versionCode, matching size, SHA-256, and an Android signing certificate matching the installed package.
- APK is cached privately and shared read-only via the non-exported AgentUpdateFileProvider with a temporary URI grant to the system installer.
- Settings are stored in separate SharedPreferences; OTA never wipes or overwrites AgentConfigStore, AdbIdentity, controls, connection token, or Shizuku/ADB pairing data.
- Existing update settings persist across normal installs. To retain all other settings, **update in place**, do not uninstall the app.
- Android 8+ requires the user to allow installation from this app's source and confirm the package install. No remote or automatic silent installer.
- The exported UpdateJobService is protected by android.permission.BIND_JOB_SERVICE; update ContentProvider is not exported and only serves the verified APK.
- Background failures must not crash MainActivity or prevent Agent connecting. Users can check manually if JobScheduler is unavailable.
- The user should test in-place install, existing ADB reconnect, settings persistence, foreground service health and update notification on a real Android phone. JVM tests don't replace real-device verification.


## v0.6.8: Signed Hot Update
- Endpoint https://test.quangit.pro/api/hot-updates/android-agent/latest.json, SHA256withECDSA P-256 verification.
- Allowlist: reconnectMaxDelayMs 5000–30000 (applies to next socket connection), notice max 120 characters.
- Revision checks, per-app compatibility, previous-config rollback; no code injection, DEX, shell or user preference overrides.

## Build Center Hot Update publisher
- Root-only signing key on VPS2 at /root/.ismd5-hot-update/signing-private.pem (never commit).
- Versioned publisher source: scripts/hot-publish-android.js. The release endpoint exposes only /api/hot-updates/{notifyvn|android-agent}/latest.json.
- Manifest contains signed base64 JSON bytes; app verifies ECDSA P-256 SHA-256 with pinned public key and hard allowlist.
- New release revisions must increase monotonically; to revoke an unwanted release, sign a new revision with previous safe values. Clients also expose a one-level local rollback.
- APK 0.1.10 (NotifyVN) and 0.6.8 (Agent) are prerequisite base clients.

## v0.6.9 — Update prompt, defer and background download
- Signed Hot Update is silent and uses an independent scheduled connectivity-constrained job, even if APK auto-check is disabled.
- APK release metadata is automatically checked; auto-download is configurable. An in-app Snackbar-style view offers Update/Later, percentage while downloading, and Install/Later after verification.
- Later snoozes the selected release for up to 24 hours, reset on next app opening. Repeated metadata for the same APK does not reset snooze.
- A user-started foreground Android dataSync service downloads in the background and reports progress via Android notification and in-app percentage; hash, package, version and signer are validated before installation.
- The system installer requires explicit user approval. APK and partial download are removed at next app start after actual installed version upgrade, retaining connection and ADB pairing data.
- OEM background/battery constraints and physical-device installation remain acceptance criteria.
