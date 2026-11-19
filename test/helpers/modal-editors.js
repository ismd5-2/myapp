"use strict";
/** Existing workflow fixtures open/close the public editor controls before interacting with their fields. */
function modalEditorInteractions(page) {
  // These browser suites exercise editors, credentials, forms and modals—not the
  // cookie banner itself. Start them as visitors who chose essential cookies.
  const originalGoto = page.goto.bind(page);
  page.goto = async (url, options) => {
    if (typeof url === "string" && /^https?:\/\//.test(url))
      await page.setCookie({ name: "qit_cookie_consent", value: "v1_necessary", url: new URL(url).origin });
    return originalGoto(url, options);
  };
  const wait = page.waitForSelector.bind(page),
    click = page.click.bind(page),
    locate = page.locator.bind(page);
  async function uncovered(selector) {
    if (typeof selector !== "string") return;
    // Native checkbox/radio activation also accepts the associated Metronic label.
    // Leave its scroll and hit testing to Puppeteer's native control interaction.
    if (await page.$eval(selector, element => ["checkbox", "radio"].includes(element.type))) return;
    await page.$eval(selector, element => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForFunction(
      selector => {
        const element = document.querySelector(selector);
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.width > 0 && rect.height > 0 && element.contains(hit);
      },
      {},
      selector
    );
  }
  async function prepare(selector, { action = false } = {}) {
    if (typeof selector !== "string") return;
    const element = await wait(selector);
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
      const dismiss = ".app-editor-modal.show > .modal-dialog > .modal-content > .modal-header > button";
      await uncovered(dismiss);
      await locate(dismiss).click();
      try {
        await wait(".app-editor-modal.show", { hidden: true });
      } catch (error) {
        console.error(
          "Editor close state",
          await page.evaluate(() =>
            [...document.querySelectorAll(".app-editor-modal")].map(element => ({
              title: element.querySelector(".modal-title")?.textContent,
              visible: element.classList.contains("show"),
              shown: bootstrap.Modal.getInstance(element)?._isShown,
              transitioning: bootstrap.Modal.getInstance(element)?._isTransitioning,
              swal: Boolean(document.querySelector(".swal2-container"))
            }))
          )
        );
        throw error;
      }
    }
    for (const id of state.owners) {
      const opener = '[data-edit-modal-trigger][aria-controls="' + id + '"]';
      // Loading overlays and closing SweetAlert animations can briefly cover a visible opener.
      await uncovered(opener);
      await locate(opener).click();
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
      if (name === "click") await uncovered(selector);
      return original(selector, ...args);
    };
  }
  const wrapped = (locator, selector) =>
    new Proxy(locator, {
      get(target, name) {
        const value = target[name];
        if (["click", "fill", "hover"].includes(name))
          return async (...args) => {
            await prepare(selector, { action: true });
            if (name === "click") await uncovered(selector);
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
