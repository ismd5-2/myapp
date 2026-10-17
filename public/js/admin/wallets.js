"use strict";
(() => {
  window.AdminModuleRegistry.define("wallets", ctx => {
    let disposed = false,
      detail = null,
      page = 1,
      query = "",
      generation = 0,
      infinite = null,
      listHost = null,
      search = null;
    const t = key => App.t(`wallet.${key}`);

    async function wallets() {
      const version = ++generation;
      infinite?.destroy();
      infinite = null;
      await ctx.loadScript("/js/wallet.js");
      if (disposed || version !== generation || !ctx.isActive("wallets")) return;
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
      const wrap = ctx.node("div", "", "table-responsive");
      const table = ctx.node("table", "", "table table-row-dashed align-middle");
      const head = ctx.node("thead"),
        tr = ctx.node("tr");
      for (const label of [t("user"), t("balance"), t("actions")]) tr.append(ctx.node("th", label));
      head.append(tr);
      table.append(head);
      const body = ctx.node("tbody");
      table.append(body);
      wrap.append(table);
      listHost.append(wrap);
      ctx.panel.append(listHost);
      page = 1;
      let hasMore = true;
      const loadNext = async () => {
        if (disposed || version !== generation || !listHost.isConnected || !ctx.isActive("wallets") || !hasMore) return;
        const currentPage = page;
        const result = await ctx.request(
          "/api/admin/wallets?page=" + currentPage + "&limit=10&search=" + encodeURIComponent(query)
        );
        if (disposed || version !== generation || !listHost.isConnected || !ctx.isActive("wallets")) return;
        for (const item of result.items) {
          const row = ctx.node("tr");
          row.dataset.walletUser = item.id;
          ctx.cell(row, (item.name || item.username) + " · " + (item.email || ""));
          ctx.cell(row, WalletView.money(item.wallet.balance));
          const open = ctx.button(t("open"), async () => {
            infinite?.destroy();
            infinite = null;
            generation++;
            detail?.cleanup();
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
        if (currentPage === 1 && !body.children.length) ctx.empty(body);
        hasMore = Boolean(result.hasMore);
        page = currentPage + 1;
      };
      infinite = App.infiniteTable({
        target: body,
        threshold: 0.8,
        hasMore: () => !disposed && version === generation && hasMore && ctx.isActive("wallets"),
        loadMore: loadNext
      });
      filter.addEventListener("submit", event => {
        event.preventDefault();
        query = search.value.trim();
        wallets().catch(error => ctx.note(error.message, true));
      });
      await infinite.check(true);
    }

    const changed = () => {
      if (!disposed && !detail && listHost?.isConnected && ctx.isActive("wallets"))
        wallets().catch(error => ctx.note(error.message, true));
    };
    App.socket?.on("admin:wallet-changed", changed);
    App.socket?.on("connect", changed);
    return {
      views: { wallets },
      cleanup() {
        disposed = true;
        generation++;
        infinite?.destroy();
        infinite = null;
        detail?.cleanup();
        App.socket?.off("admin:wallet-changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  });
})();
