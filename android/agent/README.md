## Android Agent 0.6.0 — ADB Wireless and compact controls · 2026-10-21

Pair/Open Wireless debugging now starts local pairing-service discovery before accepting a six-digit notification reply. No pairing/connection port fields; service loss removes the reply action. Successful pairing automatically discovers the connection port and starts the Agent-scoped bridge, confirming Ready only after backend startup; bounded retries, cancellation/expiry/generation guards and replay fences remain. Only local advertised ADB services are used. Codes never enter saved config, logs or Dashboard.

UI uses Switch for boolean choices, ADB Wireless/Shizuku backend labels, View Elements, server URL/token in Settings and recycled selected-app rows with icons, package/version/type/details/removal. Long operational descriptions are removed from the app UI; docs retain setup/limits. Configuration format/keys and update signing identity remain compatible.

Text input keeps the selected system keyboard. Enable Agent Accessibility once for input alongside any control backend: Android13+ Accessibility input connection; Android11/12 standard editable-node insertion. Unsupported editors fail explicitly, uncertain results are not replayed, and no command selects Agent Keyboard. Existing legacy Agent Keyboard users may choose their normal keyboard once through Settings → Choose keyboard. The old IME component remains for update compatibility, but is no longer a remote-input fallback.

Native tests cover discovery-gated replies, auto-start/readiness, bounded failure/cancel/expiry, keyboard preservation and compact UI/app details. VPS related/Fast CI plus exact-head Android build/unit/lint and runtime evidence are recorded in the release PR. Physical-phone pairing, OEM/secure/custom-editor and background acceptance remain pending. No Full CI.

# Android Agent

Package com.ismd5.agent, Android11+, version0.6.0.

Settings: enter the HTTPS server origin and device token from Dashboard. Connection: choose ADB Wireless, Accessibility or Shizuku. Pair/Open Wireless debugging starts discovery; keep Android Settings → Pair using code open and reply with six digits through the notification. The bridge starts automatically. After reboot, enable Wireless debugging if Android disabled it and use Connect to start an already paired bridge.

For remote Unicode input with your normal keyboard, enable Agent Accessibility in Android Settings. This input permission is independent of the selected control backend. Older Agent Keyboard users can select their usual keyboard once. Unsupported editors fail without changing keyboards.

Build: JDK17/SDK35, ./gradlew --no-daemon --max-workers=2 :app:testDebugUnitTest :app:assembleDebug :app:lintDebug.

See [setup, limits and acceptance](../../docs/ANDROID_DEVICE_AGENT.md).
