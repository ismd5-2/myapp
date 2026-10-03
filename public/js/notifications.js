"use strict";
/**
 * Chuông thông báo trên thanh điều hướng: nạp hộp thư, đánh dấu đã đọc,
 * nhận thông báo realtime và quản lý đăng ký Web Push của trình duyệt.
 */
(() => {
  const root = document.querySelector("[data-notification-center]");
  if (!root || root.dataset.ready || !window.App) return;
  root.dataset.ready = "1";
  const vi = document.documentElement.lang.startsWith("vi");
  const words = vi
    ? {
        empty: "Chưa có thông báo.",
        unread: "Chưa đọc",
        read: "Đã đọc",
        system: "Hệ thống",
        justNow: "Vừa xong",
        caughtUp: "Bạn đã đọc tất cả thông báo",
        unreadCount: count => `${count} thông báo chưa đọc`,
        enable: "Bật thông báo đẩy",
        disable: "Tắt thông báo đẩy",
        unsupported:
          "Trình duyệt này chưa hỗ trợ thông báo đẩy. Trên iPhone, hãy mở ứng dụng đã thêm vào màn hình chính.",
        denied: "Thông báo đang bị chặn. Hãy cho phép trong cài đặt quyền của trình duyệt.",
        enabled: "Đã bật thông báo đẩy cho phiên đăng nhập này.",
        disabled: "Đã tắt thông báo đẩy.",
        failed: "Không thể tải thông báo. Vui lòng thử lại."
      }
    : {
        empty: "No notifications yet.",
        unread: "Unread",
        read: "Read",
        system: "System",
        justNow: "Just now",
        caughtUp: "You are all caught up",
        unreadCount: count => `${count} unread notifications`,
        enable: "Enable push notifications",
        disable: "Disable push notifications",
        unsupported: "Push is unavailable in this browser. On iPhone, open the app added to your home screen.",
        denied: "Notifications are blocked. Allow them in your browser permissions.",
        enabled: "Push enabled for this login session.",
        disabled: "Push disabled.",
        failed: "Unable to load notifications. Try again."
      };
  const approvalWords = vi
    ? {
        approve: "Chấp nhận",
        reject: "Từ chối",
        details: "Chi tiết",
        confirm: "Xác nhận quyết định phê duyệt đăng nhập?",
        decided: "Đã xử lý yêu cầu đăng nhập.",
        approved: "Đã chấp nhận",
        rejected: "Đã từ chối",
        consumed: "Đã đăng nhập",
        expired: "Đã hết hạn"
      }
    : {
        approve: "Accept",
        reject: "Reject",
        details: "Details",
        confirm: "Confirm this login approval decision?",
        decided: "Login request processed.",
        approved: "Accepted",
        rejected: "Rejected",
        consumed: "Signed in",
        expired: "Expired"
      };
  const list = root.querySelector("[data-notification-list]");
  const count = root.querySelector("[data-notification-count]");
  const status = root.querySelector("[data-notification-status]");
  const pushStatus = root.querySelector("[data-push-status]");
  const more = root.querySelector("[data-notification-more]");
  const toggle = root.querySelector("[data-push-toggle]");
  const request = async (url, options) => (await App.request(url, options)).data;
  let nextCursor = null,
    loading = false,
    subscribed = false,
    unread = 0,
    revision = 0;
  const opening = new Set();
  const relative = new Intl.RelativeTimeFormat(vi ? "vi" : document.documentElement.lang || "en", {
    numeric: "always"
  });
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    el.textContent = text || "";
    if (cls) el.className = cls;
    return el;
  };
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
    for (const time of list.querySelectorAll("time")) time.textContent = relativeTime(time.dateTime);
  }
  function paintRead(box, read) {
    box.dataset.read = read ? "1" : "0";
    box.classList.toggle("is-unread", !read);
    const indicator = box.querySelector("[data-unread-indicator]");
    indicator.hidden = read;
  }
  function render(item) {
    const path = safePath(item.data?.url);
    const box = node("button", "", "notification-item w-100 d-flex align-items-start gap-3 text-start");
    box.type = "button";
    box.dataset.notificationId = item.id;
    box.dataset.hasLink = path ? "1" : "0";
    const sender = item.sender || { type: "system", name: root.dataset.systemName, avatar: root.dataset.systemLogo };
    const user = sender.type === "user";
    const avatar = node("span", "", "symbol symbol-45px symbol-circle flex-shrink-0");
    const fallback = node(
      "span",
      (sender.name || root.dataset.systemName || "?").charAt(0).toUpperCase(),
      "symbol-label bg-light-primary text-primary fw-bold"
    );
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
    const top = node("span", "", "d-flex align-items-start justify-content-between gap-2 mb-1");
    top.append(node("strong", item.title, "notification-title text-gray-900 fs-7 fw-semibold"));
    const dot = node("span", "", "notification-unread-dot flex-shrink-0 mt-2");
    dot.dataset.unreadIndicator = "1";
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", words.unread);
    top.append(dot);
    const body = node("span", item.message, "notification-message d-block text-gray-700 fs-7 mb-2");
    const meta = node("span", "", "d-flex flex-wrap align-items-center gap-2 text-muted fs-8");
    meta.append(node("span", user ? sender.name : words.system + " · " + (sender.name || root.dataset.systemName)));
    const time = node("time", relativeTime(item.createdAt));
    const date = new Date(item.createdAt);
    if (Number.isFinite(date.getTime())) {
      time.dateTime = date.toISOString();
      time.title = date.toLocaleString(vi ? "vi-VN" : "en-US");
    }
    meta.append(node("span", "·"), time);
    content.append(top, body, meta);
    box.append(avatar, content);
    paintRead(box, item.read);
    box.addEventListener("click", async () => {
      if (opening.has(item.id)) return;
      opening.add(item.id);
      revision++; // Ignore inbox responses started before this row was opened.
      box.setAttribute("aria-busy", "true");
      box.disabled = true;
      try {
        if (box.dataset.read !== "1") {
          await request("/api/notifications/" + encodeURIComponent(item.id) + "/read", { method: "PATCH" });
          revision++;
          item.read = true;
          for (const row of list.querySelectorAll("[data-notification-id]"))
            if (row.dataset.notificationId === String(item.id)) paintRead(row, true);
          updateCount(unread - 1);
        }
        if (path) location.assign(path);
      } catch (error) {
        App.toast(error.message || words.failed, true);
      } finally {
        opening.delete(item.id);
        box.disabled = false;
        box.removeAttribute("aria-busy");
      }
    });
    if (item.data?.approvalId && /^[a-f0-9]{24}$/i.test(item.data.approvalId)) {
      // Approval controls are siblings of the row button, never nested interactive elements.
      const wrapper = node("div", "", "border-bottom");
      const actions = node("div", "", "d-flex flex-wrap gap-2 px-5 pb-3");
      let deciding = false;
      if (item.data.approvalState === "pending" && new Date(item.data.expiresAt) > new Date()) {
        for (const approve of [true, false]) {
          const button = node(
            "button",
            approve ? approvalWords.approve : approvalWords.reject,
            "btn btn-sm " + (approve ? "btn-light-success" : "btn-light-danger")
          );
          button.type = "button";
          button.dataset.notificationDecision = String(approve);
          button.addEventListener("click", async () => {
            if (deciding) return;
            deciding = true;
            try {
              if (!(await App.confirm(approvalWords.confirm))) return;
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
          node(
            "span",
            approvalWords[item.data.approvalState] || approvalWords.expired,
            "badge badge-light align-self-center"
          )
        );
      if (path) {
        const detail = node("a", approvalWords.details, "btn btn-sm btn-light-primary");
        detail.href = path;
        detail.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          box.click();
        });
        actions.append(detail);
      }
      wrapper.append(box, actions);
      list.append(wrapper);
    } else list.append(box);
  }
  async function refresh(append = false) {
    if (loading || opening.size) return;
    loading = true;
    const started = revision;
    more.disabled = true;
    try {
      const result = await request(
        "/api/notifications/inbox?limit=20" + (append && nextCursor ? "&before=" + encodeURIComponent(nextCursor) : "")
      );
      if (started !== revision) return;
      if (!append) list.replaceChildren();
      result.items.forEach(render);
      if (!list.childElementCount) {
        const empty = node("div", "", "text-center py-8 px-4");
        empty.append(
          node("span", "✓", "symbol-label fs-1 text-primary d-block mb-3"),
          node("p", words.empty, "text-muted mb-0")
        );
        list.append(empty);
      }
      updateCount(result.unread);
      nextCursor = result.nextCursor;
      more.hidden = !nextCursor;
    } catch (error) {
      App.toast(error.message || words.failed, true);
    } finally {
      loading = false;
      more.disabled = false;
    }
  }
  more.addEventListener("click", () => refresh(true));
  root.querySelector("[data-notification-toggle]").addEventListener("click", () => refresh());
  root.querySelector("[data-notification-read-all]").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await request("/api/notifications/read-all", { method: "POST" });
      revision++;
      for (const row of list.querySelectorAll("[data-notification-id]")) paintRead(row, true);
      updateCount(0);
      await refresh();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  const supported =
    window.isSecureContext && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  function updateToggle() {
    toggle.textContent = subscribed ? words.disable : words.enable;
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
        // Remove server binding first: no new sends even if browser unsubscribe fails.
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
        // Explicit opt-in may activate the compatible updated worker without reloading a form.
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
  window.addEventListener("notification:new", () => refresh());
  window.addEventListener("notifications:refresh", () => refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  setInterval(() => {
    if (!document.hidden) {
      updateTimes();
      refresh();
    }
  }, 60000);
  refresh();
  if (new URLSearchParams(location.search).get("notifications") === "1") {
    const button = root.querySelector("[data-notification-toggle]");
    if (window.bootstrap?.Dropdown) bootstrap.Dropdown.getOrCreateInstance(button).show();
  }
})();
