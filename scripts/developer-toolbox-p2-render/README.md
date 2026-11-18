# Developer Toolbox P2 Render Vendor

Reproducible browser-only build for Markdown to HTML and HTML Editor preview.
The renderer uses marked and DOMPurify; the UI separately previews in an iframe
with sandbox plus a restrictive content security policy. Inputs are not stored,
submitted or fetched.

From scripts/developer-toolbox-p2-render:

    npm ci --ignore-scripts --no-audit --no-fund
    npm run build
    npm audit

The artifact is examples/addons/developer-toolbox/assets/p2-render.js.
Dependencies and build-tool versions are pinned. Do not substitute CDNs.
Licenses are included in THIRD_PARTY_NOTICES.md.
