"use strict";
(() => {
  window.AdminModuleRegistry.define("addons", ctx => ({
    views: {
      addons: async () => {
        await ctx.loadScript("/js/addon-manager.js");
        return window.renderAddonManager(ctx.panel, ctx.vi);
      },
      osint: async () => {
        await ctx.loadScript("/js/admin/osint.js");
        return window.renderAdminOsint(ctx.panel);
      }
    },
    cleanup() {}
  }));
})();
