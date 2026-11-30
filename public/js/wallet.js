"use strict";
(() => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const money = value =>
    new Intl.NumberFormat(document.documentElement.lang || "vi", {
      style: "currency",
      currency: "VND",
      maximumFractionDigits: 0
    }).format(value);
  const t = key => App.t(`wallet.${key}`);

  function button(label, handler) {
    const el = node("button", label, "btn btn-sm btn-light-primary");
    el.type = "button";
    el.addEventListener("click", handler);
    return el;
  }
  function create(host, { userId, admin = false, write = false }) {
    let disposed = false,
      dirty = false,
      forceHistory = false,
      refreshing = null,
      revision = -1,
      historyInfinite = null;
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
    const base = admin ? "/api/admin/wallets/" + userId : "/api/wallet";
    let formDraft = null;
    host.replaceChildren();
    const summary = node(
      "div",
      "",
      "card card-body border bg-light-primary d-flex flex-row flex-wrap align-items-center justify-content-between gap-3 mb-6"
    );
    const balance = node("strong", "—", "fs-1 fw-bold text-primary");
    balance.dataset.walletBalance = "1";
    const label = node("div");
    label.setAttribute("role", "status");
    const balanceState = node("p", t("balance_loading"), "mb-0 text-gray-700 fs-7");
    label.append(node("div", t("balance"), "text-gray-700"), balance, balanceState);
    const refreshButton = button(t("refresh"), () => refresh().catch(fail));
    summary.append(label, refreshButton);
    host.append(summary);
    const editor = node("div");
    host.append(editor);
    const heading = node("h2", t("history"), "fs-3 mb-4");
    host.append(heading);
    const wrap = node("div", "", "table-responsive"),
      table = node("table", "", "table table-row-dashed align-middle");
    table.style.minWidth = admin ? "1100px" : "900px";
    const head = node("thead"),
      row = node("tr", "", "text-muted fs-7");
    for (const key of ["time", "reference", "type", "amount", "before", "after", "reason", ...(admin ? ["actor"] : [])])
      row.append(node("th", t(key)));
    head.append(row);
    table.append(head);
    const body = node("tbody");
    body.dataset.walletHistory = "1";
    table.append(body);
    wrap.append(table);
    host.append(wrap);
    const fail = error => {
      if (!disposed) toast(error.message || t("failed"), true);
    };
    function rows(items, { target }) {
      for (const item of items) {
        const tr = node("tr");
        tr.dataset.transactionId = item.id;
        const values = [
          App.formatDateTime(item.createdAt),
          "#" + item.sequence,
          t(item.type),
          (item.type === "credit" ? "+" : "-") + money(item.amount),
          money(item.balanceBefore),
          money(item.balanceAfter),
          item.reason,
          ...(admin ? [item.actorId] : [])
        ];
        for (const value of values) tr.append(node("td", String(value)));
        tr.children[3].className = item.type === "credit" ? "text-success text-nowrap" : "text-danger text-nowrap";
        tr.children[1].append(node("div", item.id, "fs-8 text-muted"));
        tr.children[6].className = "text-break";
        tr.children[6].style.minWidth = "200px";
        if (admin) tr.lastElementChild.className = "text-break fs-8";
        target.append(tr);
      }
    }
    function startHistory() {
      return App.ui.dataTable({
        tableId: admin ? "admin.wallet-history" : "account.wallet-history",
        preferencesUrl: admin ? undefined : base + "/table-presentation",
        translate: (key, params) => App.t(["table_controls", key].join("."), params),
        target: body,
        mode: "cursor",
        search: true,
        isActive: () => !disposed && host.isConnected,
        fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
          const params = new URLSearchParams({ limit, q: query.q || "" });
          if (numbered) params.set("page", page);
          else if (cursor) params.set("before", cursor);
          const history = await request(base + "/transactions?" + params, { signal });
          return numbered
            ? history
            : { items: history.items, nextCursor: history.next == null ? null : String(history.next) };
        },
        append: rows,
        onError: fail
      });
    }
    async function refresh({ force = true } = {}) {
      dirty = true;
      forceHistory ||= force;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          const force = forceHistory;
          forceHistory = false;
          const account = await request(base).catch(error => {
            if (!disposed) balanceState.textContent = t(revision < 0 ? "balance_unavailable" : "balance_stale");
            throw error;
          });
          if (disposed) return;
          if (account.revision < revision) {
            dirty = true;
            forceHistory ||= force;
            continue;
          }
          const changed = account.revision > revision;
          revision = account.revision;
          balance.textContent = money(account.balance);
          balanceState.textContent = t("balance_current");
          if (!historyInfinite) {
            historyInfinite = startHistory();
            await historyInfinite.ready;
          } else if (force || changed) await historyInfinite.refresh();
        } while (dirty && !disposed);
      })();
      try {
        return await refreshing;
      } finally {
        refreshing = null;
      }
    }
    if (admin && write) {
      const form = node("form", "", "card card-body bg-light mb-6");
      form.dataset.walletForm = "1";
      form.append(node("h2", t("adjust"), "fs-3"));
      const type = node("select", "", "form-select form-select-sm");
      type.name = "type";
      for (const key of ["credit", "debit"]) {
        const option = node("option", t(key));
        option.value = key;
        type.append(option);
      }
      const amount = node("input", "", "form-control form-control-sm");
      amount.type = "number";
      amount.name = "amount";
      amount.min = "1";
      amount.max = "1000000000000";
      amount.step = "1";
      amount.required = true;
      const reason = node("textarea", "", "form-control form-control-sm");
      reason.name = "reason";
      reason.maxLength = 500;
      reason.required = true;
      for (const [key, control] of [
        ["type", type],
        ["amount", amount],
        ["reason", reason]
      ]) {
        const label = node("label", "", "d-block mb-3");
        label.append(node("span", t(key), "form-label"), control);
        form.append(label);
      }
      const hint = node("p", t("adjust_hint"), "text-muted fs-7");
      const save = node("button", t("submit"), "btn btn-sm btn-primary align-self-start");
      save.type = "submit";
      save.dataset.walletSubmit = "1";
      form.append(hint, save);
      editor.append(form);
      let busy = false,
        pending = null;
      const storageKey =
        "wallet-adjustment:" + (document.querySelector("[data-admin-root]")?.dataset.adminUserId || "") + ":" + userId;
      try {
        pending = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        if (pending) {
          type.value = pending.type;
          amount.value = pending.amount;
          reason.value = pending.reason;
          type.disabled = true;
          amount.readOnly = true;
          reason.readOnly = true;
          hint.textContent = t("retry_hint");
        }
      } catch (_) {
        pending = null;
      }
      formDraft = App.watchFormDraft?.(form);
      const unlock = () => {
        sessionStorage.removeItem(storageKey);
        pending = null;
        type.disabled = false;
        amount.readOnly = false;
        reason.readOnly = false;
        hint.textContent = t("adjust_hint");
      };
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || disposed) return;
        busy = true;
        save.disabled = true;
        try {
          if (!pending) {
            if (!form.reportValidity()) return;
            const value = Number(amount.value);
            if (!Number.isSafeInteger(value) || value <= 0 || value > 1000000000000 || !reason.value.trim())
              throw new Error(t("invalid_amount"));
            if (!(await App.confirm(App.t("wallet.confirm_adjust", { type: t(type.value), amount: money(value) }))))
              return;
            if (disposed) return;
          }
          if (!(await App.ensureRecentAuth()) || disposed) return;
          if (disposed) return;
          if (!pending)
            pending = {
              type: type.value,
              amount: Number(amount.value),
              reason: reason.value.trim(),
              idempotencyKey: crypto.randomUUID()
            };
          type.disabled = true;
          amount.readOnly = true;
          reason.readOnly = true;
          sessionStorage.setItem(storageKey, JSON.stringify(pending));
          await request(base + "/adjustments", { method: "POST", body: pending });
          unlock();
          amount.value = "";
          reason.value = "";
          formDraft?.markClean();
          toast(t("adjusted"));
          await refresh();
        } catch (error) {
          if (pending && [400, 404, 409, 422].includes(error.status)) unlock();
          else if (pending) hint.textContent = t("retry_hint");
          fail(error);
        } finally {
          busy = false;
          save.disabled = false;
        }
      });
    }
    const changed = event => {
      if (String(event.userId) === userId) refresh().catch(fail);
    };
    const reconnected = () => refresh({ force: false }).catch(fail);
    App.socket?.on(admin ? "admin:wallet-changed" : "wallet:changed", changed);
    App.socket?.on("connect", reconnected);
    return {
      refresh,
      cleanup() {
        disposed = true;
        for (const c of reads) c.abort();
        reads.clear();
        historyInfinite?.destroy();
        formDraft?.destroy();
        App.socket?.off(admin ? "admin:wallet-changed" : "wallet:changed", changed);
        App.socket?.off("connect", reconnected);
      }
    };
  }
  window.WalletView = { create, money, node, button };
  function init() {
    const page = document.querySelector("[data-wallet-page]");
    if (!page || page.dataset.ready) return;
    window.__walletCleanup?.();
    page.dataset.ready = "1";
    const view = create(page.querySelector("[data-wallet-host]"), { userId: page.dataset.userId });
    const loaded = () => {
      if (!page.isConnected) cleanup();
    };
    let unregisterCleanup = () => {};
    function cleanup() {
      unregisterCleanup();
      view.cleanup();
      window.removeEventListener("app:page-loaded", loaded);
      if (window.__walletCleanup === cleanup) window.__walletCleanup = null;
    }
    window.__walletCleanup = cleanup;
    unregisterCleanup = App.onPageCleanup?.(cleanup) || (() => {});
    window.addEventListener("app:page-loaded", loaded);
    view.refresh().catch(error => {
      if (page.isConnected && error.name !== "AbortError") App.toast(error.message, true);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__walletInit) window.removeEventListener("app:page-loaded", window.__walletInit);
  window.__walletInit = init;
  window.addEventListener("app:page-loaded", init);
})();
