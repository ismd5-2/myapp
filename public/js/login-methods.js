"use strict";
(() => {
  const form = document.querySelector("#kt_sign_in_form, #kt_sign_up_form");
  if (!form || !["/auth/login", "/auth/register"].includes(location.pathname)) return;
  const vi = document.documentElement.lang !== "en";
  const t = (vn, en) => (vi ? vn : en);
  let settings = {},
    captchaLoading = null,
    stage = null;
  const extraMode = () =>
    ["2fa", "approval", "social"].some(key => new URLSearchParams(location.search).get(key) === "1");
  const methods = form.querySelector("[data-login-methods]");

  async function refresh(identifier) {
    settings = (await App.request("/api/auth/login/methods?identifier=" + encodeURIComponent(identifier || ""))).data;
    methods?.querySelectorAll("[data-social-provider]").forEach(button => {
      button.hidden = !settings[button.dataset.socialProvider];
    });
    const telegram = methods?.querySelector("[data-telegram-start]");
    if (telegram) telegram.hidden = !settings.telegram;
    return settings;
  }

  function loadCaptcha() {
    if (!settings.captcha || !settings.captchaSiteKey) return Promise.resolve();
    if (window.grecaptcha?.execute) {
      return new Promise(resolve => window.grecaptcha.ready(resolve));
    }
    if (captchaLoading) return captchaLoading;
    captchaLoading = new Promise((resolve, reject) => {
      const ready = () => {
        try {
          window.grecaptcha.ready(resolve);
        } catch {
          reject(new Error(t("Không tải được CAPTCHA. Vui lòng thử lại.", "CAPTCHA could not load. Please retry.")));
        }
      };
      window.__authCaptchaReady = ready;
      const script = document.createElement("script");
      script.src =
        "https://www.google.com/recaptcha/api.js?onload=__authCaptchaReady&render=" +
        encodeURIComponent(settings.captchaSiteKey) +
        "&hl=" +
        (vi ? "vi" : "en");
      script.async = true;
      script.onerror = () => {
        captchaLoading = null;
        script.remove();
        reject(new Error(t("Không tải được CAPTCHA. Vui lòng thử lại.", "CAPTCHA could not load. Please retry.")));
      };
      document.head.append(script);
    }).catch(error => {
      captchaLoading = null;
      throw error;
    });
    return captchaLoading;
  }

  const ready = refresh(form.querySelector('[name="username"]')?.value).catch(error => {
    App.toast(error.message, true);
    throw error;
  });
  ready.catch(() => {});

  async function captchaToken(force = false, action = form.id === "kt_sign_up_form" ? "register" : "login") {
    await ready;
    if (!settings.captcha || extraMode()) return "";
    const required = force || form.id === "kt_sign_up_form" || settings.captchaRequired;
    if (!required) return "";
    if (!/^(?:login|register|social_google|social_facebook|telegram_login)$/.test(action)) {
      throw new Error(t("Hành động CAPTCHA không hợp lệ.", "Invalid CAPTCHA action."));
    }
    await loadCaptcha();
    const token = await window.grecaptcha.execute(settings.captchaSiteKey, { action });
    if (typeof token !== "string" || !token) {
      throw new Error(t("Không thể xác minh CAPTCHA. Vui lòng thử lại.", "CAPTCHA verification failed. Please retry."));
    }
    return token;
  }

  function resetCaptcha() {}

  form.querySelector('[name="username"]')?.addEventListener("change", () => {
    if (!extraMode())
      refresh(form.querySelector('[name="username"]').value).catch(error => App.toast(error.message, true));
  });

  methods?.querySelectorAll("[data-social-provider]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const token = await captchaToken(true, "social_" + button.dataset.socialProvider);
        const result = await App.request("/api/auth/social/" + button.dataset.socialProvider + "/start", {
          method: "POST",
          body: {
            captchaToken: token,
            redirect: safeAuthRedirect(new URLSearchParams(location.search).get("redirect"))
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
      if (!identifier)
        throw new Error(t("Nhập email hoặc tên đăng nhập trước.", "Enter your email or username first."));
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
      "login_methods.link_required": t(
        "Email đã có tài khoản. Hãy đăng nhập tài khoản đó và liên kết Google/Facebook trong Hồ sơ → Bảo mật.",
        "This email already has an account. Sign in and link Google/Facebook in Profile → Security."
      ),
      "login_methods.email_required": t(
        "Nhà cung cấp không trả email. Hãy đăng ký tài khoản trước rồi liên kết trong Hồ sơ → Bảo mật.",
        "The provider did not return an email. Register an account first, then link it in Profile → Security."
      ),
      "login_methods.cancelled": t("Đã hủy đăng nhập.", "Sign-in cancelled.")
    };
    App.toast(
      messages[key] ||
        t("Đăng nhập mạng xã hội chưa thành công. Vui lòng thử lại.", "Social sign-in failed. Please retry."),
      true
    );
  }
})();
