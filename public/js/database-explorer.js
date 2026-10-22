"use strict";

window.renderDatabaseExplorer = async (host, alive, has = () => false) => {
  const t = key => App.t(["database_explorer", key].join("."));
  const el = (tag, content = "", classes = "") => {
    const element = document.createElement(tag);
    element.className = classes;
    element.textContent = content;
    return element;
  };
  const icon = name => el("i", "", "ki-duotone ki-" + name + " fs-3 me-2");
  const api = async (path, params = {}) =>
    (await App.request("/api/admin/core/database-explorer/" + path + "?" + new URLSearchParams(params))).data;
  const fmt = number =>
    number == null ? "—" : Number(number).toLocaleString(App.language === "en" ? "en-US" : "vi-VN");
  const bytes = value => {
    if (value == null) return "—";
    if (value < 1024) return fmt(value) + " B";
    const unit = ["KB", "MB", "GB", "TB"];
    const power = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
    return (value / 1024 ** power).toFixed(1) + " " + unit[power - 1];
  };

  let disposed = false;
  let generation = 0;
  let cursor = "0";
  let nextCursor = null;
  let fetching = false;
  let databaseCursor = "0";
  let databaseNext = null;
  let dbLoading = false;
  let dbGeneration = 0;
  let collectionPending = false;
  let databasePending = false;
  let debounce = null;
  let documentCleanup = null;
  let documentEpoch = 0;
  const requested = new URLSearchParams(location.search).get("db");
  let selected = requested || "";

  const container = el("div", "", "row g-5");
  container.dataset.dbExplorer = "1";
  const sidebar = el("aside", "", "col-12 col-lg-4 col-xl-3");
  const main = el("section", "", "col-12 col-lg-8 col-xl-9");

  const header = el("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
  const heading = el("div");
  const headingTitle = el("h3", t("title"), "fs-3 fw-bold mb-1");
  headingTitle.prepend(icon("data"));
  heading.append(headingTitle, el("div", t("subtitle"), "text-muted fs-7"));
  const actions = el("div", "", "d-flex align-items-center gap-3");
  const readOnly = el("span", has("database.write") ? t("write_mode") : t("read_only"), "badge badge-light-success");
  const reload = el("button", t("refresh"), "btn btn-sm btn-light-primary");
  reload.type = "button";
  reload.prepend(icon("arrows-circle"));
  actions.append(readOnly, reload);
  header.append(heading, actions);
  host.append(header, container);

  const sidebarCard = el("div", "", "card card-flush border border-gray-200 h-100");
  const sideHead = el("div", "", "card-header align-items-center border-0 min-h-60px");
  sideHead.append(el("h4", t("databases"), "card-title fs-5 fw-bold"));
  const sideBody = el("div", "", "card-body pt-0 px-4");
  const dbSearch = el("input", "", "form-control form-control-sm form-control-solid mb-4");
  dbSearch.type = "search";
  dbSearch.placeholder = t("search_databases");
  dbSearch.setAttribute("aria-label", t("search_databases"));
  const databaseList = el("nav", "", "nav nav-pills flex-column gap-1");
  databaseList.setAttribute("aria-label", t("databases"));
  const dbCaption = el("p", "", "text-muted fs-8 mt-4 mb-0");
  sideBody.append(dbSearch, databaseList, dbCaption);
  sidebarCard.append(sideHead, sideBody);
  sidebar.append(sidebarCard);

  const stats = el("div", "", "row g-4 mb-5");
  const card = (label, value) => {
    const col = el("div", "", "col-6 col-xl-3");
    const shell = el("div", "", "card card-flush border border-gray-200 h-100");
    const body = el("div", "", "card-body p-4");
    body.append(el("div", label, "text-muted fs-8 mb-2"), el("div", value, "fs-3 fw-bold text-gray-800 text-break"));
    shell.append(body);
    col.append(shell);
    return col;
  };
  const tableCard = el("div", "", "card card-flush border border-gray-200");
  const tableHead = el("div", "", "card-header border-0 align-items-center gap-3");
  const collectionTitle = el("h4", t("collections"), "card-title fw-bold fs-4");
  const collectionSearch = el("input", "", "form-control form-control-sm form-control-solid w-200px mw-100");
  collectionSearch.type = "search";
  collectionSearch.placeholder = t("search_collections");
  collectionSearch.setAttribute("aria-label", t("search_collections"));
  tableHead.append(collectionTitle, collectionSearch);
  const body = el("div", "", "card-body pt-0");
  const tableWrap = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed table-row-gray-300 align-middle gy-4 mb-0");
  const thead = el("thead");
  const headings = el("tr", "", "fw-semibold fs-7 text-muted text-uppercase");
  [t("name"), t("documents"), t("data_size"), t("storage"), t("indexes")].forEach(label =>
    headings.append(el("th", label))
  );
  thead.append(headings);
  const rows = el("tbody");
  table.append(thead, rows);
  tableWrap.append(table);
  const empty = el("div", t("empty"), "text-center text-muted py-6 d-none");
  const notice = el("div", "", "text-muted fs-8 mt-3");
  body.append(tableWrap, empty, notice);
  tableCard.append(tableHead, body);
  const documentsHost = el("div");
  main.append(stats, tableCard, documentsHost, el("p", t("hint"), "text-muted fs-8 mt-4"));
  const showDocuments = async name => {
    const epoch = ++documentEpoch;
    documentCleanup?.();
    documentCleanup = null;
    documentsHost.replaceChildren();
    const hasWorkbench = has("database.query.read") || has("database.index.read") || has("database.performance.read");
    const hasGovernance = has("database.governance.read");
    if (!has("database.documents.read") && !hasWorkbench && !hasGovernance) {
      documentsHost.append(el("p", t("requires_document_grant"), "text-warning mt-4"));
      return;
    }
    const databaseAtStart = selected;
    try {
      let done = () => {};
      if (has("database.documents.read")) {
        done = await window.renderDatabaseDocuments(
          documentsHost,
          selected,
          name,
          () => !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch,
          has
        );
      }
      if (disposed || !alive() || selected !== databaseAtStart || epoch !== documentEpoch) {
        done?.();
        return;
      }
      documentCleanup = done;
      if (hasWorkbench) {
        const workbenchCleanup = await window.renderDatabaseWorkbench(
          documentsHost,
          selected,
          name,
          () => !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch,
          has
        );
        if (disposed || !alive() || selected !== databaseAtStart || epoch !== documentEpoch) {
          workbenchCleanup?.();
          done?.();
        } else
          documentCleanup = () => {
            workbenchCleanup?.();
            done?.();
          };
      }
      if (hasGovernance && !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch) {
        const previousCleanup = documentCleanup;
        const governanceCleanup = await window.renderDatabaseGovernance(
          documentsHost,
          selected,
          name,
          () => !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch,
          has
        );
        if (disposed || !alive() || selected !== databaseAtStart || epoch !== documentEpoch) {
          governanceCleanup?.();
          previousCleanup?.();
        } else
          documentCleanup = () => {
            governanceCleanup?.();
            previousCleanup?.();
          };
      }
    } catch (error) {
      if (!disposed) App.toast(error.message, true);
    }
  };
  container.append(sidebar, main);

  const urlFor = name => {
    const url = new URL(location.href);
    url.searchParams.set("tab", "core");
    url.searchParams.set("coreTab", "explorer");
    url.searchParams.set("db", name);
    return url.href;
  };

  const drawStats = data => {
    stats.replaceChildren(
      card(t("active_database"), data.database),
      card(t("collections"), fmt(data.stats?.collections ?? data.total)),
      card(t("documents"), fmt(data.stats?.documents)),
      card(t("storage"), bytes(data.stats?.storageBytes))
    );
  };

  const drawRow = item => {
    const row = el("tr");
    [item.name, fmt(item.documents), bytes(item.dataBytes), bytes(item.storageBytes), fmt(item.indexes)].forEach(
      (value, index) => {
        const cell = el("td", value, index === 0 ? "fw-semibold text-gray-800 text-break" : "text-muted fs-7");
        row.append(cell);
      }
    );
    const nameCell = row.firstElementChild;
    const link = el("a", item.name, "text-primary");
    link.href = "#";
    link.addEventListener("click", event => {
      event.preventDefault();
      void showDocuments(item.name);
    });
    nameCell.replaceChildren(link);
    rows.append(row);
  };

  const loadMoreCollections = async (reset = false) => {
    if (disposed || !alive()) return;
    if (reset) {
      generation += 1;
      cursor = "0";
      nextCursor = "0";
      rows.replaceChildren();
      empty.classList.add("d-none");
      notice.textContent = "";
    }
    if (fetching) {
      if (reset) collectionPending = true;
      return;
    }
    if (!reset && nextCursor === null) return;
    const epoch = generation;
    const currentCursor = cursor;
    fetching = true;
    try {
      const result = await api("collections", {
        database: selected,
        cursor: currentCursor,
        limit: "20",
        q: collectionSearch.value.trim()
      });
      if (disposed || !alive() || epoch !== generation) return;
      result.items.forEach(drawRow);
      drawStats(result);
      nextCursor = result.nextCursor;
      if (nextCursor !== null) cursor = nextCursor;
      empty.classList.toggle("d-none", result.total !== 0);
      notice.textContent = t("showing") + " " + fmt(rows.children.length) + " / " + fmt(result.total);
    } catch (error) {
      if (epoch === generation && !disposed) App.toast(error.message, true);
      throw error;
    } finally {
      fetching = false;
      if (collectionPending && !disposed) {
        collectionPending = false;
        void loadMoreCollections(true).catch(() => {});
      }
    }
  };

  const loadMoreDatabases = async (reset = false) => {
    if (disposed || !alive()) return;
    if (reset) {
      dbGeneration++;
      databaseCursor = "0";
      databaseNext = "0";
      databaseList.replaceChildren();
      dbCaption.textContent = "";
    }
    if (dbLoading) {
      if (reset) databasePending = true;
      return;
    }
    if (!reset && databaseNext === null) return;
    const epoch = dbGeneration;
    const currentCursor = databaseCursor;
    dbLoading = true;
    try {
      const result = await api("databases", { cursor: currentCursor, limit: "30", q: dbSearch.value.trim() });
      if (disposed || !alive() || dbGeneration !== epoch) return;
      if (!selected) selected = result.current;
      for (const item of result.items) {
        const link = el("a", "", "nav-link d-flex align-items-center gap-2 text-break py-3");
        link.href = urlFor(item.name);
        link.classList.toggle("active", item.name === selected);
        link.append(icon("cylinder"), el("span", item.name));
        link.addEventListener("click", event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          App.navigate(link.href);
        });
        databaseList.append(link);
      }
      databaseNext = result.nextCursor;
      if (databaseNext !== null) databaseCursor = databaseNext;
      dbCaption.textContent = result.scope === "current" ? t("restricted_scope") : t("authorized_scope");
      if (!result.total) dbCaption.textContent = t("empty");
    } catch (error) {
      if (!disposed) App.toast(error.message, true);
      throw error;
    } finally {
      dbLoading = false;
      if (databasePending && !disposed) {
        databasePending = false;
        void loadMoreDatabases(true).catch(() => {});
      }
    }
  };

  const collectionInfinite = App.infiniteTable({
    target: rows,
    threshold: 0.8,
    hasMore: () => !!selected && nextCursor !== null,
    loadMore: () => loadMoreCollections()
  });
  const databaseInfinite = App.infiniteTable({
    target: databaseList,
    threshold: 0.8,
    hasMore: () => databaseNext !== null,
    loadMore: () => loadMoreDatabases()
  });

  dbSearch.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void loadMoreDatabases(true).catch(() => {}), 250);
  });
  collectionSearch.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void loadMoreCollections(true).catch(() => {}), 250);
  });
  reload.addEventListener("click", async () => {
    reload.disabled = true;
    try {
      await loadMoreDatabases(true);
      await loadMoreCollections(true);
    } catch (_error) {
      // The API handler displays the failure.
    } finally {
      reload.disabled = false;
    }
  });

  try {
    await loadMoreDatabases(true);
    if (selected) await loadMoreCollections(true);
  } catch (_error) {
    // Error toast above; keep the retry action.
  }

  return () => {
    disposed = true;
    documentEpoch++;
    documentCleanup?.();
    generation++;
    dbGeneration++;
    clearTimeout(debounce);
    collectionInfinite.destroy();
    databaseInfinite.destroy();
  };
};
