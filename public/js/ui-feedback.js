"use strict";
/** Shared feedback for application pages and standalone addon pages. */
(() => {
  const vi = () => document.documentElement.lang !== "en";

  let toastHost = null;
  let toastObserver = null;
  let dialogQueue = Promise.resolve();
  let dialogAssets = null;
  const notices = new WeakMap();

  function positionToasts(host) {
    // A popover outside an open modal dialog is inert, even in the top layer.
    const target = document.querySelector("dialog[open]") || document.body;
    if (host.parentElement !== target) {
      if (host.hasAttribute("popover") && host.matches(":popover-open")) host.hidePopover();
      target.append(host);
    }
    if (host.hasAttribute("popover") && !host.matches(":popover-open")) host.showPopover();
  }

  function toast(message, error = false) {
    if (message == null || String(message).trim() === "") return null;
    if (!toastHost) {
      toastHost = document.createElement("div");
      toastHost.className = "app-toast-host";
      toastHost.setAttribute("aria-label", App.t("notifications.center"));
      if (typeof toastHost.showPopover === "function") toastHost.setAttribute("popover", "manual");
      positionToasts(toastHost);
      const currentHost = toastHost;
      toastObserver = new MutationObserver(() => {
        if (currentHost.childElementCount) positionToasts(currentHost);
      });
      toastObserver.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["open"]
      });
    }
    positionToasts(toastHost);
    const host = toastHost;
    const box = document.createElement("div");
    box.className = "toast app-toast show " + (error ? "app-toast-error" : "app-toast-success");
    box.setAttribute("role", error ? "alert" : "status");
    box.setAttribute("aria-live", error ? "assertive" : "polite");
    box.setAttribute("aria-atomic", "true");
    const text = document.createElement("div");
    text.className = "toast-body";
    text.textContent = String(message);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "app-toast-close";
    close.setAttribute("aria-label", App.t("frontend.ui_feedback.dismiss_notification"));
    close.textContent = "×";
    let timer;
    function dismiss() {
      clearTimeout(timer);
      box.remove();
      if (!host.childElementCount) {
        toastObserver?.disconnect();
        host.remove();
        if (toastHost === host) toastHost = null;
      }
    }
    const pause = () => clearTimeout(timer);
    const resume = () => {
      clearTimeout(timer);
      timer = setTimeout(dismiss, error ? 10000 : 5000);
    };
    close.addEventListener("click", dismiss);
    box.addEventListener("mouseenter", pause);
    box.addEventListener("mouseleave", resume);
    box.addEventListener("focusin", pause);
    box.addEventListener("focusout", resume);
    box.append(text, close);
    host.append(box);
    box.dismiss = dismiss;
    // Bound stacked feedback during repeated background failures.
    while (host.childElementCount > 5) host.firstElementChild.dismiss();
    resume();
    return box;
  }

  async function ensureDialogAssets() {
    if (window.Swal?.fire) return;
    // Standalone addon pages load Metronic's existing library only when a dialog is needed.
    dialogAssets ||= Promise.all([
      new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "/plugins/global/plugins.bundle.css";
        css.onload = resolve;
        css.onerror = reject;
        document.head.append(css);
      }),
      new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/plugins/global/plugins.bundle.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      })
    ]);
    try {
      await dialogAssets;
    } catch (error) {
      dialogAssets = null;
      throw error;
    }
  }

  function dialog(options) {
    const { signal, waitForClose = false, ...dialogOptions } = options;
    const task = dialogQueue.then(async () => {
      if (signal?.aborted) return { isConfirmed: false };
      try {
        await ensureDialogAssets();
      } catch (_) {
        if (!signal?.aborted) toast(App.t("frontend.ui_feedback.unable_to_open_dialog_please_reload"), true);
        return { isConfirmed: false };
      }
      if (signal?.aborted) return { isConfirmed: false };
      if (!window.Swal?.fire) {
        toast(App.t("frontend.ui_feedback.unable_to_open_dialog_please_reload"), true);
        return { isConfirmed: false };
      }
      const target = document.querySelector("dialog[open]") || document.querySelector(".modal.show") || document.body;
      let resolveDestroyed;
      const destroyed =
        waitForClose &&
        new Promise(resolve => {
          resolveDestroyed = resolve;
        });
      const result = window.Swal.fire({
        target,
        text: "",
        heightAuto: false,
        buttonsStyling: false,
        confirmButtonText: App.t("frontend.ui_feedback.ok"),
        cancelButtonText: App.t("common.cancel"),
        customClass: {
          confirmButton: "btn btn-primary",
          cancelButton: "btn btn-light",
          input: "form-control"
        },
        ...dialogOptions,
        ...(waitForClose ? { didDestroy: resolveDestroyed } : {})
      });
      const popup = signal ? window.Swal.getPopup() : null;
      const cancel = () => {
        if (popup && window.Swal.getPopup() === popup) window.Swal.close();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const response = await result;
        if (destroyed) await destroyed;
        return signal?.aborted ? { isConfirmed: false } : response;
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    });
    dialogQueue = task.catch(() => {});
    return task;
  }

  window.App = Object.assign(window.App || {}, {
    toast,
    alert: message => dialog({ text: String(message ?? ""), icon: "info" }),
    confirm: async (message, { signal, waitForClose } = {}) =>
      (
        await dialog({
          text: String(message ?? ""),
          icon: "warning",
          showCancelButton: true,
          focusCancel: true,
          signal,
          waitForClose
        })
      ).isConfirmed === true,
    prompt: async (message, initialValue = "", options = {}) => {
      const result = await dialog({
        text: String(message ?? ""),
        input: options.password ? "password" : "text",
        inputAttributes: options.password ? { autocomplete: "current-password", maxlength: "128" } : {},
        inputValue: String(initialValue ?? ""),
        inputAutoTrim: false,
        showCancelButton: true
      });
      return result.isConfirmed ? result.value : null;
    },
    // Compatibility for installed addons: results now use toast, even after their anchor is removed.
    actionNotice: (anchor, message, error = false) => {
      if (anchor && notices.has(anchor)) notices.get(anchor)?.dismiss();
      const box = toast(message, error);
      if (anchor && (typeof anchor === "object" || typeof anchor === "function")) notices.set(anchor, box);
      return box;
    },
    clearActionNotice: anchor => {
      if (anchor && notices.has(anchor)) {
        notices.get(anchor)?.dismiss();
        notices.delete(anchor);
      }
    }
  });
})();
