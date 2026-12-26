"use strict";
(() => {
  const scripts = new Map();
  const googleOrigins = ["https://www.google.com", "https://www.recaptcha.net"];
  const loadError = () => new Error(App.t("frontend.login_methods.captcha_could_not_load_please_retry"));
  const verifyError = () => new Error(App.t("frontend.login_methods.captcha_verification_failed_please_retry"));
  const captchaErrors = new Set([
    "login_methods.captcha_invalid",
    "login_methods.captcha_required",
    "login_methods.captcha_recovery_required",
    "login_methods.provider_unavailable",
    "login_methods.configuration_required"
  ]);

  async function withDeadline(promise, ms, error) {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(error()), ms)))]);
    } finally {
      clearTimeout(timer);
    }
  }

  function loadScript(url, provider) {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    const loaded = new Promise((resolve, reject) => {
      script.onerror = () => reject(loadError());
      script.onload = () => {
        const sdk = provider === "turnstile" ? window.turnstile : window.grecaptcha;
        if (provider === "turnstile") {
          if (sdk?.render && sdk?.getResponse) resolve();
          else reject(loadError());
        } else if (sdk?.ready) {
          sdk.ready(() => {
            if (provider === "recaptcha_v3" ? sdk.execute : sdk.render && sdk.getResponse) resolve();
            else reject(loadError());
          });
        } else {
          reject(loadError());
        }
      };
      document.head.append(script);
    });
    return withDeadline(loaded, 7000, loadError).catch(error => {
      script.remove();
      throw error;
    });
  }

  function loadSdk(provider, siteKey) {
    const render = provider === "recaptcha_v3" ? encodeURIComponent(siteKey) : "explicit";
    const key = provider + ":" + render;
    if (!scripts.has(key)) {
      const load = async () => {
        if (provider === "turnstile")
          return loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", provider);

        const lang = document.documentElement.lang === "en" ? "en" : "vi";
        for (const origin of googleOrigins) {
          try {
            await loadScript(origin + "/recaptcha/api.js?render=" + render + "&hl=" + lang, provider);
            return;
          } catch (_) {}
        }
        throw loadError();
      };
      scripts.set(
        key,
        load().catch(error => {
          scripts.delete(key);
          throw error;
        })
      );
    }
    return scripts.get(key);
  }

  function mount(box, defaultAction) {
    const widget = document.createElement("div");
    const status = document.createElement("span");
    const retry = document.createElement("button");
    const controls = document.createElement("div");
    controls.className = "d-flex flex-wrap align-items-center gap-2 justify-content-between";
    status.className = "text-muted fs-7";
    status.setAttribute("role", "status");
    retry.type = "button";
    retry.className = "btn btn-sm btn-light-primary";
    retry.textContent = App.t("frontend.login_methods.captcha_refresh");
    retry.setAttribute("data-auth-captcha-refresh", "");
    controls.append(status, retry);
    box.replaceChildren(widget, controls);

    let provider = "";
    let siteKey = "";
    let generation = 0;
    let widgetId = null;
    let widgetAction = "";
    let pending;
    let verification;
    const sdk = () => (provider === "turnstile" ? window.turnstile : window.grecaptcha);
    const setStatus = key => (status.textContent = App.t(key));
    const readyStatus = () =>
      setStatus(
        provider === "recaptcha_v3"
          ? "frontend.login_methods.captcha_ready_on_submit"
          : "frontend.login_methods.please_complete_the_captcha_first"
      );

    function clearWidget() {
      if (widgetId !== null) {
        try {
          if (provider === "turnstile") sdk()?.remove(widgetId);
          else sdk()?.reset(widgetId);
        } catch (_) {}
      }
      widgetId = null;
      widgetAction = "";
      widget.replaceChildren();
    }

    async function prepare(action) {
      if (!provider) return;
      const current = generation;
      if (!pending) {
        retry.disabled = true;
        setStatus("frontend.login_methods.captcha_loading");
        pending = loadSdk(provider, siteKey).finally(() => {
          if (current === generation) {
            pending = null;
            retry.disabled = Boolean(verification);
          }
        });
      }

      try {
        await pending;
        if (current !== generation || !box.isConnected) return;
        if (
          provider !== "recaptcha_v3" &&
          (widgetId === null || (provider === "turnstile" && widgetAction !== action))
        ) {
          clearWidget();
          const callbacks = {
            "expired-callback": () =>
              current === generation && setStatus("frontend.login_methods.captcha_refresh_needed"),
            "error-callback": () => current === generation && setStatus("frontend.login_methods.captcha_refresh_needed")
          };
          const options = {
            sitekey: siteKey,
            callback: () => current === generation && setStatus("frontend.login_methods.captcha_ready"),
            ...callbacks
          };
          if (provider === "turnstile")
            widgetId = window.turnstile.render(widget, { ...options, action, theme: "auto", size: "flexible" });
          else
            widgetId = window.grecaptcha.render(widget, {
              ...options,
              theme: document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light",
              size: innerWidth < 380 ? "compact" : "normal"
            });
          widgetAction = action;
        }
        readyStatus();
      } catch (_) {
        if (current === generation) setStatus("frontend.login_methods.captcha_refresh_needed");
        throw loadError();
      }
    }

    function configure(settings, required = settings.captcha) {
      const next = required && settings.captcha && settings.captchaSiteKey ? settings.captchaProvider : "";
      const key = next ? settings.captchaSiteKey : "";
      if (provider === next && siteKey === key) return;
      generation++;
      clearWidget();
      provider = next;
      siteKey = key;
      pending = verification = null;
      retry.disabled = false;
      box.classList.toggle("d-none", !provider);
      if (provider) prepare(defaultAction).catch(() => {});
    }

    async function token(action = defaultAction) {
      if (!provider) return "";
      const current = generation;
      await prepare(action);
      if (current !== generation || !box.isConnected) throw loadError();
      if (provider === "recaptcha_v3") {
        if (verification) throw verifyError();
        retry.disabled = true;
        setStatus("frontend.login_methods.captcha_checking");
        try {
          verification = withDeadline(window.grecaptcha.execute(siteKey, { action }), 10000, verifyError);
          const value = await verification;
          if (current !== generation || !box.isConnected || typeof value !== "string" || !value) throw verifyError();
          readyStatus();
          return value;
        } catch (_) {
          if (current === generation) setStatus("frontend.login_methods.captcha_refresh_needed");
          throw verifyError();
        } finally {
          if (current === generation) {
            verification = null;
            retry.disabled = false;
          }
        }
      }
      const value = sdk().getResponse(widgetId);
      if (typeof value !== "string" || !value)
        throw new Error(App.t("frontend.login_methods.please_complete_the_captcha_first"));
      return value;
    }

    function reset(error) {
      if (widgetId !== null) {
        try {
          sdk().reset(widgetId);
          readyStatus();
        } catch (_) {
          clearWidget();
          setStatus("frontend.login_methods.captcha_refresh_needed");
        }
      }
      if (captchaErrors.has(error?.data?.messageKey)) setStatus("frontend.login_methods.captcha_refresh_needed");
    }

    retry.addEventListener("click", async () => {
      if (!provider || retry.disabled) return;
      reset();
      try {
        await prepare(widgetAction || defaultAction);
      } catch (error) {
        if (box.isConnected) App.toast(error.message, true);
      }
    });

    return { configure, token, reset, dispose: () => configure({}, false) };
  }

  function settingsFrom(element) {
    const { captchaProvider, captchaSiteKey } = element.dataset;
    return { captcha: Boolean(captchaProvider && captchaSiteKey), captchaProvider, captchaSiteKey };
  }

  window.AuthCaptcha = { mount, settingsFrom };
})();
