#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  cp = require("node:child_process");
const root = path.resolve(__dirname, "..");
const candidates = JSON.parse(
  cp.execFileSync(process.execPath, ["scripts/audit-table-pagination.js", "--json"], { cwd: root, encoding: "utf8" })
);
const rows = candidates.map(item => {
  const text = fs.readFileSync(path.join(root, item.file), "utf8");
  const api = [...new Set([...text.matchAll(/\/api\/[a-zA-Z0-9_/-]+/g)].map(x => x[0]))].sort();
  const pageHints = [
    ...new Set(
      ["limit", "cursor", "page", "offset", "before", "nextCursor", "hasMore"].filter(x =>
        new RegExp("\\b" + x + "\\b", "i").test(text)
      )
    )
  ];
  return {
    ...item,
    endpoints: api.slice(0, 15),
    remainingEndpoints: Math.max(0, api.length - 15),
    paginationTokens: pageHints,
    reviewStatus: "source candidate — needs route/API/browser confirmation"
  };
});
const lines = [
  "# UI0 — Đối chiếu bảng UI với API (từ mã nguồn)",
  "",
  "> Tái tạo từ `node scripts/audit-table-pagination.js --json`. Đây là **source-to-route candidate mapping**, không phải xác nhận production pagination. `endpoints` là URL literal trong cùng file, **chưa chắc** là endpoint bảng.",
  "",
  "Kết quả: **" +
    rows.length +
    " tệp ứng viên**, tổng **" +
    rows.reduce((n, x) => n + x.table, 0) +
    " dấu hiệu dựng bảng**, **" +
    rows.filter(x => x.infinite > 0).length +
    " file gọi Infinite Table**, **" +
    rows.reduce((n, x) => n + x.dataTable, 0) +
    " lời gọi DataTables trực tiếp**. Một file có thể tạo nhiều bảng; dynamic templates khó nhận diện bằng regex.",
  "",
  "| Tệp UI | Dấu hiệu (table / infinite / DataTable) | API path ứng viên | Dấu hiệu query | Xác thực |",
  "| --- | --- | --- | --- | --- |"
];
for (const r of rows) {
  const urls = r.endpoints.slice(0, 4).join(", ").replace(/\|/g, "/");
  lines.push(
    "| `" +
      r.file +
      "` | " +
      r.table +
      " / " +
      r.infinite +
      " / " +
      r.dataTable +
      " | " +
      (urls ? "`" + urls + "`" : "*Không đọc được URL literal*") +
      " | " +
      (r.paginationTokens.join(", ") || "—") +
      " | Cần API + browser |"
  );
}
lines.push(
  "",
  "## Những cặp UI ↔ API đã được đối chiếu sâu hơn bằng mã + runbook hiện có",
  "",
  "| Màn hình | API phân trang tương ứng | Chứng cứ/giới hạn |",
  "| --- | --- | --- |",
  "| Admin Users | `GET /api/admin/users?page=&limit=10&q=` | `public/js/admin/users.js:530`; offset/paging, có `App.infiniteTable`, chưa thử >10 bản ghi production |",
  "| Admin Analytics Visitors | `GET /api/admin/analytics/visitors?days=&page=&limit=25&q=` | `public/js/admin/analytics.js:629`; API phân trang 25, chưa xác nhận scroll 80% ở runtime |",
  "| Admin Website Config | `GET /api/admin/configs?limit=10&cursor=` | `public/js/admin/website.js:264`, `docs/TABLE_PAGINATION_PHASE2.md`; có cursor |",
  "| Admin System Cron | `GET /api/admin/cron?limit=10&cursor=`; `/cron/:id/runs?paged=1&limit=10&cursor=` | `public/js/admin/system.js`; API mới opt-in, legacy vẫn fetch-all |",
  "| Admin Email Outbox | `GET /api/admin/outbox?limit=10&cursor=` | `docs/TABLE_PAGINATION_PHASE2.md`, legacy caller không phân trang |",
  "| Admin Addons | `GET /api/admin/addons?limit=10&cursor=` | `public/js/addon-manager.js`; hiện UI dạng thẻ, không tự nhận là DataTable |",
  "| Webhook Deliveries | `GET /api/admin/core/webhooks/deliveries?paged=1&limit=10&cursor=` | `docs/TABLE_PAGINATION_PHASE2.md`; Endpoints list vẫn fetch-all để cấp filter |",
  "| Wallet & History | `limit=10` + page cho directory; `before` cho history | `docs/TABLE_PAGINATION_PHASE2.md`; legacy defaults 20 |",
  "| SEO Pages | `GET /api/admin/seo` trả draft tổng hợp | `public/js/admin/seo.js` xử lý `draft.pages` local; **chưa chứng minh pagination API**, cần nâng cấp UI3 |",
  "| Food Order (installed 1.10.0) | `page/limit` theo source sample phiên bản mới | Gói cài 1.10.0 **chưa tự nhận** nâng cấp 1.11.0; kiểm browser/cài gói là việc riêng |",
  "| Banking (installed 1.2.0) | transactions `before`; transfers `cursor` trong source 1.3.0 | Gói đang cài 1.2.0 — **không thể chứng nhận** đã có transfer cursor |",
  "| Telegram Bot (installed 1.1.0) | `/deliveries`, `/updates`, `/chats` cursor trong source 1.2→1.4 | Gói production 1.1.0, cần xác nhận workflow nâng cấp; không đọc dữ liệu chat |",
  "| OSINT (installed 1.0.0) | `/scans?limit=10&cursor=` trong source 1.1.0 | Production 1.0.0 cũ; không chứng nhận đã có cursor |",
  "",
  "## Chưa nghiệm thu",
  "",
  "- Endpoint có pagination trong mã **không chứng minh** API production và addon revision đang cài thực sự dùng đúng contract.",
  "- Phải test riêng hơn 10/25 bản ghi, sort/filter/query generation, thay đổi realtime khi đang cuộn, permission 403, error/retry, cleanup khi rời tab.",
  "- `<table>` dùng làm email layout, notification/cấu hình tĩnh là ngoại lệ DataTables.",
  "- Cần tách từng table/iframe/dialog trong một file khi triển khai UI3; con số 37 là **số file ứng viên**, không phải 37 bảng độc lập.",
  "",
  "Generated against current branch; update with `node scripts/audit-ui0-table-api.js --write`."
);
if (process.argv.includes("--write")) {
  fs.writeFileSync(path.join(root, "docs/UI0_TABLE_API_MATRIX.md"), lines.join("\n") + "\n");
  console.log("Wrote docs/UI0_TABLE_API_MATRIX.md");
} else console.log(lines.join("\n"));
