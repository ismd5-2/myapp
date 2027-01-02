const tags = require("./languageTags");
const editorPolicy = require("./adminEditorPolicy");
/**
 * Mẫu email hệ thống, cấu hình trong Dashboard và dùng chung khi gửi thực tế.
 */
const config = require("./config");
const siteTime = require("./siteTime");
const email = require("./email");
const emailLayout = require("./emailLayout");
const emailIncident = require("./emailIncident");
const noticeEmail = require("./noticeEmail");
const AppError = require("./appError");
const documentHtml = require("./documentHtml");
const ACTION_LABELS = {
  verification: "Xác minh email",
  reset: "Đặt lại mật khẩu",
  login_alert: "Kiểm tra hoạt động",
  login_approval: "Xem yêu cầu đăng nhập",
  support_verify: "Mở trang hỗ trợ",
  update_available: "Mở Quản lý cập nhật",
  update_deployed: "Xem lần triển khai",
  support_update: "Xem ticket"
};

const ACTION_LABELS_EN = {
  verification: "Verify email",
  reset: "Reset password",
  login_alert: "Review activity",
  login_approval: "Review login request",
  support_verify: "Open support",
  support_update: "View ticket",
  update_available: "Open Update Management",
  update_deployed: "View deployment"
};

const DEFAULTS = {
  welcome: {
    subject: "Chào mừng bạn đến với {{appName}}",
    body: "Xin chào {{name}},\nTài khoản của bạn tại {{appName}} đã được tạo thành công.",
    subjects: { en: "Welcome to {{appName}}" },
    bodies: { en: "Hi {{name}},\nYour {{appName}} account is ready." }
  },
  verification: {
    subject: "Xác minh email {{appName}}",
    body: "Xin chào {{name}},\nMở liên kết để xác minh email: {{link}}\nLiên kết có hiệu lực trong {{expiry}}.",
    subjects: { en: "Verify your email for {{appName}}" },
    bodies: { en: "Hi {{name}},\nVerify your email address: {{link}}\nThis link expires in {{expiry}}." }
  },
  reset: {
    subject: "Đặt lại mật khẩu {{appName}}",
    body: "Bạn vừa yêu cầu đặt lại mật khẩu. Mở liên kết: {{link}}\nLiên kết có hiệu lực trong {{expiry}}. Nếu không phải bạn, hãy bỏ qua email này.",
    subjects: { en: "Reset your {{appName}} password" },
    bodies: {
      en: "Use this link to reset your password: {{link}}\nThe link expires in {{expiry}}. If you did not request a reset, you can ignore this email."
    }
  },
  login_alert: {
    subject: "Cảnh báo đăng nhập mới vào {{appName}}",
    body: "Xin chào {{name}},\nTài khoản của bạn vừa đăng nhập vào {{appName}}.\nThiết bị / Trình duyệt: {{userAgent}}\nIP: {{ip}}\nThời gian: {{time}}\nNếu không phải bạn, hãy đổi mật khẩu và đăng xuất phiên lạ tại: {{link}}",
    subjects: { en: "New sign-in to {{appName}}" },
    bodies: {
      en: "Hi {{name}},\nYour account was used to sign in to {{appName}}.\nDevice / browser: {{userAgent}}\nIP: {{ip}}\nTime: {{time}}\nIf this was not you, change your password and sign out of unfamiliar sessions: {{link}}"
    }
  },
  login_approval: {
    subject: "Phê duyệt đăng nhập {{appName}}",
    body: "Xin chào {{name}},\nMã phê duyệt đăng nhập: {{code}}\nMã có hiệu lực trong {{expiry}}.\nThiết bị / Trình duyệt: {{userAgent}}\nIP: {{ip}}\nThời gian: {{time}}\nNếu không phải bạn, không chia sẻ mã. Mở liên kết trên phiên hiện tại để xem chi tiết và từ chối: {{link}}",
    subjects: { en: "Approve your {{appName}} sign-in" },
    bodies: {
      en: "Hi {{name}},\nSign-in approval code: {{code}}\nThis code expires in {{expiry}}.\nDevice / browser: {{userAgent}}\nIP: {{ip}}\nTime: {{time}}\nDo not share this code. Review or reject this request in your current session: {{link}}"
    }
  },
  support_verify: {
    subject: "[{{appName}}] Xác minh email hỗ trợ",
    body: "Mở liên kết dùng một lần trong 30 phút để tiếp tục yêu cầu hỗ trợ: {{link}}",
    subjects: { en: "[{{appName}}] Verify your support email" },
    bodies: { en: "Open this single-use link within 30 minutes to continue your support request: {{link}}" }
  },
  support_update: {
    subject: "[{{appName}}] Cập nhật hỗ trợ",
    body: "{{message}}\n\nMở ticket: {{link}}",
    subjects: { en: "[{{appName}}] Support update" },
    bodies: { en: "{{message}}\n\nOpen ticket: {{link}}" }
  },
  smtp_test: {
    subject: "Kiểm tra SMTP {{appName}}",
    body: "Email kiểm tra được gửi thành công từ {{appName}} lúc {{time}}.\nCấu hình SMTP đang hoạt động.",
    subjects: { en: "SMTP test for {{appName}}" },
    bodies: { en: "{{appName}} sent this test email at {{time}}.\nSMTP is working." }
  },
  update_available: {
    subject: "[{{appName}}] Có bản cập nhật mới",
    body: "Hệ thống phát hiện bản cập nhật mới lúc {{time}}.\n{{message}}\n\nQuản lý cập nhật: {{link}}",
    subjects: { en: "[{{appName}}] New update available" },
    bodies: { en: "A new update was detected at {{time}}.\n{{message}}\n\nUpdate Management: {{link}}" }
  },
  update_deployed: {
    subject: "[{{appName}}] Đã triển khai bản cập nhật",
    body: "Bản cập nhật đã được triển khai thành công lúc {{time}}.\n{{message}}\n\nChi tiết triển khai: {{link}}",
    subjects: { en: "[{{appName}}] Update deployed successfully" },
    bodies: { en: "The update was deployed successfully at {{time}}.\n{{message}}\n\nDeployment details: {{link}}" }
  },
  critical: {
    subject: "[{{appName}}] Sự cố hệ thống",
    body: "Hệ thống ghi nhận lỗi nghiêm trọng lúc {{time}}:\n{{message}}",
    subjects: { en: "[{{appName}}] System incident" },
    bodies: { en: "A critical error was recorded at {{time}}:\n{{message}}" }
  }
};
const LINK_REQUIRED = [
  "verification",
  "reset",
  "support_verify",
  "support_update",
  "update_available",
  "update_deployed"
];
const ALLOWED = new Set(["name", "appName", "link", "expiry", "time", "message", "ip", "userAgent", "code"]);
const HTML_VARIABLES = [...ALLOWED, "year", "subject", "language"];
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
  if (LINK_REQUIRED.includes(kind) && !body.includes("{{link}}")) throw new AppError(400, "errors.validation");
  if ((subject + body).includes("{{code}}") && kind !== "login_approval") throw new AppError(400, "errors.validation");
  // The approval code belongs in the message body; subjects are retained in email history.
  if (kind === "login_approval" && (!body.includes("{{code}}") || subject.includes("{{code}}")))
    throw new AppError(400, "errors.validation");
  if (kind.startsWith("support_") && subject.includes("{{link}}")) throw new AppError(400, "errors.validation");
  const result = { subject, body };
  if (source.subjects || source.bodies) {
    result.subjects = {};
    result.bodies = {};
    for (const lang of new Set([
      "vi",
      "en",
      ...Object.keys(source.subjects || {}),
      ...Object.keys(source.bodies || {})
    ])) {
      if (tags.canonical(lang) !== lang) throw new AppError(400, "errors.validation");
      const localized = validate(kind, {
        subject: source.subjects?.[lang] || subject,
        body: source.bodies?.[lang] || body
      });
      result.subjects[lang] = localized.subject;
      result.bodies[lang] = localized.body;
    }
  }
  if (source.mode === "full") {
    result.mode = "full";
    result.html = {};
    result.css = source.css ?? "";
    result.layout = source.layout === "standalone" ? "standalone" : "common";
    const requiredVariable = LINK_REQUIRED.includes(kind)
      ? "{{link}}"
      : kind === "login_approval"
        ? "{{code}}"
        : undefined;
    for (const lang of new Set(["vi", "en", ...Object.keys(source.html || {})])) {
      if (tags.canonical(lang) !== lang) throw new AppError(400, "errors.validation");
      const clean = documentHtml.validate(source.html?.[lang] ?? "", result.css, HTML_VARIABLES, {
        language: lang,
        required: true,
        requiredVariable
      });
      if (kind !== "login_approval" && clean.html.includes("{{code}}"))
        throw new AppError(400, "layout.document_variable", { language: lang.toUpperCase() });
      result.html[lang] = clean.html;
      result.css = clean.css;
    }
  }
  return result;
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
  const base = override ? validate(kind, override) : get(kind);
  const requested = variables.language || config.get("site_language", "vi");
  const selectedLanguage = tags.match(requested, ["vi", "en", ...Object.keys(base.subjects || {})], "vi");
  const template = {
    ...base,
    subject: base.subjects?.[selectedLanguage] || base.subject,
    body: base.bodies?.[selectedLanguage] || base.body
  };
  const values = { appName: String(config.get("app_name", process.env.APP_NAME || "ISMD5")), ...variables };
  if (values.time) values.time = siteTime.jsonReplacer("time", values.time);
  if (variables.expiryMinutes) {
    const minutes = variables.expiryMinutes;
    const hours = minutes % 60 === 0;
    values.expiry = new Intl.NumberFormat(selectedLanguage, {
      style: "unit",
      unit: hours ? "hour" : "minute",
      unitDisplay: "long"
    }).format(hours ? minutes / 60 : minutes);
  }
  const detail =
    kind === "critical" && variables.incident ? emailIncident.render(variables.incident, selectedLanguage) : null;
  if (kind === "critical") {
    values.message =
      values.message == null || (detail && values.message === variables.incident.message)
        ? (detail?.summary ?? "")
        : emailIncident.message(values.message, selectedLanguage);
  }
  const replace = value => value.replace(/\{\{([a-zA-Z]+)\}\}/g, (_, field) => String(values[field] ?? ""));
  const subject = replace(template.subject).replace(/[\r\n]/g, " ");
  const link = String(values.link || "");
  const actionUrl = /^https:\/\//i.test(link) ? link : "";
  const defaultBody = DEFAULTS[kind].bodies?.[selectedLanguage] || DEFAULTS[kind].body;
  if (variables.notice && template.mode !== "full" && template.body === defaultBody) {
    return {
      subject,
      text: noticeEmail.text(variables.notice, link),
      html: emailLayout.render({
        subject,
        bodyHtml: noticeEmail.html(variables.notice, actionUrl),
        language: selectedLanguage
      })
    };
  }
  let text = replace(template.body);
  const builtIn = template.body === defaultBody && template.mode !== "full";
  // Keep the full URL in plain text. Custom layouts still need the inline link.
  const useButton =
    builtIn &&
    actionUrl &&
    template.body.includes("{{link}}") &&
    require("./documentTemplates").common("email")?.mode !== "full";
  const bodySource = useButton ? template.body.replace(/: \{\{link\}\}/g, ".") : template.body;
  let htmlBody = bodySource
    .split(/(\{\{[a-zA-Z]+\}\})/g)
    .map(part => {
      const match = /^\{\{([a-zA-Z]+)\}\}$/.exec(part);
      if (builtIn && match?.[1] === "code" && kind === "login_approval")
        return (
          '<strong class="mail-code" style="display:block;margin:12px 0 0;padding:14px;background:#eaf1ff;color:#194db5;font:700 26px/34px monospace;letter-spacing:4px;text-align:center;border-radius:10px">' +
          escapeHtml(values.code) +
          "</strong>"
        );
      if (match?.[1] === "link") {
        const link = String(values.link || "");
        if (!/^https:\/\//i.test(link)) return escapeHtml(link);
        return (
          '<a href="' +
          escapeHtml(link) +
          '" class="mail-link" style="color:#194db5;word-break:break-all">' +
          escapeHtml(link) +
          "</a>"
        );
      }
      return escapeHtml(replace(part));
    })
    .join("")
    .replace(/\n/g, "<br>");
  if (detail) {
    // The default overview already contains the time, message and request details.
    htmlBody = builtIn ? detail.html : htmlBody + detail.html;
    text += detail.text;
  }
  let html = emailLayout.render({
    subject,
    bodyHtml: htmlBody,
    language: selectedLanguage,
    actionUrl: builtIn && !useButton ? "" : actionUrl,
    actionLabel: actionUrl
      ? selectedLanguage === "en"
        ? ACTION_LABELS_EN[kind] || "Open link"
        : ACTION_LABELS[kind] || "Mở liên kết"
      : ""
  });
  if (template.mode === "full") {
    const language = tags.match(requested, Object.keys(template.html), "vi");
    const document = require("./documentHtml");
    const body = document.substitute(template.html[language], {
      ...values,
      subject,
      language,
      year: new Date().getFullYear()
    });
    html = require("./documentTemplates").wrap(
      "email",
      body + "<style>" + template.css + "</style>",
      { ...values, subject, language, year: new Date().getFullYear() },
      template.layout === "standalone"
    );
    if (detail) html = html.replace(/<\/body>/i, () => detail.html + "</body>");
  }
  return { subject, text, html };
}
async function send(kind, to, variables, { queued = false, expiresAt, requestKey } = {}) {
  const message = {
    to,
    ...render(kind, variables),
    preformatted: true,
    sensitive: ["login_approval", "reset", "verification"].includes(kind)
  };
  if (queued) return require("./emailOutbox").enqueue(message, { kind, expiresAt, requestKey });
  try {
    return await email.send(message);
  } catch (error) {
    if (error.deliveryOutcome === "unknown" || !["welcome", "login_alert", "critical"].includes(kind)) throw error;
    return require("./emailOutbox").enqueue(message, { kind, expiresAt });
  }
}
module.exports = { DEFAULTS, get, update, render, send, validate };
