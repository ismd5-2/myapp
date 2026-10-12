"use strict";
(() => {
  window.AdminModuleRegistry.define("deposits", ctx => {
    let view = null,
      disposed = false;
    async function deposits() {
      await ctx.loadScript("/js/deposits.js");
      if (disposed) return;
      ctx.panel.replaceChildren();
      ctx.heading(App.t("deposits.title"));
      const host = ctx.node("div");
      ctx.panel.append(host);
      view = DepositView.create(host, { admin: true, write: ctx.hasGrant("deposits.write") });
      await view.init();
    }
    return {
      views: { deposits },
      cleanup() {
        disposed = true;
        view?.cleanup();
      }
    };
  });
})();
