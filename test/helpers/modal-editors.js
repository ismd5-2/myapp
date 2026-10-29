"use strict";
/** Existing workflow fixtures open/close the public editor controls before interacting with their fields. */
function modalEditorInteractions(page) {
  const wait = page.waitForSelector.bind(page),
    click = page.click.bind(page);
  async function prepare(selector, { action = false } = {}) {
    if (typeof selector !== "string") return;
    const element = await page.$(selector);
    if (!element) return;
    const state = await element.evaluate(target => {
      const owners = [];
      for (let node = target; node; node = node.parentElement)
        if (node.matches?.("[data-edit-modal-owner]") && node.hidden) owners.unshift(node.id);
      const active = document.querySelector(".app-editor-modal.show");
      return {
        owners,
        close: Boolean(active && !active.contains(target) && !target.closest(".swal2-container, .app-toast-host"))
      };
    });
    await element.dispose();
    if (action && state.close) {
      await click(".app-editor-modal.show > .modal-dialog > .modal-content > .modal-header > button");
      await wait(".app-editor-modal.show", { hidden: true });
    }
    for (const id of state.owners) {
      const opener = '[data-edit-modal-trigger][aria-controls="' + id + '"]';
      await page.$eval(opener, element => element.scrollIntoView({ block: "center" }));
      await click(opener);
      await wait('[id="' + id + '"]', { visible: true });
    }
  }
  page.waitForSelector = async (selector, options) => {
    const element = await wait(selector, options?.visible ? { ...options, visible: false } : options);
    if (element && !options?.hidden) await prepare(selector);
    if (options?.visible) return wait(selector, options);
    return element;
  };
  for (const name of ["click", "type", "select"]) {
    const original = name === "click" ? click : page[name].bind(page);
    page[name] = async (selector, ...args) => {
      await prepare(selector, { action: true });
      return original(selector, ...args);
    };
  }
  const locate = page.locator.bind(page);
  const wrapped = (locator, selector) =>
    new Proxy(locator, {
      get(target, name) {
        const value = target[name];
        if (["click", "fill", "hover"].includes(name))
          return async (...args) => {
            await prepare(selector, { action: true });
            return value.apply(target, args);
          };
        if (
          [
            "filter",
            "map",
            "setTimeout",
            "setVisibility",
            "setWaitForEnabled",
            "setEnsureElementIsInTheViewport",
            "setWaitForStableBoundingBox"
          ].includes(name)
        )
          return (...args) => wrapped(value.apply(target, args), selector);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
  page.locator = selector => wrapped(locate(selector), selector);
  return page;
}
module.exports = { modalEditorInteractions };
