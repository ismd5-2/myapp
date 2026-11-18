# Developer Toolbox P2 Advanced Vendor

This directory builds static, offline, same-origin client bundles for P2 security, media and OUI tools. Dependencies are pinned in package-lock.json; no CDN or runtime server lookup.

To regenerate from this directory in the repository:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm audit
```

Produced assets:

- `p2-security-vendor.js`: bcryptjs, BIP39 English wordlist, ULID, offline zxcvbn dictionary.
- `p2-media-vendor.js`: QR SVG and libphonenumber-js.
- `p2-oui-data.js`: gzipped and base64 encoded offline oui-data vendor prefix snapshot, 54,481 prefixes (6, 7 and 9 hex characters). The browser decompresses in a same-origin Worker.

No user secrets are transmitted or stored by these engines. The UI intentionally warns never to paste funded-wallet BIP39 recovery phrases and treats PDF ByteRange inspection as **UNVERIFIED**, never cryptographic validation.

Run security and privacy review and exact-head GitHub CI before release. The bundled security vendor is substantial (~1.7 MB) and lazy-loaded only by relevant tools. The vendor is not imported into the Node server or other addons.

Upstream licenses: `THIRD_PARTY_NOTICES.md`.
