"use strict";
window.renderConfigCenter = async (host, ctx) => {
  const App = window.App,
    t = (key, vars) => App.t(`nc.` + key, vars);
  const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
  const request = (path, options) => ctx.request("/api/admin/configs/center" + path, options);
  await ctx.loadScript("/js/ui-editors.js");
  const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
  const catalog = await request("/catalog");
  if (!ctx.isActive("configs") || !host.isConnected) return;
  const writable = ctx.hasGrant("settings.write");
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  let disposed = false,
    busy = false,
    itemPager,
    historyPager,
    editorModal,
    historyModal,
    valueModal,
    historyGeneration = 0,
    filterTimer,
    generation = 0,
    selected = null,
    preview = null,
    upload;
  const live = () => !disposed && ctx.isActive("configs") && host.isConnected;
  const rowMenus = new Set();
  const pending = new Map(),
    metadata = new Map(catalog.keys.map(item => [item.key, item])),
    sensitivePattern = new RegExp(catalog.sensitivePattern || "(?!)", "i"),
    sensitiveKeys = new Set(catalog.sensitiveKeys || []);
  const root = node("section", "", "d-flex flex-column gap-5");
  root.dataset.configCenter = "1";
  const toolbar = node("div", "", "d-flex flex-wrap align-items-center gap-2");
  toolbar.append(node("h2", t("config_title"), "fs-2 fw-bold me-auto mb-0 text-break"));
  const button = (label, handler, cls = "btn btn-light-primary") => {
    const el = node("button", label, cls);
    el.type = "button";
    el.onclick = () => {
      void Promise.resolve()
        .then(handler)
        .catch(error => {
          if (live()) App.toast(error.message, true);
        });
    };
    return el;
  };
  const controls = [];
  async function work(callback) {
    if (busy || !live()) return;
    busy = true;
    controls.forEach(el => (el.disabled = true));
    try {
      return await callback();
    } catch (error) {
      if (live() && (error.status === 409 || error.statusCode === 409)) {
        preview = null;
        renderPending();
        stale.textContent = t("config_conflict_recovery");
      }
      throw error;
    } finally {
      busy = false;
      controls.forEach(el => (el.disabled = !writable));
    }
  }
  toolbar.append(
    button(t("config_refresh"), () => refresh()),
    button(t("config_export"), async () => {
      const data = await request("/export");
      if (!live()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = node("a");
      link.href = url;
      link.download = "app-config.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    })
  );
  const add = button(t("config_new"), () => edit(null), "btn btn-primary");
  add.hidden = !writable;
  controls.push(add);
  const filters = node("div", "", "row g-3");
  const search = node("input", "", "form-control");
  search.type = "search";
  search.placeholder = t("config_search");
  search.setAttribute("aria-label", t("config_search"));
  const select = (items, value = "") => {
    const el = node("select", "", "form-select");
    el.dataset.control = "select2";
    el.dataset.uiSelect = "search";
    for (const [key, text] of items) {
      const option = node("option", text);
      option.value = key;
      el.append(option);
    }
    el.value = value;
    return el;
  };
  const group = select([["", t("config_all_groups")], ...catalog.groups.map(key => [key, t("config_group_" + key)])]);
  const typeFilter = select([["", t("config_all_types")], ...catalog.types.map(key => [key, key])]);
  const publicFilter = select([
    ["", t("config_all_visibility")],
    ["true", t("config_public")],
    ["false", t("config_private")]
  ]);
  const sensitiveFilter = select([
    ["", t("config_all_sensitivity")],
    ["true", t("config_sensitive")],
    ["false", t("config_not_sensitive")]
  ]);
  const overrideFilter = select([
    ["", t("config_all_overrides")],
    ["true", t("config_overridden")],
    ["false", t("config_default_only")]
  ]);
  const filterLabels = [
    "config_search",
    "config_group",
    "config_type",
    "config_public",
    "config_sensitive",
    "config_source"
  ];
  [search, group, typeFilter, publicFilter, sensitiveFilter, overrideFilter].forEach((el, index) => {
    el.setAttribute("aria-label", t(filterLabels[index]));
    const col = node("div", "", "col-12 col-sm-6 col-xxl-4");
    col.append(el);
    filters.append(col);
  });
  const stale = node("div", "", "text-warning text-break");
  stale.setAttribute("role", "status");
  const tableWrap = node("div", "", "table-responsive config-center-table-scroll"),
    table = node("table", "", "table table-row-bordered align-middle config-center-table"),
    body = node("tbody");
  tableWrap.tabIndex = 0;
  tableWrap.setAttribute("role", "region");
  tableWrap.setAttribute("aria-label", t("config_title"));
  tableWrap.dataset.configTable = "1";
  const head = node("thead"),
    headings = node("tr");
  ["config_key", "config_type", "config_value", "config_source", "config_revision", "config_actions"].forEach(key =>
    headings.append(node("th", t(key)))
  );
  head.append(headings);
  table.append(head, body);
  tableWrap.append(table);
  const editor = node("section", "", "card border"),
    editorBody = node("div", "", "card-body");
  editor.append(editorBody);
  editor.dataset.configEditor = "1";
  const valueDetails = node("pre", "", "config-center-full-value text-break");
  valueDetails.hidden = true;
  function showValue(value) {
    valueModal?.dispose();
    valueDetails.textContent = value;
    valueDetails.hidden = false;
    valueModal = App.editors.open(valueDetails, {
      record: true,
      title: t("config_value"),
      onClose() {
        valueDetails.hidden = true;
        valueDetails.textContent = "";
        valueModal = null;
      }
    });
  }
  editor.hidden = true;
  const form = document.createElement("form"),
    keyInput = node("input", "", "form-control"),
    typeInput = select(
      catalog.types.map(x => [x, x]),
      "string"
    );
  keyInput.required = true;
  keyInput.maxLength = 200;
  const valueHost = node("div"),
    description = node("textarea", "", "form-control"),
    publicInput = node("input", "", "form-check-input");
  publicInput.type = "checkbox";
  description.rows = 2;
  const secretMode = select([
    ["keep", t("config_secret_keep")],
    ["replace", t("config_secret_replace")],
    ["clear", t("config_secret_clear")]
  ]);
  const help = node("p", "", "text-muted text-break");
  let valueInput;
  const field = (label, control) => {
    const box = node("div", "", "mb-4"),
      caption = node("label", label, "form-label");
    control.id ||= "config-" + Math.random().toString(36).slice(2);
    caption.htmlFor = control.id;
    box.append(caption, control);
    form.append(box);
  };
  field(t("config_key"), keyInput);
  field(t("config_type"), typeInput);
  field(t("config_secret_action"), secretMode);
  field(t("config_value"), valueHost);
  field(t("config_description"), description);
  field(t("config_public"), publicInput);
  form.append(help);
  const save = node("button", t("config_stage"), "btn btn-primary me-3");
  save.type = "submit";
  save.disabled = !writable;
  controls.push(save);
  form.append(
    save,
    button(t("config_cancel"), () => {
      editorModal?.dispose();
    })
  );
  editorBody.append(node("h3", t("config_editor"), "fs-4 mb-4"), form);
  function renderInput(source = selected) {
    const meta = selected?.meta || metadata.get(keyInput.value.trim()) || {};
    App.ui?.unmount(valueHost);
    valueHost.replaceChildren();
    const isSecret =
      meta.sensitive ||
      selected?.masked ||
      sensitivePattern.test(keyInput.value.trim()) ||
      sensitiveKeys.has(keyInput.value.trim());
    secretMode.parentNode.hidden = !isSecret;
    publicInput.disabled = Boolean(isSecret);
    if (isSecret) publicInput.checked = false;
    typeInput.disabled = Boolean(meta.type);
    if (meta.type) typeInput.value = meta.type;
    const type = typeInput.value;
    if (meta.options) valueInput = select(meta.options.map(x => [x, x]));
    else if (type === "boolean") {
      valueInput = node("input", "", "form-check-input");
      valueInput.type = "checkbox";
    } else if (type === "object" || type === "array") {
      valueInput = node("textarea", "", "form-control font-monospace");
      valueInput.rows = 6;
    } else {
      valueInput = node("input", "", "form-control");
      valueInput.type = isSecret ? "password" : type === "number" ? "number" : "text";
      if (type === "number") {
        if (meta.min !== undefined) valueInput.min = meta.min;
        if (meta.max !== undefined) valueInput.max = meta.max;
        valueInput.step = meta.type ? "1" : "any";
      }
    }
    if (source && !isSecret) {
      if (type === "boolean") valueInput.checked = Boolean(source.value);
      else
        valueInput.value =
          source.value !== null && typeof source.value === "object"
            ? JSON.stringify(source.value, null, 2)
            : String(source.value ?? "");
    }
    valueInput.id = valueHost.id + "-input";
    form.querySelector('label[for="' + valueHost.id + '"]')?.setAttribute("for", valueInput.id);
    valueInput.disabled = type === "null" || (isSecret && secretMode.value !== "replace");
    valueHost.append(valueInput);
    if (editorModal) App.ui?.mount(valueHost);
    help.textContent =
      (selected ? t("config_source") + ": " + t("config_source_" + selected.source) + " · " : "") +
      (meta.zeroUnlimited ? t("config_zero_unlimited") : "") +
      (meta.unit ? " · " + meta.unit : "") +
      (metadata.has(keyInput.value.trim()) ? " · " + App.t(`nc.config_help_` + keyInput.value.trim()) : "");
  }
  function edit(item) {
    editorModal?.dispose();
    valueModal?.dispose();
    selected = item;
    keyInput.value = item?.key || "";
    keyInput.disabled = Boolean(item);
    typeInput.value = item?.type || "string";
    description.value = item?.description || "";
    publicInput.checked = Boolean(item?.public);
    secretMode.value = "keep";
    renderInput();
    const change = pending.get(item?.key);
    restoreDraft.hidden = !change || (change.operation && change.operation !== "set") || !secretMode.parentNode.hidden;
    editor.hidden = false;
    App.ui?.unmount(editor);
    editorModal = App.editors.open(editor, {
      record: true,
      title: t("config_editor"),
      onClose() {
        App.ui?.unmount(editor);
        editor.hidden = true;
        selected = null;
        valueInput.value = "";
        editorModal = null;
      }
    });
    App.ui?.mount(editorModal.element);
    (item ? valueInput : keyInput).focus({ preventScroll: true });
  }
  const restoreDraft = button(
    t("config_load_draft"),
    () => {
      const change = pending.get(selected?.key);
      if (!change || !secretMode.parentNode.hidden) return;
      typeInput.value = change.type;
      description.value = change.description || "";
      publicInput.checked = Boolean(change.public);
      renderInput(change);
      valueInput.focus({ preventScroll: true });
    },
    "btn btn-light me-3"
  );
  form.insertBefore(restoreDraft, save);
  typeInput.onchange = () => renderInput();
  secretMode.onchange = () => renderInput();
  keyInput.onchange = () => renderInput();
  form.onsubmit = event => {
    event.preventDefault();
    if (!writable || busy) return;
    try {
      let value = typeInput.value === "boolean" ? valueInput.checked : valueInput.value;
      if (["array", "object"].includes(typeInput.value)) value = JSON.parse(value);
      if (typeInput.value === "number") {
        if (value === "") throw new Error(t("config_number_required"));
        value = Number(value);
      }
      if (typeInput.value === "null") value = null;
      const key = keyInput.value.trim();
      pending.set(key, {
        key,
        type: typeInput.value,
        value,
        description: description.value,
        public: publicInput.checked,
        revision: selected?.revision || 0,
        updatedAt: selected?.updatedAt,
        secretAction: secretMode.value
      });
      preview = null;
      editorModal?.dispose();
      renderPending();
    } catch (error) {
      App.toast(error.message, true);
    }
  };
  const draft = node("section", "", "card border"),
    draftBody = node("div", "", "card-body"),
    staged = node("div", "", "d-flex flex-column gap-2");
  const previewHost = node("div", "", "website-review");
  previewHost.dataset.configPreview = "1";
  previewHost.hidden = true;
  const count = node("span", "", "badge badge-light-primary");
  let expiry;
  const expire = plan => {
    if (!live() || plan !== preview) return;
    preview = null;
    renderPending();
    stale.textContent = w("expired");
  };
  const discardGuard = App.addNavigationGuard?.(
    () => !live() || (!pending.size && !preview) || App.confirm(t("config_discard_confirm"))
  );
  const note = node("input", "", "form-control mt-4");
  note.maxLength = 500;
  note.placeholder = t("config_note");
  note.setAttribute("aria-label", t("config_note"));
  function renderPreview(plan) {
    if (!live()) return;
    preview = plan;
    count.textContent = String(plan.changes.length);
    stale.textContent = "";
    clearTimeout(expiry);
    const expires = Date.parse(plan.expiresAt);
    expiry = setTimeout(() => expire(plan), Math.max(0, expires - Date.now()));
    previewHost.replaceChildren(node("strong", w("until", { time: App.formatDateTime(plan.expiresAt) })));
    const valueText = item => (!item ? "—" : item.masked ? "••••••" : (JSON.stringify(item.value) ?? "—"));
    const warnings = [];
    if (plan.changes.some(row => row.before?.masked || row.after?.masked || metadata.get(row.key)?.sensitive))
      warnings.push(wn("sensitive"));
    if (plan.changes.some(row => row.before?.public || row.after?.public)) warnings.push(wn("public"));
    if (plan.changes.some(row => !row.after)) warnings.push(wn("reset"));
    if (warnings.length)
      previewHost.append(node("strong", wn("impact")), node("p", warnings.join(" "), "text-warning mb-0"));
    for (const change of plan.changes) {
      const row = node("div", "", "website-comparison");
      const target = change.after || change.fallback;
      for (const [label, value] of [
        [t("config_operation_" + change.operation), change.key],
        [w("current"), valueText(change.before)],
        [w(change.after ? "after" : "fallback"), valueText(target)]
      ]) {
        const box = node("div");
        box.append(node("small", label, "text-muted d-block"), node("span", value, "text-break"));
        row.append(box);
      }
      previewHost.append(row);
    }
    const raw = node("details");
    raw.append(node("summary", "JSON"), node("pre", JSON.stringify(plan.changes, null, 2), "text-break"));
    previewHost.append(raw);
    previewHost.hidden = false;
    applyButton.hidden = false;
  }
  const inspect = button(t("config_preview"), () =>
    work(async () => {
      if (!pending.size || !(await App.ensureRecentAuth()) || !live()) return;
      renderPreview(await request("/preview", { method: "POST", body: { changes: [...pending.values()] } }));
    })
  );
  const applyButton = button(
    t("config_apply"),
    () =>
      work(async () => {
        const plan = preview;
        if (!preview || !(await App.confirm(t("config_apply_confirm"))) || !(await App.ensureRecentAuth()) || !live())
          return;
        if (plan !== preview) return;
        if (Date.parse(plan.expiresAt) <= Date.now()) return expire(plan);
        await request("/plans/" + preview.id + "/apply", {
          method: "POST",
          body: { confirmed: true, note: note.value }
        });
        if (!live()) return;
        pending.clear();
        preview = null;
        note.value = "";
        renderPending();
        await refresh();
        await refreshHistory();
        App.toast(t("config_applied"));
      }),
    "btn btn-success"
  );
  applyButton.hidden = true;
  controls.push(inspect, applyButton);
  const discard = button(t("config_discard"), async () => {
    if (busy || ((pending.size || preview) && !(await App.confirm(t("config_discard_confirm"))))) return;
    pending.clear();
    preview = null;
    stale.textContent = "";
    renderPending();
  });
  const prefixes = Object.entries(catalog.prefixes || {}).map(([name, expression]) => [name, new RegExp(expression)]);
  const groupOf = name =>
    metadata.get(name)?.group || prefixes.find(([, prefix]) => prefix.test(name))?.[0] || "custom";
  function renderPending() {
    count.textContent = String(preview?.changes?.length ?? pending.size);
    staged.replaceChildren();
    const groups = new Map();
    for (const change of pending.values()) {
      const key = groupOf(change.key);
      if (!groups.has(key)) {
        const container = node("section", "", "mb-3");
        const title = node("h4", t("config_group_" + key), "fs-6");
        container.append(
          title,
          button(wn("removeGroup"), async () => {
            if (
              busy ||
              !(await App.confirm(t("config_discard_confirm") + " · " + title.textContent)) ||
              busy ||
              !live()
            )
              return;
            for (const [name] of pending) if (groupOf(name) === key) pending.delete(name);
            preview = null;
            renderPending();
          })
        );
        groups.set(key, container);
        staged.append(container);
      }
      const row = node(
        "div",
        "",
        "d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom py-2"
      );
      row.append(
        node("code", change.key + " · " + t("config_operation_" + (change.operation || "set")), "text-break"),
        button(
          t("config_remove_draft"),
          () => {
            if (busy) return;
            pending.delete(change.key);
            preview = null;
            renderPending();
          },
          "btn btn-sm btn-light-danger"
        )
      );
      groups.get(key).append(row);
    }
    if (!pending.size) staged.append(node("p", t("config_no_draft"), "text-muted"));
    if (!preview) {
      clearTimeout(expiry);
      previewHost.replaceChildren();
      previewHost.hidden = true;
      applyButton.hidden = true;
    }
  }
  const draftActions = node("div", "", "d-flex flex-wrap gap-2 mt-3");
  draftActions.append(count, inspect, applyButton, discard);
  draftBody.append(node("h3", t("config_pending"), "fs-4 mb-4"), staged, previewHost, note, draftActions);
  draft.dataset.configPending = "1";
  draft.append(draftBody);
  const historyWrap = node("div", "", "table-responsive"),
    historyTable = node("table", "", "table table-row-bordered config-center-history-table"),
    historyBody = node("tbody");
  const historyHead = node("thead"),
    historyLabels = node("tr");
  for (const label of [
    App.t("frontend.admin_operations.created"),
    t("config_actor"),
    t("config_key"),
    t("config_note"),
    t("config_actions")
  ])
    historyLabels.append(node("th", label));
  historyHead.append(historyLabels);
  historyTable.append(historyHead, historyBody);
  const historySection = node("section", "", "card border"),
    historyCard = node("div", "", "card-body");
  const historyQuery = node("input", "", "form-control mb-3");
  historyQuery.type = "search";
  historyQuery.maxLength = 100;
  historyQuery.placeholder = App.t("table_presentation.search_history");
  historyQuery.setAttribute("aria-label", historyQuery.placeholder);
  let historyTimer;
  historyQuery.oninput = () => {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      if (live() && historyModal) void refreshHistory();
    }, 300);
  };
  historyQuery.onsearch = () => {
    clearTimeout(historyTimer);
    if (live() && historyModal) void refreshHistory();
  };
  const selectedVersions = new Map();
  const compared = node("div", "", "mb-4");
  const compareVersions = button(wn("compare"), async () => {
    if (selectedVersions.size !== 2) return;
    const entries = [...selectedVersions.values()];
    compareVersions.disabled = true;
    try {
      const [left, right] = await Promise.all(
        entries.map(entry => request("/history/" + encodeURIComponent(entry._id)))
      );
      if (!live() || !historyModal || entries.some(entry => !selectedVersions.has(entry._id))) return;
      const values = source => new Map(source.changes.map(row => [row.key, row.after]));
      const a = values(left),
        b = values(right);
      const show = (group, key) =>
        !group.has(key)
          ? wn("absent")
          : !group.get(key)
            ? "—"
            : group.get(key).masked
              ? "••••••"
              : JSON.stringify(group.get(key).value);
      compared.replaceChildren();
      const header = node("div", "", "website-comparison fw-bold");
      header.append(
        node("span", t("config_key")),
        ...entries.map(entry => node("span", App.formatDateTime(entry.createdAt)))
      );
      compared.append(header);
      for (const key of new Set([...a.keys(), ...b.keys()])) {
        const row = node("div", "", "website-comparison");
        row.append(node("strong", key), node("span", show(a, key)), node("span", show(b, key)));
        compared.append(row);
      }
    } catch (e) {
      if (live()) App.toast(e.message, true);
    } finally {
      compareVersions.disabled = selectedVersions.size !== 2;
    }
  });
  compareVersions.disabled = true;
  historyCard.append(node("h3", t("config_history"), "fs-4"), compareVersions, compared, historyWrap);
  historySection.dataset.configHistory = "1";
  historySection.hidden = true;
  historySection.append(historyCard);
  const showHistory = async () => {
    if (historyModal) return;
    valueModal?.dispose();
    historyWrap.append(historyTable);
    historyWrap.before(historyQuery);
    historySection.hidden = false;
    historyModal = App.editors.open(historySection, {
      record: true,
      title: t("config_history"),
      onClose() {
        historyGeneration++;
        selectedVersions.clear();
        compared.replaceChildren();
        compareVersions.disabled = true;
        clearTimeout(historyTimer);
        historyPager?.destroy();
        historyPager = null;
        historyBody.replaceChildren();
        historyTable.remove();
        historyQuery.remove();
        historySection.hidden = true;
        historyModal = null;
      }
    });
    await refreshHistory();
  };
  const historyTrigger = button(t("config_show_history"), showHistory);
  historyTrigger.dataset.configShowHistory = "1";
  toolbar.append(historyTrigger);
  toolbar.append(add);
  const tableSection = node("section", "", "config-center-table-section card card-bordered");
  const tableBody = node("div", "", "card-body p-3 p-md-4");
  tableBody.append(filters, tableWrap);
  tableWrap.classList.add("mt-4");
  tableSection.append(tableBody);
  root.append(toolbar, stale, editor, valueDetails, historySection);
  if (writable) root.append(draft);
  root.append(tableSection);
  host.replaceChildren(root);
  root.setAttribute("data-config-actions", "");
  renderPending();
  async function refresh() {
    if (!live()) return;
    const query = {
      q: search.value,
      group: group.value,
      type: typeFilter.value,
      public: publicFilter.value,
      sensitive: sensitiveFilter.value,
      overrides: overrideFilter.value
    };
    if (itemPager) return itemPager.reload(query);
    const current = ++generation;
    itemPager = App.ui.dataTable({
      tableId: "admin.configs",
      target: body,
      mode: "cursor",
      isActive: () => live() && current === generation,
      query,
      beforeRender() {
        rowMenus.forEach(menu => menu.dispose());
        rowMenus.clear();
      },
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          "/items?" + new URLSearchParams({ ...query, limit, ...(numbered ? { page } : cursor ? { cursor } : {}) }),
          { signal }
        ),
      append: (items, { target }) => {
        for (const item of items) {
          const row = node("tr");
          row.dataset.configKey = item.key;
          const value = item.masked
            ? t(item.hasValue ? "config_secret_set" : "config_secret_empty")
            : typeof item.value === "object"
              ? JSON.stringify(item.value)
              : String(item.value ?? "");
          const characters = Array.from(value);
          const short =
            characters.length > 100 ? characters.slice(0, 56).join("") + " … " + characters.slice(-16).join("") : value;
          for (const [index, text] of [
            item.key,
            item.type,
            short,
            t("config_source_" + item.source),
            String(item.revision)
          ].entries()) {
            const cell = node("td");
            const content =
              index === 2 && short !== value
                ? button(
                    text,
                    () => showValue(value),
                    "btn btn-link text-body text-start p-0 fw-normal config-center-cell"
                  )
                : node("span", text, "config-center-cell");
            if (index === 2 && short !== value) {
              content.title = t("config_view_value");
              content.classList.add("config-center-value");
              content.replaceChildren(
                node("span", characters.slice(0, 56).join(""), "config-center-value-start"),
                node("span", " … ", "flex-shrink-0"),
                node("span", characters.slice(-16).join(""), "config-center-value-end flex-shrink-0")
              );
            }
            cell.append(content);
            row.append(cell);
          }
          const actions = node("td");
          const manager =
            { "email-studio": "layout", "website-settings": "site" }[item.meta.manager] || item.meta.manager;
          if (manager ? ctx.canView(manager) : writable)
            actions.append(
              App.actionMenu([
                {
                  label: t(manager ? "config_open_manager" : "config_edit"),
                  action: () => (manager ? ctx.show(manager) : edit(item))
                },
                ...(!manager
                  ? [
                      {
                        label: t("config_reset"),
                        action: () => {
                          if (!live() || busy) return;
                          pending.set(item.key, {
                            key: item.key,
                            operation: "reset",
                            revision: item.revision,
                            updatedAt: item.updatedAt
                          });
                          preview = null;
                          renderPending();
                        }
                      },
                      { divider: true },
                      {
                        label: t("config_delete"),
                        danger: true,
                        action: async () => {
                          if (!(await App.confirm(t("config_delete_confirm", { key: item.key }))) || !live() || busy)
                            return;
                          pending.set(item.key, {
                            key: item.key,
                            operation: "delete",
                            revision: item.revision,
                            updatedAt: item.updatedAt
                          });
                          preview = null;
                          renderPending();
                        }
                      }
                    ]
                  : [])
              ])
            );
          if (ctx.hasGrant("audit.read")) {
            const history = node("a", App.t("admin_journal_v2.resource_history"), "btn btn-sm btn-light ms-1");
            history.href =
              "/admin?" + new URLSearchParams({ tab: "audit", journalResource: "config", journalTarget: item.key });
            actions.append(history);
          }
          row.append(actions);
          target.append(row);
          const toggle = actions.querySelector('[data-bs-toggle="dropdown"]');
          if (toggle)
            rowMenus.add(
              new bootstrap.Dropdown(toggle, {
                boundary: document.body,
                popperConfig: { strategy: "fixed" }
              })
            );
        }
      }
    });
    await itemPager.ready;
  }
  async function refreshHistory() {
    if (!live() || !historyModal) return;
    const query = { q: historyQuery.value.trim() };
    if (historyPager) return historyPager.reload(query);
    const current = ++historyGeneration;
    historyPager = App.ui.dataTable({
      tableId: "admin.config-history",
      target: historyBody,
      mode: "cursor",
      query,
      isActive: () => live() && Boolean(historyModal) && current === historyGeneration,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          "/history?" + new URLSearchParams({ ...query, limit, ...(numbered ? { page } : cursor ? { cursor } : {}) }),
          { signal }
        ),
      append: (items, { target }) => {
        for (const item of items) {
          const row = node("tr");
          [App.formatDateTime(item.createdAt), item.actor || "—", item.keys.join(", "), item.note].forEach(text =>
            row.append(node("td", text, "text-break"))
          );
          const actions = node("td");
          const diff = node("div", "", "text-break mt-2");
          const view = button(
            App.t("admin_roadmap.config_history_diff"),
            async () => {
              view.disabled = true;
              try {
                const data = await request("/history/" + encodeURIComponent(item._id));
                if (!live() || !diff.isConnected) return;
                diff.replaceChildren(
                  node(
                    "p",
                    [data.environment, data.releaseSha.slice(0, 12)].filter(Boolean).join(" · ") || "—",
                    "text-muted"
                  )
                );
                for (const item of data.changes) {
                  const details = node("details", "", "mb-2");
                  const left = item.before?.value;
                  const right = item.after?.value;
                  details.append(
                    node("summary", item.key),
                    node(
                      "pre",
                      JSON.stringify(left ?? "—", null, 2) + " → " + JSON.stringify(right ?? "—", null, 2),
                      "text-wrap"
                    )
                  );
                  diff.append(details);
                }
              } catch (error) {
                if (diff.isConnected) diff.replaceChildren(node("p", error.message, "text-danger"));
              } finally {
                view.disabled = false;
              }
            },
            "btn btn-sm btn-light"
          );
          const pin = node("input", "", "form-check-input me-2");
          pin.type = "checkbox";
          pin.checked = selectedVersions.has(item._id);
          pin.setAttribute("aria-label", wn("pin") + " · " + App.formatDateTime(item.createdAt));
          pin.title = wn("pin");
          pin.onchange = () => {
            if (pin.checked && selectedVersions.size === 2) {
              pin.checked = false;
              return;
            }
            if (pin.checked) selectedVersions.set(item._id, item);
            else selectedVersions.delete(item._id);
            compared.replaceChildren();
            compareVersions.disabled = selectedVersions.size !== 2;
          };
          actions.append(pin, view);
          if (writable)
            actions.append(
              button(
                t("config_restore"),
                () =>
                  work(async () => {
                    if ((pending.size || preview) && !(await App.confirm(t("config_discard_confirm")))) return;
                    if (!(await App.ensureRecentAuth()) || !live()) return;
                    const plan = await request("/history/" + item._id + "/preview", { method: "POST", body: {} });
                    if (!live()) return;
                    pending.clear();
                    renderPending();
                    renderPreview(plan);
                    historyModal?.dispose();
                    draft.scrollIntoView({ block: "nearest" });
                  }),
                "btn btn-sm btn-light-primary"
              )
            );
          actions.append(diff);
          row.append(actions);
          target.append(row);
        }
      }
    });
    await historyPager.ready;
  }
  search.oninput = () => {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(
      () =>
        void refresh().catch(error => {
          if (live()) App.toast(error.message, true);
        }),
      250
    );
  };
  [group, typeFilter, publicFilter, sensitiveFilter, overrideFilter].forEach(
    el =>
      (el.onchange = () =>
        void refresh().catch(error => {
          if (live()) App.toast(error.message, true);
        }))
  );
  const changed = () => {
    if (!live()) return;
    if (pending.size || preview || !editor.hidden) stale.textContent = t("config_external_change");
    else void refresh().catch(() => {});
    if (historyModal) void refreshHistory().catch(() => {});
  };
  const reconnect = changed;
  App.socket?.on("admin:configs", changed);
  App.socket?.on("connect", reconnect);
  const cleanup = () => {
    disposed = true;
    clearTimeout(expiry);
    discardGuard?.();
    generation++;
    historyGeneration++;
    editorModal?.dispose();
    historyModal?.dispose();
    valueModal?.dispose();
    App.ui?.unmount(root);
    clearTimeout(filterTimer);
    itemPager?.destroy();
    rowMenus.forEach(menu => menu.dispose());
    rowMenus.clear();
    historyPager?.destroy();
    upload?.destroy();
    pending.clear();
    App.socket?.off("admin:configs", changed);
    App.socket?.off("connect", reconnect);
  };
  const importZone = node("div", "", "mb-4"),
    importFile = node("input", "", "form-control");
  importFile.type = "file";
  importFile.accept = ".json,application/json";
  importZone.append(importFile);
  if (writable) {
    try {
      await ctx.loadScript("/js/ui-media.js");
    } catch (error) {
      cleanup();
      throw error;
    }
    if (!live()) {
      cleanup();
      return;
    }
    upload = App.media.upload(importZone, { input: importFile, maxFiles: 1, maxBytes: 2 * 1024 ** 2 });
    const importAction = button(t("config_import"), () =>
      work(async () => {
        const file = upload.files()[0];
        if (!file) return;
        const data = JSON.parse(await file.text());
        if (data.format !== "app-config-v1" || !Array.isArray(data.items) || data.items.length > 100)
          throw new Error(t("config_import_invalid"));
        if ((pending.size || preview) && !(await App.confirm(t("config_discard_confirm")))) return;
        const changes = [];
        for (const item of data.items) {
          if (item.masked) continue;
          const current = await ctx.request("/api/admin/configs/" + encodeURIComponent(item.key)).catch(error => {
            if (error.status === 404 || error.statusCode === 404) return null;
            throw error;
          });
          changes.push({
            ...item,
            revision: current?.revision || 0,
            updatedAt: current?.updatedAt,
            secretAction: "replace"
          });
        }
        pending.clear();
        changes.forEach(change => pending.set(change.key, change));
        preview = null;
        renderPending();
        upload.clear();
      })
    );
    controls.push(importAction);
    upload.bindAction(importAction);
    draftBody.prepend(importZone);
  }
  try {
    App.ui?.mount(root);
    await refresh();
    if (live() && new URLSearchParams(location.search).get("configHistory") === "1") await showHistory();
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
};
