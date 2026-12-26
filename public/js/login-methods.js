"use strict";
(() => {
  const form = document.querySelector("#kt_sign_in_form, #kt_sign_up_form");
  if (!form) return;
  if (form.dataset.passwordMode === "forgot") {
    const box = form.querySelector("[data-auth-captcha]");
    const captcha = window.AuthCaptcha.mount(box, "forgot_password");
    captcha.configure(window.AuthCaptcha.settingsFrom(box));
    window.AuthMethods = { captchaToken: () => captcha.token(), resetCaptcha: captcha.reset };
    return;
  }
  if (!["/auth/login", "/auth/register"].includes(location.pathname)) return;

  const methods = form.querySelector("[data-login-methods]");
  const defaultAction = form.id === "kt_sign_up_form" ? "register" : "login";
  const captcha = window.AuthCaptcha.mount(form.querySelector("[data-auth-captcha]"), defaultAction);
  let settings = {};
  let stage = null;
  let settingsRequest;
  let latestRequest = 0;

  const extraMode = () =>
    ["2fa", "approval", "social"].some(key => new URLSearchParams(location.search).get(key) === "1");

  const needsCaptcha = force =>
    settings.captcha && !extraMode() && (force || defaultAction === "register" || settings.captchaRequired);

  function refresh(identifier) {
    const request = ++latestRequest;
    settingsRequest = App.request("/api/auth/login/methods?identifier=" + encodeURIComponent(identifier || ""))
      .then(({ data }) => {
        if (request !== latestRequest) return settingsRequest;
        applySettings(data);
        return data;
      })
      .catch(error => {
        if (request === latestRequest) settingsRequest = null;
        throw error;
      });
    return settingsRequest;
  }

  function applySettings(data) {
    settings = data;
    const registrationClosed = form.id === "kt_sign_up_form" && settings.registrationEnabled === false;
    form.dataset.registrationClosed = registrationClosed ? "1" : "0";
    if (form.id === "kt_sign_up_form") {
      const submit = form.querySelector('[type="submit"]');
      if (submit) submit.disabled = registrationClosed || form.dataset.authBusy === "1";
    }
    methods?.querySelectorAll("[data-social-provider]").forEach(button => {
      button.hidden = registrationClosed || !settings[button.dataset.socialProvider];
    });
    const telegram = methods?.querySelector("[data-telegram-start]");
    if (telegram) telegram.hidden = !settings.telegram;
    captcha.configure(settings, needsCaptcha(false));
  }

  const identifier = () => form.querySelector('[name="username"]')?.value;
  const currentSettings = () => settingsRequest || refresh(identifier());
  const ready = currentSettings();
  ready.catch(error => App.toast(error.message, true));

  async function captchaToken(force = false, action = defaultAction) {
    await currentSettings();
    if (!needsCaptcha(force)) return "";
    if (!/^(?:login|register|telegram_login)$/.test(action))
      throw new Error(App.t("frontend.login_methods.invalid_captcha_action"));

    captcha.configure(settings, true);
    return captcha.token(action);
  }

  const resetCaptcha = error => captcha.reset(error);

  form.querySelector('[name="username"]')?.addEventListener("change", () => {
    if (!extraMode())
      refresh(form.querySelector('[name="username"]').value).catch(error => App.toast(error.message, true));
  });

  methods?.querySelectorAll("[data-social-provider]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await currentSettings();
        const consent = form.querySelector('[name="privacyConsent"]');
        const registering = form.id === "kt_sign_up_form";
        if (registering && consent?.checked !== true) {
          consent?.focus();
          throw new Error(App.t("auth.registration_consent_required"));
        }
        if (registering && settings.registrationEnabled === false) throw new Error(App.t("auth.registration_disabled"));
        const result = await App.request("/api/auth/social/" + button.dataset.socialProvider + "/start", {
          method: "POST",
          body: {
            redirect: safeAuthRedirect(new URLSearchParams(location.search).get("redirect")),
            privacyConsent: registering && consent?.checked === true
          }
        });
        location.assign(result.data.url);
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        button.disabled = false;
      }
    });
  });

  const otpBox = form.querySelector("[data-telegram-code]");
  const otp = form.querySelector('[name="telegramCode"]');
  const clearCode = () => {
    otp.value = "";
    otp.dispatchEvent(new Event("change"));
  };
  methods?.querySelector("[data-telegram-start]")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await currentSettings();
      const identifier = form.querySelector('[name="username"]').value.trim();
      if (!identifier) throw new Error(App.t("frontend.login_methods.enter_your_email_or_username_first"));
      const result = await App.request("/api/auth/login/telegram/request", {
        method: "POST",
        body: { identifier, captchaToken: await captchaToken(false, "telegram_login") }
      });
      resetCaptcha();
      stage = result.data;
      otpBox.hidden = false;
      form.querySelector('[name="password"]').closest(".fv-row").hidden = true;
      otp.focus();
      App.toast(result.message);
    } catch (error) {
      resetCaptcha(error);
      App.toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  form.querySelector("[data-telegram-restart]")?.addEventListener("click", () => {
    stage = null;
    otpBox.hidden = true;
    clearCode();
    form.querySelector('[name="password"]').closest(".fv-row").hidden = false;
  });

  async function submitTelegram(data) {
    if (!stage) return false;
    const result = await App.request("/api/auth/login/telegram/verify", {
      method: "POST",
      body: { challenge: stage.challenge, code: data.telegramCode }
    });
    stage = null;
    clearCode();
    continueLogin(result);
    return true;
  }

  window.AuthMethods = { ready, captchaToken, resetCaptcha, refresh, submitTelegram };

  const params = new URLSearchParams(location.search);
  if (params.get("social") === "1") {
    ready
      .then(async () => {
        const result = await App.request("/api/auth/social/complete", { method: "POST" });
        continueLogin(result);
      })
      .catch(error => App.toast(error.message, true));
  }
  if (params.has("socialError")) {
    const key = params.get("socialError");
    const messages = {
      "login_methods.link_required": App.t(
        "frontend.login_methods.this_email_already_has_an_account_sign_in_and_link_google_faceboo"
      ),
      "login_methods.email_required": App.t(
        "frontend.login_methods.the_provider_did_not_return_an_email_register_an_account_first_th"
      ),
      "login_methods.cancelled": App.t("login_methods.cancelled"),
      "auth.registration_disabled": App.t("auth.registration_disabled"),
      "auth.registration_consent_required": App.t("auth.registration_consent_required")
    };
    App.toast(messages[key] || App.t("login_methods.social_failed"), true);
  }
})();
