# Installed Addons — production inventory · 26/10/2026

Fresh read-only MongoDB and immutable package inspection at production release 5e89781662ed120020286e30873bc122de362926. All 18 records below are enabled. This count is observed, not inferred from examples. No runtime settings, user data, tokens or credentials were copied. Immutable installation archives were copied to the disposable fixture and verified against each installed digest. A disposable VPS2 fixture contains source files only; each captured file was verified by SHA256 before use.

Kiểm kê và nghiệm thu giao diện đọc đã hoàn tất: package và phiên bản dưới đây lấy trực tiếp từ MongoDB/package production. Ma trận fixture kiểm tra đủ 18 Addons ở vi/en, light/dark và 320/390/1280 (216 tổ hợp), cộng 18 lần điều hướng AJAX cùng trang; tất cả đạt, không lỗi JavaScript, HTTP, tràn ngang hoặc skip.

| Addon | Version | Digest | Source files | Composite members |
| --- | --- | --- | --- | --- |
| food-order | 1.10.0 | `743e548be8ef1c9c5e116fc22d5fb4918f555f1b88aac8ea6b01d35749c3c712` | 16 | — |
| url-shortener | 1.2.0 | `5dcc3fa8905dbaebc686d2e8d3193f22d477c81b9b63bd78112cbc69db79ea45` | 7 | — |
| website-monitor | 2.0.0 | `8f6fcfd415dc69f82b1dfdc243f6feb8b316203e4d5aedff9adc3c6e501cf6d6` | 26 | uptime-monitor, dns-ssl-monitor |
| developer-toolbox | 2.0.0 | `bf1a46c55cbe3de8a95e19e11fe7564da6862804b72b1995b84c22bfebff8806` | 70 | url-codec, json-tools, base64-tools, hash-generator, uuid-generator, password-generator, jwt-decoder, timestamp-converter, cron-expression, regex-tester, code-formatter, markdown-editor, text-tools, user-agent-parser |
| telegram-bot | 1.1.0 | `59b0bf8092e983fb4de6fd7c5c145e7a75a28bc661c2164f7d6f9a65e436112d` | 6 | — |
| banking | 1.2.0 | `0db2b3716cdcdc9e780177892821d9adaeda123e3acecd50caf85d02fbfc2e1b` | 15 | — |
| personal-profile | 1.0.5 | `422a1d741777f7134cdbb74fde162c32c956dc1f80227d61376fae6f6c9ab494` | 10 | — |
| quick-share | 2.0.0 | `51eef53d7b9db2df2108bb6da78f50195cca013274a1f97cbdb68b6ef3818306` | 36 | share-clipboard, temporary-file-share, pastebin |
| domain-network | 2.0.0 | `a97320b2fe815a953d72595e235c23c9698c06cba0fb14a41c226ca076d4e4ae` | 76 | domain-dns, ssl-checker, ip-lookup, ping-tcp, http-status, http-headers, port-checker, redirect-tester, subnet-calculator |
| api-tools | 2.0.2 | `8a4c780f989383111556e9d33ab985ddf22a13eb3d7181b6dccaf323b9586021` | 25 | webhook-tester, request-builder, email-tools |
| media-studio | 2.0.0 | `83728ae282c319db94dbeed3a22c480b4b29bcd26412e7fb2bd1ac9a4d7ba7df` | 33 | image-tools, favicon-generator, qr-studio |
| website-inspector | 2.0.0 | `1175e44ad47d7b90b84510743859116de0566c6cda6eb08abdf4b64aabb19ed3` | 38 | meta-checker, robots-sitemap, technology-detector, website-screenshot, source-viewer |
| internet-toolbox | 1.0.0 | `b1db49e38d55a30f8247e95b5c3ceeabf66d9b8a3dc7ffa88fa6df67eff8dc44` | 4 | — |
| file-manager | 1.3.1 | `73df6d6a0407d0b53c19cdb882d4b6ddf14e2fe2d0c28f4521a08090eabb389d` | 11 | — |
| osint | 1.0.0 | `3ba2f415dd1fdfca19b6cd7c55df04a6159eac4e4cb5858dbc8786e4543967f9` | 6 | — |
| personal-notes | 2.4.0 | `10d3d9dc17f65eefb2cfc009e7a1a73968e2b74fdf8591011c76ac7793a43b89` | 7 | — |
| ai-voice-studio | 1.2.1 | `e747717cbe8a5047afbc26f05aff74e474cd4f4b59bfc03c45da408b222bd6a9` | 9 | — |
| website-crawler | 1.1.0 | `683fce6e7ade088a5dae61355066c38e8fbe788a64c69f445cbdc489f0aa7d31` | 11 | — |

## Acceptance evidence

- Exact immutable production source: 406 files and all 18 archive digests verified.
- Full entry/internal-tab matrix: 216/216 combinations passed (18 Addons × vi/en × light/dark × 320/390/1280); 612 semantic tabs and 72 visible table states inspected.
- Same-document AJAX lifecycle: 18/18 Addons passed with a single page runtime.
- Addon unit coverage: 141/141 passed; focused Chromium business regressions: 4/4 passed.
- Zero failed, cancelled or skipped tests. No Full CI was run.

## Evidence boundary

Entry/internal-navigation fixture results are separate from populated table pagination/error/retry/abort/ACL/realtime acceptance already recorded for the corresponding core modules. Real provider execution, production customer data changes and financial operations were not performed by this inventory.

Core read-only production desktop review uses the existing authenticated browser session. Fixture vi/en × light/dark ×320/390/1280 is distinct from production visual review; a browser viewport of1363×936 is not a mobile matrix.
