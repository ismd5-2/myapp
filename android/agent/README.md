# Android Agent

Package `com.ismd5.agent`, Android 11+, Shizuku ADB mode. See [setup, limits, permissions and acceptance](../../docs/ANDROID_DEVICE_AGENT.md).

Build with JDK17 and SDK35: `./gradlew --no-daemon --max-workers=2 :app:assembleDebug :app:lintDebug`.

Install the resulting debug APK, start Shizuku and grant Agent permission. Dashboard → Android devices → Add device gives the server HTTPS origin and token. Enter both in Agent and Connect. Enable/select Agent Keyboard for Unicode text input. Stop from the persistent notification. Restart Shizuku after phone reboot; reopen Agent and reconnect after process death.
