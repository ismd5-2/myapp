"use strict";
/**
 * UI3 static inventory. This is a candidate mapping, NOT a runtime API attestation.
 * Use --write to update the reviewed baseline in docs.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const files = JSON.parse(
  execFileSync(process.execPath, ["scripts/audit-table-pagination.js", "--json"], { cwd: root, encoding: "utf8" })
);
const registry = new Set(Object.keys(require("../services/tablePresentation").tables));
const escape = text => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
const groups = file => (file.startsWith("examples/addons/") ? "Addon source (not installed)" : "Core Admin/User");
const lines = [
  "# UI3 — Ma trận bảng và phân trang từ mã nguồn",
  "",
  "> Tạo tự động với `node scripts/audit-ui3-tables.js --write`. Đây là **danh sách file ứng viên**, không phải báo cáo nghiệm thu mọi bảng/API. Các API tìm thấy bằng regex là URL cùng file, có thể không trực tiếp phục vụ bảng. Android Native, runtime installed Addons, template động cần kiểm tra riêng.",
  "",
  "**Snapshot:** " +
    files.length +
    " file ứng viên; " +
    files.reduce((sum, item) => sum + item.table, 0) +
    " dấu hiệu tạo bảng; " +
    files.filter(item => item.infinite).length +
    " file có `App.infiniteTable`; " +
    files.reduce((sum, item) => sum + item.dataTable, 0) +
    " dấu hiệu tích hợp DataTables. Phạm vi bao gồm mã Admin trong `admin-assets/js` và loại trừ bundle Metronic.",
  "",
  "| Source file | Nhóm | Bảng / Infinite / DataTables | API candidate trong cùng file | Trạng thái UI3 |",
  "| --- | --- | ---: | --- | --- |"
];
for (const entry of files) {
  const source = fs.readFileSync(path.join(root, entry.file), "utf8");
  const endpoints = [...new Set([...source.matchAll(/\/api\/[a-z0-9_/-]+/gi)].map(match => match[0]))].slice(0, 4);
  const ids = [...source.matchAll(/"((?:admin|account)\.[a-z0-9.-]+)"/g)]
    .map(([, id]) => id)
    .filter(id => registry.has(id))
    .map(id => "`" + id + "`");
  const state = ids.length
    ? "DataTables đã đăng ký " +
      [...new Set(ids)].join(", ") +
      (entry.remote || entry.infinite ? "; còn bộ tải cũ trong cùng file" : "")
    : entry.remote
      ? "Có remoteTable; đối chiếu API và nghiệm thu từng module"
      : entry.infinite
        ? "Có helper 80%; đối chiếu API và vòng đời hiển thị"
        : "Kiểm tra nguồn dữ liệu và phạm vi cục bộ";
  lines.push(
    "| `" +
      escape(entry.file) +
      "` | " +
      groups(entry.file) +
      " | " +
      [entry.table, entry.infinite, entry.dataTable].join(" / ") +
      " | " +
      (endpoints.length ? endpoints.map(item => "`" + item + "`").join(", ") : "—") +
      " | " +
      state +
      " |"
  );
}
lines.push(
  "",
  "## Các nhóm cần nghiệm thu tiếp",
  "",
  "- **Core**: đối chiếu từng bảng, tab và hộp thoại với danh mục triển khai. File có ID đã đăng ký vẫn có thể chứa bảng hoặc danh sách dùng bộ tải cũ. Trung tâm tác vụ, Outbox và đơn hàng dùng bố cục thẻ trong phạm vi kiểm thử hồi quy.",
  "- **Addons cài thực**: danh sách này chỉ đếm `examples/addons` trong Git; mốc 23/10 có 18 installed Addons với phiên bản độc lập; cần kiểm kê lại runtime tại đợt nghiệm thu; phải đọc active package và test browser từng Addon trước khi tuyên bố đạt.",
  "- **Android**: quét riêng RecyclerView/LazyColumn, không dùng giả định DOM Table và JavaScript cho APK.",
  "- **Ngoại lệ**: email template/summary/static settings, bảng menu phức tạp hoặc chiều cao dòng thay đổi; không tự bật virtualization hoặc DataTables paging khi đã dùng Infinite Scroll.",
  "- **Release gate**: Fast CI, browser API có >10 dòng và lỗi/retry, vi/en 320/390/1280, permissions, accessibility, exact commit/deploy. Không Full CI nếu chưa yêu cầu.",
  ""
);
const output = lines.join("\n");
if (process.argv.includes("--write")) {
  fs.writeFileSync(path.join(root, "docs/UI3_TABLE_INVENTORY.md"), output);
  console.log("Wrote docs/UI3_TABLE_INVENTORY.md");
} else {
  process.stdout.write(output);
}
