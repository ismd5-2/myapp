"use strict";
/** UI6: opt-in Admin boundary for native-compatible form adapters; no API or paging owner. */
(() => {
  const App = (window.App ||= {});
  if (!App.ui || App.adminUI) return;
  const boundaries = new WeakMap();
  App.ui.register("admin-components", {
    selector: "[data-admin-root]",
    mount(root, ctx) {
      const marked = new Map();
      const skip = element =>
        element.closest(
          "[data-ui-native], .select2-container, .tagify, .ql-container, .ql-toolbar, .flatpickr-calendar"
        );
      const mark = (element, name, value = "") => {
        if (element.hasAttribute(name)) return;
        element.setAttribute(name, value);
        if (!marked.has(element)) marked.set(element, new Set());
        marked.get(element).add(name);
      };
      const prepare = container => {
        if (!ctx.isActive() || !container?.querySelectorAll) return;
        const controls = [...container.querySelectorAll("select, textarea, input, form")];
        if (container.matches?.("select, textarea, input, form")) controls.unshift(container);
        for (const element of controls) {
          if (!root.contains(element) || skip(element)) continue;
          if (element.matches("select:not([size])") && !element.multiple && !window.jQuery?.(element).data("select2"))
            mark(element, "data-ui-select", element.options.length > 8 ? "search" : "plain");
          if (
            element.matches("textarea:not([readonly])") &&
            !element.classList.contains("font-monospace") &&
            !element.hasAttribute("data-ui-rich-editor")
          )
            mark(element, "data-ui-autosize");
          if (element.matches("input[maxlength], textarea[maxlength]") && element.maxLength > 0)
            mark(element, "data-ui-maxlength");
          if (
            element.matches('input[type="date"], input[type="datetime-local"], input[type="time"]') &&
            !element._flatpickr
          )
            mark(element, "data-ui-date", element.type === "datetime-local" ? "datetime" : element.type);
          if (element.matches("form") && !element.noValidate) mark(element, "data-ui-validate");
        }
        App.ui.mount(container);
      };
      const release = container => {
        App.ui.unmount(container);
        for (const [element, attributes] of marked) {
          if (container === element || container.contains?.(element)) {
            for (const name of attributes) element.removeAttribute(name);
            marked.delete(element);
          }
        }
      };
      const observer = new MutationObserver(records => {
        // A moved control keeps its owner. Detached fragments must release even if the outer view is still mounted.
        for (const record of records)
          for (const node of record.removedNodes) if (node.nodeType === 1 && !root.contains(node)) release(node);
        for (const record of records)
          for (const node of record.addedNodes)
            if (node.nodeType === 1 && root.contains(node) && !skip(node)) prepare(node);
      });
      boundaries.set(root, prepare);
      observer.observe(root, { childList: true, subtree: true });
      ctx.onCleanup(() => {
        observer.disconnect();
        boundaries.delete(root);
        for (const [element, attributes] of marked) for (const name of attributes) element.removeAttribute(name);
        marked.clear();
      });
      // Do not recursively mount the boundary while register() is creating its own record.
      queueMicrotask(() => {
        if (ctx.isActive()) prepare(root);
      });
    }
  });
  App.adminUI = Object.freeze({
    refresh: container => boundaries.get(container.closest("[data-admin-root]"))?.(container),
    tableText: (key, params) => App.t(["table_presentation", key].join("."), params),
    mount: root => App.ui.mount(root),
    unmount: root => App.ui.unmount(root)
  });
})();
