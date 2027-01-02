"use strict";
(() => {
  const App = window.App;
  if (App.infiniteTable) return;

  const TABLE_SCROLL_THRESHOLD = 0.8;

  function tableScrollRoot(table) {
    for (let parent = table.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight + 2)
        return parent;
    }
    return null;
  }

  function tableScrollProgress(table, root = null) {
    if (!table.getClientRects().length) return 0;
    const box = table.getBoundingClientRect();
    const viewport = root
      ? root.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight || document.documentElement.clientHeight };
    if (box.bottom <= viewport.top || box.top >= viewport.bottom) return 0;
    return Math.min(1, Math.max(0, (viewport.bottom - box.top) / Math.max(box.height, 1)));
  }

  function infiniteTable(options = {}) {
    const target = typeof options.target === "string" ? document.querySelector(options.target) : options.target;
    if (!(target instanceof Element) || typeof options.loadMore !== "function") {
      return { check() {}, reset() {}, destroy() {} };
    }

    const threshold = Math.min(0.95, Math.max(0.1, Number(options.threshold) || TABLE_SCROLL_THRESHOLD));
    const hasMore = typeof options.hasMore === "function" ? options.hasMore : () => true;
    const table = target.closest("table") || target;
    const scrollRoot = options.scrollRoot instanceof Element ? options.scrollRoot : tableScrollRoot(table);
    if (table.tagName === "TABLE") {
      table.dataset.appInfiniteRemote = "1";
      if (localTableStates.has(table)) {
        localTableStates.delete(table);
        for (const row of table.tBodies?.[0]?.rows || []) row.hidden = false;
      }
    }

    const status = document.createElement("div");
    status.className = "d-none align-items-center justify-content-center gap-2 py-4";
    status.dataset.appInfiniteStatus = "1";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const spinner = document.createElement("span");
    spinner.className = "spinner-border spinner-border-sm text-primary";
    spinner.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "text-muted fs-7";
    label.textContent = options.loadingText || App.t("frontend.scripts.loading_more_data");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn-sm btn-light-primary d-none";
    retry.textContent = App.t("frontend.scripts.try_again");
    status.append(spinner, label, retry);
    const host = table.closest(".table-responsive") || table;
    const sentinel = document.createElement("div");
    sentinel.dataset.appInfiniteSentinel = "1";
    sentinel.setAttribute("aria-hidden", "true");
    sentinel.style.height = "1px";
    host.insertAdjacentElement("afterend", sentinel);
    sentinel.insertAdjacentElement("afterend", status);

    let loading = false;
    let failed = false;
    let destroyed = false;
    let frame = 0;
    let lastTop = scrollRoot?.scrollTop ?? (document.scrollingElement || document.documentElement).scrollTop;

    const setLoading = value => {
      loading = value;
      status.classList.toggle("d-none", !(value || failed));
      status.classList.toggle("d-flex", value || failed);
      spinner.classList.toggle("d-none", !value);
    };

    const check = async (force = false) => {
      if (destroyed || loading || (failed && !force)) return;
      if (!target.isConnected) {
        destroy();
        return;
      }
      if (!hasMore() || (!force && tableScrollProgress(table, scrollRoot) < threshold)) return;
      failed = false;
      retry.classList.add("d-none");
      label.textContent = options.loadingText || App.t("frontend.scripts.loading_more_data");
      setLoading(true);
      try {
        await options.loadMore();
      } catch (error) {
        if (!destroyed) {
          failed = true;
          label.textContent = App.t("frontend.scripts.unable_to_load_content");
          retry.classList.remove("d-none");
        }
        if (typeof options.onError === "function") options.onError(error);
      } finally {
        if (!destroyed) setLoading(false);
      }
    };

    const onScroll = () => {
      const currentTop = scrollRoot?.scrollTop ?? (document.scrollingElement || document.documentElement).scrollTop;
      if (currentTop < lastTop) {
        lastTop = currentTop;
        return;
      }
      lastTop = currentTop;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        check();
      });
    };

    retry.addEventListener("click", () => void check(true));
    const observer =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver(
            entries => {
              if (entries.some(entry => entry.isIntersecting)) void check();
            },
            { root: scrollRoot, rootMargin: "0px 0px 20% 0px" }
          )
        : null;
    observer?.observe(sentinel);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      (scrollRoot || window).removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      sentinel.remove();
      status.remove();
      if (table.tagName === "TABLE") delete table.dataset.appInfiniteRemote;
    }

    (scrollRoot || window).addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return {
      check,
      reset: () => {
        failed = false;
        setLoading(false);
        retry.classList.add("d-none");
      },
      destroy
    };
  }

  const localTableStates = new WeakMap();
  const LOCAL_TABLE_SIZE = 10;

  function syncLocalTable(table) {
    if (!(table instanceof HTMLTableElement)) return;
    if (table.dataset.appInfiniteRemote === "1" || table.dataset.infiniteTable === "off") return;
    const body = table.tBodies?.[0];
    if (!body) return;
    const rows = Array.from(body.rows).filter(row => row.dataset.appInfiniteStatus !== "1");
    let state = localTableStates.get(table);
    if (!state && rows.length <= LOCAL_TABLE_SIZE) return;
    if (!state) {
      state = { visible: LOCAL_TABLE_SIZE };
      localTableStates.set(table, state);
    }
    rows.forEach((row, index) => {
      row.hidden = index >= state.visible;
    });
  }

  function scanLocalTables(root = document) {
    if (root instanceof HTMLTableElement) syncLocalTable(root);
    root.querySelectorAll?.("table").forEach(syncLocalTable);
  }

  // A live collection follows AJAX replacements without a selector scan on every scroll.
  const tables = document.getElementsByTagName("table");
  function revealLocalTables() {
    for (const table of tables) {
      const state = localTableStates.get(table);
      if (!state || table.dataset.appInfiniteRemote === "1" || table.dataset.infiniteTable === "off") continue;
      const body = table.tBodies?.[0];
      if (!body || state.visible >= body.rows.length) continue;
      if (tableScrollProgress(table, tableScrollRoot(table)) < TABLE_SCROLL_THRESHOLD) continue;
      state.visible += LOCAL_TABLE_SIZE;
      syncLocalTable(table);
    }
  }

  let localTableFrame = 0;
  const onLocalTableScroll = () => {
    if (localTableFrame || !tables.length) return;
    localTableFrame = requestAnimationFrame(() => {
      localTableFrame = 0;
      revealLocalTables();
    });
  };
  window.addEventListener("scroll", onLocalTableScroll, { passive: true });
  document.addEventListener("scroll", onLocalTableScroll, { passive: true, capture: true });

  new MutationObserver(records => {
    for (const record of records) {
      if (record.type !== "childList") continue;
      if (record.target instanceof HTMLTableSectionElement) {
        const table = record.target.closest("table");
        if (record.removedNodes.length > 1 && localTableStates.has(table)) {
          localTableStates.get(table).visible = LOCAL_TABLE_SIZE;
        }
        syncLocalTable(table);
      }
      for (const item of record.addedNodes) if (item instanceof Element) scanLocalTables(item);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  scanLocalTables();

  App.infiniteTable = infiniteTable;
})();
