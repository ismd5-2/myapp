"use strict";
/** The server supplies the current managed dictionary before any application UI runs. */
(() => {
  let messages = Object.create(null);
  let language = document.documentElement.lang || "vi";
  let refreshing = null;
  function replace(bundle) {
    if (!bundle || !bundle.messages || typeof bundle.messages !== "object") return;
    messages = Object.assign(Object.create(null), bundle.messages);
    language = bundle.lang || language;
    publishPushTranslations();
  }
  function publishPushTranslations() {
    const worker = window.navigator?.serviceWorker;
    if (!worker) return;
    const payload = {
      type: "I18N_PUSH",
      messages: {
        title: messages["frontend.notifications.new_notification"],
        body: messages["frontend.notifications.open_app_to_read"]
      }
    };
    worker.ready.then(registration => registration.active?.postMessage(payload)).catch(() => {});
  }
  window.navigator?.serviceWorker?.addEventListener("controllerchange", publishPushTranslations);
  function readEmbedded(root = document) {
    const data = root.querySelector("[data-core-i18n]");
    if (!data) return false;
    try {
      replace(JSON.parse(data.textContent));
      return true;
    } catch {
      return false;
    }
  }
  function t(key, vars = {}) {
    const text = Object.hasOwn(messages, key) ? messages[key] : key;
    const values = { appName: (typeof config !== "undefined" ? config.site?.name : "") || document.title, ...vars };
    return String(text).replace(/{{\s*([^}\s]+)\s*}}/g, (_, name) =>
      Object.hasOwn(values, name) ? String(values[name]) : "{{" + name + "}}"
    );
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
    );
  }
  async function refreshTranslations() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const response = await fetch("/api/system/translations", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload = await response.json();
      replace(payload.data || payload);
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  readEmbedded();
  window.App = Object.assign(window.App || {}, {
    t,
    escapeHtml,
    refreshTranslations,
    i18n: {
      readEmbedded,
      get language() {
        return language;
      }
    }
  });
})();
