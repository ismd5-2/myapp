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

  const field = (key, title, type = "text", hint = "", container = body) => {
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
      input.value = data[key] ?? "";
      if (type === "password") {
        input.autocomplete = "new-password";
        input.placeholder = data[key + "Configured"]
          ? t("Đã cấu hình; để trống để giữ nguyên", "Configured; leave blank to keep")
          : "";
      }
    }
    controls[key] = input;
    if (type === "password") {
      const group = el("div", "", "input-group");
      const toggle = el("button", t("Hiện", "Show"), "btn btn-light");
      toggle.type = "button";
      toggle.disabled = !canWrite;
      toggle.setAttribute("aria-label", t("Hiện hoặc ẩn giá trị bí mật", "Show or hide secret value"));
      toggle.addEventListener("click", () => {
        const visible = input.type === "text";
        input.type = visible ? "password" : "text";
        toggle.textContent = visible ? t("Hiện", "Show") : t("Ẩn", "Hide");
      });
      group.append(input, toggle);
      wrap.append(label, group);
    } else wrap.append(label, input);
    if (hint) wrap.append(el("p", hint, "form-text mb-0"));
    container.append(wrap);
    return input;
  };

  const selectField = (key, title, options, hint = "", container = body) => {
    const wrap = el("div", "", "mb-5");
    const label = el("label", title, "form-label fw-semibold");
    const select = el("select", "", "form-select");
    select.dataset.loginSetting = key;
    select.id = "login-setting-" + key;
    label.htmlFor = select.id;
    select.disabled = !canWrite;
    for (const [value, text] of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      option.selected = data[key] === value;
      select.append(option);
    }
    controls[key] = select;
    wrap.append(label, select);
    if (hint) wrap.append(el("p", hint, "form-text mb-0"));
    container.append(wrap);
    return select;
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

  body.append(el("div", "", "separator separator-dashed my-8"));
  body.append(el("h4", t("Bảo vệ bằng CAPTCHA", "CAPTCHA protection"), "mb-4"));
  body.append(
    el(
      "div",
      t(
        "CAPTCHA chỉ áp dụng cho đăng ký, đăng nhập mật khẩu khi đạt ngưỡng lỗi và OTP Telegram khi cần. Google/Facebook OAuth không yêu cầu CAPTCHA.",
        "CAPTCHA applies to registration, password sign-in after the failure threshold, and Telegram OTP when required. Google/Facebook OAuth does not require CAPTCHA."
      ),
      "alert alert-light-info mb-6"
    )
  );

  field(
    "captchaEnabled",
    t("Bật CAPTCHA", "Enable CAPTCHA"),
    "checkbox",
    t(
      "Đăng ký luôn xác minh; đăng nhập mật khẩu bắt buộc từ lần thử tiếp theo sau 4 lần sai trong 15 phút.",
      "Registration is always verified; password sign-in requires CAPTCHA on the next attempt after four failures within 15 minutes."
    )
  );

  const provider = selectField(
    "captchaProvider",
    t("Loại CAPTCHA đang dùng", "Active CAPTCHA provider"),
    [
      ["recaptcha_v2", "Google reCAPTCHA v2 Checkbox"],
      ["recaptcha_v3", "Google reCAPTCHA v3"],
      ["turnstile", "Cloudflare Turnstile"]
    ],
    t(
      "Có thể lưu key riêng cho cả ba loại và đổi provider mà không ghi đè key của loại khác.",
      "Keys are stored separately for all three providers, so switching does not overwrite another provider."
    )
  );

  const makeSection = (id, title) => {
    const section = el("div", "", "border border-dashed rounded p-5 mb-6");
    section.dataset.captchaProviderSection = id;
    section.append(el("h5", title, "mb-5"));
    body.append(section);
    return section;
  };

  const v2 = makeSection("recaptcha_v2", "Google reCAPTCHA v2 Checkbox");
  field("captchaV2SiteKey", "reCAPTCHA v2 Site Key", "text", "", v2);
  field("captchaV2Secret", "reCAPTCHA v2 Secret Key", "password", "", v2);

  const v3 = makeSection("recaptcha_v3", "Google reCAPTCHA v3");
  field("captchaSiteKey", "reCAPTCHA v3 Site Key", "text", "", v3);
  field("captchaSecret", "reCAPTCHA v3 Secret Key", "password", "", v3);
  field(
    "captchaMinScore",
    t("Điểm tối thiểu", "Minimum score"),
    "number",
    t(
      "Từ 0 đến 1. Mặc định 0.5; tăng lên nếu muốn chặn nghiêm ngặt hơn.",
      "From 0 to 1. Default 0.5; increase it for stricter filtering."
    ),
    v3
  );
  controls.captchaMinScore.min = "0";
  controls.captchaMinScore.max = "1";
  controls.captchaMinScore.step = "0.1";

  const turnstile = makeSection("turnstile", "Cloudflare Turnstile");
  field("captchaTurnstileSiteKey", "Turnstile Site Key", "text", "", turnstile);
  field("captchaTurnstileSecret", "Turnstile Secret Key", "password", "", turnstile);

  const syncCaptchaSections = () => {
    for (const section of body.querySelectorAll("[data-captcha-provider-section]"))
      section.classList.toggle("d-none", section.dataset.captchaProviderSection !== provider.value);
  };
  provider.addEventListener("change", syncCaptchaSections);
  syncCaptchaSections();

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
          input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : input.value.trim()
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
