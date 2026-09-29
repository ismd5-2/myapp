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
        read: "Đánh dấu đã đọc",
        enable: "Bật thông báo đẩy",
        disable: "Tắt thông báo đẩy",
        unsupported:
          "Trình duyệt này chưa hỗ trợ thông báo đẩy. Trên iPhone, hãy mở ứng dụng đã thêm vào màn hình chính.",
        denied: "Thông báo đang bị chặn. Hãy cho phép trong cài đặt quyền của trình duyệt.",
        enabled: "Đã bật thông báo đẩy cho phiên đăng nhập này.",
        disabled: "Đã tắt thông báo đẩy.",
        failed: "Không thể tải thông báo. Vui lòng thử lại.",
        open: "Mở liên kết"
      }
    : {
        empty: "No notifications yet.",
        read: "Mark as read",
        enable: "Enable push notifications",
        disable: "Disable push notifications",
        unsupported: "Push is unavailable in this browser. On iPhone, open the app added to your home screen.",
        denied: "Notifications are blocked. Allow them in your browser permissions.",
        enabled: "Push enabled for this login session.",
        disabled: "Push disabled.",
        failed: "Unable to load notifications. Try again.",
        open: "Open link"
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
    subscribed = false;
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
  function render(item) {
    const box = node("article", "", "rounded p-3 mb-2 " + (item.read ? "bg-light" : "bg-light-primary"));
    box.append(node("strong", item.title, "d-block text-break"));
    const body = node("p", item.message, "my-2 text-break");
    body.style.whiteSpace = "pre-wrap";
    box.append(body);
    box.append(node("small", new Date(item.createdAt).toLocaleString(vi ? "vi-VN" : "en-US"), "text-muted d-block"));
    if (!item.read) {
      const read = node("button", words.read, "btn btn-sm btn-light-primary mt-2");
      read.type = "button";
      read.addEventListener("click", async () => {
        read.disabled = true;
        try {
          await request("/api/notifications/" + encodeURIComponent(item.id) + "/read", { method: "PATCH" });
          await refresh();
        } catch (error) {
          App.actionNotice(read, error.message, true);
          read.disabled = false;
        }
      });
      box.append(read);
    }
    const path = safePath(item.data?.url);
    if (path) {
      const link = node("a", words.open, "btn btn-sm btn-link ms-2 disable-smooth");
      link.href = path;
      box.append(link);
    }
    list.append(box);
  }
  async function refresh(append = false) {
    if (loading) return;
    loading = true;
    try {
      const result = await request(
        "/api/notifications/inbox?limit=20" + (append && nextCursor ? "&before=" + encodeURIComponent(nextCursor) : "")
      );
      if (!append) list.replaceChildren();
      result.items.forEach(render);
      if (!list.childElementCount) list.append(node("p", words.empty, "text-muted"));
      count.textContent = result.unread > 99 ? "99+" : String(result.unread);
      count.hidden = !result.unread;
      nextCursor = result.nextCursor;
      more.hidden = !nextCursor;
    } catch (error) {
      status.textContent = error.message || words.failed;
    } finally {
      loading = false;
    }
  }
  more.addEventListener("click", () => refresh(true));
  root.querySelector("[data-notification-toggle]").addEventListener("click", () => refresh());
  root.querySelector("[data-notification-read-all]").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await request("/api/notifications/read-all", { method: "POST" });
      await refresh();
    } catch (error) {
      status.textContent = error.message;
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
        pushStatus.textContent = error.message;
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
        pushStatus.textContent = words.disabled;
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
        pushStatus.textContent = words.enabled;
      }
    } catch (error) {
      pushStatus.textContent = error.message || words.failed;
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
    if (!document.hidden) refresh();
  }, 60000);
  refresh();
  if (new URLSearchParams(location.search).get("notifications") === "1") {
    const button = root.querySelector("[data-notification-toggle]");
    if (window.bootstrap?.Dropdown) bootstrap.Dropdown.getOrCreateInstance(button).show();
  }
})();
