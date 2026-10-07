"use strict";
(() => {
  window.AdminModuleRegistry.define("addons", ctx => ({
    views: {
      addons: async () => {
        await ctx.loadScript("/js/addon-manager.js");
        return window.renderAddonManager(ctx.panel, ctx.vi);
      }
    },
    cleanup() {}
  }));
})();
