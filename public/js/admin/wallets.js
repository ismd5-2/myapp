"use strict";
(() => {
  window.AdminModuleRegistry.define("wallets", ctx => {
    let disposed = false,
      detail = null,
      page = 1,
      query = "",
      generation = 0;
    let listHost, search, previous, next;
    const t = key => App.t(`wallet.${key}`);
    async function directory() {
      const version = ++generation;
      const result = await ctx.request("/api/admin/wallets?page=" + page + "&search=" + encodeURIComponent(query));
      if (disposed || version !== generation) return;
      listHost.replaceChildren();
      const wrap = ctx.node("div", "", "table-responsive");
      const table = ctx.node("table", "", "table table-row-dashed align-middle");
      const head = ctx.node("thead"),
        tr = ctx.node("tr");
      for (const label of [t("user"), t("balance"), t("actions")]) tr.append(ctx.node("th", label));
      head.append(tr);
      table.append(head);
      const body = ctx.node("tbody");
      for (const item of result.items) {
        const row = ctx.node("tr");
        row.dataset.walletUser = item.id;
        ctx.cell(row, (item.name || item.username) + " · " + (item.email || ""));
        ctx.cell(row, WalletView.money(item.wallet.balance));
        const open = ctx.button(t("open"), async () => {
          detail?.cleanup();
          generation++;
          const host = ctx.node("div");
          const back = ctx.button(t("back"), () => {
            detail?.cleanup();
            detail = null;
            wallets().catch(error => ctx.note(error.message, true));
          });
          ctx.panel.replaceChildren(back, ctx.node("h2", item.name || item.username, "fs-3 my-5"), host);
          detail = WalletView.create(host, { userId: item.id, admin: true, write: ctx.hasGrant("wallets.write") });
          await detail.refresh().catch(error => ctx.note(error.message, true));
        });
        ctx.cell(row, open);
        body.append(row);
      }
      ctx.empty(body);
      table.append(body);
      wrap.append(table);
      listHost.append(wrap);
      previous.disabled = page <= 1;
      next.disabled = !result.hasMore;
    }
    async function wallets() {
      await ctx.loadScript("/js/wallet.js");
      if (disposed) return;
      ctx.panel.replaceChildren();
      ctx.heading(t("admin_title"));
      search = ctx.input(query, "search");
      search.placeholder = t("search");
      search.setAttribute("aria-label", t("search"));
      const filter = ctx.node("form", "", "d-flex gap-2 mb-5");
      const submit = ctx.node("button", t("search_button"), "btn btn-sm btn-light-primary");
      submit.type = "submit";
      filter.append(search, submit);
      ctx.panel.append(filter);
      listHost = ctx.node("div");
      ctx.panel.append(listHost);
      previous = ctx.button(t("previous"), () => {
        page--;
        directory().catch(error => ctx.note(error.message, true));
      });
      next = ctx.button(t("next"), () => {
        page++;
        directory().catch(error => ctx.note(error.message, true));
      });
      const pager = ctx.node("div", "", "d-flex gap-2");
      pager.append(previous, next);
      ctx.panel.append(pager);
      filter.addEventListener("submit", event => {
        event.preventDefault();
        query = search.value.trim();
        page = 1;
        directory().catch(error => ctx.note(error.message, true));
      });
      await directory();
    }
    const changed = () => {
      if (!disposed && !detail && listHost?.isConnected) directory().catch(error => ctx.note(error.message, true));
    };
    App.socket?.on("admin:wallet-changed", changed);
    App.socket?.on("connect", changed);
    return {
      views: { wallets },
      cleanup() {
        disposed = true;
        generation++;
        detail?.cleanup();
        App.socket?.off("admin:wallet-changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  });
})();
