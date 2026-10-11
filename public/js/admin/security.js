"use strict";
(() => {
  window.AdminModuleRegistry.define("security", ctx => {
    let cleanup = null;
    return {
      views: {
        defense: async () => {
          await ctx.loadScript("/js/security-defense.js");
          cleanup = await window.renderSecurityDefense(ctx.panel, ctx.vi);
          window.__adminOperationsCleanup = cleanup;
        },
        core: async () => {
          await ctx.loadScripts([
            "/js/admin-assistant.js",
            "/js/credentials.js",
            "/js/data-transfer.js",
            "/js/trash.js",
            "/js/api-management.js",
            "/js/webhooks.js"
          ]);
          await ctx.loadScript("/js/core-platform.js");
          cleanup = await window.renderCorePlatform(ctx.panel, ctx.vi);
          window.__adminOperationsCleanup = cleanup;
        }
      },
      cleanup() {
        if (typeof cleanup === "function") cleanup();
        if (window.__adminOperationsCleanup === cleanup) window.__adminOperationsCleanup = null;
        cleanup = null;
      }
    };
  });
})();
