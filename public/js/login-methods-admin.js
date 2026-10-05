"use strict";
window.renderLoginMethodsSettings = (pane, data, vi, canWrite) => {
  const t = (vn, en) => (vi ? vn : en);
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  pane.replaceChildren();
  const form = el("form", "", "card");
  const body = el("div", "", "card-body");
  body.append(el("h3", t("Đăng nhập và CAPTCHA", "Sign-in and CAPTCHA"), "mb-5"));
  const controls = {};
  const field = (key, title, type = "text", hint = "") => {
    const wrap = el("div", "", "mb-5");
    const label = el("label", title, "form-label fw-semibold d-block");
    const input = el("input", "", type === "checkbox" ? "form-check-input" : "form-control");
    input.type = type;
    input.dataset.loginSetting = key;
    input.id = "login-setting-" + key;
    label.htmlFor = input.id;
    input.disabled = !canWrite;
    if (type === "checkbox") input.checked = data[key] === true;
    else {
      input.value = data[key] || "";
      if (type === "password") {
        input.autocomplete = "new-password";
        input.placeholder = data[key + "Configured"]
          ? t("Đã cấu hình; để trống để giữ nguyên", "Configured; leave blank to keep")
          : "";
      }
    }
    controls[key] = input;
    wrap.append(label, input);
    if (hint) wrap.append(el("p", hint, "form-text mb-0"));
    body.append(wrap);
  };
  field("googleEnabled", t("Bật đăng nhập Google", "Enable Google sign-in"), "checkbox");
  field("googleClientId", "Google Client ID");
  field("googleClientSecret", "Google Client Secret", "password");
  body.append(el("p", "Google callback: " + data.googleCallback, "form-text text-break mb-8"));
  field("facebookEnabled", t("Bật đăng nhập Facebook", "Enable Facebook sign-in"), "checkbox");
  field("facebookAppId", "Facebook App ID");
  field("facebookAppSecret", "Facebook App Secret", "password");
  body.append(el("p", "Facebook callback: " + data.facebookCallback, "form-text text-break mb-8"));
  field(
    "telegramEnabled",
    t("Bật đăng nhập bằng OTP Telegram", "Enable Telegram OTP sign-in"),
    "checkbox",
    t(
      "Chỉ tài khoản đã liên kết Telegram trong Hồ sơ → Bảo mật mới nhận được OTP.",
      "Only accounts linked in Profile → Security can receive OTP."
    )
  );
  field("telegramBotToken", "Telegram Bot Token", "password");
  field(
    "telegramWebhookSecret",
    "Telegram Webhook Secret",
    "password",
    t(
      "Chuỗi ngẫu nhiên 16–256 ký tự, gồm chữ, số, dấu _ hoặc -. Lưu trước khi cài webhook.",
      "Random 16–256 character string using letters, digits, _ or -. Save before installing the webhook."
    )
  );
  const install = el("button", t("Cài webhook Telegram", "Install Telegram webhook"), "btn btn-light-primary mb-8");
  install.type = "button";
  install.disabled = !canWrite;
  install.dataset.telegramWebhookInstall = "1";
  install.addEventListener("click", async () => {
    if (
      !(await App.confirm(
        t(
          "Cài webhook cho bot Telegram đã cấu hình? Webhook hiện tại của bot sẽ được thay thế.",
          "Install the configured Telegram bot webhook? Its existing webhook will be replaced."
        )
      ))
    )
      return;
    install.disabled = true;
    try {
      await App.request("/api/admin/site-settings/telegram-webhook", { method: "POST" });
      App.toast(t("Đã cài webhook Telegram.", "Telegram webhook installed."));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      install.disabled = !canWrite;
    }
  });
  body.append(install);
  field(
    "captchaEnabled",
    t("Bật Google CAPTCHA", "Enable Google CAPTCHA"),
    "checkbox",
    t(
      "Đăng ký luôn yêu cầu CAPTCHA. Đăng nhập bắt buộc từ lần thử tiếp theo sau 4 lần sai mật khẩu, trong cửa sổ 15 phút. Dùng reCAPTCHA v2 checkbox.",
      "Registration always requires CAPTCHA. Sign-in requires it on the next attempt after four wrong passwords within 15 minutes. Use reCAPTCHA v2 checkbox."
    )
  );
  field("captchaSiteKey", "reCAPTCHA Site Key");
  field("captchaSecret", "reCAPTCHA Secret Key", "password");
  const save = el("button", t("Lưu cài đặt đăng nhập", "Save sign-in settings"), "btn btn-primary");
  save.type = "submit";
  save.disabled = !canWrite;
  save.dataset.loginMethodsSave = "1";
  body.append(save);
  form.append(body);
  pane.append(form);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite) return;
    save.disabled = true;
    try {
      const loginMethods = Object.fromEntries(
        Object.entries(controls).map(([key, input]) => [
          key,
          input.type === "checkbox" ? input.checked : input.value.trim()
        ])
      );
      const result = await App.request("/api/admin/site-settings", { method: "PUT", body: { loginMethods } });
      window.renderLoginMethodsSettings(pane, result.data.loginMethods, vi, canWrite);
      App.toast(t("Đã lưu cài đặt đăng nhập.", "Sign-in settings saved."));
    } catch (error) {
      App.toast(error.message, true);
      save.disabled = false;
    } finally {
      for (const input of Object.values(controls)) if (input.type === "password") input.value = "";
    }
  });
};
