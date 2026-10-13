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
        const key = "quangit_pwa_launch_checked";
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
        return registration.update();
      })
      .catch(error => console.warn("PWA registration failed", error));
  }

  const button = document.querySelector("[data-pwa-install]");
  if (!button) return;
  let installPrompt;
  const standalone = window.matchMedia("(display-mode: standalone)");
  const hide = () => {
    button.hidden = true;
    installPrompt = undefined;
  };
  window.addEventListener("beforeinstallprompt", event => {
    if (standalone.matches || navigator.standalone) return;
    event.preventDefault();
    installPrompt = event;
    button.hidden = false;
  });
  window.addEventListener("appinstalled", hide);
  standalone.addEventListener("change", event => {
    if (event.matches) hide();
  });
  button.addEventListener("click", async () => {
    if (!installPrompt) return;
    const prompt = installPrompt;
    hide();
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch (error) {
      console.warn("PWA installation prompt failed", error);
    }
  });
})();
