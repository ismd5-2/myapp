"use strict";
(() => {
  if (window.App?.passkeys) return;
  const library = window.SimpleWebAuthnBrowser;
  const supported = () => Boolean(window.isSecureContext && library?.browserSupportsWebAuthn());
  const showError = (error, labels) => {
    const name = error.cause?.name || error.name;
    App.toast(
      error.status
        ? error.message
        : ["NotAllowedError", "AbortError"].includes(name) || error.code === "ERROR_CEREMONY_ABORTED"
          ? labels.cancelled
          : labels.failed,
      true
    );
  };
  let dispose = null;

  function mount() {
    const root = document.querySelector("[data-passkeys]");
    if (root?.dataset.bound === "1") return;
    dispose?.();
    if (!root) return;
    root.dataset.bound = "1";
    const labels = JSON.parse(root.querySelector("[data-passkey-labels]").textContent);
    const list = root.querySelector("[data-passkey-list]");
    const add = root.querySelector("[data-passkey-add]");
    const socket = App.socket;
    let disposed = false,
      loading = null,
      dirty = false,
      busy = false,
      latest = null;
    const node = (tag, text, className) => {
      const element = document.createElement(tag);
      element.textContent = text;
      element.className = className || "";
      return element;
    };
    async function credentials() {
      const currentPassword = await App.prompt(labels.password, "", { password: true });
      if (currentPassword === null || disposed) return null;
      let code;
      if (root.dataset.twoFactor === "1") {
        code = await App.prompt(labels.code, "", { otp: true });
        if (code === null || disposed) return null;
      }
      return { currentPassword, code };
    }
    async function action(work) {
      if (busy || disposed) return;
      busy = true;
      add.disabled = true;
      let changed = false;
      try {
        changed = await work();
      } catch (error) {
        if (!disposed) showError(error, labels);
      } finally {
        busy = false;
        if (!disposed && changed) await load();
        else if (!disposed) updateAdd();
      }
    }
    function updateAdd() {
      add.disabled = busy || !supported() || !latest?.available || latest.items.length >= latest.limit;
    }
    function render(data) {
      latest = data;
      list.replaceChildren();
      for (const item of data.items) {
        const row = node(
          "div",
          "",
          "d-flex flex-wrap align-items-center justify-content-between gap-3 border rounded p-4 mb-3"
        );
        const info = node("div", "");
        info.append(node("div", item.name, "fw-bold text-gray-800"));
        const dates =
          labels.created +
          " " +
          new Date(item.createdAt).toLocaleString() +
          " · " +
          labels.used +
          " " +
          (item.lastUsedAt ? new Date(item.lastUsedAt).toLocaleString() : labels.never);
        info.append(node("div", dates, "text-muted fs-7"));
        info.append(
          node(
            "div",
            item.rpID + " · " + (item.deviceType === "multiDevice" ? labels.synced : labels.device),
            "text-muted fs-7"
          )
        );
        const actions = node("div", "", "d-flex gap-2");
        const rename = node("button", labels.rename, "btn btn-sm btn-light-primary");
        rename.type = "button";
        rename.addEventListener("click", () =>
          action(async () => {
            const name = await App.prompt(labels.name, item.name);
            if (name === null || disposed) return;
            await App.request("/api/auth/passkeys/" + item.id, { method: "PATCH", body: { name } });
            App.toast(labels.renamed);
            return true;
          })
        );
        const remove = node("button", labels.remove, "btn btn-sm btn-light-danger");
        remove.type = "button";
        remove.addEventListener("click", () =>
          action(async () => {
            if (!(await App.confirm(labels.confirm + " “" + item.name + "”")) || disposed) return;
            const input = await credentials();
            if (!input) return;
            await App.request("/api/auth/passkeys/" + item.id, { method: "DELETE", body: input });
            App.toast(labels.removed);
            return true;
          })
        );
        actions.append(rename, remove);
        row.append(info, actions);
        list.append(row);
      }
      if (!data.items.length) list.textContent = labels.empty;
      updateAdd();
      root.querySelector("[data-passkey-unsupported]").classList.toggle("d-none", supported() && data.available);
    }
    async function load() {
      if (disposed || !root.isConnected) return;
      if (loading) {
        dirty = true;
        return loading;
      }
      loading = (async () => {
        do {
          dirty = false;
          try {
            const result = await App.request("/api/auth/passkeys");
            if (!disposed && root.isConnected) render(result.data);
          } catch (error) {
            if (!disposed) App.toast(error.message, true);
          }
        } while (dirty && !disposed && root.isConnected);
      })();
      try {
        await loading;
      } finally {
        loading = null;
      }
    }
    add.addEventListener("click", () =>
      action(async () => {
        const name = await App.prompt(labels.name);
        if (name === null || disposed) return;
        const input = await credentials();
        if (!input) return;
        const result = await App.request("/api/auth/passkeys/options", { method: "POST", body: { ...input, name } });
        if (disposed) return;
        const response = await library.startRegistration({ optionsJSON: result.data.options });
        if (disposed) return;
        await App.request("/api/auth/passkeys/verify", {
          method: "POST",
          body: { challengeId: result.data.challengeId, response }
        });
        App.toast(labels.added);
        return true;
      })
    );
    socket?.on("account:passkeys", load);
    socket?.on("connect", load);
    const visible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", visible);
    dispose = () => {
      disposed = true;
      socket?.off("account:passkeys", load);
      socket?.off("connect", load);
      document.removeEventListener("visibilitychange", visible);
      library?.WebAuthnAbortService?.cancelCeremony();
      dispose = null;
    };
    load();
  }

  window.App = window.App || {};
  App.passkeys = { supported, mount };
  const login = document.querySelector("[data-passkey-login]");
  if (login && location.pathname === "/auth/login") {
    const form = login.closest("form");
    const search = new URLSearchParams(location.search);
    if (search.get("2fa") === "1" || search.get("approval") === "1") login.parentElement.classList.add("d-none");
    login.disabled = !supported();
    if (!supported()) {
      login.title = login.dataset.unsupported;
      const hint = login.parentElement.querySelector(".form-text");
      if (hint) hint.textContent = login.dataset.unsupported;
    }
    login.addEventListener("click", async () => {
      if (form.dataset.authBusy === "1" || !supported()) return;
      form.dataset.authBusy = "1";
      const submit = form.querySelector('[type="submit"]');
      login.disabled = true;
      if (submit) submit.disabled = true;
      try {
        const result = await App.request("/api/auth/login/passkey/options", { method: "POST", body: {} });
        const response = await library.startAuthentication({ optionsJSON: result.data.options });
        const remember = form.querySelector('[name="remember"]')?.checked === true;
        sessionStorage.setItem("auth_login_remember", remember ? "1" : "0");
        const verified = await App.request("/api/auth/login/passkey/verify", {
          method: "POST",
          body: {
            challengeId: result.data.challengeId,
            response,
            redirect: new URLSearchParams(location.search).get("redirect"),
            remember
          }
        });
        continueLogin(verified);
      } catch (error) {
        showError(error, login.dataset);
      } finally {
        delete form.dataset.authBusy;
        login.disabled = false;
        if (submit) submit.disabled = false;
      }
    });
  }
  window.addEventListener("app:page-loaded", mount);
  window.addEventListener("app:section-loaded", mount);
  window.addEventListener("pagehide", () => dispose?.());
  mount();
})();
