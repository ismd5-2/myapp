## Android Agent 0.5.1 — notification pairing · 2026-10-21

Wireless-debugging pairing now uses an explicit notification reply while Android Settings keeps the pairing-code window open. Agent opens Settings after starting a three-minute foreground pairing session; it discovers only the local _adb-tls-pairing._tcp port. Enter six digits, or port:code in the same notification when mDNS is unavailable. Reply/cancel intents target a non-exported service and carry a per-session nonce; expired/superseded replies are rejected and duplicate sends are ignored while busy. Codes are not saved, logged, exported or sent to Dashboard. Notification permission/channel is checked, replies require unlock on Android 12+, and the service is not restarted after process death. Success is reported in the notification; return to Agent to Start embedded service. Physical-phone/OEM pairing acceptance remains pending; native tests/build/lint, Fast CI, signed APK and exact-head/runtime evidence belong to the release PR. No Full CI.

## Agent 0.5.0

Choose embedded Shizuku (Agent-scoped protocol, paired/start inside Agent), Accessibility Service, or legacy external Shizuku. Android permissions remain explicit; embedded ADB requires Android 11+ primary user and available Wireless debugging. Screenshot refresh Select: 0.5/1/2/3/5/10 seconds, saved with backend selection in encrypted configuration v3; imported settings never enable sessions. See [device setup and limitations](../../docs/ANDROID_DEVICE_AGENT.md). Physical-device/OEM acceptance remains pending.

# Android Agent

Package `com.ismd5.agent`, Android 11+, Shizuku ADB mode. See [setup, limits, permissions and acceptance](../../docs/ANDROID_DEVICE_AGENT.md).

Build with JDK17 and SDK35: `./gradlew --no-daemon --max-workers=2 :app:assembleDebug :app:lintDebug`.

Install the resulting debug APK, start Shizuku and grant Agent permission. Dashboard → Android devices → Add device gives the server HTTPS origin and token. Enter both in Agent and Connect. Enable/select Agent Keyboard for Unicode text input. Stop from the persistent notification. Restart Shizuku after phone reboot; reopen Agent and reconnect after process death.
