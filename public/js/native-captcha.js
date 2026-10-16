"use strict";
(async () => {
  const button = document.getElementById("native-captcha-submit");
  if (!button) return;
  const state = document.getElementById("native-captcha-state");
  const widget = document.getElementById("native-captcha-widget");
  const ids = new URLSearchParams(location.search).getAll("id");
  const id = ids.length === 1 && /^[a-f0-9]{64}$/.test(ids[0]) ? ids[0] : null;
  const fail = () => App.toast(App.t("native_auth.failed"), true);
  try {
    if (!id) throw new Error();
    // Remove the bearer-like page identifier from the address/history before loading provider scripts.
    history.replaceState(null, "", location.pathname);
    const settings = (await App.request("/api/auth/native/captcha/info", { method: "POST", body: { id } })).data;
    const provider = settings.captchaProvider;
    let widgetId;
    if (settings.captcha) {
      if (!["turnstile", "recaptcha_v2", "recaptcha_v3"].includes(provider) || !settings.captchaSiteKey)
        throw new Error();
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src =
          provider === "turnstile"
            ? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
            : "https://www.google.com/recaptcha/api.js?render=" +
              (provider === "recaptcha_v3" ? encodeURIComponent(settings.captchaSiteKey) : "explicit");
        script.async = true;
        script.addEventListener("load", resolve, { once: true });
        script.addEventListener("error", reject, { once: true });
        document.head.append(script);
      });
      if (provider !== "turnstile") await new Promise(resolve => window.grecaptcha.ready(resolve));
      if (provider === "turnstile")
        widgetId = window.turnstile.render(widget, {
          sitekey: settings.captchaSiteKey,
          action: settings.action,
          theme: "auto",
          size: "flexible"
        });
      if (provider === "recaptcha_v2")
        widgetId = window.grecaptcha.render(widget, {
          sitekey: settings.captchaSiteKey,
          theme: document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light",
          size: innerWidth < 380 ? "compact" : "normal"
        });
    }
    button.disabled = false;
    button.addEventListener("click", async () => {
      button.disabled = true;
      let done = false;
      try {
        const captchaToken = !settings.captcha
          ? ""
          : provider === "turnstile"
            ? window.turnstile.getResponse(widgetId)
            : provider === "recaptcha_v2"
              ? window.grecaptcha.getResponse(widgetId)
              : await window.grecaptcha.execute(settings.captchaSiteKey, { action: settings.action });
        if (settings.captcha && !captchaToken) throw new Error();
        await App.request("/api/auth/native/captcha/complete", { method: "POST", body: { id, captchaToken } });
        done = true;
        state.textContent = App.t("native_auth.done");
        App.toast(App.t("native_auth.done"));
        widget.replaceChildren();
      } catch {
        fail();
      } finally {
        button.disabled = done;
        if (!done) {
          if (provider === "turnstile") window.turnstile?.reset(widgetId);
          else if (provider === "recaptcha_v2") window.grecaptcha?.reset(widgetId);
        }
      }
    });
  } catch {
    fail();
  }
})();
