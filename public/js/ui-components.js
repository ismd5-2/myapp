"use strict";
/**
 * UI1: component owner/asset registry for Metronic 8.2.1.
 * Global shell modules stay alive; only page-owned components are torn down.
 */
(() => {
  const App = (window.App ||= {});
  if (App.ui) return;

  // Paths are fixed to first-party, packaged assets. Never accept URLs from page markup.
  const assetCatalog = Object.freeze({
    datatables: Object.freeze({
      css: "/plugins/custom/datatables/datatables.bundle.css",
      js: "/plugins/custom/datatables/datatables.bundle.js"
    }),
    fullcalendar: Object.freeze({
      css: "/plugins/custom/fullcalendar/fullcalendar.bundle.css",
      js: "/plugins/custom/fullcalendar/fullcalendar.bundle.js"
    })
  });
  const assets = new Map();
  const components = new Map();
  const instances = new Map();
  const remoteOwners = new WeakMap();

  function ensureFile(url, kind) {
    const existing = Array.from(
      document.querySelectorAll(kind === "js" ? "script[src]" : 'link[rel="stylesheet"]')
    ).find(node => {
      try {
        return new URL(kind === "js" ? node.src : node.href, location.href).pathname === url;
      } catch (_) {
        return false;
      }
    });
    if (existing && existing.dataset.appUiLoading !== "1") return Promise.resolve();
    if (existing?.dataset.appUiLoading === "1")
      return new Promise((resolve, reject) => {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error("UI asset unavailable: " + url)), { once: true });
      });

    const node = document.createElement(kind === "js" ? "script" : "link");
    if (kind === "css") {
      node.rel = "stylesheet";
      node.href = url;
    } else {
      node.src = url;
      node.async = true;
      const nonce = document.querySelector("script[nonce]")?.nonce;
      if (nonce) node.nonce = nonce;
    }
    node.dataset.appUiLoading = "1";
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => finish(new Error("UI asset timeout: " + url)), 12000);
      function finish(error) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        node.dataset.appUiLoading = error ? "error" : "0";
        if (error) {
          node.remove();
          reject(error);
        } else resolve();
      }
      node.addEventListener("load", () => finish(), { once: true });
      node.addEventListener("error", () => finish(new Error("UI asset unavailable: " + url)), { once: true });
      document.head.append(node);
    });
  }

  async function ensureAssets(name) {
    const definition = assetCatalog[name];
    if (!Object.hasOwn(assetCatalog, name)) throw new TypeError("Unknown UI asset: " + name);
    if (assets.has(name)) return assets.get(name);
    const promise = (async () => {
      if (definition.css) await ensureFile(definition.css, "css");
      if (definition.js) await ensureFile(definition.js, "js");
      return true;
    })().catch(error => {
      assets.delete(name); // explicit retry remains possible
      throw error;
    });
    assets.set(name, promise);
    return promise;
  }

  function abortError() {
    return new DOMException("Component no longer mounted", "AbortError");
  }

  function createInstance(name, element, definition) {
    const controller = new AbortController();
    const cleanups = new Set();
    const record = { element, controller, cleanups, disposed: false };
    const alive = () =>
      !record.disposed && element.isConnected && !element.closest?.("[data-ui-inactive]") && !controller.signal.aborted;
    const own = cleanup => {
      if (typeof cleanup !== "function") throw new TypeError("Invalid UI cleanup");
      if (record.disposed) cleanup();
      else cleanups.add(cleanup);
      return () => cleanups.delete(cleanup);
    };
    const dispose = () => {
      if (record.disposed) return;
      record.disposed = true;
      controller.abort();
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch (error) {
          console.error("UI component cleanup failed", name, error);
        }
      }
      cleanups.clear();
    };
    record.dispose = dispose;
    const ctx = {
      element,
      signal: controller.signal,
      isActive: alive,
      onCleanup: own,
      t: (key, vars) => App.t?.(key, vars) || key,
      ensureAssets,
      listen(target, event, handler, options) {
        if (!alive()) return () => {};
        if (!target?.addEventListener || typeof handler !== "function") throw new TypeError("Invalid UI listener");
        const guarded = (...args) => {
          if (alive()) return handler(...args);
        };
        target.addEventListener(event, guarded, options);
        const off = () => target.removeEventListener(event, guarded, options);
        own(off);
        return off;
      },
      onSocket(event, handler) {
        const socket = App.socket;
        if (!alive() || !socket || typeof handler !== "function") return () => {};
        const guarded = (...args) => {
          if (alive()) return handler(...args);
        };
        socket.on(event, guarded);
        const off = () => socket.off(event, guarded);
        own(off);
        return off;
      },
      async request(url, options = {}) {
        if (!alive()) throw abortError();
        const read = ["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase());
        const signal = read
          ? options.signal
            ? AbortSignal.any([controller.signal, options.signal])
            : controller.signal
          : options.signal;
        const result = await App.request(url, { ...options, signal });
        if (!alive()) throw abortError();
        return result;
      }
    };
    const run = async () => {
      if (definition.assets) {
        for (const asset of definition.assets) {
          await ensureAssets(asset);
          if (!alive()) return;
        }
      }
      if (!alive()) return;
      const cleanup = await definition.mount(element, ctx);
      if (typeof cleanup === "function") own(cleanup);
    };
    // Awaiting a deferred script cannot be cancelled. Never mount stale DOM after it resolves.
    record.ready = run().catch(error => {
      if (record.disposed || error?.name === "AbortError") return;
      dispose();
      console.error("UI component initialization failed", name, error);
    });
    return record;
  }

  function mount(container = document) {
    if (!container?.querySelectorAll) return;
    for (const [name, definition] of components) {
      const current = instances.get(name);
      const nodes = [];
      if (container instanceof Element && container.matches(definition.selector)) nodes.push(container);
      nodes.push(...container.querySelectorAll(definition.selector));
      for (const node of nodes) {
        if (!node.isConnected || node.closest?.("[data-ui-inactive]") || current.has(node)) continue;
        current.set(node, createInstance(name, node, definition));
      }
    }
  }

  function unmount(container = document) {
    for (const current of instances.values()) {
      for (const [node, record] of current) {
        if (container === document || container === node || container.contains?.(node)) {
          record.dispose();
          current.delete(node);
        }
      }
    }
  }

  function register(name, definition) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || components.has(name))
      throw new TypeError("Duplicate or invalid UI component");
    if (!definition || typeof definition.selector !== "string" || typeof definition.mount !== "function")
      throw new TypeError("Invalid UI component");
    if (
      definition.assets &&
      (!Array.isArray(definition.assets) || definition.assets.some(key => !Object.hasOwn(assetCatalog, key)))
    )
      throw new TypeError("Unknown UI assets for " + name);
    document.querySelector(definition.selector); // fail invalid selectors at registration
    components.set(name, definition);
    instances.set(name, new Map());
    mount();
    return () => {
      const current = instances.get(name);
      for (const record of current.values()) record.dispose();
      current.clear();
      instances.delete(name);
      components.delete(name);
    };
  }

  /**
   * UI3 remote pager: App.infiniteTable remains the only scroll/observer owner.
   * The data source owns cursor/page, query generation, abort, rendering and teardown.
   * A DataTable plugin must never be initialized on the same remote infinite table.
   */
  function remoteTable(options) {
    if (
      !(options?.target instanceof Element) ||
      typeof options.fetchPage !== "function" ||
      typeof options.append !== "function" ||
      !["cursor", "page"].includes(options.mode || "cursor")
    ) {
      throw new TypeError("Invalid remote table");
    }
    if (typeof App.infiniteTable !== "function") throw new TypeError("App.infiniteTable is required");
    const target = options.target;
    const table = target.closest("table");
    if (
      remoteOwners.has(target) ||
      table?.dataset.appInfiniteRemote === "1" ||
      (table && window.jQuery?.fn?.DataTable?.isDataTable?.(table))
    )
      throw new TypeError("Table already has a pagination owner");
    const mode = options.mode || "cursor";
    const limit = Math.floor(Math.min(100, Math.max(1, Number(options.limit) || 10)));
    let generation = 0;
    let cursor = null;
    let page = 0;
    let hasMore = true;
    let disposed = false;
    let pending = null;
    let pager = null;
    let query = {};
    const isCurrent = gen =>
      !disposed &&
      generation === gen &&
      target.isConnected &&
      (typeof options.isActive !== "function" || options.isActive());

    async function load(gen) {
      if (!isCurrent(gen) || !hasMore) return;
      const requestedPage = page + 1;
      const oldCursor = cursor;
      const controller = new AbortController();
      pending = controller;
      try {
        const result = await options.fetchPage({
          page: requestedPage,
          cursor: oldCursor,
          limit,
          query: { ...query },
          signal: controller.signal
        });
        if (!isCurrent(gen) || controller.signal.aborted) return;
        if (!result || !Array.isArray(result.items)) throw new TypeError("Invalid remote page response");
        const nextCursor = result.nextCursor || null;
        if (mode === "cursor" && nextCursor && nextCursor === oldCursor)
          throw new TypeError("Remote cursor did not advance");
        // Append only for the current generation. No page advance on fetch/render failure.
        await options.append(result.items, { page: requestedPage, query: { ...query }, result });
        if (!isCurrent(gen) || controller.signal.aborted) return;
        page = requestedPage;
        cursor = nextCursor;
        hasMore =
          mode === "cursor"
            ? Boolean(nextCursor)
            : typeof result.hasMore === "boolean"
              ? result.hasMore
              : Number.isFinite(result.total)
                ? page * limit < result.total
                : result.items.length === limit;
        if (page === 1 && result.items.length === 0) options.onEmpty?.();
      } finally {
        if (pending === controller) pending = null;
      }
    }

    function reload(nextQuery = {}) {
      if (disposed) return Promise.resolve();
      generation += 1;
      pending?.abort();
      pager?.destroy();
      pending = null;
      cursor = null;
      page = 0;
      hasMore = true;
      query = { ...nextQuery };
      options.reset?.();
      if (!options.reset) target.replaceChildren();
      const gen = generation;
      pager = App.infiniteTable({
        target,
        scrollRoot: options.scrollRoot,
        threshold: 0.8,
        hasMore: () => isCurrent(gen) && hasMore,
        loadMore: () => load(gen),
        onError: error => {
          if (isCurrent(gen) && error?.name !== "AbortError") options.onError?.(error);
        }
      });
      return pager.check(true);
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      pending?.abort();
      pager?.destroy();
      pager = null;
      remoteOwners.delete(target);
    }

    const result = {
      reload,
      destroy,
      check: (force = false) => pager?.check(force),
      get state() {
        return { page, cursor, hasMore, generation, disposed };
      }
    };
    remoteOwners.set(target, result);
    options.owner?.onCleanup?.(destroy);
    result.ready = reload(options.query || {});
    return result;
  }

  /**
   * Metronic DataTables are opt-in for bounded, static tables. Remote infinite
   * tables keep App.infiniteTable as the single paging/sort/filter state owner.
   */
  async function staticDataTable(table, options = {}) {
    if (!(table instanceof HTMLTableElement) || table.dataset.appInfiniteRemote === "1")
      throw new TypeError("DataTables cannot own a remote infinite table");
    if (options.ajax || options.serverSide || options.paging)
      throw new TypeError("Do not attach another pagination owner");
    await ensureAssets("datatables");
    if (!table.isConnected) throw new DOMException("Table detached", "AbortError");
    if (table.dataset.appInfiniteRemote === "1") throw new TypeError("Remote table owns paging");
    const jquery = window.jQuery;
    if (typeof jquery?.fn?.DataTable !== "function") throw new TypeError("Metronic DataTables unavailable");
    if (jquery.fn.DataTable.isDataTable(table)) throw new TypeError("DataTables instance already active");
    const previousInfiniteMode = table.dataset.infiniteTable;
    table.dataset.infiniteTable = "off";
    for (const row of table.tBodies[0]?.rows || []) row.hidden = false;
    const { owner, ...datatableOptions } = options;
    const instance = jquery(table).DataTable({
      paging: false,
      info: false,
      lengthChange: false,
      autoWidth: false,
      ...datatableOptions
    });
    let disposed = false;
    const destroy = () => {
      if (disposed) return;
      disposed = true;
      instance.destroy();
      if (previousInfiniteMode === undefined) delete table.dataset.infiniteTable;
      else table.dataset.infiniteTable = previousInfiniteMode;
    };
    options.owner?.onCleanup?.(destroy);
    return { instance, destroy };
  }

  App.ui = Object.freeze({
    register,
    mount,
    unmount,
    ensureAssets,
    remoteTable,
    staticDataTable,
    isAbort: error => error?.name === "AbortError" || error?.name === "CanceledError"
  });

  let sequence = 0;
  register("tablist", {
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
        if (!panel.id) set(panel, "id", "ui-panel-" + ++sequence);
        for (const item of items) {
          if (!item.id) set(item, "id", "ui-tab-" + ++sequence);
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

  // Events already emitted by the existing AJAX navigator; no second routing system.
  window.addEventListener("app:page-unloading", event => unmount(event.detail?.container || document));
  window.addEventListener("app:page-loaded", event => mount(event.detail?.container || document));
  window.addEventListener("app:resume", () => mount());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mount(), { once: true });
  else mount();
})();
