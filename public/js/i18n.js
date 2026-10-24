"use strict";
/** The server supplies the current managed dictionary before any application UI runs. */
(() => {
  let messages = Object.create(null);
  let language = document.documentElement.lang || "vi";
  let refreshing = null;
  let scope = "";
  let generation = 0;
  const cachePrefix = "app:i18n:v2:";
  // Old unscoped dictionaries must never hydrate a public page.
  try {
    const storage = window.localStorage;
    for (let index = (storage?.length || 0) - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith("app:i18n:v1:") || key?.startsWith(cachePrefix)) storage.removeItem(key);
    }
  } catch (_) {}
  const supportedCode = code => typeof code === "string" && /^[a-z]{2}$/.test(code);
  function remember(bundle) {
    if (!supportedCode(bundle.lang)) return;
    try {
      window.localStorage?.setItem(cachePrefix + bundle.lang, JSON.stringify(bundle));
    } catch (_) {
      // Storage can be blocked or full; in-memory translations still work.
    }
  }
  function replace(bundle) {
    if (
      !bundle ||
      !supportedCode(bundle.lang) ||
      !bundle.messages ||
      Array.isArray(bundle.messages) ||
      typeof bundle.messages !== "object"
    )
      return false;
    messages = Object.assign(Object.create(null), bundle.messages);
    language = bundle.lang;
    scope = typeof bundle.scope === "string" ? bundle.scope : "";
    generation++;
    remember({ lang: language, scope, messages: bundle.messages });
    publishPushTranslations();
    return true;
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
      return replace(JSON.parse(data.textContent));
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
    if (refreshing?.generation === generation) return refreshing.promise;
    const started = generation;
    const currentScope = scope;
    const promise = (async () => {
      const response = await fetch("/api/system/translations?scope=" + encodeURIComponent(currentScope), {
        credentials: "same-origin",
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload = await response.json();
      if (started === generation) replace(payload.data || payload);
    })().finally(() => {
      if (refreshing?.promise === promise) refreshing = null;
    });
    refreshing = { generation: started, promise };
    return promise;
  }
  // SSR embedded dictionary is authoritative after a full navigation or language change.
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
