function initApiKeys() {
  window.__apiKeysCleanup?.();
  const root = document.querySelector("[data-api-keys]");
  if (!root) return;
  const form = root.querySelector("[data-api-key-form]");
  const list = root.querySelector("[data-api-key-list]");
  const submit = form.querySelector("[type=submit]");
  const cancel = root.querySelector("[data-api-key-cancel]");
  const refreshButton = root.querySelector("[data-api-key-refresh]");
  const secret = root.querySelector("[data-api-key-secret]");
  const controller = new AbortController();
  let disposed = false,
    loading = false,
    refreshAgain = false,
    editing = null,
    scopesReady = false;
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const request = (path, options = {}) =>
    App.request("/api/auth/api-keys" + path, { ...options, signal: controller.signal });
  const showKey = key => {
    if (disposed) return;
    secret.hidden = false;
    root.querySelector("#api-key-secret").value = key;
    secret.scrollIntoView({ block: "nearest" });
  };
  const clearSecret = () => {
    root.querySelector("#api-key-secret").value = "";
    secret.hidden = true;
  };
  root.querySelector("[data-api-key-hide]").addEventListener("click", clearSecret);
  const reset = () => {
    editing = null;
    form.reset();
    for (const input of form.querySelectorAll('[name="scope"]')) input.checked = input.value === "profile.read";
    submit.textContent = App.t("api_keys.create");
    cancel.hidden = true;
  };
  cancel.addEventListener("click", reset);
  const edit = item => {
    if (!scopesReady) return;
    editing = item.id;
    form.elements.name.value = item.name;
    const date = item.expiresAt ? new Date(item.expiresAt) : null;
    form.elements.expiry.value = date
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : "";
    for (const input of form.querySelectorAll('[name="scope"]')) input.checked = item.scopes.includes(input.value);
    submit.textContent = App.t("common.save");
    cancel.hidden = false;
    form.elements.name.focus();
  };
  const usage = async item => {
    const response = await request("/" + item.id + "/usage");
    if (disposed) return;
    const total = response.data.reduce(
      (sum, entry) => ({
        requests: sum.requests + entry.requests,
        errors: sum.errors + entry.errors,
        limited: sum.limited + entry.limited
      }),
      { requests: 0, errors: 0, limited: 0 }
    );
    await App.alert(App.t("api_keys.usage_summary", total));
  };
  async function refresh() {
    if (disposed || !root.isConnected) return;
    if (loading) {
      refreshAgain = true;
      return;
    }
    loading = true;
    refreshButton.disabled = true;
    list.setAttribute("aria-busy", "true");
    try {
      const result = await request("");
      if (disposed) return;
      list.replaceChildren();
      if (!result.data.items.length) list.append(el("p", App.t("api_keys.empty"), "text-muted py-6 text-center"));
      for (const item of result.data.items) {
        const expired = item.active && item.expiresAt && new Date(item.expiresAt) <= new Date();
        const state = !item.active ? "revoked" : expired ? "expired" : "active";
        const row = el("div", "", "border rounded p-5 mb-4");
        row.dataset.apiKeyId = item.id;
        const header = el("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3");
        const info = el("div", "", "flex-grow-1 min-w-0");
        info.append(
          el("h4", item.name, "fs-5 fw-bold text-break mb-2"),
          el("code", item.prefix + "…", "d-block mb-3"),
          el(
            "span",
            App.t(`api_keys.${state}`),
            "badge " + (state === "active" ? "badge-light-success" : "badge-light-warning")
          )
        );
        const actions = [
          { label: App.t("api_keys.usage"), action: () => usage(item).catch(error => App.toast(error.message, true)) }
        ];
        if (item.active) {
          actions.unshift({ label: App.t("api_keys.edit"), action: () => edit(item) });
          if (!expired)
            actions.push({
              label: App.t("frontend.api_keys.rotate_key"),
              action: async () => {
                if (!(await App.confirm(App.t("frontend.api_keys.rotate_and_invalidate_this_key")))) return;
                try {
                  if (!(await App.ensureRecentAuth({ signal: controller.signal })) || disposed) return;
                  const result = await request("/" + item.id + "/rotate", { method: "POST", body: {} });
                  showKey(result.data.key);
                  await refresh();
                  App.toast(App.t("frontend.api_keys.key_rotated"));
                } catch (error) {
                  if (!disposed) App.toast(error.message, true);
                }
              }
            });
          actions.push(
            { divider: true },
            {
              label: App.t("frontend.api_keys.revoke"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(App.t("frontend.api_keys.revoke_this_key")))) return;
                try {
                  await request("/" + item.id, { method: "DELETE" });
                  if (editing === item.id) reset();
                  clearSecret();
                  await refresh();
                  App.toast(App.t("frontend.api_keys.key_revoked"));
                } catch (error) {
                  if (!disposed) App.toast(error.message, true);
                }
              }
            }
          );
        }
        header.append(info, App.actionMenu(actions, { label: App.t("login_security.actions") }));
        const scopes = el("div", "", "d-flex flex-wrap gap-2 my-4");
        for (const scope of item.scopes)
          scopes.append(el("span", App.t(`api_keys.scopes.${scope.replace(".", "_")}`), "badge badge-light text-wrap"));
        const detail = el("div", "", "text-muted fs-7 text-break");
        detail.append(
          el(
            "div",
            App.t("api_keys.expires") +
              ": " +
              (item.expiresAt ? new Date(item.expiresAt).toLocaleString() : App.t("frontend.api_keys.no_expiry"))
          ),
          el(
            "div",
            App.t("frontend.api_keys.last_used") +
              ": " +
              (item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : App.t("api_keys.never"))
          ),
          el(
            "div",
            App.t("security_defense.request_limit_quota", {
              requests: item.rateLimit,
              minutes: item.rateLimitWindowMinutes
            })
          )
        );
        row.append(header, scopes, detail);
        list.append(row);
      }
    } catch (error) {
      if (!disposed) {
        if (!list.querySelector("[data-api-key-id]")) list.textContent = App.t("api_keys.load_failed");
        App.toast(error.message, true);
      }
    } finally {
      loading = false;
      if (!disposed) {
        refreshButton.disabled = false;
        list.removeAttribute("aria-busy");
      }
      if (refreshAgain) {
        refreshAgain = false;
        void refresh();
      }
    }
  }
  let scopeRequest = null;
  const loadScopes = () => {
    if (scopeRequest || scopesReady || disposed) return;
    scopeRequest = App.request("/api/auth/api-key-scopes", { signal: controller.signal })
      .then(result => {
        if (disposed) return;
        const host = root.querySelector("[data-api-key-scopes]");
        host.replaceChildren();
        for (const scope of result.data) {
          const label = el("label", "", "form-check d-flex align-items-start gap-3 mb-4");
          const input = el("input", "", "form-check-input flex-shrink-0");
          input.type = "checkbox";
          input.value = scope;
          input.name = "scope";
          input.checked = scope === "profile.read";
          const text = el("span", "", "form-check-label");
          text.append(
            el("span", App.t(`api_keys.scopes.${scope.replace(".", "_")}`), "d-block fw-semibold"),
            el("code", scope, "fs-8")
          );
          label.append(input, text);
          host.append(label);
        }
        scopesReady = true;
        submit.disabled = false;
      })
      .catch(error => {
        if (!disposed) App.toast(error.message, true);
      })
      .finally(() => {
        scopeRequest = null;
      });
  };
  loadScopes();
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || !scopesReady) return;
    submit.disabled = true;
    try {
      const scopes = [...form.querySelectorAll('[name="scope"]:checked')].map(input => input.value);
      if (!scopes.length) {
        App.toast(App.t("api_keys.select_scope"), true);
        return;
      }
      if (!editing && !(await App.ensureRecentAuth({ signal: controller.signal }))) return;
      if (disposed) return;
      const result = await request(editing ? "/" + editing : "", {
        method: editing ? "PATCH" : "POST",
        body: {
          name: form.elements.name.value,
          scopes,
          expiresAt: form.elements.expiry.value ? new Date(form.elements.expiry.value).toISOString() : null
        }
      });
      if (disposed) return;
      if (result.data.key) showKey(result.data.key);
      App.toast(App.t(editing ? "api_keys.updated" : "frontend.api_keys.key_created"));
      reset();
      await refresh();
    } catch (error) {
      if (!disposed) App.toast(error.message, true);
    } finally {
      if (!disposed) submit.disabled = false;
    }
  });
  refreshButton.addEventListener("click", () => {
    loadScopes();
    void refresh();
  });
  const onPage = () => {
    if (!root.isConnected) cleanup();
  };
  let unregister = () => {};
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    unregister();
    controller.abort();
    clearSecret();
    App.ui?.unmount(root);
    App.socket?.off("account:api-keys", refresh);
    App.socket?.off("connect", refresh);
    window.removeEventListener("app:section-loaded", onPage);
    window.removeEventListener("app:page-loaded", onPage);
    if (window.__apiKeysCleanup === cleanup) window.__apiKeysCleanup = null;
  };
  window.__apiKeysCleanup = cleanup;
  unregister = App.onPageCleanup?.(cleanup) || (() => {});
  App.socket?.on("account:api-keys", refresh);
  App.socket?.on("connect", refresh);
  window.addEventListener("app:section-loaded", onPage);
  window.addEventListener("app:page-loaded", onPage);
  void refresh();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initApiKeys, { once: true });
else initApiKeys();
