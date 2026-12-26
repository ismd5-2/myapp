"use strict";
// Verify once at Admin entry. Feature editors never own identity prompts.
window.verifyAdminEntry = async root => {
  const entryUrl = new URL(location.href);
  if (
    entryUrl.searchParams.get("tab") === "docker" ||
    (entryUrl.searchParams.get("tab") === "systemGuide" && entryUrl.searchParams.get("guide") === "docker")
  ) {
    entryUrl.searchParams.set("tab", "core");
    entryUrl.searchParams.set("coreTab", entryUrl.searchParams.get("guide") === "docker" ? "guide" : "docker");
    history.replaceState(history.state, "", entryUrl.href);
  }
  const host = root.querySelector("[data-admin-access]");
  const content = root.querySelector("[data-admin-content]");
  let stopped = false,
    finish,
    unregister;
  const controller = new AbortController();
  const result = new Promise(resolve => {
    finish = resolve;
  });
  const socket = App.socket;
  const onRequired = () => {
    if (!stopped && root.isConnected) location.reload();
  };
  socket?.on("admin:device-required", onRequired);
  const cleanup = () => {
    stopped = true;
    controller.abort();
    socket?.off("admin:device-required", onRequired);
    unregister?.();
    finish(false);
  };
  unregister = App.onPageCleanup?.(cleanup);
  const live = () => !stopped && root.isConnected;
  const api = async (path, options = {}) =>
    (await App.request("/api/auth/admin-access" + path, { ...options, signal: controller.signal })).data;
  const el = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  const t = key => App.t(["admin_device", key].join("."));
  const open = (refreshSocket = false, reauthRequired = true) => {
    if (!live()) return;
    host.replaceChildren();
    host.classList.add("d-none");
    content.classList.remove("d-none");
    const policy = root.querySelector("[data-admin-reauth]");
    if (policy) {
      policy.setAttribute("aria-pressed", String(reauthRequired));
      policy.querySelector("span").textContent = t(reauthRequired ? "policy_on" : "policy_off");
    }
    // The shared connection may have opened before this device was verified.
    if (refreshSocket && App.socket) {
      App.socket.disconnect();
      App.socket.connect();
    }
    root.querySelector("[data-admin-forget]")?.addEventListener("click", async () => {
      if (!(await App.confirm(App.t("admin_device.forget_confirm")))) return;
      try {
        await App.request("/api/auth/admin-access/forget", { method: "POST" });
        location.reload();
      } catch (error) {
        App.toast(error.message, true);
      }
    });
    finish(true);
  };
  async function load() {
    try {
      const status = await api("/status");
      if (!live()) return;
      if (status.verified) return open(status.refreshSocket, status.reauthRequired !== false);
      host.replaceChildren();
      host.className = "card card-flush border border-gray-200 mx-auto mw-600px mb-8";
      const body = el("div", "", "card-body p-6 p-lg-8 text-start");
      const form = el("form");
      const password = el("input", "", "form-control mb-4");
      password.type = "password";
      password.name = "currentPassword";
      password.autocomplete = "current-password";
      password.required = true;
      password.maxLength = 128;
      password.id = "admin-device-password";
      const label = el("label", App.t("password"), "form-label");
      label.htmlFor = password.id;
      form.append(label, password);
      const code = el("input", "", "form-control");
      code.name = "code";
      code.autocomplete = "one-time-code";
      code.maxLength = 128;
      if (status.twoFactor) {
        code.id = "admin-device-code";
        code.required = true;
        const label = el("label", App.t("auth.two_factor_or_recovery"), "form-label");
        label.htmlFor = code.id;
        const group = el("div", "", "mb-4");
        group.append(label, code);
        form.append(group);
        App.otp?.mount(code, "recovery");
      }
      const actions = el("div", "", "d-flex flex-wrap gap-3");
      const submit = el("button", t("verify"), "btn btn-primary");
      submit.type = "submit";
      const passkey = el("button", t("passkey"), "btn btn-light-primary");
      passkey.type = "button";
      passkey.disabled =
        !status.passkey || !window.isSecureContext || !window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn();
      actions.append(submit, passkey);
      form.append(actions);
      const shield = el("i", "", "ki-outline ki-shield-tick admin-access-icon");
      shield.setAttribute("aria-hidden", "true");
      body.append(
        shield,
        el("h2", t("title"), "fs-2 mb-4"),
        el("p", t("description"), "text-muted mb-6"),
        form,
        el("p", t("duration"), "text-muted fs-7 mt-5 mb-0")
      );
      host.append(body);
      let busy = false;
      async function verify(work) {
        if (busy || !live()) return;
        busy = true;
        submit.disabled = passkey.disabled = true;
        try {
          await work();
          password.value = code.value = "";
          open(true);
        } catch (error) {
          if (live() && error.name !== "AbortError")
            App.toast(error.status ? error.message : t("passkey_failed"), true);
        } finally {
          busy = false;
          if (live()) {
            submit.disabled = false;
            passkey.disabled =
              !status.passkey || !window.isSecureContext || !window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn();
          }
        }
      }
      form.addEventListener("submit", event => {
        event.preventDefault();
        verify(() =>
          api("/password", { method: "POST", body: { currentPassword: password.value, code: code.value.trim() } })
        );
      });
      passkey.addEventListener("click", () =>
        verify(async () => {
          const data = await api("/passkey/options", { method: "POST" });
          if (!live()) return;
          const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: data.options });
          if (!live()) return;
          await api("/passkey/verify", { method: "POST", body: { challengeId: data.challengeId, response } });
        })
      );
    } catch (error) {
      if (!live()) return;
      App.toast(error.message, true);
      const retry = el("button", t("retry"), "btn btn-light-primary");
      retry.type = "button";
      retry.addEventListener("click", load, { once: true });
      host.replaceChildren(retry);
    }
  }
  await load();
  return result;
};

async function loadTaskCenterStylesheet(root) {
  const previous = document.querySelector('[data-admin-lazy-style="task-center-header"]');
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/api/admin/assets/css/task-center-header.css?v=" + encodeURIComponent(root.dataset.release || "dev");
  if (previous?.href === link.href) return;
  link.dataset.adminLazyStyle = "task-center-header";
  await new Promise((resolve, reject) => {
    link.addEventListener("load", resolve, { once: true });
    link.addEventListener(
      "error",
      () => {
        link.remove();
        reject(new Error("Task Center stylesheet failed to load"));
      },
      { once: true }
    );
    if (previous) previous.replaceWith(link);
    else document.head.append(link);
  });
}

// Share only the dashboard factory for the current release. Each new root
// still goes through device verification and mounts its own view and grants.
function loadAdminDashboard(src) {
  if (window.__adminDashboardScript?.src === src) return window.__adminDashboardScript.ready;
  const script = document.createElement("script");
  script.src = src;
  const ready = new Promise((resolve, reject) => {
    const previous = window.startAdminDashboard;
    script.onload = () => {
      const start = window.startAdminDashboard;
      if (typeof start === "function" && start !== previous) resolve(start);
      else reject(new Error("Admin dashboard failed to initialize"));
    };
    script.onerror = () => reject(new Error("Admin dashboard failed to load"));
    document.head.append(script);
  }).finally(() => script.remove());
  window.__adminDashboardScript = { src, ready };
  ready.catch(() => {
    if (window.__adminDashboardScript?.ready === ready) delete window.__adminDashboardScript;
  });
  return ready;
}

async function startAdminEntry() {
  const root = document.querySelector("[data-admin-root]");
  if (!root || root.dataset.adminEntry) return;
  root.dataset.adminEntry = "1";
  try {
    if (!(await window.verifyAdminEntry(root)) || !root.isConnected) return;
    const grants = JSON.parse(root.dataset.adminGrants || "[]");
    if (grants.some(grant => ["*", "system.read", "tasks.read"].includes(grant)))
      void loadTaskCenterStylesheet(root).catch(() => {});
    const entry = "/api/admin/assets/js/admin.js";
    const start = await loadAdminDashboard(entry + "?v=" + encodeURIComponent(root.dataset.release || "dev"));
    if (root.isConnected) await start(root);
  } catch (error) {
    if (!root.isConnected) return;
    root.querySelector("[data-admin-content]")?.classList.add("d-none");
    const host = root.querySelector("[data-admin-access]");
    host.classList.remove("d-none");
    host.textContent = App.t("frontend.admin.unable_to_load_admin_module");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn-sm btn-light-primary ms-2";
    retry.textContent = App.t("frontend.scripts.page_loader_reload");
    retry.onclick = () => location.reload();
    host.append(retry);
  }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAdminEntry, { once: true });
else startAdminEntry();

// Bind the action policy only after the Admin entry check succeeds.
window.bindAdminReauthPolicy = root => {
  const policy = root.querySelector("[data-admin-reauth]");
  if (policy) {
    const updatePolicy = required => {
      policy.setAttribute("aria-pressed", String(required));
      policy.querySelector("span").textContent = App.t(required ? "admin_device.policy_on" : "admin_device.policy_off");
    };
    policy.disabled = false;
    policy.addEventListener("click", async () => {
      if (policy.disabled || !root.isConnected) return;
      policy.disabled = true;
      try {
        const base = "/api/auth/admin-access/action/";
        const { data: status } = await App.request(base + "status");
        const required = status.reauthRequired === false;
        if (!root.isConnected) return;
        updatePolicy(!required);
        if (
          !(await App.confirm(App.t(required ? "admin_device.policy_enable" : "admin_device.policy_disable"), {
            waitForClose: true
          }))
        )
          return;
        if (!required && !(await App.ensureRecentAuth({ sensitive: true, strict: true }))) return;
        if (!root.isConnected) return;
        const { data } = await App.request(base + "policy", { method: "PUT", body: { required } });
        if (!root.isConnected) return;
        updatePolicy(data.reauthRequired !== false);
        App.toast(App.t("admin_device.policy_saved"));
      } catch (error) {
        if (root.isConnected) App.toast(error.message, true);
      } finally {
        policy.disabled = false;
      }
    });
  }
};
