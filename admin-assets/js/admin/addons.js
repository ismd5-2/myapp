"use strict";
(() => {
  window.AdminModuleRegistry.define("addons", ctx => {
    let addonCleanup = null;
    let disposed = false;
    return {
      views: {
        addons: async () => {
          await ctx.loadScripts(["/js/addon-capabilities.js", "/api/admin/assets/js/addon-manager.js"]);
          addonCleanup?.();
          const cleanup = await window.renderAddonManager(ctx.panel, ctx.vi);
          if (disposed || !ctx.isActive("addons")) cleanup?.();
          else addonCleanup = cleanup;
        },
        osint: async () => {
          await ctx.loadScript("/api/admin/assets/js/admin/osint.js");
          return window.renderAdminOsint(ctx.panel);
        }
      },
      cleanup() {
        disposed = true;
        addonCleanup?.();
        addonCleanup = null;
      }
    };
  });
})();
