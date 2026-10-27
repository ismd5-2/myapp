"use strict";
/** UI7: native-compatible components inside owned User and Addon fragments. */
(() => {
  const App = (window.App ||= {});
  if (!App.ui || App.userUI) return;
  const boundaries = new WeakMap();
  const selector =
    "[data-account-tabs], [data-wallet-page], [data-deposit-page], [data-shop-page], [data-affiliate-page], [data-addon-manage], [data-addon-page]";
  App.ui.register("account-tablist", {
    selector: '[data-account-tabs] nav[role="tablist"]',
    mount(nav, ctx) {
      const tabs = [...nav.querySelectorAll("[data-account-tab]")];
      const saved = tabs.map(tab => ({ tab, id: tab.getAttribute("id"), tabindex: tab.getAttribute("tabindex") }));
      const selected = tabs.find(tab => tab.getAttribute("aria-selected") === "true");
      const panel = selected && document.getElementById(selected.getAttribute("aria-controls"));
      const panelLabel = panel?.getAttribute("aria-labelledby");
      tabs.forEach(tab => {
        if (!tab.id) tab.id = "account-tab-" + tab.dataset.accountTab;
        tab.tabIndex = tab === selected ? 0 : -1;
      });
      if (panel && selected) panel.setAttribute("aria-labelledby", selected.id);
      ctx.listen(nav, "keydown", event => {
        const visible = tabs.filter(tab => !tab.hidden && getComputedStyle(tab).display !== "none");
        const index = visible.indexOf(event.target);
        if (index < 0) return;
        if (event.key === " ") {
          event.preventDefault();
          visible[index].click();
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? visible.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + visible.length) % visible.length;
        tabs.forEach(tab => {
          tab.tabIndex = tab === visible[next] ? 0 : -1;
        });
        visible[next].focus();
      });
      ctx.onCleanup(() => {
        for (const { tab, id, tabindex } of saved) {
          if (id === null) tab.removeAttribute("id");
          else tab.setAttribute("id", id);
          if (tabindex === null) tab.removeAttribute("tabindex");
          else tab.setAttribute("tabindex", tabindex);
        }
        if (panel) {
          if (panelLabel === null) panel.removeAttribute("aria-labelledby");
          else panel.setAttribute("aria-labelledby", panelLabel);
        }
      });
    }
  });
  App.ui.register("user-components", {
    selector,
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
        const controls = [...container.querySelectorAll("select, textarea")];
        if (container.matches?.("select, textarea")) controls.unshift(container);
        for (const element of controls) {
          if (!root.contains(element) || skip(element)) continue;
          if (element.matches("select:not([size])") && !element.multiple && !window.jQuery?.(element).data("select2"))
            mark(element, "data-ui-select", element.options.length > 8 ? "search" : "plain");
          if (
            element.matches("textarea:not([readonly])") &&
            !element.classList.contains("font-monospace") &&
            !element.hasAttribute("data-ui-rich-editor")
          ) {
            mark(element, "data-ui-autosize");
            if (element.maxLength > 0) mark(element, "data-ui-maxlength");
          }
        }
        App.ui.mount(container);
      };
      const release = container => {
        App.ui.unmount(container);
        for (const [element, attributes] of marked)
          if (container === element || container.contains?.(element)) {
            for (const name of attributes) element.removeAttribute(name);
            marked.delete(element);
          }
      };
      const observer = new MutationObserver(records => {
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
      queueMicrotask(() => {
        if (ctx.isActive()) prepare(root);
      });
    }
  });
  App.userUI = Object.freeze({
    refresh: container => boundaries.get(container?.closest?.(selector))?.(container),
    mount: root => App.ui.mount(root),
    unmount: root => App.ui.unmount(root)
  });
})();
