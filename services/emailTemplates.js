const editorPolicy = require("./adminEditorPolicy");
/**
 * Mẫu email hệ thống, cấu hình trong Dashboard và dùng chung khi gửi thực tế.
 */
const config = require("./config");
const email = require("./email");
const emailLayout = require("./emailLayout");
const AppError = require("./appError");
const ACTION_LABELS = {
  verification: "Xác minh email",
  reset: "Đặt lại mật khẩu",
  login_alert: "Kiểm tra hoạt động",
  login_approval: "Xem yêu cầu đăng nhập"
};

const DEFAULTS = {
  welcome: {
    subject: "Chào mừng bạn đến với {{appName}}",
    body: "Xin chào {{name}},\nTài khoản của bạn tại {{appName}} đã được tạo thành công."
  },
  verification: {
    subject: "Xác minh email {{appName}}",
    body: "Xin chào {{name}},\nMở liên kết để xác minh email: {{link}}\nLiên kết có hiệu lực trong {{expiry}}."
  },
  reset: {
    subject: "Đặt lại mật khẩu {{appName}}",
    body: "Bạn vừa yêu cầu đặt lại mật khẩu. Mở liên kết: {{link}}\nLiên kết có hiệu lực trong {{expiry}}. Nếu không phải bạn, hãy bỏ qua email này."
  },
  login_alert: {
    subject: "Cảnh báo đăng nhập mới vào {{appName}}",
    body: "Xin chào {{name}},\nTài khoản của bạn vừa đăng nhập vào {{appName}}.\nThiết bị / Trình duyệt: {{userAgent}}\nIP: {{ip}}\nThời gian: {{time}}\nNếu không phải bạn, hãy đổi mật khẩu và đăng xuất phiên lạ tại: {{link}}"
  },
  login_approval: {
    subject: "Phê duyệt đăng nhập {{appName}}",
    body: "Xin chào {{name}},\nMã phê duyệt đăng nhập: {{code}}\nMã có hiệu lực trong {{expiry}}.\nThiết bị / Trình duyệt: {{userAgent}}\nIP: {{ip}}\nThời gian: {{time}}\nNếu không phải bạn, không chia sẻ mã. Mở liên kết trên phiên hiện tại để xem chi tiết và từ chối: {{link}}"
  },
  smtp_test: {
    subject: "Kiểm tra SMTP {{appName}}",
    body: "Email kiểm tra được gửi thành công từ {{appName}} lúc {{time}}.\nCấu hình SMTP đang hoạt động."
  },
  critical: {
    subject: "[{{appName}}] Sự cố hệ thống",
    body: "Hệ thống ghi nhận lỗi nghiêm trọng lúc {{time}}:\n{{message}}"
  }
};
const ALLOWED = new Set(["name", "appName", "link", "expiry", "time", "message", "ip", "userAgent", "code"]);
const keyFor = kind => "email_template_" + kind;
function validate(kind, source) {
  if (!Object.hasOwn(DEFAULTS, kind) || !source || typeof source !== "object" || Array.isArray(source))
    throw new AppError(400, "errors.validation");
  const subject = String(source.subject || "").trim();
  const body = String(source.body || "").trim();
  if (
    !subject ||
    subject.length > editorPolicy.cap(200) ||
    /[\r\n]/.test(subject) ||
    !body ||
    body.length > editorPolicy.cap(12000)
  )
    throw new AppError(400, "errors.validation");
  for (const field of (subject + body).matchAll(/\{\{([^{}]+)\}\}/g)) {
    if (!ALLOWED.has(field[1])) throw new AppError(400, "errors.validation");
  }
  if (["verification", "reset"].includes(kind) && !body.includes("{{link}}"))
    throw new AppError(400, "errors.validation");
  if ((subject + body).includes("{{code}}") && kind !== "login_approval") throw new AppError(400, "errors.validation");
  // The approval code belongs in the message body; subjects are retained in email history.
  if (kind === "login_approval" && (!body.includes("{{code}}") || subject.includes("{{code}}")))
    throw new AppError(400, "errors.validation");
  return { subject, body };
}
function get(kind) {
  if (!Object.hasOwn(DEFAULTS, kind)) throw new AppError(404, "errors.validation");
  const stored = config.get(keyFor(kind));
  try {
    return stored ? editorPolicy.stored(() => validate(kind, stored)) : { ...DEFAULTS[kind] };
  } catch {
    return { ...DEFAULTS[kind] };
  }
}
async function update(kind, source) {
  const template = validate(kind, source);
  await config.set(keyFor(kind), template, "object", "Email template: " + kind, false);
  return template;
}
const escapeHtml = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    char =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
  );
function render(kind, variables = {}, override = null) {
  const template = override ? validate(kind, override) : get(kind);
  const values = { appName: String(config.get("app_name", process.env.APP_NAME || "Application")), ...variables };
  const replace = value => value.replace(/\{\{([a-zA-Z]+)\}\}/g, (_, field) => String(values[field] ?? ""));
  const subject = replace(template.subject).replace(/[\r\n]/g, " ");
  let text = replace(template.body);
  let htmlBody = template.body
    .split(/(\{\{[a-zA-Z]+\}\})/g)
    .map(part => {
      const match = /^\{\{([a-zA-Z]+)\}\}$/.exec(part);
      if (match?.[1] === "link") {
        const link = String(values.link || "");
        if (!/^https:\/\//i.test(link)) return escapeHtml(link);
        return '<a href="' + escapeHtml(link) + '" style="color:#009ef7">' + escapeHtml(link) + "</a>";
      }
      return escapeHtml(replace(part));
    })
    .join("")
    .replace(/\n/g, "<br>");
  if (kind === "critical" && variables.incident) {
    const detail = require("./emailIncident").render(variables.incident);
    htmlBody += detail.html;
    text += detail.text;
  }
  const rawLink = String(values.link || "");
  const actionUrl = /^https:\/\//i.test(rawLink) ? rawLink : "";
  const html = emailLayout.render({
    subject,
    bodyHtml: htmlBody,
    actionUrl,
    actionLabel: actionUrl ? ACTION_LABELS[kind] || "Mở liên kết" : ""
  });
  return { subject, text, html };
}
async function send(kind, to, variables, { queued = false, expiresAt } = {}) {
  const message = {
    to,
    ...render(kind, variables),
    preformatted: true,
    sensitive: ["login_approval", "reset", "verification"].includes(kind)
  };
  if (queued) return require("./emailOutbox").enqueue(message, { kind, expiresAt });
  try {
    return await email.send(message);
  } catch (error) {
    if (!["welcome", "login_alert", "critical"].includes(kind)) throw error;
    return require("./emailOutbox").enqueue(message, { kind, expiresAt });
  }
}
module.exports = { DEFAULTS, get, update, render, send, validate };
