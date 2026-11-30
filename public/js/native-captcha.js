"use strict";
(async () => {
  const button = document.getElementById("native-captcha-submit");
  if (!button) return;
  const state = document.getElementById("native-captcha-state");
  const ids = new URLSearchParams(location.search).getAll("id");
  const id = ids.length === 1 && /^[a-f0-9]{64}$/.test(ids[0]) ? ids[0] : null;
  const fail = () => App.toast(App.t("native_auth.failed"), true);
  try {
    if (!id) throw new Error();
    // Remove the bearer-like page identifier from the address/history before loading provider scripts.
    history.replaceState(null, "", location.pathname);
    const settings = (await App.request("/api/auth/native/captcha/info", { method: "POST", body: { id } })).data;
    const captcha = window.AuthCaptcha.mount(document.getElementById("native-captcha-widget"), settings.action);
    captcha.configure(settings);
    button.disabled = false;
    button.addEventListener("click", async () => {
      button.disabled = true;
      let done = false;
      try {
        const captchaToken = await captcha.token();
        await App.request("/api/auth/native/captcha/complete", { method: "POST", body: { id, captchaToken } });
        done = true;
        state.textContent = App.t("native_auth.done");
        App.toast(App.t("native_auth.done"));
        captcha.dispose();
      } catch (error) {
        captcha.reset(error);
        fail();
      } finally {
        button.disabled = done;
      }
    });
  } catch {
    fail();
  }
})();
