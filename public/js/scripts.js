"use strict";
/**
 * Lõi JavaScript phía client dùng chung cho mọi trang.
 *
 * Cung cấp namespace `App` với các tiện ích: gọi API kèm CSRF token, điều hướng AJAX
 * giữa các trang, nạp fragment (section/modal), hiển thị loader và xử lý phiên hết hạn.
 */
(() => {
  const meta = () => {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : document.querySelector('meta[name="csrf-token"]')?.content || "";
  };
  function failureText(key, fallback, vars) {
    const text = App.t(key, vars);
    return text && text !== key ? text : fallback;
  }
  function connectionError(cause) {
    if (cause.name === "AbortError") return cause;
    const key =
      cause.name === "TimeoutError"
        ? "request_failure.timeout"
        : window.navigator?.onLine === false
          ? "request_failure.offline"
          : "request_failure.network";
    return new Error(failureText(key, cause.name === "TimeoutError" ? "Timeout" : "Network error"), { cause });
  }
  function serverMessage(status, body, hasReference) {
    const keys = {
      502: "request_failure.gateway",
      503: "request_failure.unavailable",
      504: "request_failure.gateway_timeout"
    };
    if (status === 503 && body?.error?.code === "node_draining") return failureText("request_failure.draining", "");
    // A proxy may return HTML, arbitrary JSON, or no body. Only display details from the application envelope.
    if (
      hasReference &&
      body.status === false &&
      body.code === status &&
      body.messageKey &&
      body.messageKey !== "errors.internal" &&
      typeof body.message === "string" &&
      body.message
    )
      return body.message;
    const safe = ["request_failure.maintenance", "request_failure.addon_timeout", "request_failure.addon_busy"];
    return failureText(
      safe.includes(body?.messageKey) ? body.messageKey : keys[status] || "request_failure.server",
      ""
    );
  }
  const parse = async response => {
    const type = response.headers.get("content-type") || "";
    const body = type.includes("application/json")
      ? await response.json().catch(error => {
          if (response.ok) throw error;
          return null;
        })
      : await response.text();
    if (!response.ok) {
      const validId = id => typeof id === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(id);
      const server = response.status >= 500;
      const headerId = server && response.headers.get("x-request-id");
      const hasReference = validId(body?.requestId);
      const id = hasReference ? body.requestId : validId(headerId) ? headerId : "";
      const http = "HTTP " + response.status;
      const message = server
        ? serverMessage(response.status, body, hasReference)
        : (typeof body?.message === "string" && body.message) || http;
      const reference = id ? failureText("errors.request_reference", id, { id }) : "";
      const code =
        hasReference && typeof body.errorCode === "string" && /^[A-Z][A-Z0-9_]{1,95}$/.test(body.errorCode)
          ? body.errorCode
          : "";
      const error = new Error([message, server && http, code, reference].filter(Boolean).join(" · "));
      error.status = response.status;
      error.data = body;
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter) {
        const seconds = Number(retryAfter),
          date = Date.parse(retryAfter);
        const wait = Number.isFinite(seconds) ? seconds * 1000 : date - Date.now();
        if (Number.isFinite(wait) && wait > 0) error.retryAfterMs = Math.min(300000, wait);
      }
      throw error;
    }
    return body;
  };
  const skeletonTimers = new WeakMap();

  function addonRoot(subject) {
    if (subject instanceof Element)
      return subject.matches("[data-addon-page]") ? subject : subject.closest("[data-addon-page]");
    if (typeof subject === "string")
      return Array.from(document.querySelectorAll("[data-addon-page]")).find(
        element => element.dataset.addonPage === subject
      );
    return document.querySelector("[data-addon-page]");
  }

  function addonMessages(subject) {
    const root = addonRoot(subject);
    return root ? App.i18n?.addonMessages(root.dataset.addonPage) || {} : {};
  }

  function addonT(subject, key, vars = {}) {
    const messages = addonMessages(subject);
    const value = Object.hasOwn(messages, key) ? messages[key] : String(key);
    const shared = {
      appName: config?.site?.name || "Application",
      ...vars
    };
    return String(value).replace(/{{\s*([^}\s]+)\s*}}/g, (_, name) =>
      Object.prototype.hasOwnProperty.call(shared, name) ? String(shared[name]) : `{{${name}}}`
    );
  }

  function skeletonElement(target) {
    return typeof target === "string" ? document.querySelector(target) : target;
  }

  function skeletonMarkup(compact = false) {
    const rows = compact ? 2 : 4;
    return `<div class="app-skeleton-card" aria-hidden="true">
      <div class="app-skeleton-shape app-skeleton-title"></div>
      <div class="app-skeleton-shape app-skeleton-line app-skeleton-line-short"></div>
      <div class="app-skeleton-grid">${Array.from(
        { length: rows },
        () => `
        <div class="app-skeleton-tile">
          <div class="app-skeleton-tile-head"><div class="app-skeleton-shape app-skeleton-icon"></div><div class="app-skeleton-shape app-skeleton-caption"></div></div>
                                <div class="app-skeleton-shape app-skeleton-metric"></div>
          <div class="app-skeleton-shape app-skeleton-line"></div>
          <div class="app-skeleton-shape app-skeleton-line app-skeleton-line-short"></div>
        </div>`
      ).join("")}</div>
      <div class="app-skeleton-detail"><div class="app-skeleton-shape app-skeleton-line app-skeleton-line-short"></div><div class="app-skeleton-shape app-skeleton-detail-chart"></div></div>
    </div>`;
  }

  function showSkeleton(target, options = {}) {
    const host = skeletonElement(target);
    if (!(host instanceof Element)) return null;
    const existing = Array.from(host.children).find(child => child.dataset?.appSkeletonOverlay === "1");
    if (existing) return existing;
    const overlay = document.createElement("div");
    overlay.dataset.appSkeletonOverlay = "1";
    overlay.className = "app-skeleton-local";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    const metronic = document.body.dataset.pageLoaderMode === "metronic";
    overlay.innerHTML =
      '<span class="visually-hidden">' +
      App.escapeHtml(options.label || App.t("frontend.scripts.loading")) +
      "</span>" +
      (metronic
        ? '<div class="app-loader-metronic d-flex justify-content-center align-items-center gap-3 py-8">' +
          '<span class="spinner-border text-primary" aria-hidden="true"></span>' +
          '<span class="fw-semibold text-muted">' +
          App.escapeHtml(App.t("frontend.scripts.loading")) +
          "</span></div>"
        : skeletonMarkup(options.compact === true));
    if (getComputedStyle(host).position === "static") host.classList.add("app-skeleton-host");
    host.append(overlay);
    const timer = window.setTimeout(() => {
      if (!overlay.isConnected) return;
      overlay.replaceChildren();
      const state = document.createElement("div");
      state.className = "alert alert-light-danger d-flex flex-column align-items-start gap-3 m-3";
      const title = document.createElement("strong");
      title.textContent = App.t("frontend.scripts.unable_to_load_content");
      const detail = document.createElement("span");
      detail.textContent = App.t("frontend.scripts.the_request_is_taking_too_long_you_can_try_again");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn-sm btn-danger";
      retry.textContent = App.t("frontend.scripts.try_again");
      retry.addEventListener("click", () => location.reload());
      state.append(title, detail, retry);
      overlay.append(state);
    }, 12_000);
    skeletonTimers.set(overlay, timer);
    return overlay;
  }

  function hideSkeleton(target) {
    const host = skeletonElement(target);
    if (!(host instanceof Element)) return;
    for (const child of Array.from(host.children)) {
      if (child.dataset?.appSkeletonOverlay !== "1") continue;
      const timer = skeletonTimers.get(child);
      if (timer) clearTimeout(timer);
      skeletonTimers.delete(child);
      child.remove();
    }
    if (!host.querySelector(":scope > [data-app-skeleton-overlay]")) host.classList.remove("app-skeleton-host");
  }

  const addonRequestCounts = new WeakMap();

  function markAddonHydrating(container = document) {
    const roots = container.matches?.("[data-addon-page]")
      ? [container]
      : Array.from(container.querySelectorAll?.("[data-addon-page]") || []);
    for (const root of roots) {
      root.dataset.addonHydrating = "1";
      window.setTimeout(() => {
        if (root.isConnected) root.dataset.addonHydrating = "0";
      }, 1500);
    }
  }

  function beginAddonRequest(url) {
    const root = addonRoot();
    if (!root || root.dataset.addonHydrating !== "1") return null;
    let pathname;
    try {
      pathname = new URL(url, location.href).pathname;
    } catch (_) {
      return null;
    }
    const id = root.dataset.addonPage;
    const ownApi =
      pathname === `/api/addons/${id}` ||
      pathname.startsWith(`/api/addons/${id}/`) ||
      pathname.startsWith(`/api/addons/internet-tools/${id}/`);
    if (!ownApi) return null;
    const host = root.querySelector("[data-addon-mount]") || root.querySelector(".card-body") || root;
    const count = (addonRequestCounts.get(host) || 0) + 1;
    addonRequestCounts.set(host, count);
    if (count === 1) showSkeleton(host, { compact: true, label: App.t("frontend.scripts.loading") });
    return () => {
      const next = Math.max(0, (addonRequestCounts.get(host) || 1) - 1);
      if (next) addonRequestCounts.set(host, next);
      else {
        addonRequestCounts.delete(host);
        hideSkeleton(host);
      }
    };
  }

  markAddonHydrating();

  async function encodeStudioBody(url, method, input, signal) {
    const json = JSON.stringify(input);
    const target = String(url).split("?")[0];
    if (
      method !== "POST" ||
      !json ||
      json.length <= 512 * 1024 ||
      !/^\/api\/admin\/(?:layout|document-templates|error-pages)\//.test(target)
    )
      return { body: json };
    const blob = new Blob([json]);
    const prefix = "/api/admin/studio-transfer/";
    const { data } = await request(prefix + "start", { method: "POST", body: { target, bytes: blob.size }, signal });
    const { transfer, chunkBytes } = data;
    try {
      for (let offset = 0; offset < blob.size; offset += chunkBytes) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + chunkBytes).arrayBuffer());
        let binary = "";
        for (let index = 0; index < bytes.length; index += 0x4000)
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x4000));
        await request(prefix + "chunk", {
          method: "POST",
          body: { transfer, position: offset / chunkBytes, base64: btoa(binary) },
          signal
        });
      }
      return { body: JSON.stringify({ studioTransfer: transfer }), transfer };
    } catch (error) {
      await request(prefix + "cancel", { method: "POST", body: { transfer } }).catch(() => {});
      throw error;
    }
  }

  async function request(url, options = {}) {
    // Reconnect listeners may refresh the page while the replacement is still
    // being checked. Defer reads only. Never queue or replay a write.
    if (updating() && /^(GET|HEAD)$/i.test(options.method || "GET")) {
      await App.productionUpdate.finished();
      options.signal?.throwIfAborted();
    }
    const finishAddonLoading = beginAddonRequest(url);
    try {
      const headers = new Headers(options.headers || {});
      headers.set("Accept", options.accept || "application/json");
      const method = String(options.method || "GET").toUpperCase();
      if (!["GET", "HEAD", "OPTIONS"].includes(method) && !headers.has("Authorization")) {
        const token = meta();
        if (token) headers.set("X-CSRF-Token", token);
      }
      let body = options.body;
      let studioUpload;
      if (body && !(body instanceof FormData) && typeof body !== "string") {
        headers.set("Content-Type", "application/json");
        ({ body, transfer: studioUpload } = await encodeStudioBody(url, method, body, options.signal));
      }
      try {
        let response;
        try {
          response = await fetch(url, { ...options, method, headers, body, credentials: "same-origin" });
        } catch (error) {
          throw connectionError(error);
        }
        window.App?.productionUpdate?.observeResponse?.(response);
        return await parse(response);
      } catch (error) {
        if (studioUpload)
          await request("/api/admin/studio-transfer/cancel", {
            method: "POST",
            body: { transfer: studioUpload }
          }).catch(() => {});
        if (
          error.status === 401 &&
          error.data?.messageKey !== "passkey.invalid" &&
          document.body?.dataset.appAuthenticated === "true" &&
          !String(url).startsWith("/api/auth/login")
        ) {
          sessionStorage.setItem("auth_session_replaced", "1");
          location.replace("/auth/login");
        }
        throw error;
      }
    } finally {
      finishAddonLoading?.();
    }
  }
  async function changeLanguage(lang) {
    const current = location.pathname + location.search + location.hash;
    const target = `/change-language?lang=${encodeURIComponent(lang)}&redirect=${encodeURIComponent(current)}`;
    location.assign(target);
  }
  const activeDocumentNonce = document.currentScript?.nonce || document.querySelector("script[nonce]")?.nonce || "";
  const GLOBAL_SCRIPT_PATHS = [
    "/plugins/global/plugins.bundle.js",
    "/js/scripts.bundle.js",
    "/socket.io/socket.io.js",
    "/js/i18n.js",
    "/js/scripts.js",
    "/js/page-loader.js",
    "/js/theme-bootstrap.js",
    "/js/vendor/simplewebauthn.js",
    "/js/passkeys.js",
    "/js/recent-auth.js",
    "/js/pwa.js",
    "/js/notifications.js",
    "/js/global-search.js",
    "/js/ui-feedback.js",
    "/js/ui-components.js",
    "/js/ui-forms.js",
    "/js/ui-otp.js",
    "/js/ui-clipboard.js",
    "/js/ui-media.js",
    "/js/ui-editors.js",
    "/js/ui-user.js",
    "/js/mobile-shell.js",
    "/js/mobile-dashboard.js",
    "/js/addon-menu.js"
  ];

  function isGlobalScript(script) {
    if (!script.src) return false;
    try {
      const path = new URL(script.src, location.href).pathname;
      return GLOBAL_SCRIPT_PATHS.includes(path);
    } catch (_) {
      return false;
    }
  }

  async function executePageScripts(target, isCurrent = () => true) {
    const scripts = Array.from(target.querySelectorAll("script"));
    for (const oldScript of scripts) {
      if (!isCurrent() || !oldScript.isConnected) return;
      if (isGlobalScript(oldScript)) {
        oldScript.remove();
        continue;
      }
      const script = document.createElement("script");
      for (const { name, value } of Array.from(oldScript.attributes)) {
        script.setAttribute(name, value);
      }
      // Rebind to the nonce authorized by the active document.
      const nonce = activeDocumentNonce;
      script.removeAttribute("nonce");
      if (nonce) script.nonce = nonce;
      if (oldScript.src) {
        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => finish(new Error("Page script timeout")), 12_000);
          function finish(error) {
            clearTimeout(timeout);
            if (error) reject(error);
            else resolve();
          }
          script.addEventListener("load", () => finish(), { once: true });
          script.addEventListener("error", () => finish(new Error("Page script failed")), { once: true });
          oldScript.replaceWith(script);
        });
      } else {
        script.textContent = oldScript.textContent;
        oldScript.replaceWith(script);
      }
    }
  }

  function reinitializePageComponents() {
    const util = window.KTUtil,
      on = util?.on;
    // Metronic 8.2.1 binds this body delegate during initial bundle bootstrap,
    // but KTApp.init repeats it unconditionally. Keep that original delegate
    // while still running all per-element plugin initialization for new fragments.
    if (on)
      util.on = function (element, selector, event, ...args) {
        if (element === document.body && selector === '[data-kt-card-action="remove"]' && event === "click") return;
        return on.call(this, element, selector, event, ...args);
      };
    try {
      try {
        window.KTComponents?.init?.();
      } catch (_) {}
      try {
        window.KTMenu?.createInstances?.();
      } catch (_) {}
      try {
        window.KTDrawer?.createInstances?.();
      } catch (_) {}
      try {
        window.KTScroll?.createInstances?.();
      } catch (_) {}
      try {
        window.KTSticky?.createInstances?.();
      } catch (_) {}
      try {
        window.KTSwapper?.createInstances?.();
      } catch (_) {}
      try {
        window.KTToggle?.createInstances?.();
      } catch (_) {}
      try {
        if (!window.KTComponents?.init) window.KTApp?.init?.();
      } catch (_) {}
    } finally {
      if (on) util.on = on;
    }
  }

  async function hydratePage(target, url, isCurrent = () => true) {
    markAddonHydrating(target);
    if (!isCurrent()) return;
    await executePageScripts(target, isCurrent);
    if (!isCurrent()) return;
    reinitializePageComponents();
    window.dispatchEvent(
      new CustomEvent("app:page-loaded", {
        detail: { url, container: target }
      })
    );
  }

  let styleRecoveryPromise = null;
  let hiddenAt = document.hidden ? Date.now() : 0;
  const RESUME_RELOAD_KEY = "app_resume_style_reload";

  function coreStylesReady() {
    if (!document.body) return true;
    const probe = document.createElement("div");
    probe.className = "d-flex position-fixed";
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const ready = style.display === "flex" && style.position === "fixed";
    probe.remove();
    return ready;
  }

  function reloadCoreStyle(link, revision) {
    return new Promise(resolve => {
      const replacement = link.cloneNode();
      const url = new URL(link.href, location.href);
      url.searchParams.set("__resume", revision);
      replacement.href = url.href;
      replacement.dataset.appStyleRecovery = "1";

      let settled = false;
      const finish = loaded => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        if (loaded) link.replaceWith(replacement);
        else replacement.remove();
        resolve(loaded);
      };
      const timeout = window.setTimeout(() => finish(false), 5000);
      replacement.addEventListener("load", () => finish(true), { once: true });
      replacement.addEventListener("error", () => finish(false), { once: true });
      link.after(replacement);
    });
  }

  async function recoverAfterResume(reason = "resume") {
    if (document.hidden || updating()) return false;

    if (coreStylesReady()) {
      reinitializePageComponents();
      window.dispatchEvent(new CustomEvent("app:resume", { detail: { reason, recovered: false } }));
      return true;
    }

    if (styleRecoveryPromise) return styleRecoveryPromise;
    styleRecoveryPromise = (async () => {
      const links = Array.from(document.querySelectorAll('link[rel="stylesheet"][data-app-core-style]'));
      const revision = Date.now().toString(36);
      const results = await Promise.all(links.map(link => reloadCoreStyle(link, revision)));
      await nextPaint();

      if (results.some(Boolean) && coreStylesReady()) {
        reinitializePageComponents();
        window.dispatchEvent(new CustomEvent("app:resume", { detail: { reason, recovered: true } }));
        return true;
      }

      if (navigator.onLine === false || updating()) return false;

      const now = Date.now();
      const previousReload = Number(sessionStorage.getItem(RESUME_RELOAD_KEY) || 0);
      if (!Number.isFinite(previousReload) || now - previousReload > 30000) {
        sessionStorage.setItem(RESUME_RELOAD_KEY, String(now));
        location.reload();
      }
      return false;
    })().finally(() => {
      styleRecoveryPromise = null;
    });
    return styleRecoveryPromise;
  }

  window.addEventListener("pageshow", event => {
    if (event.persisted) recoverAfterResume("bfcache").catch(() => {});
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const wasHidden = hiddenAt > 0;
    hiddenAt = 0;
    if (wasHidden) recoverAfterResume("visibility").catch(() => {});
  });
  window.addEventListener("online", () => {
    if (!coreStylesReady()) recoverAfterResume("online").catch(() => {});
  });

  const pageLoader = () => document.querySelector(".page-loader");
  let pageLoaderTimer = null;
  let pageLoaderHideTimer = null;
  let pageLoaderShownAt = 0;
  let ajaxLoadToken = 0;

  function showPageLoader(route = false) {
    if (pageLoaderTimer) {
      clearTimeout(pageLoaderTimer);
      pageLoaderTimer = null;
    }
    if (pageLoaderHideTimer) {
      clearTimeout(pageLoaderHideTimer);
      pageLoaderHideTimer = null;
    }
    const loader = pageLoader();
    if (!loader) return;
    // Keep the Metronic header, sidebar and mobile footer visible during
    // AJAX transitions; the full-screen skeleton is for the first load only.
    loader.classList.toggle("app-route-loader", route);
    if (route) {
      const content = document.querySelector("#kt_app_content");
      const rect = content?.getBoundingClientRect();
      const footer = document.querySelector("[data-mobile-bottom-nav]");
      const footerRect = footer?.getBoundingClientRect();
      const footerTop = footer && getComputedStyle(footer).display !== "none" ? footerRect.top : innerHeight;
      if (rect) {
        loader.style.setProperty("--app-route-top", Math.max(0, rect.top) + "px");
        loader.style.setProperty("--app-route-left", Math.max(0, rect.left) + "px");
        loader.style.setProperty("--app-route-right", Math.max(0, innerWidth - rect.right) + "px");
        loader.style.setProperty("--app-route-bottom", Math.max(0, innerHeight - footerTop) + "px");
      }
    }
    pageLoaderShownAt = performance.now();
    loader.style.display = "flex";
    loader.classList.add("show");
    loader.setAttribute("aria-hidden", "false");
    document.body.classList.add("page-loading");
    window.AppPageLoader?.start();
  }

  function schedulePageLoader(delay = 120) {
    const token = ++ajaxLoadToken;
    if (pageLoaderTimer) clearTimeout(pageLoaderTimer);
    pageLoaderTimer = window.setTimeout(() => {
      pageLoaderTimer = null;
      if (token === ajaxLoadToken) showPageLoader(true);
    }, delay);
    return token;
  }

  function hidePageLoader(token = null) {
    if (nativeDeparture) return;
    if (token !== null && token !== ajaxLoadToken) return;
    if (token !== null) ajaxLoadToken++;
    if (pageLoaderTimer) {
      clearTimeout(pageLoaderTimer);
      pageLoaderTimer = null;
    }
    if (pageLoaderHideTimer) {
      clearTimeout(pageLoaderHideTimer);
      pageLoaderHideTimer = null;
    }
    window.AppPageLoader?.stop();
    const loader = pageLoader();
    if (!loader) return;

    const generation = ajaxLoadToken;
    const hide = () => {
      if (generation !== ajaxLoadToken) return;
      loader.classList.remove("show", "app-route-loader");
      for (const prop of ["--app-route-top", "--app-route-left", "--app-route-right", "--app-route-bottom"])
        loader.style.removeProperty(prop);
      loader.style.display = "none";
      loader.setAttribute("aria-hidden", "true");
      document.body.classList.remove("page-loading");
      pageLoaderShownAt = 0;
      pageLoaderHideTimer = null;
    };
    const remaining =
      loader.classList.contains("show") && pageLoaderShownAt
        ? Math.max(0, 180 - (performance.now() - pageLoaderShownAt))
        : 0;
    if (remaining > 0) pageLoaderHideTimer = window.setTimeout(hide, remaining);
    else hide();
  }

  const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

  function updating() {
    return window.App?.productionUpdate?.active();
  }

  const documentNavigationPolicy = Object.freeze({
    scope: document.querySelector('meta[name="app-csp-scope"]')?.content || "",
    layout: document.querySelector('meta[name="app-layout"]')?.content || ""
  });

  // The only client-side route policy for links, dynamic JS actions and history.
  // State-mutating paths, attachments and pages without AJAX fragments stay native.
  const NATIVE_PAGE_PATHS = new Set([
    "/change-language",
    "/logout",
    "/robots.txt",
    "/sw.js",
    "/manifest.webmanifest",
    "/sitemap.xml",
    "/setup",
    "/login",
    "/register",
    "/forgot-password",
    "/support/access",
    "/reset-password",
    "/verify-email"
  ]);
  const NATIVE_PAGE_PREFIXES = [
    "/api/",
    "/auth/",
    "/.well-known/",
    "/share/url/",
    "/download/",
    "/export/",
    "/uploads/",
    "/media/",
    "/plugins/",
    "/js/",
    "/css/",
    "/assets/",
    "/storage/",
    "/custom/",
    "/pwa/",
    "/r/"
  ];
  const DOWNLOAD_EXTENSION =
    /\.(?:pdf|zip|csv|xlsx?|docx?|png|jpe?g|gif|webp|svg|mp[34]|webm|txt|json|xml|apk|aab|ico|woff2?|ttf)$/i;

  function routeUrl(value) {
    try {
      const url = new URL(value, location.href);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch (_) {
      return null;
    }
  }

  function canLoadPage(value) {
    const url = routeUrl(value);
    if (!url || !["http:", "https:"].includes(url.protocol) || url.origin !== location.origin) return false;
    const path = url.pathname.toLowerCase();
    if (
      NATIVE_PAGE_PATHS.has(path.replace(/\/$/, "")) ||
      NATIVE_PAGE_PREFIXES.some(prefix => path === prefix.slice(0, -1) || path.startsWith(prefix))
    )
      return false;
    if (path.startsWith("/sitemap") || DOWNLOAD_EXTENSION.test(path)) return false;
    return Boolean(document.querySelector("#kt_app_content_container"));
  }

  function scrollToFragment(hash) {
    if (!hash || hash === "#") {
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch (_) {}
    const target = document.getElementById(id) || document.getElementsByName(id)[0];
    target?.scrollIntoView?.();
  }

  let renderedUrl = location.pathname + location.search + location.hash;
  window.addEventListener("app:section-loaded", () => {
    renderedUrl = location.pathname + location.search + location.hash;
  });
  async function confirmProfileDraft(target = document) {
    const form = target.querySelector("[data-profile-form]");
    if (!form || form.elements.name.value === form.dataset.originalName) return true;
    return App.confirm(App.t("profile.discard_changes"));
  }

  let nativeDeparture = false;
  function nativeFeedback(url) {
    return (
      url.origin === location.origin &&
      !(url.pathname === location.pathname && url.search === location.search && url.hash) &&
      !NATIVE_PAGE_PREFIXES.filter(prefix => prefix !== "/auth/").some(
        prefix => url.pathname === prefix.slice(0, -1) || url.pathname.startsWith(prefix)
      ) &&
      !DOWNLOAD_EXTENSION.test(url.pathname) &&
      !url.pathname.startsWith("/sitemap") &&
      !["/sw.js", "/manifest.webmanifest", "/robots.txt"].includes(url.pathname)
    );
  }
  function nativeDepart(value, replace = false, attachment = false) {
    const url = routeUrl(value);
    if (!url || updating()) return false;
    nativeDeparture = !attachment && nativeFeedback(url);
    // Retain the current document behind the selected full-page Metronic/Skeleton loader.
    if (nativeDeparture) showPageLoader(false);
    else hidePageLoader();
    if (replace) location.replace(url.href);
    else location.assign(url.href);
    return false;
  }
  window.addEventListener("pageshow", () => {
    nativeDeparture = false;
    hidePageLoader();
  });

  let pageFetchController = null;
  let navigationGeneration = 0;
  let pendingPage = null;
  let hydrationPromise = Promise.resolve();
  let hydrating = false;
  let pageLifecycleController = new AbortController();
  const pageCleanups = new Set();

  // Persistent shell resources (App.socket, inbox, mobile tabs) stay shared.
  function onPageCleanup(cleanup) {
    if (typeof cleanup !== "function") throw new TypeError("Page cleanup must be a function");
    pageCleanups.add(cleanup);
    return () => pageCleanups.delete(cleanup);
  }

  // Opt-in owned resources, one mount per rendered addon root. No eval or script URLs.
  const addonMounts = new WeakMap();
  window.addEventListener("pageshow", event => {
    if (event.persisted && addonMounts.get(addonRoot())?.signal.aborted) location.reload();
  });
  function mountAddon(subject, factory) {
    const root = addonRoot(subject);
    if (!root?.isConnected || typeof factory !== "function") throw new TypeError("Invalid addon mount");
    if (addonMounts.has(root)) return addonMounts.get(root);
    const controller = new AbortController(),
      cleanups = new Set();
    let disposed = false,
      unregister;
    const active = () => !disposed && root.isConnected;
    const own = cleanup => {
      if (typeof cleanup !== "function") throw new TypeError("Invalid addon cleanup");
      if (disposed) cleanup();
      else cleanups.add(cleanup);
      return () => cleanups.delete(cleanup);
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      controller.abort();
      unregister?.();
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch (error) {
          console.error("Addon cleanup failed", error);
        }
      }
      cleanups.clear();
      root.querySelector("[data-addon-mount]")?.replaceChildren();
    };
    const ctx = {
      root,
      signal: controller.signal,
      isActive: active,
      onCleanup: own,
      dispose,
      t: (key, vars) => addonT(root, key, vars),
      navigate: (...args) => (active() ? navigate(...args) : Promise.resolve(false)),
      listen(target, event, handler, options) {
        const guarded = (...args) => {
          if (active()) return handler(...args);
        };
        if (!active()) return () => {};
        target.addEventListener(event, guarded, options);
        const off = () => target.removeEventListener(event, guarded, options);
        own(off);
        return off;
      },
      onSocket(event, handler) {
        const socket = window.App.socket;
        const guarded = (...args) => {
          if (active()) return handler(...args);
        };
        if (!active() || !socket) return () => {};
        socket.on(event, guarded);
        const off = () => socket.off(event, guarded);
        own(off);
        return off;
      },
      interval(handler, delay) {
        if (!active()) return () => {};
        const timer = setInterval(() => {
          if (active()) handler();
        }, delay);
        const off = () => clearInterval(timer);
        own(off);
        return off;
      },
      async request(url, options = {}) {
        if (!active()) throw new DOMException("Unmounted addon", "AbortError");
        // Mutations keep existing CSRF/replay/unknown-result semantics. Abort only reads.
        const read = ["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase());
        const signal = read
          ? options.signal
            ? AbortSignal.any([controller.signal, options.signal])
            : controller.signal
          : options.signal;
        const result = await request(url, { ...options, signal });
        if (!active()) throw new DOMException("Unmounted addon", "AbortError");
        return result;
      }
    };
    addonMounts.set(root, ctx);
    unregister = onPageCleanup(dispose);
    ctx.listen(window, "pagehide", dispose);
    try {
      const result = factory(ctx);
      if (result && typeof result.then === "function")
        result
          .then(cleanup => {
            if (typeof cleanup === "function") own(cleanup);
          })
          .catch(error => {
            if (active()) {
              dispose();
              console.error("Addon mount failed", error);
            }
          });
      else if (typeof result === "function") own(result);
    } catch (error) {
      dispose();
      throw error;
    }
    return ctx;
  }

  function unmountPage(target, nextUrl) {
    window.dispatchEvent(
      new CustomEvent("app:page-unloading", {
        detail: { url: renderedUrl, nextUrl, container: target }
      })
    );
    pageLifecycleController.abort();
    const cleanups = [...pageCleanups];
    pageCleanups.clear();
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch (error) {
        console.error("Page cleanup failed", error);
      }
    }
    pageLifecycleController = new AbortController();
  }

  const pageNavigationGuards = new Set();
  const formDrafts = new WeakMap();

  function addNavigationGuard(guard) {
    pageNavigationGuards.add(guard);
    let unregisterCleanup = () => {};
    const unregister = () => {
      pageNavigationGuards.delete(guard);
      unregisterCleanup();
    };
    unregisterCleanup = onPageCleanup(unregister);
    return unregister;
  }

  async function confirmPageNavigation(next) {
    if (!(await confirmProfileDraft())) return false;
    for (const guard of [...pageNavigationGuards]) {
      if ((await guard(next)) === false) return false;
    }
    return true;
  }

  // Opt-in to current UI drafts only; receipt/idempotency state is never cleared or rewritten.
  function watchFormDraft(form) {
    if (formDrafts.has(form)) return formDrafts.get(form);
    const snapshot = () =>
      JSON.stringify(
        [...form.querySelectorAll("input,textarea,select")]
          .filter(el => !["hidden", "button", "submit", "reset"].includes(el.type))
          .map(el => [
            el.name,
            el.type,
            el.type === "file"
              ? [...el.files].map(file => [file.name, file.size, file.lastModified])
              : ["checkbox", "radio"].includes(el.type)
                ? el.checked
                : el.multiple
                  ? [...el.selectedOptions].map(option => option.value)
                  : el.value
          ])
      );
    let baseline = snapshot(),
      touched = false,
      destroyed = false;
    const changed = () => {
      touched = true;
    };
    const isDirty = () => !destroyed && form.isConnected && touched && snapshot() !== baseline;
    form.addEventListener("input", changed);
    form.addEventListener("change", changed);
    const unregisterGuard = addNavigationGuard(() => !isDirty() || App.confirm(App.t("profile.discard_changes")));
    let unregisterCleanup = () => {};
    const draft = {
      isDirty,
      checkpoint: snapshot,
      markClean(saved = snapshot()) {
        baseline = saved;
        touched = touched && snapshot() !== baseline;
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        form.removeEventListener("input", changed);
        form.removeEventListener("change", changed);
        unregisterGuard();
        unregisterCleanup();
        formDrafts.delete(form);
      }
    };
    unregisterCleanup = onPageCleanup(draft.destroy);
    formDrafts.set(form, draft);
    return draft;
  }

  function markFormClean(form, checkpoint) {
    formDrafts.get(form)?.markClean(checkpoint);
  }

  function formDraftSnapshot(form) {
    return formDrafts.get(form)?.checkpoint();
  }

  let scrollTimer = null;
  function cancelScrollSave() {
    if (scrollTimer !== null) window.clearTimeout(scrollTimer);
    scrollTimer = null;
  }

  function rememberPageScroll() {
    cancelScrollSave();
    const state = history.state || {};
    const saved = state.appNavigation?.scroll;
    if (saved?.[0] === scrollX && saved[1] === scrollY) return;
    history.replaceState({ ...state, appNavigation: { scroll: [scrollX, scrollY] } }, "", location.href);
  }

  function finishPageNavigation(next, restoreScroll = null, focus = true) {
    if (focus) {
      let anchor = null;
      try {
        anchor = next.hash ? document.getElementById(decodeURIComponent(next.hash.slice(1))) : null;
      } catch (_) {}
      const heading =
        anchor ||
        document.querySelector("#kt_app_content_container h1, #kt_app_content_container h2") ||
        document.querySelector("#kt_app_content_container");
      if (heading) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }
    if (Array.isArray(restoreScroll) && restoreScroll.length === 2 && restoreScroll.every(Number.isFinite))
      window.scrollTo({ left: restoreScroll[0], top: restoreScroll[1], behavior: "instant" });
    else scrollToFragment(next.hash);
    syncNavigationLinks(next);
  }

  function syncNavigationLinks(next) {
    for (const link of document.querySelectorAll("#kt_app_sidebar .menu-link[href], #kt_app_header .menu-link[href]")) {
      const url = routeUrl(link.href);
      if (!url || url.origin !== location.origin || link.getAttribute("href")?.startsWith("#")) continue;
      const active = url.pathname === next.pathname && (!url.search || url.search === next.search);
      const parent =
        (url.pathname === "/wallet" && next.pathname === "/wallet/deposits") ||
        (url.pathname === "/" && next.pathname === "/app");
      link.classList.toggle("current-section", parent);
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  syncNavigationLinks(location);
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  rememberPageScroll();
  // History writes cross the renderer boundary. Save once after a gesture,
  // and flush before leaving the current entry. AJAX commits already save synchronously.
  function flushScrollSave() {
    if (scrollTimer === null) return;
    cancelScrollSave();
    if (!hydrating && location.pathname + location.search + location.hash === renderedUrl) rememberPageScroll();
  }
  window.addEventListener(
    "scroll",
    () => {
      cancelScrollSave();
      scrollTimer = window.setTimeout(flushScrollSave, 180);
    },
    { passive: true }
  );
  window.addEventListener("pagehide", flushScrollSave);
  window.addEventListener("popstate", cancelScrollSave);

  function loadPage(url, push = true, replace = false, restoreScroll = null) {
    if (updating()) return Promise.resolve(false);
    const next = routeUrl(url);
    const key = next?.href + "|" + push + "|" + replace;
    if (pendingPage?.key === key) return pendingPage.promise;
    const generation = ++navigationGeneration;
    const promise = loadPageRequest(url, push, replace, restoreScroll, generation);
    pendingPage = { key, promise };
    promise
      .finally(() => {
        if (pendingPage?.promise === promise) pendingPage = null;
      })
      .catch(() => {});
    return promise;
  }

  async function loadPageRequest(url, push, replace, restoreScroll, generation) {
    const next = routeUrl(url);
    if (!canLoadPage(next?.href)) {
      if (next) return navigate(next.href, { native: true, replace });
      return false;
    }
    const nativeFallback = (response = null) => {
      const href = response?.redirected ? response.url : next.href;
      return nativeDepart(href, replace, response?.headers.has("content-disposition"));
    };
    const path = next.pathname + next.search;
    const href = path + next.hash;
    const current = routeUrl(renderedUrl);
    // Only skip a fetch when the content already matches the rendered route.
    // popstate changes location before this handler; comparing location here
    // would leave the previous page visible when pressing Back/Forward.
    if (!hydrating && current && current.pathname + current.search === path) {
      pageFetchController?.abort();
      hidePageLoader();
      if (push || replace) rememberPageScroll();
      if (replace) history.replaceState({ ...history.state, url: href }, "", href);
      else if (push && location.hash !== next.hash) history.pushState({ url: href }, "", href);
      finishPageNavigation(next, restoreScroll, Boolean(next.hash));
      renderedUrl = href;
      return true;
    }
    const confirmed = await confirmPageNavigation(next.href);
    if (generation !== navigationGeneration) return false;
    if (!confirmed) {
      if (!push) history.pushState({ ...history.state, url: renderedUrl }, "", renderedUrl);
      return false;
    }

    nativeDeparture = false;
    pageFetchController?.abort();
    const controller = new AbortController();
    pageFetchController = controller;
    const loaderToken = schedulePageLoader();
    const { scope, layout } = documentNavigationPolicy;
    try {
      const response = await fetch(path, {
        headers: {
          "X-Requested-Page": "ajax",
          Accept: "text/html",
          "X-App-From-Layout": layout,
          "X-App-From-Scope": scope
        },
        credentials: "same-origin",
        signal: controller.signal
      });
      if (loaderToken !== ajaxLoadToken || controller.signal.aborted) return false;
      // The update can win the race against the socket notification.
      if (window.App?.productionUpdate?.observeResponse?.(response)) return false;
      const type = response.headers.get("content-type") || "";
      if (
        response.redirected ||
        !response.ok ||
        response.status !== 200 ||
        !["protected", "profile", "appearance"].includes(scope) ||
        response.headers.get("x-app-csp-scope") !== scope ||
        layout !== "metronic" ||
        response.headers.get("x-app-layout") !== layout ||
        response.headers.get("x-app-page-version") !== "2" ||
        response.headers.get("x-app-page-mode") !== "fragment" ||
        response.headers.get("x-app-fragment-target") !== "#kt_app_content_container" ||
        response.headers.has("content-disposition") ||
        !/^text\/html(?:;|$)/i.test(type)
      ) {
        // Auth, maintenance, login, permissions, or a different CSP shell.
        return nativeFallback(response);
      }

      const html = await response.text();
      if (loaderToken !== ajaxLoadToken || controller.signal.aborted) return false;
      if (/<!doctype\s+html\b|<html(?:\s|>)/i.test(html)) {
        return nativeFallback();
      }
      const target = document.querySelector("#kt_app_content_container");
      if (!target) {
        return nativeFallback();
      }

      // Keep the old page active while its successor's translations are fetched.
      const pageTranslations = await window.App?.i18n?.preparePage(html, controller.signal);
      if (loaderToken !== ajaxLoadToken || controller.signal.aborted) return false;

      // External scripts already inserted cannot reliably be cancelled by removing their nodes.
      // Let their old DOM finish hydration, then clean it before committing the latest page.
      await hydrationPromise;
      if (loaderToken !== ajaxLoadToken || controller.signal.aborted) return false;
      if (push || replace) rememberPageScroll();
      unmountPage(target, href);
      // Commit the browser URL before firing app:page-loaded so tabs, menu
      // highlights and feature mounts all see the same route.
      if (replace) history.replaceState({ ...history.state, url: href }, "", href);
      else if (push) history.pushState({ url: href }, "", href);
      renderedUrl = href;
      target.innerHTML = html;
      if (pageTranslations) window.App.i18n.applyPage(pageTranslations);
      const pageTitle = response.headers.get("x-app-page-title");
      if (pageTitle) {
        try {
          document.title = decodeURIComponent(pageTitle);
        } catch (_) {
          document.title = pageTitle;
        }
      }
      hydrating = true;
      hydrationPromise = hydratePage(target, href, () => !controller.signal.aborted && loaderToken === ajaxLoadToken);
      try {
        await hydrationPromise;
      } finally {
        hydrating = false;
      }
      if (loaderToken !== ajaxLoadToken || controller.signal.aborted) return false;
      window.App?.setAnalyticsVisitId?.(response.headers.get("x-analytics-visit-id") || "", href);
      finishPageNavigation(next, restoreScroll);
      await nextPaint();
      return true;
    } catch (error) {
      if (error.name === "AbortError" || controller.signal.aborted) return false;
      return nativeFallback();
    } finally {
      if (pageFetchController === controller) pageFetchController = null;
      if (!nativeDeparture) hidePageLoader(loaderToken);
    }
  }

  function navigate(value, options = {}) {
    const url = routeUrl(value);
    if (!url || updating()) return Promise.resolve(false);
    if (!canLoadPage(url.href) || options.native === true) {
      const generation = ++navigationGeneration;
      pageFetchController?.abort();
      if (!nativeFeedback(url)) return Promise.resolve(nativeDepart(url.href, options.replace));
      return (async () => {
        if (!(await confirmPageNavigation(url.href)) || generation !== navigationGeneration) return false;
        return nativeDepart(url.href, options.replace);
      })();
    }
    return loadPage(
      url.pathname + url.search + url.hash,
      options.push !== false,
      options.replace === true,
      options.scroll
    );
  }

  // The initial loader exists before this script runs, so arm the same fail-safe immediately.
  if (pageLoader()?.classList.contains("show")) window.AppPageLoader?.start();
  window.addEventListener("load", hidePageLoader, { once: true });
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      window.setTimeout(hidePageLoader, 0);
    },
    { once: true }
  );

  document.addEventListener("click", event => {
    const element = event.target instanceof Element ? event.target : event.target?.parentElement;
    const link = element?.closest("a[href]");
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !link ||
      link.hasAttribute("download") ||
      link.classList.contains("disable-smooth") ||
      (link.target && link.target !== "_self") ||
      link.hasAttribute("data-bs-toggle") ||
      link.hasAttribute("data-kt-menu-trigger") ||
      link.closest("[contenteditable='true']")
    )
      return;

    const raw = link.getAttribute("href") || "";
    if (!raw || raw === "#" || raw.startsWith("#")) return;
    const url = routeUrl(link.href);
    if (!url) return;
    if (!canLoadPage(url.href) || link.hasAttribute("data-native-navigation") || link.hasAttribute("data-no-ajax")) {
      // Feedback only: the browser keeps ownership of native anchors and later cancellation.
      if (nativeFeedback(url))
        queueMicrotask(() => {
          if (!event.defaultPrevented) {
            nativeDeparture = true;
            showPageLoader(false);
          }
        });
      return;
    }
    event.preventDefault();
    navigate(url.href).catch(() => location.assign(url.href));
  });

  window.addEventListener("popstate", event => {
    const current = routeUrl(renderedUrl);
    const next = routeUrl(location.href);
    // The browser already navigated within this document. Reassigning a native URL here repeats popstate.
    if (
      current &&
      next &&
      !canLoadPage(next.href) &&
      current.pathname === next.pathname &&
      current.search === next.search
    )
      return;
    navigate(location.href, { push: false, scroll: event.state?.appNavigation?.scroll }).catch(() => location.reload());
  });

  // Keep the menu in its DOM tree for delegated events and Bootstrap keyboard handling.
  // The top layer escapes table overflow, even inside transformed modal windows.
  document.addEventListener("shown.bs.dropdown", event => {
    const trigger = event.target;
    if (!trigger.closest("table, .table-responsive, .app-action-menu")) return;
    const menu = trigger.parentElement?.querySelector(":scope > .dropdown-menu.show");
    if (!menu || menu.hasAttribute("popover") || menu.classList.contains("app-floating-menu")) return;
    const listeners = new AbortController();
    const parent = menu.parentElement,
      sibling = menu.nextSibling;
    const topLayer = typeof menu.showPopover === "function";
    menu.classList.add("app-floating-menu");
    if (topLayer) {
      menu.setAttribute("popover", "manual");
      menu.showPopover();
    } else {
      (trigger.closest(".modal, .offcanvas") || document.body).append(menu);
      menu.addEventListener(
        "keydown",
        e => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
            trigger.focus();
          }
        },
        { signal: listeners.signal }
      );
    }
    let frame;
    function position() {
      const box = trigger.getBoundingClientRect();
      const view = window.visualViewport;
      const margin = 10;
      const left = (view?.offsetLeft || 0) + margin;
      const top = (view?.offsetTop || 0) + margin;
      const right = left + (view?.width || document.documentElement.clientWidth) - margin * 2;
      const bottom = top + (view?.height || window.innerHeight) - margin * 2;
      if (
        !trigger.isConnected ||
        !box.width ||
        box.bottom < top ||
        box.top > bottom ||
        box.left > right ||
        box.right < left
      )
        return close();
      const below = bottom - box.bottom - 6,
        above = box.top - top - 6;
      menu.style.setProperty("--menu-width", right - left + "px");
      const up = above > below && menu.scrollHeight + 2 > below;
      menu.style.setProperty("--menu-height", Math.max(0, up ? above : below) + "px");
      const x = menu.classList.contains("dropdown-menu-end") ? box.right - menu.offsetWidth : box.left;
      menu.style.setProperty("--menu-x", Math.max(left, Math.min(right - menu.offsetWidth, x)) + "px");
      menu.style.setProperty("--menu-y", (up ? box.top - menu.offsetHeight - 6 : box.bottom + 6) + "px");
    }
    function schedule(e) {
      if (e.target === menu || frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        position();
      });
    }
    function close() {
      window.bootstrap?.Dropdown.getInstance(trigger)?.hide();
      cleanup();
    }
    function cleanup() {
      if (listeners.signal.aborted) return;
      listeners.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      unregister();
      if (topLayer) {
        if (menu.matches(":popover-open")) menu.hidePopover();
        menu.removeAttribute("popover");
      } else parent.insertBefore(menu, sibling?.parentElement === parent ? sibling : null);
      menu.classList.remove("app-floating-menu");
      for (const name of ["x", "y", "width", "height"]) menu.style.removeProperty("--menu-" + name);
    }
    const unregister = onPageCleanup(close);
    const observer = new MutationObserver(() => {
      if (!trigger.isConnected || !menu.isConnected) close();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    trigger.addEventListener("hidden.bs.dropdown", cleanup, { signal: listeners.signal });
    for (const target of [window, window.visualViewport]) {
      for (const type of ["scroll", "resize"])
        target?.addEventListener(type, schedule, { capture: true, passive: true, signal: listeners.signal });
    }
    position();
  });

  function actionMenu(items = [], options = {}) {
    const wrap = document.createElement("div");
    wrap.className = "dropdown d-inline-block app-action-menu";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = options.toggleClass || "btn btn-sm btn-light-primary dropdown-toggle";
    toggle.textContent = options.label || App.t("frontend.scripts.thao_t_c");
    toggle.setAttribute("data-bs-toggle", "dropdown");
    toggle.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.className = "dropdown-menu dropdown-menu-end shadow-sm";

    for (const item of items) {
      if (!item) continue;
      if (item.divider) {
        menu.append(document.createElement("div"));
        menu.lastElementChild.className = "dropdown-divider";
        continue;
      }
      const entry = document.createElement(item.href ? "a" : "button");
      entry.className = "dropdown-item" + (item.danger ? " text-danger" : "");
      entry.textContent = item.label || "";
      if (item.href) {
        entry.href = item.href;
        if (item.download) entry.setAttribute("download", item.download === true ? "" : item.download);
        if (item.target) {
          entry.target = item.target;
          if (item.target === "_blank") entry.rel = "noopener";
        }
      } else {
        entry.type = "button";
        entry.addEventListener("click", event => item.action?.(event, entry));
      }
      if (item.disabled) entry.classList.add("disabled");
      menu.append(entry);
    }

    if (options.fixed) {
      const initialize = () =>
        window.bootstrap?.Dropdown.getOrCreateInstance(toggle, {
          popperConfig: defaults => ({ ...defaults, strategy: "fixed" })
        });
      toggle.addEventListener("pointerdown", initialize);
      toggle.addEventListener("focus", initialize);
      toggle.addEventListener("hidden.bs.dropdown", () => window.bootstrap?.Dropdown.getInstance(toggle)?.dispose());
    }
    wrap.append(toggle, menu);
    return wrap;
  }

  window.App = Object.assign(window.App || {}, {
    adminEditorUnlimited: document.body?.dataset?.appFullAdmin === "true",
    csrfToken: meta,
    request,
    pauseForUpdate() {
      navigationGeneration++;
      pageFetchController?.abort();
    },
    confirmProfileDraft,
    fetch: request,
    changeLanguage,
    loadPage,
    navigate,
    canLoadPage,
    isNavigating: () => Boolean(pendingPage || nativeDeparture),
    onPageCleanup,
    mountAddon,
    unmountAddon: subject => addonMounts.get(addonRoot(subject))?.dispose(),

    addNavigationGuard,
    confirmPageNavigation,
    watchFormDraft,
    markFormClean,
    formDraftSnapshot,
    pageLifecycle: () => ({ signal: pageLifecycleController.signal, onCleanup: onPageCleanup }),
    showPageLoader,
    hidePageLoader,
    skeleton: { show: showSkeleton, hide: hideSkeleton },
    addonT,
    addonLimit(subject, key, fallback) {
      let root = subject?.closest?.("[data-addon-page]") || addonRoot(subject);
      while (root) {
        const script = [...root.children].find(child => child.matches("[data-addon-limits-json]"));
        if (script) {
          try {
            const values = JSON.parse(script.textContent || "{}");
            return Object.hasOwn(values, key) ? values[key] || Infinity : fallback;
          } catch {
            return fallback;
          }
        }
        root = root.parentElement?.closest("[data-addon-page]");
      }
      return fallback;
    },
    actionMenu,
    getData: url => request(url),
    postData: (url, body) => request(url, { method: "POST", body }),
    loadHtml: loadPage,
    hydrateFragment: async target => {
      await executePageScripts(target);
      reinitializePageComponents();
      window.App.ui?.mount(target);
    },
    loadModal: async (type, action, data = {}) => {
      if (!type || !action) throw new Error(App.t("frontend.scripts.modal_type_and_action_are_required"));
      const body = data && typeof data === "object" ? data : {};
      const result = await request("/api/fragments/modal", {
        method: "POST",
        body: { ...body, type, action }
      });
      const payload = result?.data || result;
      if (!payload?.html) throw new Error(App.t("frontend.scripts.invalid_modal_response"));
      const host = document.querySelector(".app-modals");
      if (!host) throw new Error(App.t("frontend.scripts.modal_host_not_found"));
      const wrapper = document.createElement("div");
      wrapper.innerHTML = payload.html.trim();
      const element = wrapper.firstElementChild;
      if (!element) throw new Error(App.t("frontend.scripts.modal_html_is_empty"));
      host.appendChild(element);
      for (const frame of element.querySelectorAll("iframe[data-announcement-document]")) {
        const doc = new DOMParser().parseFromString(frame.dataset.announcementDocument, "text/html");
        const nonce = document.querySelector("script[nonce]")?.nonce || "";
        const modalColors = getComputedStyle(element.querySelector(".modal-content"));
        const initialMode = document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light";
        doc.documentElement.style.colorScheme = initialMode;
        doc.documentElement.style.setProperty("--announcement-bg", modalColors.backgroundColor);
        doc.documentElement.style.setProperty("--announcement-text", modalColors.color);
        doc.documentElement.style.setProperty("--announcement-panel", initialMode === "dark" ? "#23304a" : "#eef6ff");
        const css = doc.createElement("style");
        css.textContent =
          "html{background:var(--announcement-bg);color:var(--announcement-text)}body{margin:0;background:transparent;color:inherit}";
        doc.head.prepend(css);
        const legacyTitle = doc.querySelector(".notice h3");
        if (legacyTitle?.textContent.trim() === "system.modal_notification")
          legacyTitle.textContent = App.t("site_announcement.default_title");
        for (const style of doc.querySelectorAll("style")) {
          style.textContent = style.textContent.replace(
            /background:\s*#eef6ff\s*;\s*color:\s*#173b68/gi,
            "background:var(--announcement-panel);color:var(--announcement-text)"
          );
        }
        const bridge = doc.createElement("script");
        bridge.textContent =
          '(function(){function measure(){parent.postMessage({type:"app:announcement:size",height:Math.ceil(Math.max(document.body.scrollHeight,document.body.getBoundingClientRect().height))},"*")}if(window.ResizeObserver)new ResizeObserver(measure).observe(document.body);addEventListener("load",measure);addEventListener("message",function(e){if(e.source!==parent||!e.data||e.data.type!=="app:announcement:theme")return;var r=document.documentElement;r.setAttribute("data-bs-theme",e.data.mode);r.style.colorScheme=e.data.mode;r.style.setProperty("--announcement-bg",e.data.background);r.style.setProperty("--announcement-text",e.data.foreground);r.style.setProperty("--announcement-panel",e.data.panel)});measure()})();';
        doc.body.appendChild(bridge);
        for (const script of doc.querySelectorAll("script")) script.setAttribute("nonce", nonce);
        const sendTheme = () => {
          const style = getComputedStyle(element.querySelector(".modal-content"));
          const mode = document.documentElement.getAttribute("data-bs-theme") === "dark" ? "dark" : "light";
          frame.contentWindow?.postMessage(
            {
              type: "app:announcement:theme",
              mode,
              background: style.backgroundColor,
              foreground: style.color,
              panel: mode === "dark" ? "#23304a" : "#eef6ff"
            },
            "*"
          );
        };
        const resize = event => {
          if (event.source !== frame.contentWindow || event.data?.type !== "app:announcement:size") return;
          const height = Number(event.data.height);
          if (!Number.isFinite(height) || height < 0) return;
          frame.style.height =
            Math.min(Math.max(100, Math.ceil(height + 2)), Math.max(140, window.innerHeight * 0.58)) + "px";
        };
        const observer = new MutationObserver(sendTheme);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
        window.addEventListener("message", resize);
        frame.addEventListener("load", sendTheme);
        element.addEventListener(
          "hidden.bs.modal",
          () => {
            window.removeEventListener("message", resize);
            observer.disconnect();
          },
          { once: true }
        );
        frame.srcdoc = "<!doctype html>" + doc.documentElement.outerHTML;
        frame.removeAttribute("data-announcement-document");
      }
      if (!window.bootstrap?.Modal) {
        element.remove();
        throw new Error(App.t("frontend.scripts.bootstrap_modal_is_unavailable"));
      }
      const modal = window.bootstrap.Modal.getOrCreateInstance(element);
      element.addEventListener(
        "hidden.bs.modal",
        () => {
          modal.dispose();
          element.remove();
        },
        { once: true }
      );
      modal.show();
      return { id: payload.id, element, modal };
    }
  });
})();

const SITE_ANNOUNCEMENT_STORAGE = "site_announcement_snooze";
let siteAnnouncementShownVersion = 0;

function siteAnnouncementSuppressed(version) {
  try {
    const value = JSON.parse(localStorage.getItem(SITE_ANNOUNCEMENT_STORAGE) || "null");
    return value && Number(value.version) === Number(version) && Number(value.until) > Date.now();
  } catch {
    return false;
  }
}

async function showSiteAnnouncement() {
  const announcement = typeof config !== "undefined" ? config?.site?.announcement : null;
  const version = Number(announcement?.version || 0);
  if (!announcement?.enabled || !version || siteAnnouncementSuppressed(version)) return;
  if (siteAnnouncementShownVersion === version) return;
  if (location.pathname.startsWith("/admin") || location.pathname.startsWith("/auth/")) return;
  if (!window.App?.loadModal) return;
  siteAnnouncementShownVersion = version;
  try {
    await App.loadModal("site", "announcement");
  } catch (error) {
    siteAnnouncementShownVersion = 0;
    console.error("Unable to load site announcement", error);
  }
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-announcement-snooze]");
  if (!button) return;
  const modal = button.closest("[data-site-announcement]");
  const days = Number(button.dataset.announcementSnooze);
  const version = Number(modal?.dataset.announcementVersion || 0);
  if (![1, 3].includes(days) || !version) return;
  try {
    localStorage.setItem(
      SITE_ANNOUNCEMENT_STORAGE,
      JSON.stringify({
        version,
        until: Date.now() + days * 24 * 60 * 60 * 1000
      })
    );
  } catch {}
  if (modal && window.bootstrap?.Modal) {
    window.bootstrap.Modal.getOrCreateInstance(modal).hide();
  }
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", showSiteAnnouncement, { once: true });
} else {
  window.setTimeout(showSiteAnnouncement, 0);
}
window.addEventListener("app:page-loaded", showSiteAnnouncement);

// Legacy .load-modal trigger -> current fragment modal API.
function parseLegacyModalData(value) {
  if (!value) return {};
  return String(value)
    .split("|")
    .reduce((data, pair) => {
      const separator = pair.indexOf(":");
      if (separator < 0) return data;
      const key = pair.slice(0, separator).trim();
      if (!key) return data;
      data[key] = pair.slice(separator + 1).trim();
      return data;
    }, {});
}

document.addEventListener("click", async event => {
  const trigger = event.target.closest(".load-modal");
  if (!trigger) return;
  event.preventDefault();

  const [type, action] = String(trigger.getAttribute("modal-url") || "")
    .split(",")
    .map(value => value.trim());

  if (!type || !action) return;

  const data = parseLegacyModalData(trigger.getAttribute("modal-data"));
  trigger.disabled = true;
  try {
    await App.loadModal(type, action, data);
  } catch (error) {
    console.error("Unable to load modal", error);
  } finally {
    trigger.disabled = false;
  }
});

// Legacy Metronic form IDs -> current backend APIs.
document.addEventListener("click", async event => {
  const button = event.target.closest("[data-resend-verification]");
  if (!button || button.disabled) return;
  button.disabled = true;
  let sent = false;
  try {
    const result = await App.request("/api/auth/email/verification/send", { method: "POST", body: {} });
    App.toast(result.message);
    sent = true;
  } catch (error) {
    App.toast(error.message, true);
  } finally {
    if (sent)
      window.setTimeout(() => {
        button.disabled = false;
      }, 60_000);
    else button.disabled = false;
  }
});

document.addEventListener("click", async event => {
  const link = event.target.closest("[data-app-logout]");
  if (!link) return;
  event.preventDefault();
  try {
    await App.request("/api/auth/logout", { method: "POST" });
  } finally {
    location.href = "/auth/login";
  }
});

function safeAuthRedirect(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value))
    return "/";
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}

function postLoginRedirect(result, fallback) {
  if (result?.data?.user && result.data.user.emailVerification?.verified !== true) return "/auth/verify-email";
  return result?.data?.user?.accountControl?.forcePasswordChange === true
    ? "/profile?tab=security&forcePassword=1"
    : safeAuthRedirect(fallback);
}

function continueLogin(result) {
  const redirect = safeAuthRedirect(result?.data?.redirect || new URLSearchParams(location.search).get("redirect"));
  if (result?.data?.requiresLoginApproval) {
    sessionStorage.setItem("auth_approval_challenge", result.data.challenge);
    sessionStorage.setItem("auth_approval_redirect", redirect);
    location.href = "/auth/login?approval=1";
  } else if (result?.data?.requiresTwoFactor) {
    sessionStorage.setItem("auth_2fa_challenge", result.data.challenge);
    sessionStorage.setItem("auth_2fa_redirect", redirect);
    location.href = "/auth/login?2fa=1";
  } else {
    sessionStorage.removeItem("auth_login_remember");
    location.href = postLoginRedirect(result, redirect);
  }
}

// Manual email-code entry and automatic approval checks share one in-flight request.
let loginApprovalInFlight = null;
let loginApprovalComplete = false;
const rememberedLogin = () => sessionStorage.getItem("auth_login_remember") === "1";

async function completeLoginApproval(code) {
  if (loginApprovalComplete) return null;
  if (loginApprovalInFlight) {
    await loginApprovalInFlight;
    return code ? completeLoginApproval(code) : null;
  }
  const challenge = sessionStorage.getItem("auth_approval_challenge");
  if (!challenge) {
    location.href = "/auth/login";
    return null;
  }
  loginApprovalInFlight = (async () => {
    try {
      const result = await App.request("/api/auth/login/approval", {
        method: "POST",
        body: { challenge, code: code || undefined, remember: rememberedLogin() }
      });
      if (!result?.data?.requiresLoginApproval) {
        loginApprovalComplete = true;
        const redirect = sessionStorage.getItem("auth_approval_redirect");
        sessionStorage.removeItem("auth_approval_challenge");
        sessionStorage.removeItem("auth_approval_redirect");
        sessionStorage.removeItem("auth_login_remember");
        location.replace(postLoginRedirect(result, redirect));
      }
      return result;
    } finally {
      loginApprovalInFlight = null;
    }
  })();
  return loginApprovalInFlight;
}

document.addEventListener("submit", async event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const path = location.pathname;
  const isLogin = form.id === "kt_sign_in_form" && path === "/auth/login";
  const isRegister = form.id === "kt_sign_up_form" && path === "/auth/register";
  const isPassword =
    form.id === "kt_sign_in_form" && (path === "/auth/forgot-password" || path === "/auth/reset-password");
  if (!isLogin && !isRegister && !isPassword) return;
  event.preventDefault();
  if (form.dataset.authBusy === "1") return;
  form.dataset.authBusy = "1";
  const data = Object.fromEntries(new FormData(form).entries());
  const twoFactorMode = isLogin && new URLSearchParams(location.search).get("2fa") === "1";
  if (twoFactorMode) {
    form.querySelector("[data-2fa-login]")?.classList.remove("d-none");
    for (const input of form.querySelectorAll('input[name="username"], input[name="password"]')) {
      input.closest(".fv-row")?.classList.add("d-none");
    }
  }
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  const passkeyButton = form.querySelector("[data-passkey-login]");
  if (passkeyButton) passkeyButton.disabled = true;
  try {
    if (form.hasAttribute("data-auth-validation") && App.forms && !(await App.forms.validate(form))) return;
    if (isLogin) {
      if (new URLSearchParams(location.search).get("approval") === "1") {
        const result = await completeLoginApproval(data.approvalCode);
        if (result?.data?.requiresLoginApproval)
          App.toast(form.querySelector("[data-login-approval]")?.dataset.waiting);
        return;
      }
      if (twoFactorMode) {
        const challenge = sessionStorage.getItem("auth_2fa_challenge");
        if (!challenge) {
          location.href = "/auth/login";
          return;
        }
        const result = await App.request("/api/auth/login/2fa", {
          method: "POST",
          body: { challenge, code: data.twoFactorCode, remember: rememberedLogin() }
        });
        if (result?.data?.requiresLoginApproval) {
          sessionStorage.setItem("auth_approval_challenge", result.data.challenge);
          sessionStorage.setItem(
            "auth_approval_redirect",
            safeAuthRedirect(sessionStorage.getItem("auth_2fa_redirect"))
          );
          sessionStorage.removeItem("auth_2fa_challenge");
          sessionStorage.removeItem("auth_2fa_redirect");
          location.href = "/auth/login?approval=1";
          return;
        }
        sessionStorage.removeItem("auth_2fa_challenge");
        const redirect = sessionStorage.getItem("auth_2fa_redirect");
        sessionStorage.removeItem("auth_2fa_redirect");
        sessionStorage.removeItem("auth_login_remember");
        location.href = postLoginRedirect(result, redirect);
        return;
      }
      if (await window.AuthMethods?.submitTelegram(data)) return;
      const captchaToken = (await window.AuthMethods?.captchaToken()) || "";
      const remember = data.remember === "on";
      sessionStorage.setItem("auth_login_remember", remember ? "1" : "0");
      const result = await App.request("/api/auth/login", {
        method: "POST",
        body: { identifier: data.username, password: data.password, captchaToken, remember }
      });
      continueLogin(result);
    } else if (isRegister) {
      const consent = form.querySelector('[name="privacyConsent"]');
      if (consent?.checked !== true) {
        consent?.focus();
        throw new Error(App.t("auth.registration_consent_required"));
      }
      const captchaToken = (await window.AuthMethods?.captchaToken()) || "";
      const result = await App.request("/api/auth/register", {
        method: "POST",
        body: {
          name: data.username,
          username: data.username,
          email: data.email,
          password: data.password,
          confirmPassword: data["confirm-password"],
          privacyConsent: consent.checked === true,
          captchaToken
        }
      });
      location.href = result?.data?.requiresEmailVerification ? "/auth/verify-email?sent=1" : "/auth/login";
    } else if (path === "/auth/forgot-password") {
      const captchaToken = await window.AuthMethods.captchaToken();
      await App.request("/api/auth/password/forgot", {
        method: "POST",
        body: { identifier: data.username, captchaToken }
      });
      window.AuthMethods.resetCaptcha();
      App.toast(form.dataset.successMessage);
    } else {
      await App.request("/api/auth/password/reset", {
        method: "POST",
        body: {
          token: new URLSearchParams(location.search).get("token"),
          password: data.password,
          confirmPassword: data.confirmPassword
        }
      });
      location.href = "/auth/login";
    }
  } catch (error) {
    App.toast(error.message, true);
    window.AuthMethods?.resetCaptcha(error);
    if ((isLogin && !twoFactorMode && !new URLSearchParams(location.search).has("approval")) || isRegister)
      await window.AuthMethods?.refresh(data.username).catch(() => {});
  } finally {
    delete form.dataset.authBusy;
    if (button) button.disabled = isRegister && form.dataset.registrationClosed === "1";
    if (passkeyButton) passkeyButton.disabled = !window.App?.passkeys?.supported();
  }
});

// Show why a previously signed-in browser was returned to login.
if (location.pathname === "/auth/login" && sessionStorage.getItem("auth_session_replaced") === "1") {
  sessionStorage.removeItem("auth_session_replaced");
  const form = document.querySelector("#kt_sign_in_form");
  if (form) {
    App.toast(App.t("frontend.scripts.your_login_session_has_ended_please_sign_in_again"), true);
  }
}

// Reveal the 2FA challenge UI before submit when returning from the password step.
if (location.pathname === "/auth/login" && new URLSearchParams(location.search).get("2fa") === "1") {
  const form = document.querySelector("#kt_sign_in_form");
  form?.querySelector("[data-2fa-login]")?.classList.remove("d-none");
  for (const input of form?.querySelectorAll('input[name="username"], input[name="password"]') || []) {
    input.closest(".fv-row")?.classList.add("d-none");
  }
  for (const element of document.querySelectorAll("[data-hide-in-2fa]")) {
    element.classList.add("d-none");
  }
  const title = form?.querySelector("[data-login-title]");
  if (title) title.textContent = title.getAttribute("data-login-title-2fa") || title.textContent;
}

// Shared live connection for presence and authenticated notifications.
(() => {
  const isAuthenticated = document.body?.dataset.appAuthenticated === "true";
  const consented = () => document.cookie.split(";").some(item => item.trim() === "qit_cookie_consent=v1_analytics");
  let trackingEnabled = config?.analytics?.enabled !== false && consented();
  let activeVisitId = String(config?.analytics?.visitId || "");
  let activePath = location.pathname;
  let heartbeat = null;
  let combinedActivity = false;
  let initialClient = null;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";

  // Request only the two device fields on a consented visit. Older browsers and
  // privacy settings can omit either one. Never hold up the socket handshake.
  let deviceHints = null;
  async function readDeviceHints() {
    if (!trackingEnabled || !activeVisitId || !navigator.userAgentData?.getHighEntropyValues || deviceHints) return;
    const current = (deviceHints = {});
    try {
      const { model, platformVersion } = await navigator.userAgentData.getHighEntropyValues([
        "model",
        "platformVersion"
      ]);
      if (current !== deviceHints || !trackingEnabled || !consented() || (!model && !platformVersion)) return;
      Object.assign(current, { model, platformVersion });
      if (socket.connected && activeVisitId) sendActivity("analytics:heartbeat");
    } catch {
      // Client Hints may be denied by the browser's permissions policy.
    }
  }
  const clientInfo = () => {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
    return {
      screenWidth: screen?.width,
      screenHeight: screen?.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      pixelRatio: window.devicePixelRatio,
      colorDepth: screen?.colorDepth,
      timezone,
      language: navigator.language || "",
      timezoneOffset: new Date().getTimezoneOffset(),
      platform: navigator.userAgentData?.platform || navigator.platform || "",
      ...(trackingEnabled && activeVisitId && deviceHints),
      vendor: navigator.vendor || "",
      cookieEnabled: navigator.cookieEnabled === true,
      online: navigator.onLine !== false,
      touchPoints: navigator.maxTouchPoints || 0,
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      deviceMemory: navigator.deviceMemory || null,
      connection: {
        effectiveType: connection.effectiveType || "",
        downlink: connection.downlink ?? null,
        rtt: connection.rtt ?? null,
        saveData: connection.saveData === true
      }
    };
  };

  const analyticsPayload = () => ({
    visible: !document.hidden,
    visitId: activeVisitId,
    path: activePath,
    pageTitle: document.title,
    client: clientInfo()
  });

  // notifications.js owns the initial inbox request even when the live connection is unavailable.
  if (typeof window.io !== "function") return App.productionUpdate?.attach(null);

  const approvalMode =
    location.pathname === "/auth/login" && new URLSearchParams(location.search).get("approval") === "1";
  const socket = window.io({
    auth: {
      scopedAdminFeeds: true,
      loginApproval: approvalMode,
      maintenanceLogin: /^\/(?:auth\/)?(?:login|forgot-password|reset-password)$/.test(location.pathname)
    },
    ...(approvalMode ? { transports: ["websocket"] } : {})
  });
  window.App.socket = socket;
  void readDeviceHints();
  // Only one admin view owns the panel. Discard stale cleanup and never queue
  // intermediate selections while offline. User presence consists of deltas,
  // so keep those while the Users screen is mounted even in a hidden tab.
  let feedRevision = 0;
  let currentFeed = null;
  function syncAdminFeed() {
    if (!socket.connected) return;
    const feed = currentFeed && (!document.hidden || currentFeed.name === "users") ? currentFeed.name : null;
    socket.emit("admin:feed", { feed, revision: ++feedRevision });
  }
  App.watchAdminFeed = (name, resume) => {
    const owner = { name };
    currentFeed = owner;
    const visible = () => {
      if (currentFeed !== owner || name === "users") return;
      syncAdminFeed();
      if (!document.hidden && socket.connected) resume?.();
    };
    const reconnect = () => {
      if (currentFeed === owner) syncAdminFeed();
    };
    socket.on("connect", reconnect);
    document.addEventListener("visibilitychange", visible);
    syncAdminFeed();
    return () => {
      socket.off("connect", reconnect);
      document.removeEventListener("visibilitychange", visible);
      if (currentFeed !== owner) return;
      currentFeed = null;
      syncAdminFeed();
    };
  };
  App.productionUpdate?.attach(socket);
  let maintenanceClock;
  const maintenance = document.createElement("div");
  maintenance.className = "alert alert-warning text-center text-break fw-semibold m-0 rounded-0";
  maintenance.setAttribute("role", "status");
  socket.on("release:maintenance", data => {
    clearInterval(maintenanceClock);
    const tick = () => {
      if (!Number.isFinite(data?.until) || data.until <= Date.now()) {
        clearInterval(maintenanceClock);
        maintenance.remove();
        return;
      }
      const seconds = Math.max(0, Math.ceil((data.due - Date.now()) / 1000));
      maintenance.textContent =
        seconds > 0 ? App.t("frontend.maintenance_countdown", { seconds }) : App.t("frontend.maintenance_warning");
      if (!maintenance.isConnected) document.body.prepend(maintenance);
    };
    tick();
    if (maintenance.isConnected) maintenanceClock = setInterval(tick, 1000);
  });
  let addonCatalogGeneration = 0;
  async function refreshAddonRegistry(onConnect = false) {
    if (!isAuthenticated) return;
    const generation = ++addonCatalogGeneration;
    const root = document.querySelector("[data-addon-page]");
    if (
      !root &&
      !document.querySelector(
        "[data-user-addons-submenu], [data-addon-catalog], [data-addon-manage], [data-mobile-dashboard]"
      )
    )
      return;
    try {
      // Share one authorized read for shortcuts, directory and the active revision.
      const catalog =
        App.addonCatalog?.(!onConnect || addonsConnected) ??
        App.request("/api/addons", { signal: App.pageLifecycle().signal });
      window.dispatchEvent(new CustomEvent("addons:changed", { detail: { catalog, onConnect } }));
      const response = await catalog;
      if (
        !root ||
        generation !== addonCatalogGeneration ||
        !root.isConnected ||
        root !== document.querySelector("[data-addon-page]")
      )
        return;
      const item = (response?.data || []).find(item => item.id === root.dataset.addonPage);
      if (!item || item.navigation?.revision !== root.dataset.addonRevision) {
        App.unmountAddon(root);
        root.querySelector("[data-addon-mount]")?.replaceChildren();
        await App.navigate("/addons/manage", { replace: true });
      }
    } catch (_) {
      // A failed synchronization cannot assert revocation; server guards still fail closed.
    }
  }
  let limitsPending = false,
    limitsAgain = false,
    addonsConnected = false;
  async function refreshAddonLimits(message = {}) {
    if (!isAuthenticated) return;
    const root = document.querySelector("[data-addon-page]");
    if (
      !root ||
      root.dataset.addonPage === "file-manager" ||
      (message.id && message.id !== "*" && message.id !== root.dataset.addonPage)
    )
      return;
    if (limitsPending) {
      limitsAgain = true;
      return;
    }
    limitsPending = true;
    try {
      const response = await App.request("/api/addons/" + encodeURIComponent(root.dataset.addonPage) + "/limits");
      if (!root.isConnected) return;
      for (const script of root.querySelectorAll("[data-addon-limits-json]"))
        script.textContent = JSON.stringify(response.data);
      for (const input of root.querySelectorAll("[data-addon-limit-key]")) {
        const attribute = input.dataset.addonLimitAttribute || "max";
        if (!["max", "maxlength"].includes(attribute)) continue;
        const value =
          App.addonLimit(input.closest("[data-addon-page]"), input.dataset.addonLimitKey, Infinity) /
          (Number(input.dataset.addonLimitScale) || 1);
        if (Number.isFinite(value) && (attribute !== "maxlength" || value <= 2147483647))
          input.setAttribute(attribute, String(value));
        else input.removeAttribute(attribute);
      }
      root.dispatchEvent(new CustomEvent("addon:limits-changed", { detail: response.data }));
    } catch {
      /* Keep the last rendered constraints; the server enforces the current policy. */
    } finally {
      limitsPending = false;
      if (limitsAgain) {
        limitsAgain = false;
        refreshAddonLimits();
      }
    }
  }
  socket.on("addons:limits-changed", refreshAddonLimits);
  socket.on("connect", () => {
    if (addonsConnected) refreshAddonLimits();
    refreshAddonRegistry(true);
    addonsConnected = true;
  });
  socket.on("addons:registry-changed", () => refreshAddonRegistry());
  const syncConsent = () => {
    const enabled = config?.analytics?.enabled !== false && consented();
    if (enabled === trackingEnabled) return;
    trackingEnabled = enabled;
    deviceHints = null;
    activeVisitId = "";
    if (!enabled && socket.connected) socket.emit("analytics:revoke");
    // Renew handshake cookies without changing the authentication session.
    socket.disconnect().connect();
  };
  window.addEventListener("app:cookie-preference", () => {
    syncConsent();
    try {
      localStorage.setItem("qit-consent-revision", String(Date.now()));
    } catch {}
  });
  window.addEventListener("storage", event => {
    if (event.key === "qit-consent-revision") syncConsent();
  });
  function sendActivity(event) {
    if (!socket.connected) return;
    const track = trackingEnabled && Boolean(activeVisitId);
    if (!isAuthenticated && !track) return;
    const payload = track ? analyticsPayload() : { path: activePath, client: clientInfo() };
    if (isAuthenticated) {
      if (event === "analytics:hello" && typeof socket.timeout === "function") {
        // An older node can ignore the acknowledgement. Until it answers,
        // send both legacy events, including on the first frame after a reconnect.
        const id = socket.id;
        socket.timeout(5000).emit("auth:activity", payload, (error, capabilities) => {
          if (error || !socket.connected || socket.id !== id) return;
          combinedActivity = capabilities?.combined === true;
          if (capabilities?.initialClient) initialClient = JSON.stringify(payload.client);
        });
      } else {
        const compact = initialClient && initialClient === JSON.stringify(payload.client);
        const activity = compact ? { ...payload, client: undefined, useInitialClient: true } : payload;
        if (track && combinedActivity) {
          socket.emit("auth:activity", { ...activity, trackVisit: true });
          return;
        }
        socket.emit("auth:activity", activity);
      }
    }
    if (track) socket.emit(event, payload);
  }

  window.App.setAnalyticsVisitId = (visitId, path = location.pathname) => {
    const leaving = trackingEnabled && socket.connected && activeVisitId;
    if (leaving) socket.emit("analytics:leave", analyticsPayload());
    const reconnect = trackingEnabled && !activeVisitId && visitId;
    activeVisitId = String(visitId || "");
    void readDeviceHints();
    try {
      activePath = new URL(String(path || location.pathname), location.origin).pathname;
    } catch {
      activePath = location.pathname;
    }
    if (reconnect) return socket.disconnect().connect();
    if (leaving && !activeVisitId) socket.emit("analytics:page", {});
    sendActivity("analytics:page");
  };

  socket.on("connect", () => {
    if (isAuthenticated) window.dispatchEvent(new Event("notifications:refresh"));
    combinedActivity = false;
    initialClient = null;
    sendActivity("analytics:hello");
    clearInterval(heartbeat);
    if (isAuthenticated || (trackingEnabled && activeVisitId))
      heartbeat = setInterval(() => {
        syncConsent();
        sendActivity("analytics:heartbeat");
      }, 15000);
  });

  socket.on("disconnect", () => {
    combinedActivity = false;
    initialClient = null;
    clearInterval(heartbeat);
    heartbeat = null;
  });

  socket.on("auth:session-replaced", () => {
    if (!isAuthenticated || location.pathname === "/auth/login") return;
    sessionStorage.setItem("auth_session_replaced", "1");
    location.replace("/auth/login");
  });

  socket.on("notifications:refresh", () => {
    if (isAuthenticated) window.dispatchEvent(new Event("notifications:refresh"));
  });
  socket.on("notification:new", item => {
    if (isAuthenticated) window.dispatchEvent(new CustomEvent("notification:new", { detail: item }));
  });

  socket.on("analytics:online", data => {
    window.dispatchEvent(new CustomEvent("analytics:online", { detail: data }));
  });

  document.addEventListener("visibilitychange", () => {
    syncConsent();
    if (trackingEnabled && activeVisitId && socket.connected) socket.emit("analytics:heartbeat", analyticsPayload());
  });

  let resumePageSocket = false;
  window.addEventListener("pagehide", () => {
    clearTimeout(resizeTimer);
    if (trackingEnabled && activeVisitId && socket.connected) socket.emit("analytics:leave", analyticsPayload());
    // A frozen document may keep its socket alive in the back/forward cache.
    // Release this page's transport without changing the sign-in session.
    resumePageSocket = true;
    socket.disconnect();
  });
  window.addEventListener("pageshow", event => {
    if (!event.persisted || !resumePageSocket) return;
    resumePageSocket = false;
    syncConsent();
    socket.connect();
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (!trackingEnabled || !activeVisitId || !socket.connected) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (trackingEnabled && activeVisitId && socket.connected) socket.emit("analytics:heartbeat", analyticsPayload());
    }, 500);
  });
})();

// Keep the Metronic theme switcher on-page and make System mode follow OS changes live.
(() => {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  if (!media) return;
  const valid = value => ["light", "dark", "system"].includes(value);
  const preference = () => {
    const stored = localStorage.getItem("data-bs-theme");
    if (valid(stored)) return stored;
    const configured = typeof config !== "undefined" ? config?.site?.theme : "system";
    return valid(configured) ? configured : "system";
  };
  let selectedPreference = document.documentElement.getAttribute("data-bs-theme-mode") || preference();
  const apply = mode => {
    const selected = valid(mode) ? mode : "system";
    selectedPreference = selected;
    localStorage.setItem("data-bs-theme", selected);
    const effective = selected === "system" ? (media.matches ? "dark" : "light") : selected;
    document.documentElement.setAttribute("data-bs-theme-mode", selected);
    document.documentElement.setAttribute("data-bs-theme", effective);
    document.querySelectorAll('[data-kt-element="mode"][data-kt-value]').forEach(item => {
      const active = item.dataset.ktValue === selected;
      item.classList.toggle("active", active);
      if (item.matches("[data-theme-mobile-option]")) item.setAttribute("aria-pressed", String(active));
    });
  };

  apply(selectedPreference);
  // Metronic initializes at DOMContentLoaded; restore the chosen mode after its effective-color write.
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", () => apply(selectedPreference), { once: true });
  document.addEventListener("click", event => {
    const item = event.target.closest('[data-kt-element="mode"][data-kt-value]');
    if (!item) return;
    event.preventDefault();
    const mode = item.dataset.ktValue;
    if (!valid(mode)) return;
    localStorage.setItem("data-bs-theme", mode);
    apply(mode);
  });
  const syncSystem = () => {
    if (selectedPreference === "system") apply("system");
  };
  if (typeof media.addEventListener === "function") media.addEventListener("change", syncSystem);
  else media.addListener?.(syncSystem);
})();

// Show the approval step on initial load without submitting password/2FA again.
(() => {
  if (location.pathname !== "/auth/login" || new URLSearchParams(location.search).get("approval") !== "1") return;
  const form = document.querySelector("#kt_sign_in_form");
  const panel = form?.querySelector("[data-login-approval]");
  if (!panel) return;
  if (!sessionStorage.getItem("auth_approval_challenge")) {
    location.href = "/auth/login";
    return;
  }
  panel.classList.remove("d-none");
  form.querySelectorAll('input[name="username"], input[name="password"]').forEach(input => {
    input.required = false;
    input.closest(".fv-row")?.classList.add("d-none");
  });
  form.querySelectorAll("[data-hide-in-2fa], [data-2fa-login]").forEach(element => element.classList.add("d-none"));
  const title = form.querySelector("[data-login-title]");
  if (title) title.textContent = panel.dataset.waitTitle;
  const socket = App.socket;
  let timer;
  let ended = false;
  const fail = () => {
    if (ended || loginApprovalComplete) return;
    ended = true;
    clearTimeout(timer);
    sessionStorage.removeItem("auth_approval_challenge");
    sessionStorage.removeItem("auth_approval_redirect");
    App.toast(panel.dataset.invalid, true);
    form.querySelector('[type="submit"]').disabled = true;
  };
  const receive = async result => {
    if (ended || loginApprovalComplete || !result) return;
    if (result.expiresAt) {
      clearTimeout(timer);
      timer = setTimeout(fail, Math.max(0, new Date(result.expiresAt).getTime() - Date.now()));
    }
    if (result.state === "approved") {
      try {
        await completeLoginApproval();
      } catch (error) {
        if ([401, 403].includes(error.status)) fail();
        else App.toast(error.message, true);
      }
    } else if (["rejected", "expired", "invalid"].includes(result.state)) fail();
  };
  const watch = () => {
    const challenge = sessionStorage.getItem("auth_approval_challenge");
    if (!ended && !loginApprovalComplete && challenge && socket?.connected)
      socket.emit("auth:approval-watch", { challenge }, receive);
  };
  socket?.on("connect", watch);
  socket?.on("auth:approval-state", receive);
  if (socket?.connected) watch();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) watch();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) watch();
  });
  panel.querySelector("[data-login-restart]")?.addEventListener("click", () => {
    ended = true;
    clearTimeout(timer);
    sessionStorage.removeItem("auth_approval_challenge");
    sessionStorage.removeItem("auth_approval_redirect");
  });
})();
