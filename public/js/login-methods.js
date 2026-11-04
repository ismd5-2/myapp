"use strict";
(() => {
  const form = document.querySelector("#kt_sign_in_form, #kt_sign_up_form");
  if (!form || !["/auth/login", "/auth/register"].includes(location.pathname)) return;

  const vi = document.documentElement.lang !== "en";

  const methods = form.querySelector("[data-login-methods]");
  const captchaBox = form.querySelector("[data-auth-captcha]");
  let settings = {};
  let stage = null;
  let widgetId = null;
  let widgetProvider = "";
  let widgetAction = "";
  const captchaLoads = new Map();

  const extraMode = () =>
    ["2fa", "approval", "social"].some(key => new URLSearchParams(location.search).get(key) === "1");

  const defaultAction = () => (form.id === "kt_sign_up_form" ? "register" : "login");
  const needsCaptcha = force =>
    settings.captcha && !extraMode() && (force || form.id === "kt_sign_up_form" || settings.captchaRequired);

  function captchaError() {
    return new Error(App.t("frontend.login_methods.captcha_could_not_load_please_retry"));
  }

  function providerReady(provider) {
    if (provider === "turnstile") return Boolean(window.turnstile?.render && window.turnstile?.getResponse);
    if (provider === "recaptcha_v2") return Boolean(window.grecaptcha?.render && window.grecaptcha?.getResponse);
    return Boolean(window.grecaptcha?.execute);
  }

  function captchaScript(provider) {
    if (provider === "turnstile") return "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    if (provider === "recaptcha_v2")
      return "https://www.google.com/recaptcha/api.js?render=explicit&hl=" + (vi ? "vi" : "en");
    return (
      "https://www.google.com/recaptcha/api.js?render=" +
      encodeURIComponent(settings.captchaSiteKey) +
      "&hl=" +
      (vi ? "vi" : "en")
    );
  }

  function loadCaptcha(provider) {
    if (!settings.captcha || !settings.captchaSiteKey) return Promise.resolve();
    if (providerReady(provider)) {
      if (provider === "recaptcha_v3") return new Promise(resolve => window.grecaptcha.ready(resolve));
      return Promise.resolve();
    }
    if (captchaLoads.has(provider)) return captchaLoads.get(provider);

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = captchaScript(provider);
      script.async = true;
      script.defer = true;
      script.dataset.authCaptchaProvider = provider;
      script.addEventListener(
        "load",
        () => {
          try {
            if (!providerReady(provider)) return reject(captchaError());
            if (provider === "recaptcha_v3") window.grecaptcha.ready(resolve);
            else resolve();
          } catch {
            reject(captchaError());
          }
        },
        { once: true }
      );
      script.addEventListener(
        "error",
        () => {
          script.remove();
          reject(captchaError());
        },
        { once: true }
      );
      document.head.append(script);
    }).catch(error => {
      captchaLoads.delete(provider);
      throw error;
    });
    captchaLoads.set(provider, promise);
    return promise;
  }

  function currentTheme() {
    return document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light";
  }

  function clearWidget() {
    if (widgetId !== null) {
      try {
        if (widgetProvider === "turnstile") window.turnstile?.remove?.(widgetId);
        else if (widgetProvider === "recaptcha_v2") window.grecaptcha?.reset?.(widgetId);
      } catch (_) {}
    }
    widgetId = null;
    widgetProvider = "";
    widgetAction = "";
    if (captchaBox) {
      captchaBox.replaceChildren();
      captchaBox.classList.add("d-none");
    }
  }

  async function ensureWidget(action) {
    const provider = settings.captchaProvider;
    if (!["recaptcha_v2", "turnstile"].includes(provider) || !captchaBox) return;

    const reusable =
      widgetId !== null && widgetProvider === provider && (provider === "recaptcha_v2" || widgetAction === action);
    if (reusable) {
      captchaBox.classList.remove("d-none");
      return;
    }

    clearWidget();
    await loadCaptcha(provider);
    captchaBox.classList.remove("d-none");

    if (provider === "turnstile") {
      widgetId = window.turnstile.render(captchaBox, {
        sitekey: settings.captchaSiteKey,
        action,
        theme: "auto",
        size: "flexible"
      });
    } else {
      widgetId = window.grecaptcha.render(captchaBox, {
        sitekey: settings.captchaSiteKey,
        theme: currentTheme(),
        size: innerWidth < 380 ? "compact" : "normal"
      });
    }
    widgetProvider = provider;
    widgetAction = action;
  }

  async function syncCaptchaUi() {
    if (!captchaBox) return;
    if (!needsCaptcha(false) || settings.captchaProvider === "recaptcha_v3") {
      clearWidget();
      return;
    }
    await ensureWidget(defaultAction());
  }

  async function refresh(identifier) {
    settings = (await App.request("/api/auth/login/methods?identifier=" + encodeURIComponent(identifier || ""))).data;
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
    await syncCaptchaUi();
    return settings;
  }

  const ready = refresh(form.querySelector('[name="username"]')?.value).catch(error => {
    App.toast(error.message, true);
    throw error;
  });
  ready.catch(() => {});

  async function captchaToken(force = false, action = defaultAction()) {
    await ready;
    if (!needsCaptcha(force)) return "";
    if (!/^(?:login|register|telegram_login)$/.test(action))
      throw new Error(App.t("frontend.login_methods.invalid_captcha_action"));

    const provider = settings.captchaProvider || "recaptcha_v3";
    if (provider === "recaptcha_v3") {
      await loadCaptcha(provider);
      const token = await window.grecaptcha.execute(settings.captchaSiteKey, { action });
      if (typeof token !== "string" || !token)
        throw new Error(App.t("frontend.login_methods.captcha_verification_failed_please_retry"));
      return token;
    }

    await ensureWidget(action);
    const token =
      provider === "turnstile" ? window.turnstile.getResponse(widgetId) : window.grecaptcha.getResponse(widgetId);
    if (typeof token !== "string" || !token)
      throw new Error(App.t("frontend.login_methods.please_complete_the_captcha_first"));
    return token;
  }

  function resetCaptcha() {
    if (widgetId === null) return;
    try {
      if (widgetProvider === "turnstile") window.turnstile.reset(widgetId);
      else if (widgetProvider === "recaptcha_v2") window.grecaptcha.reset(widgetId);
    } catch (_) {}
  }

  form.querySelector('[name="username"]')?.addEventListener("change", () => {
    if (!extraMode())
      refresh(form.querySelector('[name="username"]').value).catch(error => App.toast(error.message, true));
  });

  methods?.querySelectorAll("[data-social-provider]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await ready;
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
  methods?.querySelector("[data-telegram-start]")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await ready;
      const identifier = form.querySelector('[name="username"]').value.trim();
      if (!identifier) throw new Error(App.t("frontend.login_methods.enter_your_email_or_username_first"));
      const result = await App.request("/api/auth/login/telegram/request", {
        method: "POST",
        body: { identifier, captchaToken: await captchaToken(false, "telegram_login") }
      });
      stage = result.data;
      otpBox.hidden = false;
      form.querySelector('[name="password"]').closest(".fv-row").hidden = true;
      form.querySelector('[name="telegramCode"]').focus();
      App.toast(result.message);
    } catch (error) {
      resetCaptcha();
      App.toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  form.querySelector("[data-telegram-restart]")?.addEventListener("click", () => {
    stage = null;
    otpBox.hidden = true;
    form.querySelector('[name="telegramCode"]').value = "";
    form.querySelector('[name="password"]').closest(".fv-row").hidden = false;
  });

  async function submitTelegram(data) {
    if (!stage) return false;
    const result = await App.request("/api/auth/login/telegram/verify", {
      method: "POST",
      body: { challenge: stage.challenge, code: data.telegramCode }
    });
    stage = null;
    form.querySelector('[name="telegramCode"]').value = "";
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
