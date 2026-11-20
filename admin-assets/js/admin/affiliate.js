"use strict";
(() => {
  window.AdminModuleRegistry.define("affiliate", ctx => {
    let view,
      disposed = false;
    async function affiliate() {
      await ctx.loadScript("/js/affiliate.js");
      if (disposed) return;
      ctx.panel.replaceChildren();
      ctx.heading(App.t("affiliate.title"));
      const host = ctx.node("div");
      ctx.panel.append(host);
      view = AffiliateView.create(host, { admin: true, write: ctx.hasGrant("affiliate.write") });
      await view.refresh();
    }
    return {
      views: { affiliate },
      cleanup() {
        disposed = true;
        view?.cleanup();
      }
    };
  });
})();
