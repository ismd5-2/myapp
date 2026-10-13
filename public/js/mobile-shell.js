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
    const selected = overlay ? "notifications" : activeTab(url);
    for (const link of nav.querySelectorAll("[data-mobile-tab]")) {
      const active = Boolean(selected) && link.dataset.mobileTab === selected;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  // Move the *existing* notification inbox into a true viewport overlay on
  // mobile. We preserve its event handlers, AJAX pagination, approvals and
  // Web Push registration; desktop keeps the original Bootstrap dropdown.
  const notificationTab = nav.querySelector('[data-mobile-tab="notifications"]');
  const inbox = document.querySelector("[data-notification-center]");
  const menu = inbox?.querySelector(".notification-menu");
  const toggle = inbox?.querySelector("[data-notification-toggle]");
  const closeButton = menu?.querySelector("[data-mobile-notification-close]");
  const mobile = window.matchMedia("(max-width: 991.98px)");
  const root = document.getElementById("kt_app_root");
  let overlay = null;
  let previouslyFocused = null;
  let rootWasInert = false;
  let navWasInert = false;

  function closeNotifications() {
    if (!overlay) return;
    menu && inbox?.append(menu);
    overlay.remove();
    overlay = null;
    document.body.classList.remove("mobile-notifications-open");
    if (root) root.inert = rootWasInert;
    nav.inert = navWasInert;
    notificationTab?.setAttribute("aria-expanded", "false");
    render(location.href);
    if (previouslyFocused?.isConnected) previouslyFocused.focus();
    previouslyFocused = null;
  }
  function openNotifications(event) {
    if (!mobile.matches || !inbox || !menu || overlay) return;
    event?.preventDefault();
    if (window.bootstrap?.Dropdown && toggle) bootstrap.Dropdown.getInstance(toggle)?.hide();
    previouslyFocused = document.activeElement;
    overlay = document.createElement("div");
    overlay.className = "mobile-notifications-layer";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "mobile-notifications-heading");
    overlay.append(menu);
    document.body.append(overlay);
    rootWasInert = Boolean(root?.inert);
    navWasInert = Boolean(nav.inert);
    if (root) root.inert = true;
    nav.inert = true;
    document.body.classList.add("mobile-notifications-open");
    notificationTab?.setAttribute("aria-expanded", "true");
    render(location.href);
    window.dispatchEvent(new Event("notifications:refresh"));
    closeButton?.focus();
  }
  notificationTab?.addEventListener("click", openNotifications);
  closeButton?.addEventListener("click", closeNotifications);
  mobile.addEventListener?.("change", () => {
    if (!mobile.matches) closeNotifications();
  });
  document.addEventListener("keydown", event => {
    if (!overlay) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeNotifications();
    } else if (event.key === "Tab") {
      const focusable = [
        ...overlay.querySelectorAll("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)")
      ].filter(item => !item.hidden && item.getClientRects().length);
      if (!focusable.length) return;
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  // Reuse the existing badge; never issue a second request just for a counter.
  const badge = inbox?.querySelector("[data-notification-count]");
  const mobileBadge = nav.querySelector("[data-mobile-notification-count]");
  if (badge && mobileBadge) {
    const syncBadge = () => {
      mobileBadge.hidden = badge.hidden;
      mobileBadge.textContent = "";
    };
    new MutationObserver(syncBadge).observe(badge, { attributes: true, childList: true, characterData: true });
    syncBadge();
  }

  // app:page-loaded fires before scripts.js pushes history, so use detail.url.
  window.addEventListener("app:page-loaded", event => render(event.detail?.url));
  window.addEventListener("app:section-loaded", event => render(event.detail?.url || location.href));
  window.addEventListener("popstate", () => render(location.href));
  render(location.href);
})();
