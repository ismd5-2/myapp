function initApiKeys() {
  window.__apiKeysCleanup?.();
  const root = document.querySelector("[data-api-keys]");
  if (!root) return;
  const vi = root.dataset.lang === "vi",
    t = (a, b) => (vi ? a : b);
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  let disposed = false,
    loading = false,
    refreshAgain = false;
  const showKey = key => {
    root.querySelector("[data-api-key-secret]").hidden = false;
    root.querySelector("#api-key-secret").value = key;
  };
  const request = (path, options) => App.request("/api/auth/api-keys" + path, options);
  async function refresh() {
    if (disposed || !root.isConnected) return;
    if (loading) {
      refreshAgain = true;
      return;
    }
    loading = true;
    try {
      const result = await request("");
      if (disposed || !root.isConnected) return;
      const list = root.querySelector("[data-api-key-list]");
      list.replaceChildren();
      for (const item of result.data.items) {
        const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-4 gap-3");
        row.append(
          el(
            "span",
            item.name +
              " · " +
              item.prefix +
              " · " +
              (item.scopes || []).join(", ") +
              " · " +
              (item.active
                ? item.expiresAt
                  ? new Date(item.expiresAt).toLocaleString()
                  : t("Không đặt hạn", "No expiry")
                : t("Đã thu hồi", "Revoked"))
          )
        );
        row.append(
          el(
            "small",
            (item.rateLimit || 120) +
              " " +
              t("request/phút", "requests/minute") +
              " · " +
              t("Lần dùng cuối: ", "Last used: ") +
              (item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : "—"),
            "text-muted fs-8"
          )
        );
        if (item.active)
          row.append(
            App.actionMenu(
              [
                {
                  label: t("Đổi key", "Rotate key"),
                  action: async () => {
                    if (!(await App.confirm(t("Đổi key và vô hiệu hóa key cũ?", "Rotate and invalidate this key?"))))
                      return;
                    try {
                      const result = await request("/" + item.id + "/rotate", { method: "POST", body: {} });
                      showKey(result.data.key);
                      await refresh();
                      App.toast(t("Đã đổi key.", "Key rotated."));
                    } catch (error) {
                      App.toast(error.message, true);
                    }
                  }
                },
                { divider: true },
                {
                  label: t("Thu hồi", "Revoke"),
                  danger: true,
                  action: async () => {
                    if (!(await App.confirm(t("Thu hồi key này?", "Revoke this key?")))) return;
                    try {
                      await request("/" + item.id, { method: "DELETE" });
                      await refresh();
                      App.toast(t("Đã thu hồi key.", "Key revoked."));
                    } catch (error) {
                      App.toast(error.message, true);
                    }
                  }
                }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
        list.append(row);
      }
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      loading = false;
      if (refreshAgain) {
        refreshAgain = false;
        refresh();
      }
    }
  }
  App.request("/api/auth/api-key-scopes")
    .then(result => {
      if (disposed) return;
      const host = root.querySelector("[data-api-key-scopes]");
      for (const scope of result.data) {
        const label = el("label", "", "form-check form-check-inline mb-3"),
          input = el("input", "", "form-check-input");
        input.type = "checkbox";
        input.value = scope;
        input.name = "scope";
        input.checked = scope === "profile.read";
        label.append(input, el("span", scope, "form-check-label"));
        host.append(label);
      }
    })
    .catch(error => App.toast(error.message, true));
  root.querySelector("form").onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget,
      submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      const result = await request("", {
        method: "POST",
        body: {
          name: form.elements.name.value,
          scopes: [...form.querySelectorAll("input[name=scope]:checked")].map(n => n.value),
          expiresAt: form.elements.expiry.value ? new Date(form.elements.expiry.value).toISOString() : null
        }
      });
      showKey(result.data.key);
      await refresh();
      App.toast(t("Đã tạo key.", "Key created."));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
  const onPage = () => {
    if (!root.isConnected) cleanup();
  };
  const cleanup = () => {
    disposed = true;
    root.querySelector("#api-key-secret").value = "";
    App.socket?.off("account:api-keys", refresh);
    App.socket?.off("connect", refresh);
    window.removeEventListener("app:section-loaded", onPage);
    window.removeEventListener("app:page-loaded", onPage);
    if (window.__apiKeysCleanup === cleanup) window.__apiKeysCleanup = null;
  };
  window.__apiKeysCleanup = cleanup;
  App.socket?.on("account:api-keys", refresh);
  App.socket?.on("connect", refresh);
  window.addEventListener("app:section-loaded", onPage);
  window.addEventListener("app:page-loaded", onPage);
  refresh();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApiKeys, { once: true });
else initApiKeys();
