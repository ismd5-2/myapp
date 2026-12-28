"use strict";
window.renderLoginMethodsSettings = (pane, data, vi, canWrite, websiteRevision) => {
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };

  pane.__loginMethodsDraft?.destroy();
  pane.replaceChildren();
  const form = el("form", "", "card");
  form.dataset.editModal = "admin.edit";
  const body = el("div", "", "card-body");
  body.append(el("h3", App.t("frontend.login_methods_admin.sign_in_and_captcha"), "mb-5"));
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
          ? App.t("frontend.login_methods_admin.configured_leave_blank_to_keep")
          : "";
      }
    }
    controls[key] = input;
    if (type === "password") {
      const group = el("div", "", "input-group");
      const toggle = el("button", App.t("frontend.login_methods_admin.show"), "btn btn-light");
      toggle.type = "button";
      toggle.disabled = !canWrite;
      toggle.setAttribute("aria-label", App.t("frontend.login_methods_admin.show_or_hide_secret_value"));
      toggle.addEventListener("click", () => {
        const visible = input.type === "text";
        input.type = visible ? "password" : "text";
        toggle.textContent = visible
          ? App.t("frontend.login_methods_admin.show")
          : App.t("frontend.login_methods_admin.hide");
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

  body.append(el("h4", "Google", "website-section"));
  field("googleEnabled", App.t("frontend.login_methods_admin.enable_google_sign_in"), "checkbox");
  field("googleClientId", App.t("frontend.login_methods_admin.google_client_id"));
  field("googleClientSecret", App.t("frontend.login_methods_admin.google_client_secret"), "password");
  body.append(
    el("p", App.t("frontend.login_methods_admin.google_callback") + data.googleCallback, "form-text text-break mb-8")
  );

  body.append(el("h4", "Facebook", "website-section"));
  field("facebookEnabled", App.t("frontend.login_methods_admin.enable_facebook_sign_in"), "checkbox");
  field("facebookAppId", App.t("frontend.login_methods_admin.facebook_app_id"));
  field("facebookAppSecret", App.t("frontend.login_methods_admin.facebook_app_secret"), "password");
  body.append(
    el(
      "p",
      App.t("frontend.login_methods_admin.facebook_callback") + data.facebookCallback,
      "form-text text-break mb-8"
    )
  );

  body.append(el("h4", "Telegram", "website-section"));
  field(
    "telegramEnabled",
    App.t("frontend.login_methods_admin.enable_telegram_otp_sign_in"),
    "checkbox",
    App.t("frontend.login_methods_admin.only_accounts_linked_in_profile_security_can_receive_otp")
  );
  const telegramInput = field("telegramBotToken", App.t("frontend.login_methods_admin.telegram_bot_token"), "password");
  import("/api/admin/assets/js/telegram-roles.js")
    .then(() => window.watchTelegramRole(telegramInput, "login"))
    .catch(() => {});
  field(
    "telegramWebhookSecret",
    App.t("frontend.login_methods_admin.telegram_webhook_secret"),
    "password",
    App.t("frontend.login_methods_admin.random_16_256_character_string_using_letters_digits_or_save_befor")
  );

  const install = el(
    "button",
    App.t("frontend.login_methods_admin.install_telegram_webhook"),
    "btn btn-light-primary mb-8"
  );
  install.type = "button";
  install.disabled = !canWrite;
  install.dataset.telegramWebhookInstall = "1";
  install.addEventListener("click", async () => {
    if (
      !(await App.confirm(
        App.t("frontend.login_methods_admin.install_the_configured_telegram_bot_webhook_its_existing_webhook_")
      ))
    )
      return;
    install.disabled = true;
    try {
      await App.request("/api/admin/site-settings/telegram-webhook", { method: "POST" });
      App.toast(App.t("frontend.login_methods_admin.telegram_webhook_installed"));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      install.disabled = !canWrite;
    }
  });
  body.append(install);

  body.append(el("div", "", "separator separator-dashed my-8"));
  body.append(el("h4", App.t("frontend.login_methods_admin.captcha_protection"), "mb-4"));
  body.append(
    el(
      "div",
      App.t("frontend.login_methods_admin.captcha_applies_to_registration_password_sign_in_after_the_failur"),
      "alert alert-light-info mb-6"
    )
  );

  field(
    "captchaEnabled",
    App.t("frontend.login_methods_admin.enable_captcha"),
    "checkbox",
    App.t("frontend.login_methods_admin.registration_is_always_verified_password_sign_in_requires_captcha")
  );

  const provider = selectField(
    "captchaProvider",
    App.t("frontend.login_methods_admin.active_captcha_provider"),
    [
      ["recaptcha_v2", App.t("frontend.login_methods_admin.google_recaptcha_v2_checkbox")],
      ["recaptcha_v3", App.t("frontend.login_methods_admin.google_recaptcha_v3")],
      ["turnstile", App.t("frontend.login_methods_admin.cloudflare_turnstile")]
    ],
    App.t("frontend.login_methods_admin.keys_are_stored_separately_for_all_three_providers_so_switching_d")
  );

  const makeSection = (id, title) => {
    const section = el("div", "", "border border-dashed rounded p-5 mb-6");
    section.dataset.captchaProviderSection = id;
    section.append(el("h5", title, "mb-5"));
    body.append(section);
    return section;
  };

  const v2 = makeSection("recaptcha_v2", App.t("frontend.login_methods_admin.google_recaptcha_v2_checkbox"));
  field("captchaV2SiteKey", App.t("frontend.login_methods_admin.recaptcha_v2_site_key"), "text", "", v2);
  field("captchaV2Secret", App.t("frontend.login_methods_admin.recaptcha_v2_secret_key"), "password", "", v2);

  const v3 = makeSection("recaptcha_v3", App.t("frontend.login_methods_admin.google_recaptcha_v3"));
  field("captchaSiteKey", App.t("frontend.login_methods_admin.recaptcha_v3_site_key"), "text", "", v3);
  field("captchaSecret", App.t("frontend.login_methods_admin.recaptcha_v3_secret_key"), "password", "", v3);
  field(
    "captchaMinScore",
    App.t("frontend.login_methods_admin.minimum_score"),
    "number",
    App.t("frontend.login_methods_admin.from_0_to_1_default_0_5_increase_it_for_stricter_filtering"),
    v3
  );
  controls.captchaMinScore.min = "0";
  controls.captchaMinScore.max = "1";
  controls.captchaMinScore.step = "0.1";

  const turnstile = makeSection("turnstile", App.t("frontend.login_methods_admin.cloudflare_turnstile"));
  field("captchaTurnstileSiteKey", App.t("frontend.login_methods_admin.turnstile_site_key"), "text", "", turnstile);
  field(
    "captchaTurnstileSecret",
    App.t("frontend.login_methods_admin.turnstile_secret_key"),
    "password",
    "",
    turnstile
  );

  const syncCaptchaSections = () => {
    for (const section of body.querySelectorAll("[data-captcha-provider-section]"))
      section.classList.toggle("d-none", section.dataset.captchaProviderSection !== provider.value);
  };
  provider.addEventListener("change", syncCaptchaSections);
  syncCaptchaSections();
  const requiredFields = () => {
    const required = new Set();
    if (controls.googleEnabled.checked) required.add("googleClientId").add("googleClientSecret");
    if (controls.facebookEnabled.checked) required.add("facebookAppId").add("facebookAppSecret");
    if (controls.telegramEnabled.checked) required.add("telegramBotToken").add("telegramWebhookSecret");
    if (controls.captchaEnabled.checked) {
      const prefix =
        provider.value === "turnstile"
          ? "captchaTurnstile"
          : provider.value === "recaptcha_v2"
            ? "captchaV2"
            : "captcha";
      required.add(prefix + "SiteKey").add(prefix + "Secret");
    }
    for (const [key, control] of Object.entries(controls)) {
      control.required = required.has(key) && !data[key + "Configured"];
      control.closest(".mb-5")?.querySelector("label")?.classList.toggle("required", control.required);
    }
  };
  form.addEventListener("change", requiredFields);
  requiredFields();

  const save = el("button", App.t("frontend.login_methods_admin.save_sign_in_settings"), "btn btn-primary");
  save.type = "submit";
  save.disabled = !canWrite;
  save.dataset.loginMethodsSave = "1";
  body.append(save);
  form.append(body);
  pane.append(form);
  pane.__loginMethodsDraft = App.watchFormDraft?.(form);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || save.disabled) return;
    save.disabled = true;
    const disabled = Object.values(controls).map(control => control.disabled);
    Object.values(controls).forEach(control => {
      control.disabled = true;
    });
    try {
      const loginMethods = Object.fromEntries(
        Object.entries(controls).map(([key, input]) => [
          key,
          input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : input.value.trim()
        ])
      );
      const result = await App.request("/api/admin/site-settings", {
        method: "PUT",
        body: { loginMethods, websiteRevision }
      });
      window.renderLoginMethodsSettings(
        pane,
        result.data.loginMethods,
        vi,
        canWrite,
        result.data.websiteRevisions?.login
      );
      App.toast(App.t("frontend.login_methods_admin.sign_in_settings_saved"));
    } catch (error) {
      App.toast(error.message, true);
      save.disabled = false;
    } finally {
      Object.values(controls).forEach((control, i) => {
        control.disabled = disabled[i];
      });
      for (const input of Object.values(controls)) if (input.type === "password") input.value = "";
    }
  });
};
