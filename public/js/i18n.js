"use strict";
/** The server supplies the current managed dictionary before any application UI runs. */
(() => {
  let messages = Object.create(null);
  let addons = Object.create(null);
  let language = document.documentElement.lang || "vi";
  let refreshing = null;
  let loadingPage = null;
  const pageBundles = new Map();
  let scope = "";
  let generation = 0;
  // Drop dictionaries persisted by older versions. Current scopes stay in memory.
  try {
    const storage = window.localStorage;
    for (let index = (storage?.length || 0) - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith("app:i18n:v1:") || key?.startsWith("app:i18n:v2:")) storage.removeItem(key);
    }
  } catch (_) {}
  const supportedCode = code => typeof code === "string" && /^[a-z]{2}$/.test(code);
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
    addons = Object.assign(Object.create(null), bundle.addons);
    language = bundle.lang;
    scope = typeof bundle.scope === "string" ? bundle.scope : "";
    if (bundle.cacheKey) {
      pageBundles.delete(bundle.cacheKey);
      pageBundles.set(bundle.cacheKey, bundle);
      if (pageBundles.size > 12) pageBundles.delete(pageBundles.keys().next().value);
    }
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
  async function fetchBundle(token, signal) {
    const response = await fetch("/api/system/translations?scope=" + encodeURIComponent(token), {
      credentials: "same-origin",
      cache: "no-store",
      signal
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const payload = await response.json();
    return payload.data || payload;
  }
  async function loadPage(root, isCurrent, signal) {
    const marker = root.querySelector("[data-app-i18n-scope]")?.dataset;
    const token = marker?.appI18nScope;
    if (!token) throw new Error("Missing page translation scope");
    const started = ++generation;
    const cached = pageBundles.get(marker.appI18nRevision);
    if (cached && isCurrent()) {
      replace({ ...cached, scope: token });
      return;
    }
    const promise = fetchBundle(token, signal).then(bundle => {
      if (started === generation && isCurrent() && !replace(bundle)) throw new Error("Invalid page translation bundle");
    });
    loadingPage = promise;
    try {
      await promise;
    } finally {
      if (loadingPage === promise) loadingPage = null;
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
    if (loadingPage) return loadingPage;
    if (refreshing?.generation === generation) return refreshing.promise;
    const started = generation;
    pageBundles.clear();
    const promise = fetchBundle(scope)
      .then(bundle => {
        if (started === generation && !replace(bundle)) throw new Error("Invalid translation bundle");
      })
      .finally(() => {
        if (refreshing?.promise === promise) refreshing = null;
      });
    refreshing = { generation: started, promise };
    return promise;
  }
  replace(window.__appI18nBootstrap);
  delete window.__appI18nBootstrap;
  window.App = Object.assign(window.App || {}, {
    t,
    escapeHtml,
    refreshTranslations,
    i18n: {
      loadPage,
      addonMessages(id) {
        return addons[id] || {};
      },
      get language() {
        return language;
      }
    }
  });
})();
