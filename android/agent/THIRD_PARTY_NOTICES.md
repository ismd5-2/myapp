# Embedded control dependencies

- Shizuku API/provider 13.1.5: https://github.com/RikkaApps/Shizuku-API — Apache-2.0. EmbeddedShizukuServer is a new restricted implementation of its Binder protocol, not the upstream general-purpose Shizuku server/manager. Provider delivery follows the upstream shell Binder bootstrap pattern: https://github.com/RikkaApps/Shizuku.
- LibADB Android 3.1.1: https://github.com/MuntashirAkon/libadb-android — selected Apache-2.0 option; transitive dependencies retain their own notices/licenses, including Spake2 Android, Bouncy Castle and Conscrypt.
- Conscrypt Android 2.5.3: https://github.com/google/conscrypt — Apache-2.0 and bundled third-party notices.
- Rikka hidden compat/stub 4.3.3: https://github.com/RikkaApps/HiddenApi — upstream licensing and notices apply. Hidden system calls run only in the ADB shell bootstrap process.
- Existing pinned HevSocks5Tunnel notices remain unchanged.

No Shizuku launcher artwork, application ID, app name or manager permission declaration is copied. External Shizuku compatibility requests its client permission, as before.
