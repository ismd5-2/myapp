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
          dispose = window.SupportPage.mount(context.panel, {
            mode: "staff",
            admin: Boolean(context.panel.closest("[data-admin-role='admin']"))
          });
        }
      },
      cleanup() {
        dispose?.();
      }
    };
  });
})();
