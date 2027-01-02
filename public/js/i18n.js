"use strict";
/** The server supplies the current managed dictionary before any application UI runs. */
(() => {
  let messages = Object.create(null);
  let addons = Object.create(null);
  let language = document.documentElement.lang || "vi";
  let refreshing = null;
  const pageBundles = new Map();
  let scope = "";
  let generation = 0;
  let modular = false,
    languages = [];
  const modules = new Map();
  const inflight = new Map();
  let currentKey = "";
  function moduleBundle(src, token) {
    return fetch(src + "?scope=" + encodeURIComponent(token), { credentials: "same-origin", cache: "no-store" }).then(
      async response => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        const bundle = await response.json();
        if (!validBundle(bundle)) throw new Error("Invalid translations");
        return bundle;
      }
    );
  }
  async function loadModule(src) {
    if (refreshing?.generation === generation) await refreshing.promise;
    if (!modular || !src.startsWith("/api/admin/assets/js/")) return;
    if (modules.has(src)) return;
    if (inflight.has(src)) return inflight.get(src);
    const started = generation;
    const pending = moduleBundle(src, scope)
      .then(bundle => {
        if (started !== generation || language !== bundle.lang) throw new DOMException("View disposed", "AbortError");
        modules.set(src, bundle.messages);
        Object.assign(messages, bundle.messages);
        if (currentKey && pageBundles.has(currentKey)) pageBundles.get(currentKey).modules = new Map(modules);
      })
      .finally(() => {
        if (inflight.get(src) === pending) inflight.delete(src);
      });
    inflight.set(src, pending);
    return pending;
  }
  // Drop dictionaries persisted by older versions. Current scopes stay in memory.
  try {
    const storage = window.localStorage;
    for (let index = (storage?.length || 0) - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith("app:i18n:v1:") || key?.startsWith("app:i18n:v2:")) storage.removeItem(key);
    }
  } catch (_) {}
  const supportedCode = code =>
    typeof code === "string" && /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/.test(code);
  function validBundle(bundle) {
    return (
      bundle &&
      supportedCode(bundle.lang) &&
      bundle.messages &&
      !Array.isArray(bundle.messages) &&
      typeof bundle.messages === "object"
    );
  }
  function replace(bundle) {
    if (!validBundle(bundle)) return false;
    messages = Object.assign(Object.create(null), bundle.messages);
    addons = Object.assign(Object.create(null), bundle.addons);
    language = bundle.lang;
    modular = bundle.modular === true;
    languages = bundle.languages || [];
    currentKey = bundle.cacheKey || "";
    modules.clear();
    inflight.clear();
    for (const [src, entries] of bundle.modules || []) {
      modules.set(src, entries);
      Object.assign(messages, entries);
    }
    document.documentElement.lang = language;
    document.documentElement.dir = bundle.direction === "rtl" ? "rtl" : "ltr";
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
  async function preparePage(html, signal) {
    const scope = html.match(
      /^<span hidden data-app-i18n-scope="([\w.-]+)" data-app-i18n-revision="([\w-]+)"><\/span>/
    );
    if (!scope) throw new Error("Missing page translation scope");
    const [, token, cacheKey] = scope;
    const cached = pageBundles.get(cacheKey);
    const bundle = cached ? { ...cached, scope: token } : await fetchBundle(token, signal);
    if (!validBundle(bundle)) throw new Error("Invalid page translation bundle");
    return bundle;
  }
  function applyPage(bundle) {
    generation++;
    replace(bundle);
  }
  function t(key, vars = {}) {
    if (Number.isFinite(vars?.count) && Object.hasOwn(messages, key + "_other")) {
      const candidate = key + "_" + new Intl.PluralRules(language).select(vars.count);
      key = Object.hasOwn(messages, candidate) ? candidate : key + "_other";
    }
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
    pageBundles.clear();
    const promise = fetchBundle(scope)
      .then(async bundle => {
        if (started !== generation) return;
        if (bundle?.modular) {
          const list = [...new Set([...modules.keys(), ...inflight.keys()])];
          bundle.modules = await Promise.all(
            list.map(async src => {
              const next = await moduleBundle(src, bundle.scope);
              if (next.lang !== bundle.lang) throw new Error("Invalid translations");
              return [src, next.messages];
            })
          );
        }
        if (started === generation) {
          if (!replace(bundle)) throw new Error("Invalid translation bundle");
          generation++;
        }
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
      loadModule,
      get languages() {
        return languages;
      },
      get locale() {
        return language === "vi" ? "vi-VN" : language === "en" ? "en-US" : language;
      },
      number(value, options) {
        return new Intl.NumberFormat(this.locale, options).format(value);
      },
      currency(value, currency = "VND") {
        return this.number(value, { style: "currency", currency });
      },
      date(value, options) {
        if (!options && window.App.siteTime) return window.App.formatDateTime(value);
        return new Intl.DateTimeFormat(this.locale, {
          ...options,
          timeZone: window.App.siteTime?.settings().timeZone ?? options?.timeZone
        }).format(new Date(value));
      },
      preparePage,
      applyPage,
      addonMessages(id) {
        return addons[id] || {};
      },
      get language() {
        return language;
      }
    }
  });
})();
