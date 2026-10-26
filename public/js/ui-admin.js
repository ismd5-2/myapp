"use strict";
/** UI6: opt-in Admin boundary for native-compatible form adapters; no API or paging owner. */
(() => {
  const App = (window.App ||= {});
  if (!App.ui || App.adminUI) return;
  let sequence = 0;
  App.ui.register("admin-tablist", {
    selector: "[data-ui-tablist]",
    mount(nav, ctx) {
      const panel = nav.nextElementSibling;
      if (!panel) return;
      const saved = new Map();
      const set = (node, name, value) => {
        if (!saved.has(node)) saved.set(node, new Map());
        if (!saved.get(node).has(name)) saved.get(node).set(name, node.getAttribute(name));
        node.setAttribute(name, value);
      };
      const links = () => [...nav.querySelectorAll(":scope > .nav-link")];
      const sync = () => {
        const items = links(),
          selected = items.find(item => item.classList.contains("active")) || items[0];
        const focused = items.includes(document.activeElement) ? document.activeElement : selected;
        set(nav, "role", "tablist");
        set(panel, "role", "tabpanel");
        if (!panel.id) set(panel, "id", "admin-panel-" + ++sequence);
        for (const item of items) {
          if (!item.id) set(item, "id", "admin-tab-" + ++sequence);
          set(item, "role", "tab");
          set(item, "aria-controls", panel.id);
          set(item, "aria-selected", String(item === selected));
          set(item, "tabindex", item === focused ? "0" : "-1");
        }
        if (selected) set(panel, "aria-labelledby", selected.id);
      };
      ctx.listen(nav, "keydown", event => {
        const items = links().filter(item => !item.hidden && !item.classList.contains("disabled"));
        const index = items.indexOf(event.target);
        if (index < 0) return;
        if (event.key === " ") {
          event.preventDefault();
          items[index].click();
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
        items[next].focus();
        sync();
      });
      const observer = new MutationObserver(sync);
      observer.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
      ctx.onCleanup(() => {
        observer.disconnect();
        for (const [node, attributes] of saved)
          for (const [name, value] of attributes) {
            if (value === null) node.removeAttribute(name);
            else node.setAttribute(name, value);
          }
      });
      sync();
    }
  });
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
    mount: root => App.ui.mount(root),
    unmount: root => App.ui.unmount(root)
  });
})();
