"use strict";
/** M3.1: Metronic mobile navigation and a non-modal notification screen above the persistent tabs. */
(() => {
  const nav = document.querySelector("[data-mobile-bottom-nav]");
  if (!nav || nav.dataset.ready) return;
  nav.dataset.ready = "1";

  const notificationTab = nav.querySelector('[data-mobile-tab="notifications"]');
  const inbox = document.querySelector("[data-notification-center]");
  const menu = inbox?.querySelector(".notification-menu");
  const toggle = inbox?.querySelector("[data-notification-toggle]");
  const mobile = window.matchMedia("(max-width: 991.98px)");
  const root = document.getElementById("kt_app_root");
  let overlay = null;
  let rootWasInert = false;

  function activeTab(value) {
    const url = new URL(value || location.href, location.origin);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/" || path === "/app") return "home";
    if (path === "/addons" || path.startsWith("/addons/")) return "addons";
    if (path === "/profile") return "profile";
    if (path === "/admin" || path.startsWith("/admin/")) return "admin";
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

  function closeNotifications(restoreFocus = true) {
    if (!overlay) return;
    // Keep the *same* dropdown, preserving all read/approval/push listeners.
    if (menu && inbox) inbox.append(menu);
    overlay.remove();
    overlay = null;
    document.body.classList.remove("mobile-notifications-open");
    if (root) root.inert = rootWasInert;
    notificationTab?.setAttribute("aria-expanded", "false");
    render(location.href);
    // A touch tap can leave the notification tab hovered/focused after closing,
    // producing a second highlight beside the true active navigation item.
    if (restoreFocus) {
      const activeLink = [...nav.querySelectorAll("[data-mobile-tab]")].find(
        link => link.getAttribute("aria-current") === "page"
      );
      (activeLink || notificationTab)?.focus({ preventScroll: true });
    } else if (document.activeElement === notificationTab) {
      notificationTab.blur();
    }
  }
  function openNotifications() {
    if (!mobile.matches || !inbox || !menu || overlay) return;
    if (window.bootstrap?.Dropdown && toggle) window.bootstrap.Dropdown.getInstance(toggle)?.hide();
    overlay = document.createElement("section");
    overlay.className = "mobile-notifications-layer";
    overlay.setAttribute("role", "dialog");
    // Non-modal: the persistent footer must remain clickable and keyboard accessible.
    overlay.setAttribute("aria-modal", "false");
    overlay.setAttribute("aria-labelledby", "mobile-notifications-heading");
    overlay.append(menu);
    document.body.append(overlay);
    rootWasInert = Boolean(root?.inert);
    if (root) root.inert = true;
    document.body.classList.add("mobile-notifications-open");
    notificationTab?.setAttribute("aria-expanded", "true");
    render(location.href);
    window.dispatchEvent(new Event("notifications:refresh"));
    const heading = overlay.querySelector("#mobile-notifications-heading");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }

  notificationTab?.addEventListener("click", event => {
    if (!mobile.matches) return;
    event.preventDefault();
    if (overlay) closeNotifications();
    else openNotifications();
  });

  nav.addEventListener("click", event => {
    if (!overlay || event.target.closest('[data-mobile-tab="notifications"]')) return;
    if (event.target.closest("a[href]")) closeNotifications(false);
  });

  mobile.addEventListener?.("change", () => {
    if (!mobile.matches) closeNotifications(false);
  });
  document.addEventListener("keydown", event => {
    if (overlay && event.key === "Escape") {
      event.preventDefault();
      closeNotifications();
    }
  });

  // Use the same unread status and badge state as the existing inbox.
  const status = menu?.querySelector("[data-notification-status]");
  if (status?.id) notificationTab?.setAttribute("aria-describedby", status.id);
  const badge = inbox?.querySelector("[data-notification-count]");
  const mobileBadge = nav.querySelector("[data-mobile-notification-count]");
  if (badge && mobileBadge) {
    const syncBadge = () => (mobileBadge.hidden = badge.hidden);
    new MutationObserver(syncBadge).observe(badge, { attributeFilter: ["hidden"] });
    syncBadge();
  }

  // app:page-loaded now fires after the router commits history.
  window.addEventListener("app:page-loaded", event => {
    closeNotifications(false);
    render(event.detail?.url);
  });
  window.addEventListener("app:section-loaded", event => render(event.detail?.url || location.href));
  window.addEventListener("popstate", () => {
    closeNotifications(false);
    render(location.href);
  });
  render(location.href);
})();
