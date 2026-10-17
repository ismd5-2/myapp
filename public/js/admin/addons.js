"use strict";
(() => {
  window.AdminModuleRegistry.define("addons", ctx => {
    let addonCleanup = null;
    return {
      views: {
        addons: async () => {
          await ctx.loadScript("/js/addon-manager.js");
          addonCleanup?.();
          addonCleanup = await window.renderAddonManager(ctx.panel, ctx.vi);
        },
        osint: async () => {
          await ctx.loadScript("/js/admin/osint.js");
          return window.renderAdminOsint(ctx.panel);
        }
      },
      cleanup() {
        addonCleanup?.();
        addonCleanup = null;
      }
    };
  });
})();
