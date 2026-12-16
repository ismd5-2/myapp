"use strict";
/** Table-record editors opt in explicitly. Other editors retain their original inline nodes. */
(() => {
  const App = (window.App ||= {});
  if (App.editors) return;
  const records = new Map();
  const attachments = new WeakMap();
  function close(content) {
    records.get(content)?.modal.hide();
  }
  function open(content, options = {}) {
    if (!content?.isConnected || options.record !== true) return null;
    for (const item of records.values()) if (!item.marker.isConnected || !item.content.isConnected) item.dispose();
    const trigger = options.trigger || document.activeElement;
    if (records.has(content)) {
      records.get(content).modal.show();
      return records.get(content);
    }
    const marker = document.createComment("editor position");
    content.before(marker);
    const element = document.createElement("div");
    element.className = "modal app-editor-modal";
    element.tabIndex = -1;
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-modal", "true");
    const dialog = document.createElement("div"),
      shell = document.createElement("div"),
      header = document.createElement("div"),
      title = document.createElement("h2"),
      dismiss = document.createElement("button"),
      body = document.createElement("div");
    // Scroll the dialog itself so nested dropdowns and plugin popovers are not clipped by modal-content.
    dialog.className = "modal-dialog modal-dialog-centered modal-xl";
    shell.className = "modal-content";
    header.className = "modal-header";
    title.className = "modal-title fs-4 text-break";
    title.textContent = options.title || App.t("admin.edit");
    title.id = "editor-" + crypto.randomUUID();
    element.setAttribute("aria-labelledby", title.id);
    dismiss.type = "button";
    dismiss.className = "btn btn-sm btn-icon btn-light";
    dismiss.textContent = "×";
    dismiss.setAttribute("aria-label", App.t("common.close"));
    body.className = "modal-body";
    body.append(content);
    header.append(title, dismiss);
    shell.append(header, body);
    dialog.append(shell);
    element.append(dialog);
    marker.parentNode.append(element);
    const modal = new bootstrap.Modal(element, { backdrop: true, keyboard: true, focus: true });
    let disposed = false;
    const restore = () => {
      if (disposed) return;
      disposed = true;
      const ownerPresent = marker.isConnected;
      records.delete(content);
      modal.dispose();
      if (marker.isConnected) marker.replaceWith(content);
      element.remove();
      if (ownerPresent) options.onClose?.();
      if (trigger?.isConnected) trigger.focus?.({ preventScroll: true });
    };
    element.addEventListener("hidden.bs.modal", restore, { once: true });
    dismiss.onclick = () => modal.hide();
    const record = {
      modal,
      element,
      marker,
      content,
      dispose() {
        modal.hide();
        restore();
      }
    };
    records.set(content, record);
    modal.show();
    return record;
  }
  function attach(content, options = {}) {
    // Keep older installed addon/workspace controllers usable without creating a modal or opener.
    if (options.record !== true) {
      content.hidden = false;
      return { show: () => (content.hidden = false), close() {}, destroy() {} };
    }
    if (attachments.has(content)) return attachments.get(content);
    const originalId = content.id;
    content.id ||= "editor-content-" + crypto.randomUUID();
    content.dataset.editModalOwner = "1";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.dataset.editModalTrigger = "";
    trigger.setAttribute("aria-controls", content.id);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.className = "btn btn-sm btn-light-primary mb-4";
    trigger.textContent = options.title || App.t("admin.edit");
    content.before(trigger);
    content.hidden = true;
    const show = () => {
      content.hidden = false;
      open(content, {
        ...options,
        trigger,
        onClose() {
          content.hidden = true;
          options.onClose?.();
        }
      });
    };
    trigger.addEventListener("click", show);
    const attachment = {
      show,
      close: () => close(content),
      destroy() {
        close(content);
        trigger.remove();
        content.hidden = false;
        delete content.dataset.editModalOwner;
        if (!originalId) content.removeAttribute("id");
        attachments.delete(content);
      }
    };
    attachments.set(content, attachment);
    return attachment;
  }
  function sync() {
    if (App.adminEditorUnlimited)
      document
        .querySelectorAll("[data-admin-root] textarea[maxlength]")
        .forEach(control => control.removeAttribute("maxlength"));
    for (const item of records.values()) if (!item.marker.isConnected || !item.content.isConnected) item.dispose();
  }
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  sync();
  window.addEventListener("app:page-unloading", () => {
    for (const item of records.values()) item.dispose();
  });
  let sourceCount = 0;
  function sourceMeter(input, limit = () => null) {
    const output = document.createElement("output");
    output.id = "studio-source-size-" + ++sourceCount;
    output.dataset.studioBytes = "";
    output.className = "form-text d-block mt-0 mb-3";
    const descriptions = (input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    input.setAttribute("aria-describedby", [...descriptions, output.id].join(" "));
    const encoder = new TextEncoder();
    let previous, bytes;
    function refresh() {
      // Input listeners and the draft controller can both refresh one edit.
      // Re-evaluate the relevant limit even when the content is unchanged.
      const value = input.value;
      if (value !== previous) {
        bytes = encoder.encode(value).byteLength;
        previous = value;
      }
      const max = limit();
      const format = value => {
        const mib = value >= 1024 * 1024;
        const amount = value / (mib ? 1024 * 1024 : 1024);
        return amount.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (mib ? " MiB" : " KiB");
      };
      const label = max
        ? App.t("layout.source_bytes_limit", { used: format(bytes), limit: format(max) })
        : App.t("layout.source_bytes", { used: format(bytes) });
      if (output.textContent !== label) output.textContent = label;
      output.classList.toggle("text-danger", Boolean(max && bytes > max));
    }
    input.addEventListener("input", refresh);
    return { output, refresh };
  }
  App.editors = Object.freeze({ open, close, attach, sourceMeter });
})();
