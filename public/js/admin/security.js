"use strict";
(() => {
  window.AdminModuleRegistry.define("security", ctx => {
    let cleanup = null;
    let disposed = false;
    const own = value => {
      if (disposed) value?.();
      else {
        cleanup = value;
        window.__adminOperationsCleanup = value;
      }
    };
    return {
      views: {
        defense: async () => {
          await ctx.loadScript("/js/security-defense.js");
          if (disposed || !ctx.isActive("defense")) return;
          own(await window.renderSecurityDefense(ctx.panel, ctx.vi));
        },
        core: async () => {
          await ctx.loadScripts([
            "/js/admin-assistant.js",
            "/js/credentials.js",
            "/js/data-transfer.js",
            "/js/trash.js",
            "/js/api-management.js",
            "/js/webhooks.js",
            "/js/admin-tracing.js",
            "/js/database-explorer.js",
            "/js/database-documents.js",
            "/js/database-workbench.js",
            "/js/database-governance.js"
          ]);
          if (ctx.hasGrant("layout.code")) await ctx.loadScript("/js/admin/code-editor.js");
          await ctx.loadScript("/js/core-platform.js");
          await ctx.loadScript("/js/core-platform-guide.js");
          if (disposed || !ctx.isActive("core")) return;
          own(await window.renderCorePlatform(ctx.panel, ctx.vi, ctx.loadScript));
        }
      },
      cleanup() {
        disposed = true;
        if (typeof cleanup === "function") cleanup();
        if (window.__adminOperationsCleanup === cleanup) window.__adminOperationsCleanup = null;
        cleanup = null;
      }
    };
  });
})();
