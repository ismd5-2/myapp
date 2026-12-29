"use strict";

window.renderDatabaseExplorer = async (host, alive, has = () => false) => {
  const t = key => App.t(["database_explorer", key].join("."));
  const el = (tag, content = "", classes = "") => {
    const element = document.createElement(tag);
    element.className = classes;
    element.textContent = content;
    return element;
  };
  const icon = name => {
    const node = el("i", "", "ki-outline ki-" + name);
    node.setAttribute("aria-hidden", "true");
    return node;
  };
  const button = (text, classes, symbol) => {
    const control = el("button", text, "btn btn-sm " + classes);
    control.type = "button";
    if (symbol) control.prepend(icon(symbol));
    return control;
  };
  const api = async (path, params = {}, options = {}) =>
    (await App.request("/api/admin/core/database-explorer/" + path + "?" + new URLSearchParams(params), options)).data;
  const locale = App.i18n.locale;
  const fmt = number => (number == null ? "—" : Number(number).toLocaleString(locale));
  const bytes = value => {
    if (value == null) return "—";
    if (value < 1024) return fmt(value) + " B";
    const power = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
    return (
      (value / 1024 ** power).toLocaleString(locale, { maximumFractionDigits: 1 }) +
      " " +
      ["KB", "MB", "GB", "TB"][power - 1]
    );
  };

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const active = () => !signal.aborted && alive() && host.isConnected;
  let selected = new URLSearchParams(location.search).get("db") || "";
  let pickedCollection = "";
  let transferCleanup, collectionInfinite, databaseInfinite, debounceCollections, debounceDatabases;
  const sheet = el("link");
  sheet.rel = "stylesheet";
  sheet.href =
    "/api/admin/assets/css/database-explorer.css?v=" +
    encodeURIComponent(host.closest("[data-admin-root]")?.dataset.release || "dev");
  const container = el("div");
  container.dataset.dbExplorer = "1";
  const sidebar = el("aside");
  const main = el("section");
  container.append(sidebar, main);
  host.append(sheet, container);

  function searchBox(key) {
    const box = el("div", "", "db-search");
    const input = el("input", "", "form-control form-control-sm form-control-solid");
    input.type = "search";
    input.maxLength = 100;
    input.placeholder = t(key);
    input.setAttribute("aria-label", input.placeholder);
    box.append(icon("magnifier"), input);
    return { box, input };
  }

  // The database switcher shares the existing remote cursor and its retry control.
  const header = el("div", "", "admin-view-heading db-heading");
  const picker = el("details", "", "db-picker");
  const summary = el("summary");
  const dbName = el("span", selected || t("databases"), "db-name");
  summary.append(icon("data"), dbName, icon("down"));
  const pickerBody = el("div", "", "db-options shadow-sm");
  const { box: dbBox, input: dbSearch } = searchBox("search_databases");
  const databaseList = el("nav", "", "nav nav-pills flex-column flex-nowrap gap-1");
  databaseList.setAttribute("aria-label", t("databases"));
  const dbCaption = el("p", "", "text-muted fs-8 mt-3 mb-0");
  pickerBody.append(dbBox, databaseList, dbCaption);
  picker.append(summary, pickerBody);
  picker.addEventListener("toggle", () => {
    if (active() && picker.open) {
      dbSearch.focus({ preventScroll: true });
      databaseInfinite?.check();
    }
  });
  picker.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      picker.open = false;
      summary.focus();
    }
  });
  const dismiss = event => {
    if (picker.open && !picker.contains(event.target)) picker.open = false;
  };
  document.addEventListener("pointerdown", dismiss, { signal });
  document.addEventListener("focusin", dismiss, { signal });

  const readOnly = el(
    "span",
    has("database.write") ? t("write_mode") : t("read_only"),
    "badge " + (has("database.write") ? "badge-light-success" : "badge-light-primary")
  );
  const reload = button("", "btn-light-primary db-refresh", "arrows-circle");
  reload.title = t("refresh");
  reload.setAttribute("aria-label", reload.title);
  reload.append(el("span", reload.title));
  const transfer = button(App.t("database_transfer.title"), "btn-primary", "arrow-right-left");
  transfer.hidden = !has("database.export") && !has("database.import");
  transfer.disabled = true;
  const pinnedArea = el("div", "", "db-pins");
  pinnedArea.hidden = true;
  header.append(picker, readOnly, reload, transfer);
  sidebar.append(header, pinnedArea);

  let pins;
  let pinned = new Set();
  function showPins() {
    pinnedArea.replaceChildren(el("span", App.t("database_records.pinned"), "fw-semibold fs-7"));
    pinnedArea.hidden = !pinned.size;
    for (const name of pinned) {
      const line = el("div", "", "db-pin");
      const link = button(name, "btn-link");
      link.title = name;
      if (name === pickedCollection) link.setAttribute("aria-current", "true");
      link.onclick = () => showDocuments(name, link);
      line.append(pinButton(name), link);
      pinnedArea.append(line);
    }
  }
  function paintPin(node) {
    const name = node.dataset.dbPin;
    const on = pinned.has(name);
    node.setAttribute("aria-pressed", String(on));
    node.title = App.t(on ? "database_records.unpin" : "database_records.pin") + " " + name;
    node.setAttribute("aria-label", node.title);
    node.replaceChildren(el("i", "", "ki-" + (on ? "solid text-warning" : "outline") + " ki-star"));
  }
  function pinButton(name) {
    const pin = button("", "btn-icon flex-shrink-0");
    pin.dataset.dbPin = name;
    paintPin(pin);
    pin.onclick = () => {
      if (pinned.has(name)) pinned.delete(name);
      else pinned.add(name);
      pins.write([...pinned]);
      const inStrip = pinnedArea.contains(pin);
      showPins();
      for (const node of container.querySelectorAll("[data-db-pin]")) if (node.dataset.dbPin === name) paintPin(node);
      if (inStrip) (pinnedArea.querySelector("button") || summary).focus();
    };
    return pin;
  }

  const transferHost = el("div", "", "db-transfer-host");
  transfer.onclick = () => {
    if (!selected || !active()) return;
    if (!transferHost.firstElementChild) {
      transferCleanup = window.renderDatabaseTransfer(transferHost, selected, pickedCollection, active, has);
    }
    transferHost.scrollIntoView({ block: "start" });
    transferHost.querySelector("button")?.focus({ preventScroll: true });
  };

  const stats = el("div", "", "db-stats");
  const metric = (label, value, symbol) => {
    const card = el("div", "", "db-stat");
    card.append(icon(symbol), el("span", label), el("strong", value));
    return card;
  };
  function drawStats(data) {
    stats.replaceChildren(
      metric(t("total_collections"), fmt(data?.collections), "element-4"),
      metric(t("documents"), fmt(data?.documents), "document"),
      metric(t("data_size"), bytes(data?.dataBytes), "chart-pie-3"),
      metric(t("storage"), bytes(data?.storageBytes), "disk")
    );
  }
  drawStats();
  const tableCard = el("div", "", "card card-flush border border-gray-200 db-catalog");
  const tableHead = el("div", "", "db-filters");
  const collectionTitle = el("h4", t("available_collections"), "fw-bold fs-4 mb-0");
  const matches = el("span", "", "badge badge-light-primary ms-2");
  collectionTitle.append(matches);
  const { box: search, input: collectionSearch } = searchBox("search_collections");
  const typeBox = el("div", "", "db-filter-type");
  const typeLabel = el("label", t("filter_type"), "visually-hidden");
  const type = el("select", "", "form-select form-select-sm form-select-solid");
  type.id = typeLabel.htmlFor = "db-collection-type";
  for (const value of ["all", "collection", "view", "timeseries"]) type.add(new Option(t("type_" + value), value));
  typeBox.append(typeLabel, type);
  const sort = button("", "btn-light");
  const reset = button("", "btn-icon btn-light", "cross");
  reset.dataset.dbReset = "";
  reset.title = t("reset_filters");
  reset.setAttribute("aria-label", reset.title);
  reset.hidden = true;
  tableHead.append(collectionTitle, search, typeBox, sort, reset);
  const body = el("div", "", "card-body p-0");
  const tableWrap = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-3 mb-0");
  table.setAttribute("aria-label", t("collections"));
  const headings = table.createTHead().insertRow();
  const labels = ["name", "type", "documents", "data_size", "storage", "indexes"].map(t);
  for (const name of labels) {
    const heading = el("th", name);
    heading.scope = "col";
    headings.append(heading);
  }
  function displaySort(direction) {
    sort.dataset.dbSort = direction;
    const asc = direction === "asc";
    sort.textContent = asc ? t("az") : t("za");
    sort.prepend(icon("sort"));
    sort.title = asc ? t("sort_desc") : t("sort_asc");
    sort.setAttribute("aria-label", sort.title);
    headings.cells[0].setAttribute("aria-sort", asc ? "ascending" : "descending");
  }
  displaySort("asc");
  const rows = table.createTBody();
  tableWrap.append(table);
  body.append(tableWrap);
  tableCard.append(tableHead, body);
  const workspace = el("div", "", "db-workspace");
  workspace.hidden = true;
  const guide = el("details", "", "mt-4 fs-7 text-muted");
  guide.append(el("summary", t("safety")), el("p", t("hint"), "mt-3"));
  main.append(transferHost, stats, tableCard, workspace, guide);

  function drawRow(item, target) {
    const row = el("tr");
    row.dataset.dbCollection = item.name;
    row.dataset.dbType = item.type;
    const nameCell = el("td");
    const label = el("div", "", "db-collection-name");
    const openable = item.type !== "view" && !item.name.startsWith("system.");
    if (openable) {
      const link = el("a", item.name);
      link.href = "#db-workspace";
      link.onclick = event => {
        event.preventDefault();
        void showDocuments(item.name, link);
      };
      label.append(pinButton(item.name), link);
    } else {
      const lock = icon("lock");
      lock.title = t("metadata_only");
      label.append(lock, el("span", item.name));
    }
    nameCell.append(label);
    const kind = el("td");
    const badge = el("span", t("type_" + item.type), "db-type");
    if (!openable) badge.title = t("metadata_only");
    kind.append(badge);
    row.append(nameCell, kind);
    const values = [fmt(item.documents), bytes(item.dataBytes), bytes(item.storageBytes), fmt(item.indexes)];
    values.forEach((value, index) => {
      const cell = el("td", value);
      cell.dataset.label = labels[index + 2];
      if (!item.available) cell.title = t("stats_unavailable");
      if (index === 3 && item.indexBytes != null) cell.append(el("small", bytes(item.indexBytes)));
      row.append(cell);
    });
    target.append(row);
  }

  // Keep the catalogue mounted so the table retains its page, scroll position and filters.
  workspace.id = "db-workspace";
  let workspaceCleanup, returnTo, listScroll;
  function closeWorkspace() {
    workspaceCleanup?.();
    workspaceCleanup = null;
    transferCleanup?.();
    transferCleanup = null;
    workspace.replaceChildren();
    pickedCollection = "";
  }
  function backToList() {
    if (transferHost.querySelector('[aria-busy="true"]')) return;
    closeWorkspace();
    workspace.hidden = true;
    reload.hidden = stats.hidden = tableCard.hidden = false;
    delete tableCard.dataset.uiInactive;
    App.adminUI.refresh(tableCard);
    showPins();
    const target = returnTo?.isConnected
      ? returnTo
      : [...pinnedArea.querySelectorAll(".btn-link")].find(link => link.textContent === returnTo?.textContent) ||
        collectionSearch;
    target.focus({ preventScroll: true });
    window.scrollTo({ top: listScroll, behavior: "instant" });
  }
  async function showDocuments(name, trigger) {
    if (!active() || transferHost.querySelector('[aria-busy="true"]')) return;
    if (pickedCollection === name) {
      workspace.scrollIntoView({ block: "start" });
      return;
    }
    if (!pickedCollection) {
      returnTo = trigger;
      listScroll = window.scrollY;
    }
    closeWorkspace();
    pickedCollection = name;
    showPins();
    tableCard.dataset.uiInactive = "";
    App.adminUI.unmount(tableCard);
    reload.hidden = stats.hidden = tableCard.hidden = true;
    workspace.hidden = false;
    const bar = el("div", "", "db-context");
    const back = button(t("collections"), "btn-light-primary", "arrow-left");
    back.dataset.dbBack = "";
    back.onclick = backToList;
    const title = el("h4", name, "fs-4 mb-0");
    title.tabIndex = -1;
    title.title = selected + "." + name;
    const copy = button("", "btn-icon btn-light", "copy");
    copy.title = t("copy_namespace");
    copy.setAttribute("aria-label", copy.title);
    const identity = el("div", "", "db-identity");
    identity.append(el("span", selected, "text-muted fs-7"), title);
    bar.append(back, icon("right"), identity, pinButton(name), copy);
    const nav = el("nav", "", "nav nav-line-tabs flex-nowrap db-jump");
    nav.setAttribute("aria-label", t("tools"));
    const panels = el("div", "", "db-sections");
    workspace.append(bar, nav, panels);
    title.focus({ preventScroll: true });

    // Each selection owns its panels. A late renderer must only clean up its own instance.
    const current = () => active() && panels.isConnected;
    copy.onclick = () => App.copyText(selected + "." + name, { isActive: current });
    const cleanups = [];
    workspaceCleanup = () => {
      for (const cleanup of cleanups.reverse()) cleanup?.();
    };
    const records = {};
    const hasWorkbench = has("database.query.read") || has("database.index.read") || has("database.performance.read");
    const hasTransfer = has("database.import") || (has("database.export") && has("database.query.read"));
    const tools = [
      ["documents", "document", has("database.documents.read"), window.renderDatabaseDocuments],
      ["workbench", "search-list", hasWorkbench, window.renderDatabaseWorkbench],
      [
        "streams",
        "arrow-right-left",
        hasTransfer,
        () =>
          window.renderDatabaseStreams({
            host: panels,
            scope: { database: selected, collection: name },
            has,
            records,
            el,
            api,
            live: current
          })
      ],
      ["governance", "shield-tick", has("database.governance.read"), window.renderDatabaseGovernance]
    ];
    for (const [key, symbol, allowed, render] of tools) {
      if (!allowed || !render) continue;
      try {
        const done = await render(panels, selected, name, current, has, records);
        if (!current()) {
          done?.();
          return;
        }
        cleanups.push(done);
        const panel = panels.querySelector("[data-db-" + key + "]");
        if (!panel) continue;
        panel.id = "db-section-" + key;
        panel.tabIndex = -1;
        const link = el("a", t(key), "nav-link");
        link.dataset.dbJump = key;
        link.prepend(icon(symbol));
        link.href = "#" + panel.id;
        link.onclick = event => {
          event.preventDefault();
          if (panel.tagName === "DETAILS") panel.open = true;
          panel.focus({ preventScroll: true });
          panel.scrollIntoView({ block: "start", behavior: "instant" });
        };
        nav.append(link);
      } catch (error) {
        if (!current()) return;
        App.toast(error.message, true);
      }
    }
    nav.hidden = nav.childElementCount < 2;
    workspace.scrollIntoView({ block: "start", behavior: "instant" });
    if (!nav.hidden) {
      // The sections remain visible for field shortcuts, restore requests and the document drawer.
      const links = [...nav.children];
      const sections = links.map(link => panels.querySelector(link.hash));
      let currentLink;
      const update = () => {
        const at = nav.getBoundingClientRect().bottom + 32;
        const index = sections.findLastIndex(section => section.getBoundingClientRect().top <= at);
        const next = links[Math.max(0, index)];
        if (next === currentLink) return;
        currentLink?.classList.remove("active");
        currentLink?.removeAttribute("aria-current");
        next.classList.add("active");
        next.setAttribute("aria-current", "location");
        currentLink = next;
        if (next.offsetLeft < nav.scrollLeft || next.offsetLeft + next.offsetWidth > nav.scrollLeft + nav.clientWidth)
          nav.scrollLeft = next.offsetLeft - 8;
      };
      update();
      window.addEventListener("scroll", update, { passive: true });
      cleanups.push(() => window.removeEventListener("scroll", update));
    }
    if (!panels.childElementCount) panels.append(el("p", t("requires_document_grant"), "text-warning mt-4"));
  }

  function collectionQuery() {
    return { database: selected, search: collectionSearch.value.trim(), type: type.value, sort: sort.dataset.dbSort };
  }
  function startCollections() {
    pins = DatabaseRecords.preferences(selected, "pins");
    const saved = pins.read();
    pinned = new Set(Array.isArray(saved) ? saved.filter(name => typeof name === "string") : []);
    showPins();
    return App.ui.dataTable({
      tableId: "admin.database-collections",
      target: rows,
      mode: "cursor",
      query: collectionQuery(),
      isActive: active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        api(
          "collections",
          {
            database: query.database,
            cursor: numbered ? String((page - 1) * limit) : cursor || "0",
            limit: String(limit),
            q: query.search,
            type: query.type,
            sort: query.sort
          },
          { signal }
        ),
      append: (items, { page, result, target }) => {
        for (const item of items) drawRow(item, target);
        matches.textContent = fmt(result.total);
        if (page === 1) drawStats(result.stats);
      },
      onError: error => App.toast(error.message, true)
    });
  }
  databaseInfinite = App.ui.remoteTable({
    target: databaseList,
    mode: "cursor",
    scrollRoot: pickerBody,
    limit: 30,
    isActive: active,
    fetchPage: ({ cursor, limit, query, signal }) =>
      api("databases", { cursor: cursor || "0", limit: String(limit), q: query.search || "" }, { signal }),
    append: (items, { result }) => {
      if (!selected) selected = result.current;
      if (!collectionInfinite && selected) {
        dbName.textContent = selected;
        transfer.disabled = false;
        collectionInfinite = startCollections();
      }
      for (const item of items) {
        const link = el("a", "", "nav-link d-flex align-items-center gap-2 text-break py-3");
        const url = new URL(location.href);
        url.searchParams.set("tab", "core");
        url.searchParams.set("coreTab", "explorer");
        url.searchParams.set("db", item.name);
        link.href = url.href;
        if (item.name === selected) {
          link.classList.add("active");
          link.setAttribute("aria-current", "true");
        }
        link.append(icon("data"), el("span", item.name));
        if (item.sizeBytes != null) link.append(el("small", bytes(item.sizeBytes), "ms-auto text-nowrap"));
        link.addEventListener("click", event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          picker.open = false;
          if (item.name !== selected) App.navigate(link.href);
          else summary.focus();
        });
        databaseList.append(link);
      }
      dbCaption.textContent = result.scope === "current" ? t("restricted_scope") : t("authorized_scope");
      if (!result.total) dbCaption.textContent = t("empty");
    },
    reset: () => {
      databaseList.replaceChildren();
      pickerBody.scrollTop = 0;
      dbCaption.textContent = "";
    },
    onError: error => {
      picker.open = true;
      App.toast(error.message, true);
    }
  });
  dbSearch.addEventListener("input", () => {
    clearTimeout(debounceDatabases);
    debounceDatabases = setTimeout(() => void databaseInfinite.reload({ search: dbSearch.value.trim() }), 250);
  });

  function applyFilters(force = false) {
    clearTimeout(debounceCollections);
    const query = collectionQuery();
    reset.hidden = !query.search && query.type === "all" && query.sort === "asc";
    const previous = collectionInfinite?.getQuery();
    if (
      previous &&
      (force || previous.search !== query.search || previous.type !== query.type || previous.sort !== query.sort)
    )
      return collectionInfinite.reload(query);
  }
  collectionSearch.oninput = () => {
    clearTimeout(debounceCollections);
    debounceCollections = setTimeout(applyFilters, 250);
  };
  collectionSearch.onkeydown = event => {
    if (event.key === "Enter") void applyFilters();
  };
  type.onchange = () => applyFilters();
  sort.onclick = () => {
    displaySort(sort.dataset.dbSort === "asc" ? "desc" : "asc");
    void applyFilters();
  };
  reset.onclick = () => {
    collectionSearch.value = "";
    type.value = "all";
    displaySort("asc");
    void applyFilters();
    collectionSearch.focus();
  };
  reload.addEventListener("click", async () => {
    reload.disabled = true;
    clearTimeout(debounceDatabases);
    try {
      await Promise.all([
        databaseInfinite.reload({ search: dbSearch.value.trim() }),
        // Only the first page includes database-wide statistics.
        applyFilters(true)
      ]);
    } finally {
      reload.disabled = false;
    }
  });

  return () => {
    lifetime.abort();
    closeWorkspace();
    clearTimeout(debounceCollections);
    clearTimeout(debounceDatabases);
    collectionInfinite?.destroy();
    databaseInfinite?.destroy();
  };
};

window.renderDatabaseTransfer = (host, database, selectedCollection, isAlive, has) => {
  const t = (key, vars) => App.t(["database_transfer", key].join("."), vars);
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const endpoint = "/api/admin/core/database-explorer/transfer/";
  let disposed = false,
    busy = false,
    epoch = 0,
    bundle = null,
    preview = null,
    retryBody = null;
  let choices = [];
  const live = () => !disposed && isAlive() && host.isConnected;
  const root = el("section", "", "card card-flush border border-gray-200 mb-5");
  root.dataset.databaseTransfer = "1";
  const body = el("div", "", "card-body p-5");
  const head = el("div", "", "d-flex justify-content-between flex-wrap gap-3 mb-4");
  head.append(el("h4", t("title") + " · " + database, "text-break"));
  const close = el("button", t("close"), "btn btn-sm btn-light");
  close.type = "button";
  head.append(close);
  body.append(head, el("p", t("note"), "text-muted fs-7"));
  const controls = el("div", "", "d-flex flex-wrap gap-3 mb-4");
  const load = el("button", t("load_export"), "btn btn-sm btn-light-primary");
  load.type = "button";
  load.hidden = !has("database.export");
  const uploadLabel = el("label", t("open_import"), "btn btn-sm btn-light-primary mb-0");
  uploadLabel.hidden = !has("database.import");
  const upload = el("input", "", "visually-hidden");
  upload.type = "file";
  upload.accept = ".json,application/json";
  uploadLabel.append(upload);
  controls.append(load, uploadLabel);
  const list = el("div", "", "border rounded p-4 mb-4");
  list.style.maxHeight = "480px";
  list.style.overflow = "auto";
  const summary = el("pre", "", "bg-light rounded p-3 text-wrap text-break fs-7");
  summary.setAttribute("aria-live", "polite");
  summary.dataset.transferSummary = "1";
  const all = el("button", t("select_all"), "btn btn-sm btn-light");
  const none = el("button", t("select_none"), "btn btn-sm btn-light");
  all.type = none.type = "button";
  controls.append(all, none);
  const exportButton = el("button", t("export"), "btn btn-sm btn-primary");
  const previewButton = el("button", t("preview"), "btn btn-sm btn-light-primary");
  const applyButton = el("button", t("apply"), "btn btn-sm btn-warning");
  exportButton.type = previewButton.type = applyButton.type = "button";
  exportButton.hidden = true;
  previewButton.hidden = true;
  applyButton.disabled = true;
  applyButton.hidden = true;
  const footer = el("div", "", "d-flex flex-wrap gap-3");
  footer.append(exportButton, previewButton, applyButton);
  body.append(controls, list, summary, footer);
  root.append(body);
  host.append(root);
  function invalidate() {
    epoch++;
    preview = null;
    retryBody = null;
    applyButton.disabled = true;
    summary.textContent = "";
  }
  function check(label, checked, parent) {
    const row = el("label", "", "form-check form-check-sm form-check-custom form-check-solid mb-3 gap-3 text-break");
    const input = el("input", "", "form-check-input flex-shrink-0");
    input.type = "checkbox";
    input.checked = checked;
    row.append(input, el("span", label));
    parent.append(row);
    input.addEventListener("change", invalidate);
    return input;
  }
  function draw(collections, importing) {
    invalidate();
    list.replaceChildren();
    choices = [];
    for (const item of collections) {
      const box = el("div", "", "border-bottom pb-3 mb-3");
      const include = check(item.name, !selectedCollection || item.name === selectedCollection || importing, box);
      include.dataset.transferCollection = item.name;
      const full = check(t("all_fields"), true, box);
      full.dataset.transferAllFields = item.name;
      const fieldsBox = el("div", "", "ps-5 d-flex flex-wrap gap-4");
      const fields = item.fields.map(name => ({ name, input: check(name, true, fieldsBox) }));
      for (const field of fields) {
        field.input.dataset.transferField = field.name;
        field.input.dataset.transferOwner = item.name;
      }
      fieldsBox.hidden = true;
      full.addEventListener("change", () => {
        fieldsBox.hidden = full.checked;
      });
      box.append(fieldsBox);
      list.append(box);
      choices.push({ name: item.name, include, full, fields });
    }
    summary.textContent = importing ? t("import_loaded") : t("sample_note");
    exportButton.hidden = importing || !has("database.export");
    previewButton.hidden = !importing || !has("database.import");
    applyButton.hidden = !importing || !has("database.import");
  }
  function selection() {
    const result = Object.create(null);
    for (const item of choices) {
      if (!item.include.checked) continue;
      const fields = item.fields.filter(field => field.input.checked).map(field => field.name);
      if (!item.full.checked && !fields.length) throw new Error(t("choose_fields"));
      result[item.name] = item.full.checked ? null : fields;
    }
    if (!Object.keys(result).length) throw new Error(t("choose_collections"));
    return result;
  }
  const post = async (action, data) => (await App.request(endpoint + action, { method: "POST", body: data })).data;
  const run = async task => {
    if (!live() || busy) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    for (const control of root.querySelectorAll("button, input")) control.disabled = true;
    try {
      await task();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
      if (live()) {
        for (const control of root.querySelectorAll("button, input")) control.disabled = false;
        applyButton.disabled = !preview || preview.conflicts > 0;
      }
    }
  };
  load.addEventListener("click", () =>
    run(async () => {
      if (!(await App.ensureRecentAuth()) || !live()) return;
      const result = (await App.request(endpoint + "catalog?" + new URLSearchParams({ database }))).data;
      if (!live()) return;
      bundle = null;
      draw(result.collections, false);
    })
  );
  upload.addEventListener("change", () =>
    run(async () => {
      invalidate();
      list.replaceChildren();
      choices = [];
      bundle = null;
      exportButton.hidden = previewButton.hidden = applyButton.hidden = true;
      const file = upload.files?.[0];
      if (!file) return;
      if (file.size > 16 * 1024 * 1024) throw new Error(t("too_large"));
      let parsed = JSON.parse(await file.text());
      if (!live()) return;
      if (Array.isArray(parsed)) {
        if (!selectedCollection) throw new Error(t("select_collection"));
        parsed = { format: "database-transfer.v1", collections: [{ name: selectedCollection, documents: parsed }] };
      }
      if (
        parsed.format !== "database-transfer.v1" ||
        !Array.isArray(parsed.collections) ||
        parsed.collections.length > 500
      )
        throw new Error(t("invalid_file"));
      let count = 0;
      const collections = parsed.collections.map(item => {
        if (typeof item.name !== "string" || !Array.isArray(item.documents)) throw new Error(t("invalid_file"));
        count += item.documents.length;
        if (count > 20000) throw new Error(t("too_large"));
        const fields = new Set();
        for (const doc of item.documents) {
          if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error(t("invalid_file"));
          for (const name of Object.keys(doc)) fields.add(name);
        }
        return { name: item.name, fields: [...fields].sort() };
      });
      bundle = parsed;
      draw(collections, true);
    })
  );
  all.addEventListener("click", () => {
    if (!busy) {
      choices.forEach(item => {
        item.include.checked = true;
      });
      invalidate();
    }
  });
  none.addEventListener("click", () => {
    if (!busy) {
      choices.forEach(item => {
        item.include.checked = false;
      });
      invalidate();
    }
  });
  exportButton.addEventListener("click", () =>
    run(async () => {
      const selected = selection();
      if (!(await App.ensureRecentAuth()) || !live()) return;
      if (!(await App.confirm(t("confirm_export"))) || !live()) return;
      const result = await post("export", { database, selection: selected });
      if (!live()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(result)], { type: "application/json" }));
      const link = el("a");
      link.href = url;
      link.download = "database-" + database.replace(/[^a-z0-9_-]/gi, "_") + "-" + Date.now() + ".json";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      App.toast(t("exported"));
    })
  );
  previewButton.addEventListener("click", () =>
    run(async () => {
      const selected = selection();
      const atStart = epoch;
      if (!(await App.ensureRecentAuth()) || !live()) return;
      const data = { database, bundle, selection: selected };
      const result = await post("preview", data);
      if (!live() || atStart !== epoch) return;
      retryBody = data;
      preview = result;
      summary.textContent =
        t("preview_summary", {
          documents: result.documents,
          conflicts: result.conflicts,
          expires: App.formatDateTime(result.expiresAt)
        }) +
        "\n" +
        result.collections.map(item => item.name + ": " + item.documents + " / " + item.conflicts).join("\n");
    })
  );
  applyButton.addEventListener("click", () =>
    run(async () => {
      if (!preview || preview.conflicts || !retryBody) return;
      if (!(await App.ensureRecentAuth()) || !live()) return;
      const confirmation = await App.prompt(t("confirm_import", { database }), "");
      if (!live() || confirmation !== database) return;
      const result = await post("apply", { ...retryBody, previewId: preview.id, confirmDatabase: confirmation });
      if (!live()) return;
      invalidate();
      summary.textContent = t("imported", { documents: result.documents, collections: result.collections });
      App.toast(summary.textContent);
    })
  );
  close.addEventListener("click", () => {
    if (!busy) {
      disposed = true;
      root.remove();
    }
  });
  return () => {
    disposed = true;
    epoch++;
    root.remove();
    bundle = null;
    retryBody = null;
  };
};
