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
          const selected = new URLSearchParams(location.search).get("coreTab");
          const scripts = {
            assistant: ["/js/admin-assistant.js"],
            credentials: ["/js/credentials.js"],
            transfer: ["/js/data-transfer.js"],
            trash: ["/js/trash.js"],
            api: ["/js/api-management.js"],
            webhooks: ["/js/webhooks.js"],
            tracing: ["/js/admin-tracing.js"],
            explorer: [
              "/js/database-explorer.js",
              "/js/database-documents.js",
              "/js/database-workbench.js",
              "/js/database-governance.js"
            ],
            codeEditor: ["/js/admin/code-editor.js"],
            guide: ["/js/core-platform-guide.js"]
          };
          await ctx.loadScripts(scripts[selected] || []);
          await ctx.loadScript("/js/core-platform.js");
          if (disposed || !ctx.isActive("core")) return;
          own(await window.renderCorePlatform(ctx.panel, ctx.vi, ctx.loadScript, ctx));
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
