"use strict";
/** UI5-1: one clipboard contract for Metronic pages, with lifecycle-aware feedback. */
(() => {
  const App = (window.App ||= {});
  if (App.copyText) return;
  const active = options => !options.signal?.aborted && (options.isActive?.() ?? true);
  function fallback(value) {
    const focus = document.activeElement;
    const scroll = [window.scrollX, window.scrollY];
    const ranges = Array.from({ length: window.getSelection()?.rangeCount || 0 }, (_, i) =>
      window.getSelection().getRangeAt(i).cloneRange()
    );
    const selection = focus && "selectionStart" in focus ? [focus.selectionStart, focus.selectionEnd] : null;
    const container = document.querySelector("dialog[open], .modal.show") || document.body;
    const original = document.execCommand,
      own = Object.hasOwn(document, "execCommand");
    let copied = false,
      field;
    // ClipboardJS 2.x returns selected text even when execCommand returns false.
    // Observe the synchronous vendor call so denied copies never get a success toast.
    document.execCommand = function (command, ...args) {
      const result = original.call(this, command, ...args);
      if (String(command).toLowerCase() === "copy") copied = result === true;
      return result;
    };
    try {
      if (typeof window.ClipboardJS?.copy === "function") window.ClipboardJS.copy(value, { container });
      else {
        field = document.createElement("textarea");
        field.value = value;
        field.readOnly = true;
        field.style.cssText = "position:fixed;top:0;left:-9999px";
        container.append(field);
        field.select();
        document.execCommand("copy");
      }
      return copied;
    } finally {
      if (own) document.execCommand = original;
      else delete document.execCommand;
      field?.remove();
      const current = window.getSelection();
      current?.removeAllRanges();
      for (const range of ranges) if (range.startContainer.isConnected) current?.addRange(range);
      if (focus?.isConnected) {
        focus.focus({ preventScroll: true });
        if (selection) {
          try {
            focus.setSelectionRange(...selection);
          } catch (_) {}
        }
      }
      window.scrollTo(...scroll);
    }
  }
  App.copyText = async (value, options = {}) => {
    if (!active(options)) return false;
    if (options.sensitive) {
      if (!(await App.confirm(App.t("ui_clipboard.secret_confirm"))) || !active(options)) return false;
    }
    // Read the current value only after confirmation; never cache secrets in markup/logs.
    const content = typeof value === "function" ? value() : value;
    if (!active(options)) return false;
    if (typeof content !== "string" || !content.length) {
      App.toast(App.t("ui_clipboard.empty"), true);
      return false;
    }
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(content);
          copied = true;
        } catch (_) {
          if (active(options)) copied = fallback(content);
        }
      } else copied = fallback(content);
    } catch (_) {}
    if (!active(options)) return false;
    App.toast(App.t(copied ? "ui_clipboard.copied" : "ui_clipboard.failed"), !copied);
    return copied;
  };
  App.ui?.register("clipboard", {
    selector: "button[data-ui-copy]",
    mount(button, ctx) {
      let busy = false;
      const scope = button.closest("[data-ui-copy-scope]") || button.closest(".card, .modal, form");
      const target = () => {
        if (!scope?.isConnected || !scope.contains(button)) return null;
        try {
          return scope.querySelector(button.dataset.uiCopy);
        } catch (_) {
          return null;
        }
      };
      ctx.listen(button, "click", async event => {
        event.preventDefault();
        if (busy || button.disabled) return;
        const field = target();
        if (!field) {
          App.toast(App.t("ui_clipboard.empty"), true);
          return;
        }
        busy = true;
        const disabled = button.disabled;
        button.disabled = true;
        try {
          await App.copyText(
            () => {
              const current = target();
              return current && current === field ? ("value" in current ? current.value : current.textContent) : "";
            },
            {
              sensitive: button.dataset.uiCopySensitive === "true" || field.type === "password",
              signal: ctx.signal,
              isActive: () => ctx.isActive() && target() === field && field.isConnected
            }
          );
        } finally {
          busy = false;
          if (ctx.isActive()) button.disabled = disabled;
        }
      });
    }
  });
})();
