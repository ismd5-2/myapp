## Agent 0.5.0

Choose embedded Shizuku (Agent-scoped protocol, paired/start inside Agent), Accessibility Service, or legacy external Shizuku. Android permissions remain explicit; embedded ADB requires Android 11+ primary user and available Wireless debugging. Screenshot refresh Select: 0.5/1/2/3/5/10 seconds, saved with backend selection in encrypted configuration v3; imported settings never enable sessions. See [device setup and limitations](../../docs/ANDROID_DEVICE_AGENT.md). Physical-device/OEM acceptance remains pending.

# Android Agent

Package `com.ismd5.agent`, Android 11+, Shizuku ADB mode. See [setup, limits, permissions and acceptance](../../docs/ANDROID_DEVICE_AGENT.md).

Build with JDK17 and SDK35: `./gradlew --no-daemon --max-workers=2 :app:assembleDebug :app:lintDebug`.

Install the resulting debug APK, start Shizuku and grant Agent permission. Dashboard → Android devices → Add device gives the server HTTPS origin and token. Enter both in Agent and Connect. Enable/select Agent Keyboard for Unicode text input. Stop from the persistent notification. Restart Shizuku after phone reboot; reopen Agent and reconnect after process death.
