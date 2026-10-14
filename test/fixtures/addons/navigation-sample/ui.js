"use strict";
(() => {
  const init = () =>
    App.mountAddon("navigation-sample", ctx => {
      const mount = ctx.root.querySelector("[data-n6-sample]");
      const link = document.createElement("a");
      link.href = "/addons/navigation-sample?panel=dynamic";
      link.className = "btn btn-light-primary";
      link.dataset.n6DynamicLink = "";
      link.textContent = ctx.t("dynamic");
      mount.querySelector("[data-n6-dynamic]").append(link);
      let ticks = 0;
      ctx.interval(() => {
        mount.querySelector("[data-n6-ticks]").textContent = String(++ticks);
      }, 50);
      ctx.onSocket("n6:probe", () => {
        mount.dataset.socketReceived = "yes";
      });
      ctx.listen(window, "n6:probe", () => {
        mount.dataset.eventReceived = "yes";
      });
      ctx.onCleanup(() => {
        mount.dataset.disposed = "yes";
      });
    });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
