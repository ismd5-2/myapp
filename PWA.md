# Installable web application

The public manifest uses the configured application name, description and language.
Its stable identity and scope are `/`; the launch URL is `/app` (authenticated mobile home). The application requires a valid
HTTPS certificate in production.

On supported Android Chrome devices, open the site, interact with it, then choose
**Install app** in the header when Chrome offers installation, or use Chrome's menu.
Chrome creates the WebAPK; this repository does not produce a downloadable signed
APK or publish an app to Google Play. Installation availability depends on the
browser, device and Chrome's engagement criteria.

The included neutral web icons are 192 and 512 pixel PNGs with maskable safe margins.
Replace `public/pwa/icon-192.png` and `public/pwa/icon-512.png` with square brand
artwork at the same sizes to customize them. Keep essential artwork inside the
central circle with radius 40% of the image width.

Only a generic offline page is stored by the service worker. Navigation always
uses the network; API and AJAX traffic is untouched. Account pages, Admin pages,
tokens and personalized responses are never written to Cache Storage.
Existing login, logout and single-device session rules continue to apply.
The app needs a connection for normal functionality.

The worker checks for updates without an HTTP cache and waits for existing clients
to close before activating a replacement. No forced reload interrupts forms.
Changes to offline content require a new `OFFLINE_CACHE` version in `public/sw.js`.

Validation after deployment:
- Open DevTools Application: verify manifest and both icon sizes.
- Confirm valid HTTPS and an active service worker scoped to `/`.
- Install on Android Chrome and launch from the home screen.
- Check guest login, authenticated navigation and logout.
- Go offline: full-page navigation shows the generic retry page; reconnect and retry.
- Cache Storage must contain only the generic offline page.

CI validates the public endpoints, icon dimensions, manifest linkage and the worker's
network-only behavior. Actual WebAPK installation still needs a physical Android check.


## Android Trusted Web Activity

Có cấu hình Android TWA mẫu ở `android/twa/twa-manifest.json`, xác thực theo
`/.well-known/assetlinks.json` (rỗng đến khi Admin nhập fingerprint ký thật).
Frontend nhận thay đổi khi mở lại từ server (network-first); Android native không OTA.
Hướng dẫn build, xác thực và rollback ở [docs/MOBILE_TWA.md](docs/MOBILE_TWA.md).
