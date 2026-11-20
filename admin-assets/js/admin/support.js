"use strict";
(() => {
  window.AdminModuleRegistry.define("support", context => {
    let dispose;
    return {
      views: {
        async support() {
          await context.loadScript("/js/support.js");
          if (!context.isActive("support")) return;
          context.panel.replaceChildren();
          dispose?.();
          const root = context.panel.closest("[data-admin-root]");
          dispose = window.SupportPage.mount(context.panel, {
            mode: "staff",
            admin: root?.dataset.adminRole === "admin",
            release: root?.dataset.release
          });
        }
      },
      cleanup() {
        dispose?.();
      }
    };
  });
})();
