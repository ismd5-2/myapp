const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const i18n = require("./i18n");

const contentFile = path.join(__dirname, "../views/themes/default/emails/notice.ejs");
const renderContent = ejs.compile(fs.readFileSync(contentFile, "utf8"));

function date(value, language) {
  if (!Number.isFinite(value?.getTime())) return "";
  return (
    new Intl.DateTimeFormat(language === "en" ? "en-GB" : "vi-VN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh"
    }).format(value) + " (UTC+7)"
  );
}

function verification(language, ticket) {
  const en = language === "en";
  return {
    eyebrow: en ? "Support Center" : "Trung tâm Hỗ trợ",
    title: ticket
      ? en
        ? "Reopen your support conversation"
        : "Mở lại trao đổi hỗ trợ"
      : en
        ? "Verify your email to get support"
        : "Xác minh email để nhận hỗ trợ",
    intro: ticket
      ? en
        ? "Use the button below to open your existing conversation and see replies."
        : "Dùng nút bên dưới để mở lại trao đổi và xem phản hồi."
      : en
        ? "Confirm your email to describe the sign-in problem and attach screenshots."
        : "Xác nhận email để mô tả sự cố đăng nhập và đính kèm ảnh chụp màn hình.",
    rows: [[en ? "Link expires in" : "Liên kết có hiệu lực", en ? "30 minutes · one use" : "30 phút · dùng một lần"]],
    note: en
      ? "If you did not request this email, you can ignore it. Keep the link private."
      : "Nếu bạn không yêu cầu email này, bạn có thể bỏ qua. Hãy giữ riêng liên kết.",
    actionLabel: ticket
      ? en
        ? "Verify and open ticket"
        : "Xác minh và mở yêu cầu"
      : en
        ? "Verify and continue"
        : "Xác minh và tiếp tục"
  };
}

const supportTitles = {
  created: ["Đã tiếp nhận yêu cầu", "Request received"],
  staff_reply: ["Đội hỗ trợ đã phản hồi", "Support has replied"],
  requester_reply: ["Có phản hồi từ người gửi", "Requester has replied"],
  resolved: ["Yêu cầu đã được giải quyết", "Request resolved"],
  escalated: ["Quá hạn phản hồi đầu tiên", "First reply overdue"]
};

function support(language, { code, category, status, kind, at, guest, staff }) {
  const en = language === "en";
  const title = supportTitles[kind][Number(en)];
  const note = staff
    ? en
      ? "Open the support queue to review the conversation and respond."
      : "Mở hàng chờ hỗ trợ để xem trao đổi và phản hồi."
    : kind === "resolved"
      ? en
        ? "Open your ticket to review the outcome and leave a rating."
        : "Mở yêu cầu để xem kết quả và gửi đánh giá."
      : en
        ? "Open your ticket to view the conversation or add information."
        : "Mở yêu cầu để xem trao đổi hoặc bổ sung thông tin.";
  return {
    eyebrow: en ? "Support Center" : "Trung tâm Hỗ trợ",
    title,
    tone: kind === "resolved" ? "success" : kind === "escalated" ? "warning" : "info",
    rows: [
      [en ? "Ticket number" : "Mã yêu cầu", code],
      [en ? "Category" : "Danh mục", category],
      [en ? "Current status" : "Trạng thái hiện tại", i18n.translate(language, "support.status_" + status)],
      [en ? "Activity time" : "Thời điểm", date(at, language)]
    ],
    note: guest
      ? note + (en ? " The link can be used once within 7 days." : " Liên kết dùng một lần trong 7 ngày.")
      : note,
    actionLabel: staff ? (en ? "Open support queue" : "Mở hàng chờ hỗ trợ") : en ? "View ticket" : "Xem yêu cầu"
  };
}

function update(language, { deployed, version, sha, baselineSha, at, range, items, truncated, run }) {
  const en = language === "en";
  const title = deployed
    ? en
      ? "Update deployed successfully"
      : "Đã triển khai thành công"
    : en
      ? "New update available"
      : "Có bản cập nhật mới";
  const heading = en ? "Changes since the previous version" : "Thay đổi so với bản trước";
  return {
    eyebrow: en ? "Update Management" : "Quản lý cập nhật",
    title,
    tone: deployed ? "success" : "info",
    intro: deployed
      ? en
        ? "The production deployment has completed successfully."
        : "Lần triển khai lên production đã hoàn tất."
      : en
        ? "A new release is ready for review in Update Management."
        : "Có bản phát hành mới để xem xét trong Quản lý cập nhật.",
    rows: [
      [en ? "Version" : "Phiên bản", version],
      ["Git SHA", sha],
      [en ? "Previous Git SHA" : "Git SHA bản trước", baselineSha],
      [deployed ? (en ? "Completed at" : "Hoàn tất lúc") : en ? "Detected at" : "Phát hiện lúc", date(at, language)],
      [en ? "GitHub Actions run" : "Lượt GitHub Actions", run]
    ],
    heading: range ? heading + " (" + range + ")" : heading,
    items,
    note: items.length
      ? truncated &&
        (en ? "Open Update Management to review more changes." : "Mở Quản lý cập nhật để xem thêm thay đổi.")
      : en
        ? "Change details are unavailable. Open Update Management for more information."
        : "Chưa có thông tin thay đổi. Mở Quản lý cập nhật để xem thêm.",
    actionLabel: deployed
      ? en
        ? "View deployment"
        : "Xem lần triển khai"
      : en
        ? "Open Update Management"
        : "Mở Quản lý cập nhật"
  };
}

function details({ rows = [], heading, items = [], note }) {
  return [
    rows
      .filter(([, value]) => value)
      .map(([label, value]) => label + ": " + value)
      .join("\n"),
    [heading, ...items.map(item => "• " + item)].filter(Boolean).join("\n"),
    note
  ]
    .filter(Boolean)
    .join("\n\n");
}

function text(notice, link) {
  return [notice.title, notice.intro, details(notice), link && notice.actionLabel + ": " + link]
    .filter(Boolean)
    .join("\n\n");
}

function html(notice, link) {
  return renderContent({
    ...notice,
    rows: (notice.rows || []).filter(([, value]) => value),
    items: notice.items || [],
    intro: notice.intro || "",
    heading: notice.heading || "",
    note: notice.note || "",
    link,
    tone: ["success", "warning"].includes(notice.tone) ? notice.tone : "info",
    color: { success: "#17633b", warning: "#8b460e" }[notice.tone] || "#194db5",
    background: { success: "#e9f7ef", warning: "#fff3e2" }[notice.tone] || "#eaf1ff"
  });
}

function sample(kind, language, time) {
  if (kind === "support_verify") return verification(language, false);
  if (kind === "support_update")
    return support(language, {
      code: "0123456789ABCDEF01234567",
      category: language === "en" ? "Account" : "Tài khoản",
      status: "working",
      kind: "staff_reply",
      at: new Date(time)
    });
  if (kind === "update_available" || kind === "update_deployed")
    return update(language, {
      deployed: kind === "update_deployed",
      version: "1.94.0",
      sha: "a".repeat(40),
      baselineSha: "b".repeat(40),
      at: new Date(time),
      range: "1.93.0 → 1.94.0",
      items: [language === "en" ? "Improve Support Center emails." : "Cải thiện email Trung tâm Hỗ trợ."],
      run: kind === "update_deployed" ? "#1000 · 1" : ""
    });
}

module.exports = { verification, support, update, text, html, details, sample };
