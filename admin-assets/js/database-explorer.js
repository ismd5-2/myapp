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
  const api = async (path, params = {}, options = {}) =>
    (await App.request("/api/admin/core/database-explorer/" + path + "?" + new URLSearchParams(params), options)).data;
  const fmt = number =>
    number == null ? "—" : Number(number).toLocaleString(App.language === "en" ? "en-US" : "vi-VN");
  const bytes = value => {
    if (value == null) return "—";
    if (value < 1024) return fmt(value) + " B";
    const unit = ["KB", "MB", "GB", "TB"];
    const power = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
    return (value / 1024 ** power).toFixed(1) + " " + unit[power - 1];
  };

  let pickedCollection = "";
  let transferCleanup = null;
  let disposed = false;
  let metadataReady = false;
  let debounceCollections = null;
  let debounceDatabases = null;
  let collectionInfinite = null;
  let databaseInfinite = null;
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
  const actions = el("div", "", "d-flex flex-wrap align-items-center gap-3");
  const readOnly = el("span", has("database.write") ? t("write_mode") : t("read_only"), "badge badge-light-success");
  const reload = el("button", t("refresh"), "btn btn-sm btn-light-primary");
  reload.type = "button";
  reload.prepend(icon("arrows-circle"));
  const transfer = el("button", App.t("database_transfer.title"), "btn btn-sm btn-primary");
  transfer.type = "button";
  transfer.hidden = !has("database.export") && !has("database.import");
  actions.append(readOnly, reload, transfer);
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
  const pinnedArea = el("div", "", "mt-5 border-top pt-4");
  pinnedArea.hidden = true;
  let pins;
  let pinned = new Set();
  function showPins() {
    pinnedArea.replaceChildren(el("h5", App.t("database_records.pinned"), "fs-7 text-gray-600"));
    pinnedArea.hidden = !pinned.size;
    for (const name of pinned) {
      const line = el("div", "", "d-flex align-items-center justify-content-between gap-2");
      const link = el("button", name, "btn btn-link btn-sm text-start text-break py-2");
      link.type = "button";
      link.onclick = () => showDocuments(name);
      line.append(link, pinButton(name));
      pinnedArea.append(line);
    }
  }
  function pinButton(name) {
    const pin = el("button", "", "btn btn-icon btn-sm flex-shrink-0");
    pin.type = "button";
    pin.dataset.dbPin = name;
    const update = node => {
      const on = pinned.has(name);
      node.setAttribute("aria-pressed", String(on));
      node.title = App.t(on ? "database_records.unpin" : "database_records.pin") + " " + name;
      node.setAttribute("aria-label", node.title);
      node.replaceChildren(
        el("i", "", "ki-" + (on ? "solid text-warning" : "outline text-gray-500") + " ki-star fs-4")
      );
    };
    update(pin);
    pin.onclick = () => {
      if (pinned.has(name)) pinned.delete(name);
      else pinned.add(name);
      pins.write([...pinned]);
      showPins();
      for (const button of rows.querySelectorAll("[data-db-pin]")) if (button.dataset.dbPin === name) update(button);
    };
    return pin;
  }
  sideBody.append(dbSearch, databaseList, dbCaption, pinnedArea);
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
  body.append(tableWrap);
  tableCard.append(tableHead, body);
  const transferHost = el("div");
  transfer.addEventListener("click", async () => {
    if (!selected || disposed) return;
    transferCleanup?.();
    transferHost.replaceChildren();
    transferCleanup = window.renderDatabaseTransfer(
      transferHost,
      selected,
      pickedCollection,
      () => !disposed && alive(),
      has
    );
  });
  main.append(transferHost);
  const documentsHost = el("div");
  main.append(stats, tableCard, documentsHost, el("p", t("hint"), "text-muted fs-8 mt-4"));
  const showDocuments = async name => {
    pickedCollection = name;
    const epoch = ++documentEpoch;
    documentCleanup?.();
    documentCleanup = null;
    documentsHost.replaceChildren();
    const hasWorkbench = has("database.query.read") || has("database.index.read") || has("database.performance.read");
    const hasGovernance = has("database.governance.read");
    const hasTransfer = has("database.import") || (has("database.export") && has("database.query.read"));
    if (!has("database.documents.read") && !hasWorkbench && !hasGovernance && !hasTransfer) {
      documentsHost.append(el("p", t("requires_document_grant"), "text-warning mt-4"));
      return;
    }
    const databaseAtStart = selected;
    const records = {};
    try {
      let done = () => {};
      if (has("database.documents.read")) {
        done = await window.renderDatabaseDocuments(
          documentsHost,
          selected,
          name,
          () => !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch,
          has,
          records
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
          has,
          records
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
      if (hasTransfer && !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch) {
        const previousCleanup = documentCleanup;
        const cleanup = window.renderDatabaseStreams?.({
          host: documentsHost,
          scope: { database: databaseAtStart, collection: name },
          has,
          records,
          el,
          api,
          live: () => !disposed && alive() && selected === databaseAtStart && epoch === documentEpoch
        });
        documentCleanup = () => {
          cleanup?.();
          previousCleanup?.();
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

  const drawRow = (item, target) => {
    const row = el("tr");
    row.dataset.dbCollection = item.name;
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
    const label = el("div", "", "d-flex align-items-center gap-2");
    label.append(link, pinButton(item.name));
    nameCell.replaceChildren(label);
    target.append(row);
  };

  const active = () => !disposed && alive() && host.isConnected;
  function startCollections() {
    pins = DatabaseRecords.preferences(selected, "pins");
    const saved = pins.read();
    pinned = new Set(Array.isArray(saved) ? saved.filter(name => typeof name === "string") : []);
    showPins();
    return App.ui.dataTable({
      tableId: "admin.database-collections",
      target: rows,
      mode: "cursor",
      query: { database: selected, search: collectionSearch.value.trim() },
      isActive: active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        api(
          "collections",
          {
            database: query.database,
            cursor: numbered ? String((page - 1) * limit) : cursor || "0",
            limit: String(limit),
            q: query.search || ""
          },
          { signal }
        ),
      append: (items, { page, result, target }) => {
        for (const item of items) drawRow(item, target);
        if (page === 1) drawStats(result);
      },
      onError: error => App.toast(error.message, true)
    });
  }
  databaseInfinite = App.ui.remoteTable({
    target: databaseList,
    mode: "cursor",
    limit: 30,
    isActive: active,
    fetchPage: ({ cursor, limit, query, signal }) =>
      api("databases", { cursor: cursor || "0", limit: String(limit), q: query.search || "" }, { signal }),
    append: (items, { result }) => {
      if (!selected) selected = result.current;
      if (!metadataReady) {
        metadataReady = true;
        if (selected) collectionInfinite = startCollections();
      }
      for (const item of items) {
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
      dbCaption.textContent = result.scope === "current" ? t("restricted_scope") : t("authorized_scope");
      if (!result.total) dbCaption.textContent = t("empty");
    },
    reset: () => {
      databaseList.replaceChildren();
      dbCaption.textContent = "";
    },
    onError: error => App.toast(error.message, true)
  });
  dbSearch.addEventListener("input", () => {
    clearTimeout(debounceDatabases);
    debounceDatabases = setTimeout(() => void databaseInfinite.reload({ search: dbSearch.value.trim() }), 250);
  });
  collectionSearch.addEventListener("input", () => {
    clearTimeout(debounceCollections);
    debounceCollections = setTimeout(
      () => void collectionInfinite?.reload({ database: selected, search: collectionSearch.value.trim() }),
      250
    );
  });
  reload.addEventListener("click", async () => {
    reload.disabled = true;
    const wasReady = metadataReady;
    try {
      await databaseInfinite.reload({ search: dbSearch.value.trim() });
      if (wasReady && selected)
        await collectionInfinite?.reload({ database: selected, search: collectionSearch.value.trim() });
    } catch (_) {
      // The remote pager displays an error and retry action.
    } finally {
      reload.disabled = false;
    }
  });

  return () => {
    disposed = true;
    transferCleanup?.();
    documentEpoch++;
    documentCleanup?.();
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
    for (const control of root.querySelectorAll("button, input")) control.disabled = true;
    try {
      await task();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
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
          expires: new Date(result.expiresAt).toLocaleString()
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
