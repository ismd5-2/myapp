"use strict";
(() => {
  window.AdminModuleRegistry.define("commerce", ctx => {
    let view = null,
      disposed = false;
    async function commerce() {
      await ctx.loadScript("/js/shop.js");
      if (disposed) return;
      ctx.panel.replaceChildren();
      ctx.heading(App.t("shop.admin_title"));
      const host = ctx.node("div");
      ctx.panel.append(host);
      view = ShopView.create(host, { admin: true, write: ctx.hasGrant("commerce.write") });
      await view.refresh();
    }
    return {
      views: { commerce },
      cleanup() {
        disposed = true;
        view?.cleanup();
      }
    };
  });
})();
