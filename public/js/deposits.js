"use strict";
(() => {
  const t = key => App.t(["deposits", key].join("."));
  const node = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    e.className = cls;
    return e;
  };

  const money = value =>
    new Intl.NumberFormat(document.documentElement.lang || "vi", {
      style: "currency",
      currency: "VND",
      maximumFractionDigits: 0
    }).format(value);
  const button = (text, action) => {
    const b = node("button", text, "btn btn-sm btn-light-primary");
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  };
  function control(form, key, value, type = "text") {
    const label = node("label", "", "d-block mb-4");
    const el = node(type === "textarea" ? "textarea" : "input", "", "form-control form-control-sm");
    if (type !== "textarea") el.type = type;
    el.name = key;
    if (type === "checkbox") {
      el.className = "form-check-input";
      el.checked = value;
    } else el.value = value;
    label.append(node("span", t(key), "form-label d-block"), el);
    form.append(label);
    return el;
  }
  function create(host, { admin = false, write = false, userId = "" } = {}) {
    let disposed = false,
      busy = false,
      dirty = false,
      refreshing = null,
      listStarted = false,
      listInfinite = null;
    const reads = new Set();
    const toast = (...args) => {
      if (!disposed) App.toast(...args);
    };
    const request = async (url, options = {}) => {
      if (disposed) throw new DOMException("View disposed", "AbortError");
      if (options.method && !["GET", "HEAD"].includes(options.method)) return (await App.request(url, options)).data;
      const controller = new AbortController(),
        abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      reads.add(controller);
      try {
        return (await App.request(url, { ...options, signal: controller.signal })).data;
      } finally {
        reads.delete(controller);
        options.signal?.removeEventListener("abort", abort);
      }
    };
    const base = admin ? "/api/admin/deposits" : "/api/wallet/deposits";
    let formDraft = null;
    host.replaceChildren();
    const settingsHost = node("div"),
      listHost = node("div");
    const refreshButton = button(t("refresh"), () => refresh().catch(fail));
    host.append(refreshButton, settingsHost, node("h2", t("history"), "fs-3 my-5"), listHost);
    let filter = null;
    if (admin) {
      filter = node("select", "", "form-select form-select-sm my-4");
      filter.setAttribute("aria-label", t("filter"));
      for (const key of ["all", "pending", "approved", "rejected", "expired"]) {
        const o = node("option", t(key));
        o.value = key;
        filter.append(o);
      }
      filter.value = "pending";
      host.insertBefore(filter, listHost);
      filter.addEventListener("change", () => refresh().catch(fail));
    }
    const fail = error => {
      if (!disposed) toast(error.message || t("failed"), true);
    };
    async function review(d, status) {
      if (busy || disposed) return;
      busy = true;
      try {
        const reason = await App.prompt(t(status === "approved" ? "verify_prompt" : "reject_prompt"), "");
        if (reason === null || reason === false || reason === undefined) return;
        if (!String(reason).trim()) throw new Error(t("review_required"));
        if (
          status === "approved" &&
          !(await App.confirm(App.t("deposits.verify_confirm", { reference: d.reference, amount: money(d.amount) })))
        )
          return;
        if (!(await App.ensureRecentAuth()) || disposed) return;
        if (disposed) return;
        await request(base + "/" + d.id + "/review", {
          method: "POST",
          body: { status, reason: String(reason).trim(), paymentVerified: status === "approved" }
        });
        toast(t("saved"));
        await refresh();
      } catch (error) {
        fail(error);
      } finally {
        busy = false;
      }
    }
    function rows(items, reset) {
      if (reset) listHost.replaceChildren();
      if (!items.length && reset) listHost.append(node("p", t("empty"), "text-muted"));
      for (const d of items) {
        const card = node("article", "", "card card-body mb-4 border");
        card.dataset.depositId = d.id;
        card.append(
          node("h3", t("reference") + ": " + d.reference, "fs-5 text-break"),
          node("strong", money(d.amount), "fs-3 text-primary"),
          node("span", t(d.status), "badge badge-light-primary align-self-start my-3")
        );
        if (admin) card.append(node("p", (d.userName || d.userId) + " · " + (d.userEmail || ""), "text-break"));
        card.append(
          node("p", t("expires") + " " + App.formatDateTime(d.expiresAt), "text-muted fs-7"),
          node("p", d.note, "text-break")
        );
        const instructions = node("p", d.instructions, "text-break");
        instructions.style.whiteSpace = "pre-wrap";
        card.append(instructions);
        if (d.reviewReason) card.append(node("p", t("review_reason") + ": " + d.reviewReason, "text-break"));
        if (d.transactionId) card.append(node("p", t("transaction") + ": " + d.transactionId, "text-break fs-7"));
        if (admin && write && ["pending", "expired"].includes(d.status)) {
          const actions = node("div", "", "d-flex gap-2 flex-wrap");
          if (d.status === "pending") {
            const approve = button(t("approve"), () => review(d, "approved"));
            approve.dataset.depositApprove = "1";
            actions.append(approve);
          }
          const reject = button(t("reject"), () => review(d, "rejected"));
          reject.className = "btn btn-sm btn-light-danger";
          reject.dataset.depositReject = "1";
          actions.append(reject);
          card.append(actions);
        }
        listHost.append(card);
      }
    }
    async function buildSettings() {
      const config = await request(base + "/settings");
      if (disposed) return;
      if (admin && !write) return;
      const form = node("form", "", "card card-body my-5 bg-light");
      form.dataset.depositForm = admin ? "settings" : "create";
      form.append(node("h2", t(admin ? "settings" : "create"), "fs-3"));
      const storageKey = "deposit-create:" + userId;
      let pending = null;
      const inputs = {};
      if (admin) {
        for (const [key, type] of [
          ["enabled", "checkbox"],
          ["minimum", "number"],
          ["maximum", "number"],
          ["hours", "number"],
          ["instructions", "textarea"]
        ])
          inputs[key] = control(form, key, config[key], type);
        inputs.minimum.min = "1";
        inputs.maximum.min = "1";
        inputs.hours.min = "1";
        inputs.hours.max = "168";
        inputs.instructions.maxLength = 4000;
      } else {
        if (!config.enabled) {
          settingsHost.append(node("p", t("disabled"), "text-muted my-5"));
          return;
        }
        form.append(node("p", t("manual_hint"), "text-muted fs-7"));
        inputs.amount = control(form, "amount", "", "number");
        inputs.amount.required = true;
        inputs.amount.min = String(config.minimum);
        inputs.amount.max = String(config.maximum);
        inputs.amount.step = "1";
        inputs.note = control(form, "note", "", "textarea");
        inputs.note.maxLength = 500;
        inputs.note.dataset.uiAutosize = "";
        inputs.note.dataset.uiMaxlength = "";
        form.append(
          node(
            "p",
            App.t("deposits.limits", {
              minimum: money(config.minimum),
              maximum: money(config.maximum),
              hours: config.hours
            }),
            "text-muted fs-7"
          )
        );
        try {
          pending = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        } catch (_) {}
        if (pending) {
          inputs.amount.value = pending.amount;
          inputs.note.value = pending.note;
          for (const e of Object.values(inputs)) e.readOnly = true;
        }
      }
      const hint = node("p", pending ? t("retry_hint") : "", "text-muted fs-7");
      form.append(hint);
      const save = node("button", t(admin ? "submit" : "create_request"), "btn btn-sm btn-primary align-self-start");
      save.type = "submit";
      save.dataset.depositSubmit = "1";
      form.append(save);
      formDraft = App.watchFormDraft?.(form);
      let sending = false;
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || disposed) return;
        sending = true;
        save.disabled = true;
        const checkpoint = formDraft?.checkpoint();
        try {
          let payload;
          if (admin) {
            payload = {
              enabled: inputs.enabled.checked,
              minimum: Number(inputs.minimum.value),
              maximum: Number(inputs.maximum.value),
              hours: Number(inputs.hours.value),
              instructions: inputs.instructions.value
            };
            if (!(await App.ensureRecentAuth()) || disposed) return;
          } else {
            if (!pending) {
              pending = {
                amount: Number(inputs.amount.value),
                note: inputs.note.value.trim(),
                idempotencyKey: crypto.randomUUID()
              };
              sessionStorage.setItem(storageKey, JSON.stringify(pending));
            }
            for (const e of Object.values(inputs)) e.readOnly = true;
            payload = pending;
          }
          if (disposed) return;
          const response = await request(base + (admin ? "/settings" : ""), {
            method: admin ? "PUT" : "POST",
            body: payload
          });
          if (!admin) {
            sessionStorage.removeItem(storageKey);
            pending = null;
            inputs.amount.value = "";
            inputs.note.value = "";
            for (const e of Object.values(inputs)) e.readOnly = false;
            hint.textContent = "";
            rows([response.deposit], true);
          }
          formDraft?.markClean(admin ? checkpoint : undefined);
          toast(t("saved"));
          await refresh();
        } catch (error) {
          if (!admin && pending) {
            if ([400, 404, 409, 422].includes(error.status)) {
              sessionStorage.removeItem(storageKey);
              pending = null;
              for (const e of Object.values(inputs)) e.readOnly = false;
            } else hint.textContent = t("retry_hint");
          }
          fail(error);
        } finally {
          sending = false;
          save.disabled = false;
        }
      });
      settingsHost.append(form);
      if (!admin) App.ui?.mount(form);
    }
    listInfinite = App.ui.remoteTable({
      target: listHost,
      mode: "cursor",
      limit: 20,
      isActive: () => listStarted && !disposed && host.isConnected,
      fetchPage: async ({ cursor, query, signal }) => {
        const params = new URLSearchParams({ status: query.status || "all" });
        if (cursor) params.set("before", cursor);
        const data = await request(base + "?" + params, { signal });
        return { items: data.items, nextCursor: data.next };
      },
      append: items => rows(items, false),
      onEmpty: () => rows([], true),
      onError: fail
    });
    async function refresh() {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          if (disposed) return;
          listStarted = true;
          await listInfinite.reload({ status: filter?.value || "all" });
        } while (dirty && !disposed);
      })();
      try {
        return await refreshing;
      } finally {
        refreshing = null;
      }
    }
    const changed = () => refresh().catch(fail);
    App.socket?.on(admin ? "admin:deposit-changed" : "deposit:changed", changed);
    App.socket?.on("connect", changed);
    return {
      async init() {
        await buildSettings();
        if (!disposed) await refresh();
      },
      cleanup() {
        disposed = true;
        if (!admin) App.ui?.unmount(host);
        for (const c of reads) c.abort();
        reads.clear();
        formDraft?.destroy();
        listInfinite?.destroy();
        App.socket?.off(admin ? "admin:deposit-changed" : "deposit:changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  }
  window.DepositView = { create };
  function init() {
    const page = document.querySelector("[data-deposit-page]");
    if (!page || page.dataset.ready) return;
    window.__depositCleanup?.();
    page.dataset.ready = "1";
    const view = create(page.querySelector("[data-deposit-host]"), { userId: page.dataset.userId });
    const loaded = () => {
      if (!page.isConnected) cleanup();
    };
    let unregisterCleanup = () => {};
    function cleanup() {
      unregisterCleanup();
      view.cleanup();
      window.removeEventListener("app:page-loaded", loaded);
      if (window.__depositCleanup === cleanup) window.__depositCleanup = null;
    }
    window.__depositCleanup = cleanup;
    unregisterCleanup = App.onPageCleanup?.(cleanup) || (() => {});
    window.addEventListener("app:page-loaded", loaded);
    view.init().catch(error => {
      if (page.isConnected) App.toast(error.message, true);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__depositInit) window.removeEventListener("app:page-loaded", window.__depositInit);
  window.__depositInit = init;
  window.addEventListener("app:page-loaded", init);
})();
