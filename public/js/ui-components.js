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
  const dataTableOwners = new WeakSet();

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
      (table &&
        window.jQuery?.fn?.DataTable?.isDataTable?.(table) &&
        !(dataTableOwners.has(table) && options.displayOnly === table))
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
    let refreshing = null;
    let refreshAgain = false;
    let pager = null;
    let query = {};
    const isCurrent = gen =>
      !disposed &&
      generation === gen &&
      target.isConnected &&
      (typeof options.isActive !== "function" || options.isActive());

    async function load(gen) {
      if (refreshing) await refreshing;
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
        await options.append(result.items, {
          page: requestedPage,
          limit,
          query: { ...query },
          result,
          signal: controller.signal
        });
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
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      } finally {
        if (pending === controller) pending = null;
      }
    }

    function refresh() {
      if (disposed) return Promise.resolve();
      if (mode !== "cursor" || typeof options.reconcile !== "function") return reload(query);
      if (refreshing) {
        refreshAgain = true;
        return refreshing;
      }
      if (!page) return pending ? Promise.resolve() : pager?.check(true);
      const gen = generation;
      const controller = new AbortController();
      pending?.abort();
      pending = controller;
      const task = (async () => {
        const items = [];
        let remaining = page * limit;
        let last;
        let snapshot;
        let next = null;
        do {
          const batch = Math.min(100, remaining);
          const result = await options.fetchPage({
            cursor: next,
            limit: batch,
            query: { ...query },
            signal: controller.signal
          });
          if (!isCurrent(gen) || controller.signal.aborted) return;
          if (!Array.isArray(result?.items)) throw new TypeError("Invalid remote page response");
          if (next && next === result.nextCursor) throw new TypeError("Remote cursor did not advance");
          if (last && options.rowKey && snapshot !== result.snapshotId)
            throw new Error(App.t("frontend.scripts.try_again"));
          snapshot = result.snapshotId;
          last = result;
          items.push(...result.items);
          next = result.nextCursor || null;
          remaining -= batch;
        } while (next && remaining > 0);
        await options.reconcile(items, { result: last, signal: controller.signal, query: { ...query }, limit });
        if (!isCurrent(gen) || controller.signal.aborted) return;
        cursor = next;
        hasMore = Boolean(next);
      })()
        .catch(error => {
          if (isCurrent(gen) && !controller.signal.aborted && error?.name !== "AbortError") options.onError?.(error);
        })
        .finally(() => {
          if (pending === controller) pending = null;
          if (refreshing !== task) return;
          refreshing = null;
          if (refreshAgain && isCurrent(gen)) {
            refreshAgain = false;
            void refresh();
          }
        });
      refreshing = task;
      return task;
    }

    function reload(nextQuery = {}) {
      if (disposed) return Promise.resolve();
      generation += 1;
      pending?.abort();
      pager?.destroy();
      pending = null;
      refreshing = null;
      refreshAgain = false;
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
      refresh,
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

  function dataTable(options) {
    const target = options?.target;
    const table = target?.closest("table");
    if (!table || dataTableOwners.has(table) || remoteOwners.has(target))
      throw new TypeError("Table already has a pagination owner");
    dataTableOwners.add(table);
    const viewport = table.parentElement;
    const element = (tag, text = "", classes = "") => {
      const node = document.createElement(tag);
      node.className = classes;
      node.textContent = text;
      return node;
    };
    const t = options.translate || ((key, params) => App.adminUI.tableText(key, params));
    const footer = element("div", "", "d-flex flex-wrap gap-3 align-items-center py-3");
    footer.dataset.tableId = options.tableId;
    const status = element("span", "", "text-muted fs-7");
    status.setAttribute("role", "status");
    const retry = element("button", t("retry"), "btn btn-sm btn-light");
    retry.type = "button";
    retry.hidden = true;
    const controls = element("div", "", "d-flex flex-wrap gap-2 align-items-center");
    const more = element("button", t("load_more"), "btn btn-sm btn-light");
    more.type = "button";
    more.hidden = true;
    more.onclick = () => scroller?.check(true);
    footer.append(status, retry, more, controls);
    viewport.after(footer);
    const search = options.search ? element("input", "", "form-control form-control-sm mb-3 mw-350px") : null;
    let searchTimer;
    if (search) {
      search.type = "search";
      search.maxLength = 100;
      search.placeholder = options.searchLabel || t("search");
      search.setAttribute("aria-label", search.placeholder);
      search.value = options.query?.q || "";
      viewport.before(search);
      const apply = () => {
        clearTimeout(searchTimer);
        if ((query.q || "") !== search.value.trim()) void controller.reload({ ...query, q: search.value.trim() });
      };
      search.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(apply, 300);
      });
      search.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          apply();
        }
      });
    }

    const lifetime = new AbortController();
    let query = { ...options.query };
    let instance, scroller, request, preferences, buttons, exportControl;
    let pending = Promise.resolve();
    let page = 0;
    let pageCount = 0;
    let size = 50;
    let requestedPage = 0;
    const viewportStyle = { maxHeight: viewport.style.maxHeight, overflowY: viewport.style.overflowY };
    const previousInfiniteMode = table.dataset.infiniteTable;
    const addedClasses = [];
    const live = () => !lifetime.signal.aborted && target.isConnected && (options.isActive?.() ?? true);

    function report(error) {
      if (!live() || error?.name === "AbortError") return;
      status.textContent = error?.message || t("load_error");
      retry.hidden = false;
      options.onError?.(error);
    }

    async function renderRows(items, context) {
      const staging = document.createElement("tbody");
      await options.append(items, { ...context, target: staging, preset: preferences.preset });
      return Array.from(staging.rows);
    }

    // Live tables keep DataTables as a display adapter. The remote source owns
    // page boundaries and the order of the rows, including after a deletion.
    const keyed = typeof options.rowKey === "function" && typeof options.rowVersion === "function";
    let retained = new Map();
    async function patchRows(items, context, append = false) {
      const descriptors = items.map(item => ({
        item,
        key: options.rowKey(item, context.result),
        version: options.rowVersion(item)
      }));
      const changed = descriptors.filter(row => retained.get(row.key)?.version !== row.version);
      const rendered = changed.length
        ? await renderRows(
            changed.map(row => row.item),
            context
          )
        : [];
      if (!live() || context.signal.aborted) return;
      if (changed.length !== rendered.length) throw new TypeError(t("load_error"));
      const next = append ? new Map(retained) : new Map();
      let offset = 0;
      for (const { key, version } of descriptors) {
        const previous = retained.get(key);
        next.set(key, previous?.version === version ? previous : { version, node: rendered[offset++] });
      }
      const top = viewport.scrollTop,
        left = viewport.scrollLeft;
      const structureChanged =
        changed.length ||
        next.size !== retained.size ||
        Array.from(next.values()).some(({ node }, index) => target.rows[index] !== node);
      if (structureChanged) {
        for (const [key, row] of retained) {
          const replacement = next.get(key);
          if (!replacement) row.node.remove();
          else if (replacement !== row) row.node.replaceWith(replacement.node);
        }
        if (next.size) {
          if (!retained.size) target.replaceChildren(); // remove the empty-state row
          const ordered = Array.from(next.values(), value => value.node);
          let cursor = target.firstChild;
          for (const row of ordered) {
            if (row !== cursor) target.insertBefore(row, cursor);
            cursor = row.nextSibling;
          }
          // Re-index changed row references without redrawing retained DOM nodes.
          if (next.size !== retained.size || ordered.some((node, i) => instance.row(i).node() !== node)) {
            instance.clear();
            instance.rows.add(ordered);
          }
        } else instance.clear().draw(false);
        retained = next;
        viewport.scrollTop = top;
        viewport.scrollLeft = left;
      }
      options.onSnapshot?.(context.result, context);
    }

    function requestPage(index) {
      pending = draw({ start: index * size, length: size }, null);
      return pending;
    }

    function choosePage(next) {
      if (!pageCount) return;
      const destination = Math.max(0, Math.min(pageCount - 1, next));
      if (keyed) return requestPage(destination);
      instance.page(destination).draw("page");
    }

    function setStatus(first, last, total) {
      status.textContent =
        total === undefined
          ? t("loaded", { count: last })
          : t("shown", { first, last, total, count: last ? last - first + 1 : 0 });
      retry.hidden = true;
      if (exportControl) exportControl.hidden = last === 0;
    }

    function renderControls() {
      const focus = document.activeElement?.dataset.tablePage;
      controls.replaceChildren();
      if (preferences.userSize) {
        const label = element("label", "", "d-flex gap-2 align-items-center");
        label.append(t(preferences.mode === "page" ? "page_size" : "batch_size"));
        const select = element("select", "", "form-select form-select-sm w-auto");
        for (const limit of preferences.sizes) {
          const option = element("option", String(limit));
          option.value = String(limit);
          select.append(option);
        }
        select.value = String(size);
        select.onchange = () => {
          size = Number(select.value);
          if (keyed && preferences.mode === "page") void requestPage(0);
          else if (preferences.mode === "page") instance.page.len(size).page(0).draw("page");
          else {
            scroller.destroy();
            pending = startScroll();
          }
        };
        label.append(select);
        controls.append(label);
      }
      if (preferences.mode !== "page" || pageCount < 2) return;
      const nav = element("nav", "", "d-flex flex-wrap gap-1");
      nav.setAttribute("aria-label", t("pages"));
      const add = (key, title, next, disabled = false) => {
        const button = element("button", title, "btn btn-sm " + (key === "current" ? "btn-primary" : "btn-light"));
        button.type = "button";
        button.dataset.tablePage = key;
        button.disabled = disabled;
        if (key === "current") button.setAttribute("aria-current", "page");
        button.onclick = () => choosePage(next);
        nav.append(button);
      };
      add("first", t("first"), 0, page === 0);
      add("previous", t("previous"), page - 1, page === 0);
      for (let index = Math.max(0, page - 2); index <= Math.min(pageCount - 1, page + 2); index++)
        add(index === page ? "current" : String(index), String(index + 1), index);
      add("next", t("next"), page + 1, page + 1 === pageCount);
      add("last", t("last"), pageCount - 1, page + 1 === pageCount);
      const nested = Boolean(viewport.closest("form"));
      const form = element(nested ? "div" : "form", "", "d-flex flex-wrap gap-2 align-items-center");
      const label = element("label", "", "d-flex align-items-center gap-2");
      const input = element("input", "", "form-control form-control-sm w-80px");
      input.type = "number";
      input.min = "1";
      input.max = String(pageCount);
      input.value = String(page + 1);
      input.required = true;
      label.append(t("go_to"), input);
      const submit = element("button", t("go"), "btn btn-sm btn-light");
      submit.type = nested ? "button" : "submit";
      form.append(label, submit);
      const jump = event => {
        event.preventDefault();
        if (input.reportValidity()) choosePage(Number(input.value) - 1);
      };
      if (nested) {
        submit.onclick = jump;
        input.onkeydown = event => {
          if (event.key === "Enter") jump(event);
        };
      } else form.onsubmit = jump;
      controls.append(nav, form);
      if (focus)
        Array.from(nav.children)
          .find(button => button.dataset.tablePage === focus)
          ?.focus();
    }

    function startScroll() {
      more.hidden = false;
      more.disabled = true;
      viewport.style.maxHeight = "min(65vh, 36rem)";
      viewport.style.overflowY = "auto";
      scroller = remoteTable({
        ...options,
        query,
        limit: size,
        displayOnly: table,
        scrollRoot: viewport,
        fetchPage: input => options.fetchPage({ ...input, numbered: false }),
        reset() {
          options.beforeRender?.();
          retained.clear();
          instance.clear().draw();
          viewport.scrollTop = 0;
          setStatus(0, 0);
        },
        ...(keyed
          ? {
              async reconcile(items, context) {
                await patchRows(items, context);
                if (!live() || context.signal.aborted) return;
                more.disabled = !context.result.nextCursor;
                setStatus(retained.size ? 1 : 0, retained.size, context.result.total);
              }
            }
          : {}),
        async append(items, context) {
          if (keyed) {
            await patchRows(items, context, true);
            if (!live() || context.signal.aborted) return;
            more.disabled = !context.result.nextCursor;
            setStatus(retained.size ? 1 : 0, retained.size, context.result.total);
            return;
          }
          const rows = await renderRows(items, context);
          if (!live() || context.signal.aborted) return;
          instance.rows.add(rows).draw(false);
          const loaded = instance.rows().count();
          const { total, nextCursor, hasMore } = context.result;
          more.disabled =
            options.mode === "cursor"
              ? !nextCursor
              : !(hasMore ?? (total === undefined ? items.length === size : loaded < total));
          setStatus(loaded ? 1 : 0, loaded, total);
          options.afterRender?.();
        },
        onEmpty: undefined,
        onError: report
      });
      retry.onclick = () => (keyed && scroller.state.page ? scroller.refresh() : scroller.check(true));
      return scroller.ready;
    }

    async function draw(params, callback) {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      requestedPage = Math.floor(params.start / params.length);
      if (!live()) return;
      status.textContent = t("loading");
      retry.hidden = true;
      const current = () => live() && !controller.signal.aborted;
      try {
        const context = {
          page: requestedPage + 1,
          limit: params.length,
          query: { ...query },
          signal: controller.signal
        };
        const result = await options.fetchPage({ ...context, numbered: true });
        if (!current()) return;
        if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total)) throw new TypeError(t("load_error"));
        const maxPage = Math.max(0, Math.ceil(result.total / params.length) - 1);
        if (requestedPage > maxPage) {
          if (keyed) return requestPage(maxPage);
          instance.page(maxPage).draw("page");
          return;
        }
        options.beforeRender?.();
        if (keyed) {
          await patchRows(result.items, { ...context, result, numbered: true });
          if (!current()) return;
          const controlsChanged = !pageCount || page !== requestedPage || pageCount !== maxPage + 1;
          page = requestedPage;
          pageCount = maxPage + 1;
          setStatus(
            retained.size ? params.start + 1 : 0,
            retained.size ? params.start + retained.size : 0,
            result.total
          );
          if (controlsChanged) renderControls();
          options.afterRender?.();
          return;
        }
        const rows = await renderRows(result.items, { ...context, result, numbered: true });
        if (!current()) return;
        callback({
          draw: params.draw,
          recordsTotal: result.recordsTotal ?? result.summary?.total ?? result.total,
          recordsFiltered: result.total,
          data: rows.map(source => ({ source }))
        });
        page = requestedPage;
        pageCount = maxPage + 1;
        setStatus(rows.length ? params.start + 1 : 0, rows.length ? params.start + rows.length : 0, result.total);
        renderControls();
        options.afterRender?.();
      } catch (error) {
        if (current()) report(error);
      }
    }

    function createRow(row, { source }, index, cells) {
      for (const attr of source.attributes) row.setAttribute(attr.name, attr.value);
      for (const [position, cell] of Array.from(source.cells).entries()) {
        const dest = cells[position];
        if (!dest) continue;
        for (const attr of cell.attributes) dest.setAttribute(attr.name, attr.value);
        dest.replaceChildren(...cell.childNodes);
      }
    }

    function startExport(numbered) {
      const Buttons = window.jQuery?.fn?.dataTable?.Buttons;
      if (!preferences.exportPage || !options.exportColumns || typeof Buttons !== "function") return;
      buttons = new Buttons(instance, {
        buttons: [
          {
            extend: "csvHtml5",
            text: t(numbered ? "export_page" : "export_loaded"),
            filename: options.tableId,
            exportOptions: {
              columns: options.exportColumns,
              modifier: { page: "current" },
              format: {
                body: (_data, _row, _column, cell) => {
                  const text = (cell?.dataset.tableExport ?? cell?.textContent ?? "").trim();
                  return /^[=+\-@]/.test(text) ? "'" + text : text;
                }
              }
            }
          }
        ]
      });
      exportControl = buttons.container()[0];
      exportControl.hidden = true;
      footer.append(exportControl);
    }

    async function start() {
      status.textContent = t("loading");
      retry.hidden = true;
      try {
        const [response] = await Promise.all([
          App.request(
            options.preferencesUrl ||
              "/api/admin/table-presentation?" + new URLSearchParams({ table: options.tableId }),
            { signal: lifetime.signal }
          ),
          ensureAssets("datatables")
        ]);
        if (!live()) return;
        preferences = response.data;
        const numbered = preferences.mode === "page";
        size = numbered ? preferences.pageSize : preferences.batchSize;
        table.dataset.infiniteTable = "off";
        if (preferences.preset === "advanced") {
          for (const name of ["table-hover", "table-row-bordered"]) {
            if (!table.classList.contains(name)) addedClasses.push(name);
            table.classList.add(name);
          }
        }
        instance = window.jQuery(table).DataTable({
          dom: "t",
          autoWidth: false,
          searching: false,
          ordering: false,
          paging: numbered && !keyed,
          pageLength: size,
          language: { emptyTable: options.emptyLabel || t("empty") },
          ...(numbered && !keyed
            ? {
                serverSide: true,
                columns: Array.from(table.tHead.rows[0].cells, () => ({ data: null, render: () => "" })),
                ajax: (params, callback) => {
                  pending = draw(params, callback);
                },
                createdRow: createRow
              }
            : {})
        });
        startExport(numbered);
        if (numbered && keyed) {
          retry.onclick = () => requestPage(requestedPage);
          await requestPage(0);
        } else if (numbered) {
          retry.onclick = () => instance.page(requestedPage).draw("page");
          await pending;
        } else {
          renderControls();
          await startScroll();
        }
      } catch (error) {
        retry.onclick = () => {
          controller.ready = start();
        };
        report(error);
      }
    }

    function destroy() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      clearTimeout(searchTimer);
      search?.remove();
      request?.abort();
      scroller?.destroy();
      retained.clear();
      buttons?.destroy();
      instance?.destroy();
      if (previousInfiniteMode === undefined) delete table.dataset.infiniteTable;
      else table.dataset.infiniteTable = previousInfiniteMode;
      for (const name of addedClasses) table.classList.remove(name);
      Object.assign(viewport.style, viewportStyle);
      footer.remove();
      dataTableOwners.delete(table);
    }

    const controller = {
      getQuery: () => ({ ...query }),
      reload(nextQuery = {}) {
        query = search ? { q: search.value.trim(), ...nextQuery } : { ...nextQuery };
        if (search) search.value = query.q || "";
        if (!instance) return controller.ready;
        if (scroller) return scroller.reload(query);
        if (keyed) return requestPage(0);
        instance.page(0).draw("page");
        return pending;
      },
      refresh() {
        if (!instance) return controller.ready;
        if (scroller) return keyed ? scroller.refresh() : scroller.reload(query);
        if (keyed) return requestPage(requestedPage);
        instance.draw("page");
        return pending;
      },
      destroy
    };
    controller.ready = start();
    options.owner?.onCleanup?.(destroy);
    return controller;
  }

  function snapshotTable({ items = [], searchText, ...options }) {
    let snapshot = items;
    const fold = value =>
      String(value ?? "")
        .normalize("NFC")
        .toLocaleLowerCase();
    const controller = dataTable({
      ...options,
      search: options.search ?? Boolean(searchText),
      mode: "page",
      fetchPage: ({ page, limit, query }) => {
        const term = fold(query.q);
        const matches = term && searchText ? snapshot.filter(item => fold(searchText(item)).includes(term)) : snapshot;
        const start = (page - 1) * limit;
        return { items: matches.slice(start, start + limit), total: matches.length };
      }
    });
    return Object.assign(controller, {
      setItems(items, nextQuery) {
        snapshot = items;
        return nextQuery === undefined ? controller.refresh() : controller.reload(nextQuery);
      }
    });
  }

  App.ui = Object.freeze({
    register,
    mount,
    unmount,
    ensureAssets,
    remoteTable,
    dataTable,
    snapshotTable,
    addonTables: true,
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
