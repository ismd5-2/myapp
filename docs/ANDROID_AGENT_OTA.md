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
