"use strict";
/**
 * Đăng ký service worker cho PWA và xử lý lời nhắc cài đặt ứng dụng.
 */
(() => {
  if (!window.isSecureContext) return;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(registration => {
        // Once per launch: discover a new worker without reloading active forms.
        // The existing worker waits for old clients to close before activation.
        const key = "ismd5_pwa_launch_checked";
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
        return registration.update();
      })
      .catch(error => console.warn("PWA registration failed", error));
  }

  let installPrompt;
  const standalone = window.matchMedia("(display-mode: standalone)");
  const sync = () => {
    const visible = !!installPrompt && !standalone.matches && !navigator.standalone;
    document.querySelectorAll("[data-pwa-install]").forEach(button => (button.hidden = !visible));
  };
  const hide = () => {
    installPrompt = undefined;
    sync();
  };
  window.addEventListener("beforeinstallprompt", event => {
    if (standalone.matches || navigator.standalone) return;
    event.preventDefault();
    installPrompt = event;
    sync();
  });
  window.addEventListener("appinstalled", hide);
  window.addEventListener("appinstalled", event => {
    if (
      !event.isTrusted ||
      !window.App?.request ||
      !document.cookie.split(";").some(part => part.trim() === "qit_cookie_consent=v1_analytics")
    )
      return;
    void App.request("/api/mobile/install", { method: "POST", body: { eventId: crypto.randomUUID() } }).catch(() => {});
  });
  standalone.addEventListener("change", event => {
    if (event.matches) hide();
  });
  window.addEventListener("app:page-loaded", sync);
  document.addEventListener("click", async event => {
    const button = event.target.closest?.("[data-pwa-install]");
    if (!button || button.disabled || !installPrompt) return;
    const prompt = installPrompt;
    hide();
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch (error) {
      console.warn("PWA installation prompt failed", error);
    }
  });
  sync();
})();
