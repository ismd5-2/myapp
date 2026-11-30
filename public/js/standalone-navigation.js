"use strict";
// Native-only adapter for documents which explicitly declare their standalone shell.
// It never fetches fragments, hydrates scripts or replaces another layout's DOM.
(() => {
  if (document.querySelector('meta[name="app-layout"]')?.content !== "standalone" || window.App?.navigate) return;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const configured = document.documentElement.dataset.bsThemeMode || "system";
  let preference = configured;
  try {
    preference = localStorage.getItem("data-bs-theme") || configured;
  } catch (_) {}
  if (!["light", "dark", "system"].includes(preference)) preference = "system";
  const applyTheme = () => {
    document.documentElement.dataset.bsThemeMode = preference;
    document.documentElement.dataset.bsTheme =
      preference === "system" ? (media.matches ? "dark" : "light") : preference;
  };
  applyTheme();
  media.addEventListener("change", applyTheme);

  function target(value) {
    try {
      const url = new URL(value, location.href);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch (_) {
      return null;
    }
  }
  const sameDocument = url =>
    url.origin === location.origin &&
    url.pathname === location.pathname &&
    url.search === location.search &&
    !!url.hash;
  const feedback = url =>
    url.origin === location.origin &&
    !sameDocument(url) &&
    !/^\/(?:api|uploads|storage|js|css|media|plugins|assets|custom|pwa|download|export|\.well-known)(?:\/|$)/i.test(
      url.pathname
    ) &&
    !/\.[a-z0-9]{1,16}$/i.test(url.pathname);
  let failureTimer = null;
  function armFailure(status) {
    clearTimeout(failureTimer);
    failureTimer = setTimeout(() => {
      if (!status.dataset?.slowTitle || status.querySelector("[data-page-loader-error]")) return;
      const card = document.createElement("div");
      card.dataset.pageLoaderError = "1";
      card.setAttribute("data-nosnippet", "");
      card.setAttribute("role", "alert");
      card.className = "app-page-loader-warning card shadow-sm border border-warning";
      const body = document.createElement("div");
      body.className = "card-body text-center p-5";
      const title = document.createElement("h3"),
        detail = document.createElement("p");
      title.textContent = status.dataset.slowTitle;
      detail.textContent = status.dataset.slowDetail;
      body.append(title, detail);
      for (const [label, action] of [
        [status.dataset.reload, () => location.reload()],
        [
          status.dataset.wait,
          () => {
            card.remove();
            armFailure(status);
          }
        ]
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-sm btn-light-primary m-1";
        button.textContent = label;
        button.addEventListener("click", action);
        body.append(button);
      }
      card.append(body);
      status.append(card);
    }, 12000);
  }
  function busy(value) {
    const status = document.querySelector("[data-standalone-navigation-status]");
    if (!status) return;
    document.body.classList.toggle("page-loading", value);
    status.setAttribute("aria-hidden", String(!value));
    status.classList?.toggle("show", value);
    if (value) armFailure(status);
    else {
      clearTimeout(failureTimer);
      status.querySelector?.("[data-page-loader-error]")?.remove();
    }
  }
  async function navigate(value, options = {}) {
    const url = target(value);
    if (!url) return false;
    if (feedback(url)) busy(true);
    if (options.replace) location.replace(url.href);
    else location.assign(url.href);
    return false;
  }
  window.App = Object.assign(window.App || {}, { navigate, loadPage: navigate, navigationMode: "native" });
  // Ordinary anchors retain browser navigation, modifiers, targets and downloads.
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a[data-standalone-navigation]");
    if (
      !link ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      link.hasAttribute("download") ||
      (link.target && link.target !== "_self")
    )
      return;
    const url = target(link.href);
    if (!url || !feedback(url)) return;
    queueMicrotask(() => {
      if (!event.defaultPrevented) busy(true);
    });
  });
  // A document restored by Back/Forward must not retain the departure spinner.
  window.addEventListener("pageshow", () => busy(false));
  window.addEventListener("pagehide", () => busy(false));
})();
