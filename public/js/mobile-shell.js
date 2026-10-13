"use strict";
/**
 * Lightweight mobile navigation state for the persistent Metronic shell.
 * All links use the existing AJAX router in scripts.js; this module never
 * fetches pages or touches backend APIs.
 */
(() => {
  const nav = document.querySelector("[data-mobile-bottom-nav]");
  if (!nav || nav.dataset.ready) return;
  nav.dataset.ready = "1";

  function activeTab(value) {
    const url = new URL(value || location.href, location.origin);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/" || path === "/app") return "home";
    if (path === "/addons" || path.startsWith("/addons/")) return "addons";
    if (path === "/profile") {
      return url.searchParams.get("tab") === "notifications" || url.searchParams.has("notifications")
        ? "notifications"
        : "profile";
    }
    return "";
  }

  function render(url) {
    const selected = activeTab(url);
    for (const link of nav.querySelectorAll("[data-mobile-tab]")) {
      const active = Boolean(selected) && link.dataset.mobileTab === selected;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  // Reuse the real notification inbox in Metronic instead of sending users
  // to the profile notification-preferences screen.
  const notificationTab = nav.querySelector('[data-mobile-tab="notifications"]');
  notificationTab?.addEventListener("click", event => {
    const headerBell = document.querySelector("[data-notification-toggle]");
    if (!headerBell) return;
    // Bootstrap's outside-click handler must not close the menu immediately.
    event.stopPropagation();
    headerBell.click();
    headerBell.focus();
  });

  // app:page-loaded fires before scripts.js pushes history, so use detail.url.
  window.addEventListener("app:page-loaded", event => render(event.detail?.url));
  window.addEventListener("app:section-loaded", event => render(event.detail?.url || location.href));
  window.addEventListener("popstate", () => render(location.href));
  render(location.href);
})();
