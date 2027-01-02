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
          await Promise.all([
            ctx.loadScript("/api/admin/assets/js/security-defense.js"),
            ctx.loadScript("/api/admin/assets/js/defense-overview.js")
          ]);
          if (disposed || !ctx.isActive("defense")) return;
          own(
            await window.renderSecurityDefense(ctx.panel, ctx.vi, () =>
              ctx.loadScript("/api/admin/assets/js/url-blocklist.js")
            )
          );
        },
        core: async () => {
          const selected = new URLSearchParams(location.search).get("coreTab");
          const scripts = {
            loadbalancer: ["/api/admin/assets/js/core-platform-loadbalancer.js"],
            database: ["/api/admin/assets/js/core-platform-database.js"],
            permissions: ["/api/admin/assets/js/core-platform-permissions.js"],
            modules: ["/api/admin/assets/js/core-platform-modules.js"],
            cache: ["/api/admin/assets/js/core-platform-cache.js"],
            storage: ["/api/admin/assets/js/core-platform-storage.js"],
            migrations: ["/api/admin/assets/js/core-platform-migrations.js"],
            features: ["/api/admin/assets/js/core-platform-features.js"],
            incidents: ["/api/admin/assets/js/core-platform-incidents.js"],
            assistant: ["/api/admin/assets/js/admin-assistant.js"],
            credentials: ["/api/admin/assets/js/credentials.js"],
            transfer: ["/api/admin/assets/js/data-transfer.js"],
            trash: ["/api/admin/assets/js/trash.js"],
            api: ["/api/admin/assets/js/api-management.js"],
            webhooks: ["/api/admin/assets/js/webhooks.js"],
            tracing: ["/api/admin/assets/js/admin-tracing.js"],
            explorer: [
              "/api/admin/assets/js/database-profile.js",
              "/api/admin/assets/js/database-batches.js",
              "/api/admin/assets/js/database-streams.js",
              "/api/admin/assets/js/database-records.js",
              "/api/admin/assets/js/database-explorer.js",
              "/api/admin/assets/js/database-documents.js",
              "/api/admin/assets/js/database-library.js",
              "/api/admin/assets/js/database-trends.js",
              "/api/admin/assets/js/database-workbench.js",
              "/api/admin/assets/js/database-governance.js"
            ],
            codeEditor: ["/api/admin/assets/js/admin/code-editor.js"],
            guide: ["/api/admin/assets/js/core-platform-guide.js"]
          };
          const available = window.AdminNavigation.available(ctx.hasGrant, ctx.root.dataset.adminRole);
          const allowed = selected === "guide" || available.some(item => item.id === selected);
          const dependencies = allowed && Object.hasOwn(scripts, selected) ? scripts[selected] : [];
          await ctx.loadScripts(["/api/admin/assets/js/core-platform.js", ...dependencies]);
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
