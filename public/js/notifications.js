"use strict";
/** Notification center. */
(() => {
  const root = document.querySelector("[data-notification-center]");
  if (!root || root.dataset.ready || !window.App) return;
  root.dataset.ready = "1";
  const vi = document.documentElement.lang.startsWith("vi");
  const words = {
    empty: App.t("frontend.notifications.no_notifications_yet"),
    unread: App.t("frontend.notifications.unread"),
    justNow: App.t("frontend.notifications.just_now"),
    caughtUp: App.t("frontend.notifications.you_are_all_caught_up"),
    unreadCount: count => App.t("frontend.notifications.unread_notifications", { count: count }),
    enable: App.t("notifications.enable_push"),
    disable: App.t("frontend.notifications.disable_push_notifications"),
    unsupported: App.t("frontend.notifications.push_is_unavailable_in_this_browser_on_iphone_open_the_app_added_"),
    denied: App.t("frontend.notifications.notifications_are_blocked_allow_them_in_your_browser_permissions"),
    enabled: App.t("frontend.notifications.push_enabled_for_this_login_session"),
    disabled: App.t("frontend.notifications.push_disabled"),
    failed: App.t("frontend.notifications.unable_to_load_notifications_try_again")
  };
  const approvalWords = {
    approve: App.t("frontend.notifications.accept"),
    reject: App.t("login_security.reject"),
    details: App.t("login_security.details"),
    confirmApprove: App.t("login_security.confirm_approve"),
    confirmReject: App.t("login_security.confirm_reject"),
    decided: App.t("frontend.notifications.login_request_processed"),
    approved: App.t("login_security.approved"),
    rejected: App.t("login_security.rejected"),
    consumed: App.t("login_security.consumed"),
    expired: App.t("login_security.expired")
  };
  const list = root.querySelector("[data-notification-list]");
  const count = root.querySelector("[data-notification-count]");
  const status = root.querySelector("[data-notification-status]");
  const pushStatus = root.querySelector("[data-push-status]");
  const loadingMore = root.querySelector("[data-notification-loading]");
  const toggle = root.querySelector("[data-push-toggle]");
  const request = async (url, options) => (await App.request(url, options)).data;
  let nextCursor = null,
    loading = false,
    subscribed = false,
    unread = 0,
    revision = 0;
  const opening = new Set();
  let trashMode = false,
    unreadOnly = false,
    trashPage = 1,
    trashTotal = 0;
  const relative = new Intl.RelativeTimeFormat(vi ? "vi" : document.documentElement.lang || "en", {
    numeric: "always"
  });
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    el.textContent = text || "";
    if (cls) el.className = cls;
    return el;
  };
  const readAll = root.querySelector("[data-notification-read-all]");
  const filters = root.querySelector("[data-notification-filters]");
  const search = root.querySelector("[data-notification-search]");
  const categoryToggle = root.querySelector("[data-notification-filter-toggle]");
  const categories = root.querySelector("#notification-categories");
  const views = root.querySelectorAll("[data-notification-view]");
  const loadError = root.querySelector("[data-notification-error]");
  const bell = root.querySelector("[data-notification-toggle]");
  let category = "",
    query = "",
    debounce,
    controller,
    retryAppend = false,
    markingAll = false;

  function updateActions() {
    readAll.hidden = trashMode || Boolean(category || query || search.value.trim());
    readAll.disabled = !unread || markingAll;
  }
  function changeFilter() {
    clearTimeout(debounce);
    query = search.value.trim();
    revision++;
    controller?.abort();
    nextCursor = null;
    trashPage = 1;
    trashTotal = 0;
    // Keep the current rows in place until their replacements are ready.
    // A filter change must not briefly look like an empty inbox.
    list.inert = true;
    list.scrollTop = 0;
    loadError.hidden = true;
    updateActions();
    void refresh();
  }
  for (const tab of views)
    tab.addEventListener("click", event => {
      event.preventDefault();
      if (tab.classList.contains("active")) return;
      for (const link of views) {
        link.classList.toggle("active", link === tab);
        if (link === tab) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      }
      trashMode = tab.dataset.notificationView === "trash";
      unreadOnly = tab.dataset.notificationView === "unread";
      filters.hidden = trashMode;
      changeFilter();
    });
  search.addEventListener("input", () => {
    clearTimeout(debounce);
    updateActions();
    debounce = setTimeout(changeFilter, 300);
  });
  search.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) changeFilter();
  });
  function toggleCategories(show) {
    categories.hidden = !show;
    categoryToggle.setAttribute("aria-expanded", String(show));
  }
  categoryToggle.addEventListener("click", () => toggleCategories(categories.hidden));
  function selectCategory(value) {
    category = value;
    for (const button of categories.children) {
      const selected = button.dataset.notificationCategory === category;
      button.setAttribute("aria-pressed", String(selected));
      if (selected)
        categoryToggle.querySelector("span").textContent = category
          ? button.textContent
          : App.t("notifications.filter");
    }
    categoryToggle.classList.toggle("btn-light-primary", Boolean(category));
    categoryToggle.classList.toggle("btn-light", !category);
    toggleCategories(false);
    categoryToggle.focus({ preventScroll: true });
    changeFilter();
  }
  for (const button of categories.children)
    button.addEventListener("click", () => selectCategory(button.dataset.notificationCategory));
  loadError.querySelector("button").addEventListener("click", () => refresh(retryAppend));
  function closeMenu() {
    window.bootstrap?.Dropdown.getInstance(bell)?.hide();
  }
  root.querySelector("[data-notification-settings]").addEventListener("click", closeMenu);
  function emptyState(message, icon, reset = false) {
    const empty = node("div", "", "text-center py-10 px-4");
    const glyph = node("i", "", "fa-solid fa-" + icon + " fs-2x text-primary mb-4");
    glyph.setAttribute("aria-hidden", "true");
    empty.setAttribute("role", "status");
    empty.append(glyph, node("p", message, "text-gray-600 mb-0"));
    if (reset) {
      const clear = node("button", App.t("notifications.reset"), "btn btn-sm btn-light-primary mt-3");
      clear.type = "button";
      clear.addEventListener("click", () => {
        search.value = "";
        selectCategory("");
        search.focus();
      });
      empty.append(clear);
    }
    list.append(empty);
  }
  function safePath(value) {
    if (
      typeof value !== "string" ||
      !value.startsWith("/") ||
      value.startsWith("//") ||
      /[\\\x00-\x20\x7f]/.test(value)
    )
      return null;
    try {
      return new URL(value, location.origin).origin === location.origin ? value : null;
    } catch {
      return null;
    }
  }
  function updateCount(value) {
    unread = Math.max(0, value);
    count.textContent = unread > 99 ? "99+" : String(unread);
    count.hidden = !unread;
    updateActions();
    status.textContent = unread ? words.unreadCount(unread) : words.caughtUp;
  }
  function relativeTime(value) {
    const elapsed = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
    if (!Number.isFinite(elapsed)) return "";
    if (elapsed < 60) return words.justNow;
    for (const [seconds, unit] of [
      [31536000, "year"],
      [2592000, "month"],
      [86400, "day"],
      [3600, "hour"],
      [60, "minute"]
    ])
      if (elapsed >= seconds) return relative.format(-Math.floor(elapsed / seconds), unit);
    return words.justNow;
  }
  function updateTimes() {
    if (!list.getClientRects().length) return;
    for (const time of list.querySelectorAll("time")) {
      const label = relativeTime(time.dateTime);
      if (time.textContent !== label) time.textContent = label;
    }
  }
  function paintRead(row, read) {
    row.dataset.read = read ? "1" : "0";
    row.classList.toggle("is-unread", !read);
    const indicator = row.querySelector("[data-unread-indicator]");
    indicator.hidden = read;
  }
  function approvalAction(tag, label, icon, style) {
    const control = node(tag, label, "btn btn-sm btn-" + style);
    const glyph = node("i", "", "fa-solid fa-" + icon);
    glyph.setAttribute("aria-hidden", "true");
    control.prepend(glyph);
    return control;
  }
  let approvalExpiry;
  function updateApprovalExpiry() {
    clearTimeout(approvalExpiry);
    const now = Date.now();
    let next = Infinity;
    for (const row of list.querySelectorAll("[data-approval-expires]")) {
      const expires = Number(row.dataset.approvalExpires);
      if (expires > now) {
        next = Math.min(next, expires);
        continue;
      }
      row.querySelectorAll("[data-notification-decision]").forEach(button => button.remove());
      row.prepend(node("span", approvalWords.expired, "badge badge-light"));
      delete row.dataset.approvalExpires;
    }
    if (Number.isFinite(next)) approvalExpiry = setTimeout(updateApprovalExpiry, next - now);
  }
  function groupByDate(value) {
    const today = App.siteTime.localInput(Date.now()).slice(0, 10);
    const yesterday = App.siteTime.addDays(today, -1);
    const date = App.siteTime.localInput(value).slice(0, 10);
    const label =
      date >= today
        ? App.t("notifications.today")
        : date >= yesterday
          ? App.t("notifications.yesterday")
          : App.t("notifications.earlier");
    if (list.lastElementChild?.dataset.day !== label)
      list.append(node("h4", label, "notification-day fs-8 fw-bold text-gray-600 px-5 py-2 m-0"));
    return label;
  }
  function iconButton(label, icon, color) {
    const button = node("button", "", "btn btn-icon btn-sm btn-active-light-" + color);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.append(node("i", "", "fa-regular fa-" + icon));
    return button;
  }
  const groups = {
    security: ["danger", "shield-halved"],
    system: ["primary", "server"],
    account: ["info", "user"],
    messages: ["success", "comment-dots"],
    addons: ["warning", "puzzle-piece"]
  };
  function render(item) {
    const wrapper = node("div", "", "notification-row");
    wrapper.dataset.day = groupByDate(item.createdAt);
    const tools = node("div", "", "notification-tools");
    const mark = item.read
      ? iconButton(App.t("notifications.mark_unread"), "envelope", "primary")
      : iconButton(App.t("notifications.mark_read"), "envelope-open", "primary");
    mark.dataset.notificationMark = item.read ? "unread" : "read";
    tools.append(mark);
    const category = Object.hasOwn(groups, item.category) ? item.category : "system";
    const [color, icon] = groups[category];
    const path = item.data?.approvalMissing ? null : safePath(item.data?.url);
    const box = node("button", "", "notification-item w-100 d-flex align-items-start gap-3 text-start");
    box.type = "button";
    box.dataset.notificationId = item.id;
    box.dataset.hasLink = path ? "1" : "0";
    const sender = item.sender || { type: "system", name: root.dataset.systemName, avatar: root.dataset.systemLogo };
    const user = sender.type === "user";
    const avatar = node("span", "", "symbol symbol-40px symbol-circle flex-shrink-0");
    const fallback = node(
      "span",
      user ? (sender.name || "?").charAt(0).toUpperCase() : "",
      "symbol-label bg-light-" + color + " text-" + color + " fw-bold"
    );
    avatar.setAttribute("aria-hidden", "true");
    if (!user) fallback.append(node("i", "", "fa-solid fa-" + icon + " fs-3 text-" + color));
    avatar.append(fallback);
    const imagePath = safePath(sender.avatar);
    if (imagePath) {
      const image = node("img");
      image.src = imagePath;
      image.alt = "";
      image.loading = "lazy";
      image.className = user ? "object-fit-cover" : "object-fit-contain p-2 bg-body";
      image.addEventListener(
        "error",
        () => {
          image.remove();
          fallback.hidden = false;
        },
        { once: true }
      );
      fallback.hidden = true;
      avatar.append(image);
    }
    const content = node("span", "", "flex-grow-1 min-w-0");
    const badge = node("span", App.t(`notifications.group_${category}`), "badge badge-light-" + color);
    const top = node("span", "", "notification-category d-flex align-items-center gap-1 mb-1");
    top.append(badge);
    const dot = node("span", "", "notification-unread-dot flex-shrink-0");
    dot.dataset.unreadIndicator = "1";
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", words.unread);
    top.append(dot);
    const body = node("span", item.message, "notification-message d-block text-gray-700 fs-7 mb-2");
    const meta = node("span", "", "d-flex flex-wrap align-items-center gap-2 text-gray-600 fs-8");
    meta.append(node("span", sender.name || root.dataset.systemName, "text-break"));
    const time = node("time", relativeTime(item.createdAt));
    const date = new Date(item.createdAt);
    if (Number.isFinite(date.getTime())) {
      time.dateTime = date.toISOString();
      time.title = App.formatDateTime(date, vi ? "vi-VN" : "en-US");
    }
    meta.append(node("span", "·"), time);
    const title = node("strong", item.title, "notification-title d-block text-gray-900 fs-6 fw-semibold mb-1");
    if (path) title.append(node("i", "", "fa-solid fa-arrow-up-right-from-square fs-9 text-primary ms-2"));
    content.append(top, title, body, meta);
    box.append(avatar, content);
    wrapper.append(box, tools);
    paintRead(wrapper, item.read);
    list.append(wrapper);
    box.addEventListener("click", () => openItem(true));
    mark.addEventListener("click", () => openItem(false));
    async function openItem(navigate) {
      if (opening.has(item.id)) return;
      opening.add(item.id);
      revision++; // Ignore inbox responses started before this row was opened.
      box.setAttribute("aria-busy", "true");
      box.disabled = mark.disabled = true;
      try {
        const wasRead = wrapper.dataset.read === "1";
        if (!navigate || !wasRead) {
          await request("/api/notifications/" + encodeURIComponent(item.id) + (wasRead ? "/unread" : "/read"), {
            method: "PATCH"
          });
          revision++;
          paintRead(wrapper, !wasRead);
          updateCount(unread + (wasRead ? 1 : -1));
        }
        if (navigate && path) {
          closeMenu();
          await App.navigate(path);
        }
      } catch (error) {
        App.toast(error.message || words.failed, true);
      } finally {
        opening.delete(item.id);
        box.disabled = mark.disabled = false;
        box.removeAttribute("aria-busy");
        if (root.isConnected) void refresh();
      }
    }
    if (item.data?.approvalId && /^[a-f0-9]{24}$/i.test(item.data.approvalId)) {
      // Approval controls are siblings of the row button, never nested interactive elements.
      wrapper.classList.add("notification-approval");
      const actions = node("div", "", "notification-approval-actions");
      actions.setAttribute("role", "group");
      actions.setAttribute("aria-label", item.title);
      let deciding = false;
      const expires = Date.parse(item.data.expiresAt);
      if (item.data.approvalState === "pending" && expires > Date.now()) {
        actions.dataset.approvalExpires = String(expires);
        for (const approve of [true, false]) {
          const button = approvalAction(
            "button",
            approve ? approvalWords.approve : approvalWords.reject,
            approve ? "check" : "xmark",
            approve ? "light-success" : "light-danger"
          );
          button.type = "button";
          button.dataset.notificationDecision = String(approve);
          button.addEventListener("click", async () => {
            if (deciding) return;
            deciding = true;
            try {
              if (!(await App.confirm(approve ? approvalWords.confirmApprove : approvalWords.confirmReject))) return;
              if (!button.isConnected || Date.now() >= expires) return updateApprovalExpiry();
              actions.querySelectorAll("button").forEach(b => (b.disabled = true));
              await request("/api/auth/login-approvals/" + item.data.approvalId + "/decision", {
                method: "POST",
                body: { approve }
              });
              App.toast(approvalWords.decided);
              await refresh();
            } catch (error) {
              App.toast(error.message, true);
              await refresh();
            } finally {
              deciding = false;
              actions.querySelectorAll("button").forEach(b => (b.disabled = false));
            }
          });
          actions.append(button);
        }
      } else
        actions.append(
          node("span", approvalWords[item.data.approvalState] || approvalWords.expired, "badge badge-light")
        );
      if (path) {
        const detail = approvalAction("a", approvalWords.details, "circle-info", "light-primary");
        detail.href = path;
        detail.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          box.click();
        });
        actions.append(detail);
      }
      wrapper.append(actions);
    } else if (item.trashable) {
      const discard = iconButton(App.t("frontend.trash.notification_move"), "trash-can", "danger");
      discard.addEventListener("click", async () => {
        if (!(await App.confirm(App.t("frontend.trash.notification_confirm")))) return;
        discard.disabled = true;
        try {
          await request("/api/notifications/" + encodeURIComponent(item.id), { method: "DELETE" });
          revision++;
          await refresh();
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          discard.disabled = false;
        }
      });
      tools.append(discard);
    }
  }
  async function refresh(append = false) {
    if (loading || opening.size || markingAll || (append && !nextCursor && !trashMode)) return;
    loading = true;
    const started = revision;
    controller = new AbortController();
    const options = { signal: controller.signal };
    loadError.hidden = true;
    list.setAttribute("aria-busy", "true");
    if (append || list.inert || !list.childElementCount) {
      loadingMore.textContent = App.t(append ? "notifications.loading_more" : "notifications.loading");
      loadingMore.hidden = false;
    }
    try {
      if (trashMode) {
        const [result, inbox] = await Promise.all([
          request("/api/auth/trash?resource=core.notifications&limit=10&page=" + (append ? trashPage + 1 : 1), options),
          append ? null : request("/api/notifications/inbox?limit=1", options)
        ]);
        if (started !== revision) return;
        if (inbox) updateCount(inbox.unread);
        trashPage = append ? trashPage + 1 : 1;
        trashTotal = result.total;
        nextCursor = null;
        if (!append) list.replaceChildren();
        for (const item of result.items) {
          const row = node("div", "", "border-bottom p-5");
          row.append(
            node(
              "div",
              item.snapshot?.title || App.t(item.snapshot?.titleKey || "notifications.system_title"),
              "fw-semibold text-break"
            )
          );
          row.append(node("small", App.formatDateTime(item.deletedAt), "text-muted d-block"));
          for (const action of ["restore", "purge"]) {
            const button = node(
              "button",
              App.t(action === "restore" ? "admin.restore" : "frontend.trash.delete_forever"),
              "btn btn-sm mt-3 me-2 " + (action === "restore" ? "btn-light-primary" : "btn-light-danger")
            );
            button.type = "button";
            button.addEventListener("click", async () => {
              if (
                !(await App.confirm(
                  App.t(
                    action === "restore"
                      ? "frontend.trash.restore_this_record_with_its_previous_settings"
                      : "frontend.trash.delete_forever_this_cannot_be_undone"
                  )
                ))
              )
                return;
              button.disabled = true;
              try {
                await request(
                  "/api/auth/trash/core.notifications/" +
                    encodeURIComponent(item.id) +
                    (action === "restore" ? "/restore" : ""),
                  { method: action === "restore" ? "POST" : "DELETE", ...(action === "restore" ? { body: {} } : {}) }
                );
                revision++;
                await refresh();
              } catch (error) {
                App.toast(error.message, true);
              } finally {
                button.disabled = false;
              }
            });
            row.append(button);
          }
          list.append(row);
        }
        if (!list.childElementCount) emptyState(App.t("notifications.empty_trash"), "trash-can");
        return;
      }
      const result = await request(
        "/api/notifications/inbox?limit=20" +
          (unreadOnly ? "&unread=1" : "") +
          (category ? "&category=" + encodeURIComponent(category) : "") +
          (query ? "&q=" + encodeURIComponent(query) : "") +
          (append && nextCursor ? "&before=" + encodeURIComponent(nextCursor) : ""),
        options
      );
      if (started !== revision) return;
      if (!append) list.replaceChildren();
      result.items.forEach(render);
      updateApprovalExpiry();
      if (!list.childElementCount) {
        if (query || category) emptyState(App.t("notifications.no_matches"), "magnifying-glass", true);
        else emptyState(unreadOnly ? words.caughtUp : words.empty, unreadOnly ? "circle-check" : "inbox");
      }
      updateCount(result.unread);
      nextCursor = result.nextCursor;
    } catch (error) {
      if (started !== revision || error.name === "AbortError") return;
      if (list.inert) list.replaceChildren();
      retryAppend = append;
      loadError.hidden = false;
    } finally {
      if (started === revision) list.inert = false;
      list.setAttribute("aria-busy", "false");
      loading = false;
      loadingMore.hidden = true;
      if (started !== revision) queueMicrotask(() => refresh());
    }
  }
  // The inbox list is the scroll container on mobile AND desktop. Load the
  // next cursor when the user passes 80% of the available scroll range.
  list.addEventListener(
    "scroll",
    () => {
      const remaining = list.scrollHeight - list.clientHeight;
      if (!(remaining > 0 && list.scrollTop / remaining >= 0.8)) return;
      if (trashMode) {
        if (trashPage * 10 < trashTotal && !loading) refresh(true);
      } else if (nextCursor && !loading) refresh(true);
    },
    { passive: true }
  );
  bell.addEventListener("shown.bs.dropdown", () => refresh());
  readAll.addEventListener("click", async () => {
    if (trashMode || query || category || markingAll) return;
    markingAll = true;
    updateActions();
    try {
      await request("/api/notifications/read-all", { method: "POST" });
      revision++;
      for (const row of list.querySelectorAll("[data-notification-id]")) paintRead(row, true);
      updateCount(0);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      markingAll = false;
      updateActions();
      void refresh();
    }
  });
  const supported =
    window.isSecureContext && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  function updateToggle() {
    const full = subscribed ? words.disable : words.enable;
    toggle.setAttribute("aria-label", full);
    toggle.title = full;
    toggle.setAttribute("aria-pressed", String(subscribed));
    toggle.classList.toggle("btn-light-success", subscribed);
    toggle.classList.toggle("btn-light", !subscribed);
    pushStatus.textContent = "";
    toggle.querySelector("[data-push-label-full]").textContent = full;
    toggle.querySelector("[data-push-label-short]").textContent = subscribed
      ? App.t("notifications.push_short_disable")
      : App.t("notifications.push_short_enable");
  }
  if (!supported) {
    toggle.disabled = true;
    pushStatus.textContent = words.unsupported;
  } else
    request("/api/notifications/push/status")
      .then(data => {
        subscribed = data.subscribed;
        updateToggle();
      })
      .catch(error => {
        App.toast(error.message, true);
      });

  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try {
      if (subscribed) {
        await request("/api/notifications/push/subscribe", { method: "DELETE" });
        subscribed = false;
        updateToggle();
        const registration = await navigator.serviceWorker.getRegistration("/");
        const old = await registration?.pushManager.getSubscription();
        if (old) await old.unsubscribe();
        App.toast(words.disabled);
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          pushStatus.textContent = words.denied;
          return;
        }
        const { publicKey } = await request("/api/notifications/push/key", { method: "POST" });
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        await registration.update();
        const pending = registration.installing || registration.waiting;
        if (pending)
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error(words.failed)), 20000);
            function finish(error) {
              clearTimeout(timer);
              pending.removeEventListener("statechange", changed);
              if (error) reject(error);
              else resolve();
            }
            function changed() {
              if (pending.state === "installed") pending.postMessage({ type: "ACTIVATE_PUSH" });
              if (pending.state === "activated") finish();
              if (pending.state === "redundant") finish(new Error(words.failed));
            }
            pending.addEventListener("statechange", changed);
            changed();
          });
        await navigator.serviceWorker.ready;
        const previous = await registration.pushManager.getSubscription();
        if (previous) await previous.unsubscribe();
        const key = Uint8Array.from(
          atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (publicKey.length % 4)) % 4)),
          c => c.charCodeAt(0)
        );
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key
        });
        try {
          await request("/api/notifications/push/subscribe", { method: "POST", body: subscription.toJSON() });
        } catch (error) {
          await subscription.unsubscribe();
          throw error;
        }
        subscribed = true;
        updateToggle();
        App.toast(words.enabled);
      }
    } catch (error) {
      App.toast(error.message || words.failed, true);
    } finally {
      toggle.disabled = false;
    }
  });
  function sync() {
    revision++;
    void refresh();
  }
  window.addEventListener("notification:new", sync);
  window.addEventListener("notifications:refresh", sync);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  setInterval(() => {
    if (!document.hidden) {
      updateTimes();
    }
  }, 60000);
  refresh();
  if (new URLSearchParams(location.search).get("notifications") === "1") {
    const mobileTab = document.querySelector('[data-mobile-tab="notifications"]');
    if (mobileTab && window.matchMedia("(max-width: 991.98px)").matches) mobileTab.click();
    else if (window.bootstrap?.Dropdown) bootstrap.Dropdown.getOrCreateInstance(bell).show();
  }
})();
