"use strict";
/** Shared feedback for application pages and standalone addon pages. */
(() => {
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

  // A native modal makes the document inert without hiding an open Bootstrap
  // modal, unmounting an editor or serializing the user's draft.
  let updateDialog, restoreSelection, finished, resume;
  function setProductionUpdate(active) {
    if (typeof active !== "boolean" || active === Boolean(updateDialog)) return;
    if (!active) {
      updateDialog.close();
      updateDialog.remove();
      updateDialog = null;
      resume();
      restoreSelection?.();
      restoreSelection = null;
      return;
    }
    finished = new Promise(resolve => {
      resume = resolve;
    });
    App.pauseForUpdate?.();
    const field = document.activeElement;
    if (field && typeof field.selectionStart === "number") {
      const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = field;
      restoreSelection = () => {
        if (!field.isConnected || field.disabled) return;
        field.focus({ preventScroll: true });
        if (typeof field.selectionStart === "number")
          field.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
        field.scrollTop = scrollTop;
        field.scrollLeft = scrollLeft;
      };
    }
    const dialog = document.createElement("dialog");
    dialog.className = "app-production-update border-0 rounded-4 shadow-lg text-center bg-body p-8";
    dialog.setAttribute("aria-labelledby", "production-update-title");
    dialog.setAttribute("aria-describedby", "production-update-message");
    dialog.setAttribute("closedby", "none");
    dialog.addEventListener("cancel", event => event.preventDefault());
    dialog.addEventListener("keydown", event => {
      if (event.key === "Escape") event.preventDefault();
      event.stopPropagation();
    });
    const spinner = document.createElement("span");
    spinner.className = "spinner-border text-primary mb-5";
    spinner.setAttribute("aria-hidden", "true");
    const title = document.createElement("h2");
    title.id = "production-update-title";
    title.className = "fs-3 fw-bold text-gray-900 mb-3";
    title.textContent = App.t("frontend.production_update_title");
    const message = document.createElement("p");
    message.id = "production-update-message";
    message.className = "fs-6 text-gray-700 mb-0";
    message.textContent = App.t("frontend.production_update_message");
    dialog.append(spinner, title, message);
    document.body.append(dialog);
    updateDialog = dialog;
    dialog.showModal();
  }

  // The server sends a snapshot on every connection. Only a failed connection
  // or a disconnect enables HTTP, never a slow initial handshake.
  let updateSocket,
    fallback = false,
    updateExempt = document.body?.dataset?.appFullAdmin === "true",
    retryDelay = 15000,
    pending,
    timer;
  function canCheck() {
    return (
      fallback && !updateSocket?.connected && !updateExempt && !document.hidden && typeof window.fetch === "function"
    );
  }
  function cancelCheck() {
    clearTimeout(timer);
    pending?.abort();
    pending = null;
  }
  function scheduleCheck(delay) {
    clearTimeout(timer);
    if (canCheck() && !pending) timer = setTimeout(checkUpdate, delay);
  }
  function startFallback() {
    if (fallback) return;
    fallback = true;
    retryDelay = 15000;
    scheduleCheck(500);
  }
  async function checkUpdate() {
    if (pending || !canCheck()) return;
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/system/native-status", {
        cache: "no-store",
        signal: controller.signal
      });
      if (!response.ok || response.redirected) return;
      const { data } = await response.json();
      if (controller.signal.aborted || !canCheck()) return;
      if (typeof data?.productionUpdate === "boolean") setProductionUpdate(data.productionUpdate);
      // A rollback can restore an older server without the production flag.
      else if (data?.maintenance === false && data.productionUpdate === undefined) setProductionUpdate(false);
    } catch {
      // A gateway error or disconnection never dismisses the dialog.
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        scheduleCheck(updateDialog ? 4000 : retryDelay);
        retryDelay = updateDialog ? 15000 : Math.min(retryDelay * 2, 60000);
      }
    }
  }
  function stopFallback() {
    fallback = false;
    cancelCheck();
  }
  function bindProductionUpdate(socket) {
    // The rendered role is available before the handshake, even on anonymous standalone sockets.
    if (updateSocket || updateExempt) return;
    updateSocket = socket;
    if (!socket) return startFallback();
    stopFallback();
    socket.on("release:update", (active, options) => {
      updateExempt = options?.adminLogin === true;
      setProductionUpdate(active);
    });
    socket.on("connect", stopFallback);
    socket.on("disconnect", startFallback);
    socket.on("connect_error", startFallback);
  }
  function observeResponse(response) {
    if (![502, 503, 504].includes(response.status)) return false;
    if (response.headers.get("X-Production-Update") !== "1") return false;
    if (!updateExempt && !updateDialog) {
      cancelCheck();
      setProductionUpdate(true);
      // A delayed gateway response can arrive after the final release:update.
      if (updateSocket?.connected) updateSocket.emit("release:status");
      else scheduleCheck(4000);
    }
    return true;
  }
  if (typeof window.fetch === "function" && typeof window.addEventListener === "function") {
    const resumeCheck = () => scheduleCheck(100);
    window.addEventListener("online", resumeCheck);
    window.addEventListener("pageshow", event => {
      if (event.persisted) resumeCheck();
    });
    document.addEventListener("visibilitychange", resumeCheck);
  }

  // The top layer escapes table overflow, even inside transformed modal windows.
  function positionActionMenu(event) {
    const trigger = event.target;
    if (!trigger.closest("table, .table-responsive, .app-action-menu")) return;
    const menu = trigger.parentElement?.querySelector(":scope > .dropdown-menu.show");
    if (!menu || menu.hasAttribute("popover") || menu.classList.contains("app-floating-menu")) return;
    const listeners = new AbortController();
    const parent = menu.parentElement,
      sibling = menu.nextSibling;
    const topLayer = typeof menu.showPopover === "function";
    menu.classList.add("app-floating-menu");
    if (topLayer) {
      menu.setAttribute("popover", "manual");
      menu.showPopover();
    } else {
      (trigger.closest(".modal, .offcanvas") || document.body).append(menu);
      menu.addEventListener(
        "keydown",
        e => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
            trigger.focus();
          }
        },
        { signal: listeners.signal }
      );
    }
    let frame;
    function position() {
      const box = trigger.getBoundingClientRect();
      const view = window.visualViewport;
      const margin = 10;
      const left = (view?.offsetLeft || 0) + margin;
      const top = (view?.offsetTop || 0) + margin;
      const right = left + (view?.width || document.documentElement.clientWidth) - margin * 2;
      const bottom = top + (view?.height || window.innerHeight) - margin * 2;
      if (
        !trigger.isConnected ||
        !box.width ||
        box.bottom < top ||
        box.top > bottom ||
        box.left > right ||
        box.right < left
      )
        return close();
      const below = bottom - box.bottom - 6,
        above = box.top - top - 6;
      menu.style.setProperty("--menu-width", right - left + "px");
      const up = above > below && menu.scrollHeight + 2 > below;
      menu.style.setProperty("--menu-height", Math.max(0, up ? above : below) + "px");
      const x = menu.classList.contains("dropdown-menu-end") ? box.right - menu.offsetWidth : box.left;
      menu.style.setProperty("--menu-x", Math.max(left, Math.min(right - menu.offsetWidth, x)) + "px");
      menu.style.setProperty("--menu-y", (up ? box.top - menu.offsetHeight - 6 : box.bottom + 6) + "px");
    }
    function schedule(e) {
      if (e.target === menu || frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        position();
      });
    }
    function close() {
      window.bootstrap?.Dropdown.getInstance(trigger)?.hide();
      cleanup();
    }
    function cleanup() {
      if (listeners.signal.aborted) return;
      listeners.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      unregister();
      if (topLayer) {
        if (menu.matches(":popover-open")) menu.hidePopover();
        menu.removeAttribute("popover");
      } else parent.insertBefore(menu, sibling?.parentElement === parent ? sibling : null);
      menu.classList.remove("app-floating-menu");
      for (const name of ["x", "y", "width", "height"]) menu.style.removeProperty("--menu-" + name);
    }
    const unregister = App.onPageCleanup(close);
    const observer = new MutationObserver(() => {
      if (!trigger.isConnected || !menu.isConnected) close();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    trigger.addEventListener("hidden.bs.dropdown", cleanup, { signal: listeners.signal });
    for (const target of [window, window.visualViewport]) {
      for (const type of ["scroll", "resize"])
        target?.addEventListener(type, schedule, { capture: true, passive: true, signal: listeners.signal });
    }
    position();
  }

  function actionMenu(items = [], options = {}) {
    const wrap = document.createElement("div");
    wrap.className = "dropdown d-inline-block app-action-menu";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = options.toggleClass || "btn btn-sm btn-light-primary dropdown-toggle";
    toggle.textContent = options.label || App.t("frontend.scripts.thao_t_c");
    toggle.setAttribute("data-bs-toggle", "dropdown");
    toggle.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.className = "dropdown-menu dropdown-menu-end shadow-sm";

    for (const item of items) {
      if (!item) continue;
      if (item.divider) {
        menu.append(document.createElement("div"));
        menu.lastElementChild.className = "dropdown-divider";
        continue;
      }
      const entry = document.createElement(item.href ? "a" : "button");
      entry.className = "dropdown-item" + (item.danger ? " text-danger" : "");
      entry.textContent = item.label || "";
      if (item.href) {
        entry.href = item.href;
        if (item.download) entry.setAttribute("download", item.download === true ? "" : item.download);
        if (item.target) {
          entry.target = item.target;
          if (item.target === "_blank") entry.rel = "noopener";
        }
      } else {
        entry.type = "button";
        entry.addEventListener("click", event => item.action?.(event, entry));
      }
      if (item.disabled) entry.classList.add("disabled");
      menu.append(entry);
    }

    if (options.fixed) {
      const initialize = () =>
        window.bootstrap?.Dropdown.getOrCreateInstance(toggle, {
          popperConfig: defaults => ({ ...defaults, strategy: "fixed" })
        });
      toggle.addEventListener("pointerdown", initialize);
      toggle.addEventListener("focus", initialize);
      toggle.addEventListener("hidden.bs.dropdown", () => window.bootstrap?.Dropdown.getInstance(toggle)?.dispose());
    }
    wrap.append(toggle, menu);
    return wrap;
  }

  window.App = Object.assign(window.App || {}, {
    actionMenu,
    positionActionMenu,
    productionUpdate: {
      attach: bindProductionUpdate,
      active: () => Boolean(updateDialog),
      finished: () => finished,
      observeResponse
    },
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
      if (options.otp && App.otp) {
        // SweetAlert looks for its own input directly under the popup. Give the
        // segmented field its own container and keep the same prompt contract.
        const code = document.createElement("input");
        code.type = "text";
        code.className = "form-control";
        code.autocomplete = "one-time-code";
        code.maxLength = 128;
        code.setAttribute("aria-label", String(message));
        code.value = String(initialValue ?? "");
        code.addEventListener("keydown", event => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          window.Swal.clickConfirm();
        });
        const result = await dialog({
          text: String(message),
          showCancelButton: true,
          focusConfirm: false,
          willOpen() {
            window.Swal.getHtmlContainer().after(code);
            App.otp.mount(code, "recovery");
          },
          didOpen: () => code.focus(),
          preConfirm: () => code.value
        });
        return result.isConfirmed ? result.value : null;
      }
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
