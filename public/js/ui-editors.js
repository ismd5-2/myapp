"use strict";
/** Shared Metronic editor. Keep the original nodes and owner ancestry so controllers retain their listeners. */
(() => {
  const App = (window.App ||= {});
  if (App.editors) return;
  const records = new Map();
  const attached = new WeakSet();
  const attachments = new WeakMap();
  function close(content) {
    records.get(content)?.modal.hide();
  }
  function open(content, options = {}) {
    if (!content?.isConnected) return null;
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
    document.querySelectorAll("[data-edit-modal]").forEach(content => {
      if (attached.has(content)) return;
      attached.add(content);
      const label = content.dataset.editModal;
      attach(content, { title: label ? App.t(label) : App.t("admin.edit") });
    });
  }
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  sync();
  window.addEventListener("app:page-unloading", () => {
    for (const item of records.values()) item.dispose();
  });
  App.editors = Object.freeze({ open, close, attach });
})();
