"use strict";
/** Form-based translation editor. Keys and variables come from the server schema. */
window.renderLanguageEditor = async (panel, vi, writable = true, ctx) => {
  const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
  const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
  const conflicts = new Map();
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = cls;
    return element;
  };
  const request = async (path = "", options = {}) =>
    ctx
      ? ctx.request("/api/admin/languages" + path, options)
      : (await App.request("/api/admin/languages" + path, options)).data;
  let schema = await request("/schema?compact=1&countries=1");
  if (ctx && !ctx.isActive("languages")) return;
  const { countries } = schema;
  const tr = (key, vars) => App.t(["language_catalog", key].join("."), vars);
  const uiLanguage = App.i18n?.language || document.documentElement.lang || "en";
  const regionNames = new Intl.DisplayNames(uiLanguage, { type: "region" });
  const languageNames = new Intl.DisplayNames(uiLanguage, { type: "language" });
  const regionOf = tag => {
    try {
      return new Intl.Locale(tag.replaceAll("_", "-")).maximize().region;
    } catch {
      return null;
    }
  };
  const emoji = region =>
    countries[region] ? String.fromCodePoint(...[...region].map(letter => 127397 + letter.charCodeAt(0))) : "🌐";
  function flag(tag, size = 32) {
    const region = regionOf(tag);
    const slug = countries[region]?.[0];
    const icon = node(slug ? "img" : "span", "", "rounded-circle flex-shrink-0 fs-3");
    icon.setAttribute("aria-hidden", "true");
    if (region) icon.title = regionNames.of(region);
    if (slug) {
      icon.alt = "";
      icon.src = "/media/flags/" + slug + ".svg";
      icon.width = icon.height = size;
      icon.loading = "lazy";
    } else icon.textContent = emoji(region);
    return icon;
  }
  const root = node("section");
  root.dataset.languageEditor = "1";
  panel.replaceChildren(root);
  let items = schema.languages,
    selected = null,
    dirty = false,
    page = 0,
    saving = false;
  const pageSize = 25;
  const toolbar = node("div", "", "language-toolbar d-flex flex-wrap align-items-center gap-3 mb-5");
  toolbar.append(node("h2", App.t("frontend.language_editor.manage_languages"), "fs-2 me-auto mb-0"));
  const button = (text, action, cls = "btn btn-sm btn-light") => {
    const element = node("button", text, cls);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  };
  const list = node("div", "", "d-flex flex-column gap-3 mb-5");
  const form = node("form", "", "border rounded p-4 p-md-6");
  const heading = node("h3", "", "fs-3 mb-5");
  heading.tabIndex = -1;
  const metadata = node("div", "", "row g-4 mb-5");
  const field = (caption, control, target = metadata, cls = "col-md-6") => {
    const wrap = node("label", "", cls);
    wrap.append(node("span", caption, "form-label d-block"), control);
    target.append(wrap);
  };
  const code = node("input", "", "form-control");
  code.required = true;
  code.pattern = "[a-zA-Z]{2,3}((?:_|-)[a-zA-Z]{4})?((?:_|-)([a-zA-Z]{2}|[0-9]{3}))?";
  code.maxLength = 12;
  code.placeholder = "vi, en, zh-Hant, pt-BR";
  code.dataset.languageCode = "1";
  const name = node("input", "", "form-control");
  name.required = true;
  if (!App.adminEditorUnlimited) name.maxLength = 80;
  name.dataset.languageName = "1";
  const countryWrap = node("div", "", "col-12");
  const country = node("select", "", "form-select");
  country.dataset.languageCountry = "1";
  country.dataset.uiNative = "1";
  country.id = "language-country";
  const countryLabel = node("label", tr("chooseCountry"), "form-label");
  countryLabel.htmlFor = country.id;
  countryWrap.append(countryLabel, country);
  metadata.append(countryWrap);
  const codeField = node("div", "", "d-flex align-items-center gap-3");
  const codeFlag = node("span", "", "d-flex");
  codeField.append(codeFlag, code);
  field(tr("code"), codeField);
  field(App.t("setup.name"), name);
  let picker;
  const setCountry = () => {
    const tag = country.value;
    code.value = tag;
    name.value = tag ? new Intl.DisplayNames(tag, { type: "language", languageDisplay: "standard" }).of(tag) : "";
    codeFlag.replaceChildren(flag(tag));
    edited();
    if (!tag) code.focus();
  };
  function resetPicker() {
    picker?.off(".languageCountry").select2("destroy");
    picker = null;
    country.replaceChildren(new Option(tr("manualCountry"), ""));
    if (selected) return;
    const existing = new Set(items.map(item => item.code));
    const presets = Object.entries(countries).flatMap(([region, [, ...tags]]) =>
      tags.map(tag => {
        const label = regionNames.of(region) + " · " + languageNames.of(tag.split("-")[0]) + " (" + tag + ")";
        return { region, tag, label };
      })
    );
    const $ = window.jQuery;
    const collator = new Intl.Collator(uiLanguage);
    for (const { tag, label, region } of presets.sort((a, b) => collator.compare(a.label, b.label))) {
      const option = new Option(($?.fn.select2 ? "" : emoji(region) + " ") + label, tag);
      option.disabled = existing.has(tag);
      if (option.disabled) option.text += " · " + tr("alreadyAdded");
      country.add(option);
    }
    if (!$?.fn.select2) return;
    const format = option => {
      if (!option.id) return option.text;
      const label = node("span", "", "d-flex gap-2 align-items-center");
      label.append(flag(option.id, 22), node("span", option.text, "text-break"));
      return $(label);
    };
    picker = $(country)
      .select2({
        width: "100%",
        selectionCssClass: "form-select",
        templateResult: format,
        templateSelection: format,
        language: { noResults: () => App.t("ui_forms.no_results") }
      })
      .on("select2:select.languageCountry", setCountry);
    picker.data("select2").$selection.attr("aria-label", countryLabel.textContent);
  }
  country.addEventListener("change", setCountry);
  const modeText = (key, vars) => App.t(["language_auto", key].join("."), vars);
  const modes = [
    ["auto", "success"],
    ["review", "warning"],
    ["manual", "secondary"]
  ];
  const choices = node("fieldset", "", "mb-4");
  choices.append(node("legend", modeText("mode"), "form-label mb-3"));
  const cards = node("div", "", "row g-3");
  const options = new Map();
  const chosen = () => cards.querySelector("input:checked").value;
  function setMode(item, mode) {
    return perform(async () => {
      if (!item || !writable || mode === item.translation.mode) return;
      if (mode !== "manual" && dirty && item.code === selected) return App.toast(wn("saveFirst"), true);
      const message = mode === "manual" ? tr("confirmOff", { name: item.name }) : modeText("confirm_" + mode);
      if (!(await App.confirm(message)) || !root.isConnected) return;
      await request("/" + item.code + "/mode", {
        method: "PUT",
        body: { mode, generation: item.generation, revision: item.translation.revision }
      });
      pendingRefresh = true;
      App.toast(modeText("saved"));
    });
  }
  function controlTranslation(item, pause) {
    return perform(async () => {
      if (
        !pause &&
        !(await App.confirm(item.translation.mode === "auto" ? modeText("run_auto") : tr("confirmTranslate")))
      )
        return;
      if (!root.isConnected) return;
      const job = await request("/" + item.code + (pause ? "/pause" : "/translate"), {
        method: "POST",
        body: { generation: item.generation }
      });
      pendingRefresh = true;
      App.toast(pause ? tr("paused") : job ? App.t("language_auto.started") : tr("upToDate"));
    });
  }
  function translationControls(item) {
    const paused = item.translation.manualPause;
    const controls = node("div", "", "language-automation d-flex gap-2 flex-wrap align-items-center");
    const pause = button(
      tr(paused ? "resume" : "pause"),
      () => controlTranslation(item, !paused),
      "btn btn-sm " + (paused ? "btn-light-success" : "btn-light-primary")
    );
    pause.dataset.translationPause = item.code;
    const stop = button(tr("turnOff"), () => setMode(item, "manual"), "btn btn-sm btn-light-danger");
    stop.dataset.translationOff = item.code;
    controls.append(pause, stop);
    return controls;
  }
  const applyMode = button(modeText("apply"), () => setMode(active, chosen()), "btn btn-sm btn-light-primary mt-3");
  const translationActions = node("div", "", "mb-4");
  applyMode.dataset.applyMode = "1";
  function renderMode(value) {
    for (const [id, { radio, card, color }] of options) {
      radio.checked = id === value;
      card.classList.toggle("border-" + color, radio.checked);
      card.classList.toggle("bg-light-" + color, radio.checked);
    }
    applyMode.hidden = !selected || value === active?.translation.mode;
    choices.disabled = active?.enabled === false;
    batchControls.hidden = !selected || active?.translation.mode === "manual" || choices.disabled;
    translate.disabled = active?.translation.manualPause || !applyMode.hidden;
    unavailable.hidden = !choices.disabled;
    translationActions.replaceChildren();
    if (!batchControls.hidden) {
      if (active.translation.manualPause)
        translationActions.append(node("p", tr("paused"), "fw-semibold text-warning mb-2"));
      translationActions.append(translationControls(active));
    }
  }
  for (const [id, color] of modes) {
    const col = node("div", "", "col-12 col-lg-4");
    const card = node("label", "", "d-flex h-100 gap-3 align-items-start border rounded p-4 cursor-pointer");
    const radio = node("input", "", "form-check-input flex-shrink-0 mt-1");
    radio.type = "radio";
    radio.name = "translationMode";
    radio.value = id;
    radio.dataset.translationMode = id;
    const text = node("span", "", "text-break");
    text.append(
      node("strong", modeText("mode_" + id), "d-block text-gray-900 mb-1"),
      node("span", modeText("hint_" + id), "d-block text-gray-700 fs-7")
    );
    card.append(radio, text);
    col.append(card);
    cards.append(col);
    options.set(id, { radio, card, color });
    radio.addEventListener("change", () => {
      renderMode(id);
      if (!selected) edited();
    });
  }
  choices.append(cards, applyMode);

  const copy = node("select", "", "form-select");
  const emptyCopy = node("option", App.t("frontend.language_editor.do_not_copy"));
  emptyCopy.value = "";
  copy.append(emptyCopy);
  const copyWrap = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-5");
  field(App.t("frontend.language_editor.copy_translations_from"), copy, copyWrap, "flex-grow-1");
  const edits = new Map();

  let active,
    draftId = "",
    requestId = 0,
    session = 0,
    timer,
    pendingRefresh = false;
  const select = options => {
    const control = node("select", "", "form-select");
    for (const [value, label] of options) control.add(new Option(label, value));
    return control;
  };
  const target = select([]);
  target.dataset.translationTarget = "1";
  const automatic = node("section", "", "card card-body border mb-4");
  field(tr("target"), target, automatic, "d-block mb-4");
  const unavailable = node("p", tr("enableFirst"), "text-muted fs-7");
  const batchControls = node("div", "", "border-top pt-4");
  const batchScope = node("div", "", "fs-7 text-muted mb-3 text-break");
  automatic.append(choices, unavailable, translationActions, batchControls);
  target.addEventListener("change", () => {
    const item = items.find(row => row.code === target.value);
    target.value = selected || "";
    if (item && item.code !== selected)
      void perform(async () => {
        if (await canDiscard()) await open(item);
      });
  });
  function renderTargets() {
    target.replaceChildren(
      ...items.map(item => new Option(emoji(regionOf(item.code)) + " " + item.name + " (" + item.code + ")", item.code))
    );
    if (!selected) target.add(new Option(App.t("frontend.language_editor.add_language"), ""), 0);
    target.value = selected || "";
    target.disabled = !selected;
  }
  const search = node("input", "", "form-control");
  search.type = "search";
  search.dataset.translationSearch = "1";
  search.placeholder = App.t("frontend.language_editor.search_text_or_translation_keys");
  const filter = select([
    ["all", App.t("frontend.language_editor.all_translations")],
    ["missing", App.t("frontend.language_editor.empty_translations")],
    ["changed", w("modified")],
    ["conflict", w("conflict")],
    ["invalid", w("invalid")],
    ...["review", "stale", "base", "manual", "machine", "custom"].map(value => [value, tr(value)])
  ]);
  filter.dataset.translationFilter = "1";
  const source = select([
    ["vi", App.t("frontend.language_editor.vietnamese")],
    ["en", App.t("frontend.language_editor.english")]
  ]);
  const area = select([["", tr("allModules")], ...schema.modules.map(id => [id, id])]);
  const tools = node("div", "", "row g-3 mb-4");
  field(App.t("admin.search"), search, tools, "col-md-6");
  field(tr("module"), area, tools);
  field(App.t("frontend.language_editor.show"), filter, tools);
  field(App.t("frontend.language_editor.reference_text"), source, tools);
  const counter = node("div", "", "my-3 text-muted");
  counter.setAttribute("aria-live", "polite");
  const rows = node("div", "", "d-flex flex-column gap-2");
  rows.dataset.translationRows = "1";
  const prev = button(App.t("frontend.language_editor.previous"), () => {
    page--;
    void draw();
  });
  const next = button(App.t("frontend.language_editor.next"), () => {
    page++;
    void draw();
  });
  const status = node("span");
  const pagination = node("div", "", "d-flex flex-wrap align-items-center gap-3 my-4");
  pagination.append(prev, status, next);
  const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-3 mb-4");
  const save = node("button", tr("draft"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.languageSave = "1";
  const review = node("section", "", "website-review my-4");
  review.hidden = true;
  const history = node("section", "", "my-4");
  const jump = button(w("next_error"), () => showFilter("invalid"));
  const showConflicts = button(w("remaining"), () => showFilter("conflict"), "btn btn-sm btn-light-warning");
  const discard = button(App.t("frontend.language_editor.cancel_changes"), () =>
    perform(async () => {
      if (!(await canDiscard()) || (draftId && !(await App.confirm(tr("discard"))))) return;
      if (draftId) await request("/" + selected + "/draft", { method: "PUT", body: { draftId, discard: true } });
      await open(active || items[0]);
    })
  );
  actions.append(discard, jump, showConflicts, save);
  const editMode = node("input", "", "form-check-input");
  editMode.type = "checkbox";
  editMode.setAttribute("role", "switch");
  editMode.dataset.translationEditMode = "1";
  const modeSwitch = node("label", "", "form-check form-switch form-check-custom form-check-solid gap-2");
  modeSwitch.append(editMode, node("span", tr(writable ? "editMode" : "showContent"), "fw-semibold"));
  const rowOverrides = new Set();
  editMode.addEventListener("change", () => {
    rowOverrides.clear();
    for (const toggle of rows.querySelectorAll("[data-edit-key]"))
      if ((toggle.getAttribute("aria-expanded") === "true") !== editMode.checked) toggle.click();
  });
  const rowTools = node("div", "", "d-flex justify-content-between flex-wrap gap-3 align-items-center mb-3");
  rowTools.tabIndex = -1;
  rowTools.append(node("h4", tr("translationKeys"), "fs-5 mb-0"), modeSwitch);
  const selectedKeys = new Set();
  const reviewTools = node("div", "", "bg-light-primary p-3 rounded mb-3");
  reviewTools.hidden = true;
  const selectPage = node("input", "", "form-check-input");
  selectPage.type = "checkbox";
  selectPage.dataset.reviewPage = "1";
  const pageLabel = node("label", "", "form-check form-check-custom gap-2");
  pageLabel.append(selectPage, node("span", tr("selectPage")));
  const approveSelected = button("", () => prepareReview(false), "btn btn-sm btn-primary");
  approveSelected.dataset.reviewSelected = "1";
  const approveAll = button("", () => prepareReview(true), "btn btn-sm btn-light-primary");
  approveAll.dataset.reviewAll = "1";
  const reviewButtons = node("div", "", "d-flex gap-3 flex-wrap align-items-center");
  reviewButtons.append(pageLabel, approveSelected, approveAll);
  const reviewHint = node("div", "", "fs-7 mt-2 text-gray-700");
  reviewTools.append(reviewButtons, reviewHint);
  function syncSelection() {
    const boxes = [...rows.querySelectorAll("[data-review-key]")];
    const checked = boxes.filter(box => box.checked).length;
    selectPage.checked = checked > 0 && checked === boxes.length;
    selectPage.indeterminate = checked > 0 && checked < boxes.length;
    const busy = !!draftId || dirty || edits.size > 0;
    approveSelected.textContent = tr("reviewSelected", { count: selectedKeys.size });
    approveSelected.disabled = busy || !selectedKeys.size;
    approveAll.disabled = busy;
    reviewHint.textContent = tr(busy ? "finishDraft" : "reviewHint");
  }
  selectPage.addEventListener("change", () => {
    for (const box of rows.querySelectorAll("[data-review-key]")) {
      box.checked = selectPage.checked;
      if (box.checked) selectedKeys.add(box.dataset.reviewKey);
      else selectedKeys.delete(box.dataset.reviewKey);
    }
    syncSelection();
  });
  async function prepareReview(all) {
    await perform(async () => {
      if (!writable || !active || dirty || draftId || edits.size || filter.value !== "review") return;
      const review = all
        ? { all: true, q: search.value.trim(), module: area.value, count: Number(approveAll.dataset.count) }
        : { keys: [...selectedKeys], count: selectedKeys.size };
      const stored = await request("/" + selected + "/draft", {
        method: "PUT",
        body: { draftId: "", generation: active.generation, revision: active.translation.revision, review }
      });
      if (!root.isConnected) return;
      draftId = stored.id;
      for (const row of stored.changes) edits.set(row.key, row);
      showFilter("changed");
      preview(stored);
      App.toast(tr("stored"));
    });
    if (!review.hidden) review.focus();
  }
  const bulk = node("details", "", "border p-4 rounded mb-4");
  const batch = node("div", "", "d-flex gap-3 my-3 flex-wrap align-items-center");
  bulk.append(node("summary", tr("bulk"), "fw-bold cursor-pointer"), batch);
  const hint = node(
    "p",
    App.t("frontend.language_editor.leave_a_translation_empty_to_use_its_fallback_keys_are_read_only_"),
    "text-muted fs-7"
  );
  review.tabIndex = -1;
  form.append(
    heading,
    metadata,
    copyWrap,
    bulk,
    history,
    tools,
    counter,
    actions,
    review,
    rowTools,
    hint,
    reviewTools,
    rows,
    pagination
  );
  root.append(toolbar, list, form);
  const report = error => {
    if (root.isConnected && error.name !== "AbortError") App.toast(error.message, true);
  };
  async function canDiscard() {
    return !dirty || (await App.confirm(App.t("frontend.language_editor.you_have_unsaved_changes_discard_them")));
  }
  async function perform(action) {
    if (saving) return;
    saving = true;
    root.inert = true;
    try {
      await action();
    } catch (error) {
      report(error);
      if (error.status === 409) pendingRefresh = true;
    } finally {
      saving = false;
      root.inert = false;
      if (pendingRefresh) void refreshStatus();
    }
  }
  function valid(row) {
    if (!row.value.trim()) return true;
    const actual = [...new Set(Array.from(row.value.matchAll(/{{\s*([^}\s]+)\s*}}/g), m => m[1]))].sort();
    return JSON.stringify(actual) === JSON.stringify(row.variables);
  }
  function updateCounter() {
    const changes = [...edits.values()];
    const bad = changes.filter(row => !valid(row)).length;
    jump.hidden = !bad;
    jump.textContent = w("next_error") + " (" + bad + ")";
    showConflicts.hidden = !conflicts.size;
    showConflicts.textContent = w("remaining") + " (" + conflicts.size + ")";
    const missing =
      (active?.translation.missing ?? schema.total) +
      changes.reduce((n, row) => n + Number(!row.value.trim()) - Number(!row.base.trim()), 0);
    const same = changes.filter(row => row.value.trim() && row.value === row[source.value]).length;
    counter.textContent = tr("progress", {
      filled: schema.total - missing,
      total: schema.total,
      changed: edits.size,
      invalid: bad,
      same
    });
  }
  function edited() {
    dirty = true;
    review.hidden = true;
    if (!reviewTools.hidden) syncSelection();
    updateCounter();
  }
  function change(item, value) {
    const row = edits.get(item.key) || { ...item, base: item.value };
    if (value === row.base && !conflicts.has(row.key)) edits.delete(item.key);
    else edits.set(item.key, { ...row, value });
    edited();
  }
  function showFilter(value) {
    clearTimeout(timer);
    selectedKeys.clear();
    search.value = "";
    area.value = "";
    filter.value = value;
    page = 0;
    void draw();
  }
  function merge(row) {
    const edit = edits.get(row.key);
    if (!edit) return;
    if (row.value === edit.value && row.source === edit.source) {
      edits.delete(row.key);
      conflicts.delete(row.key);
    } else if (row.value !== edit.base || row.source !== edit.source) conflicts.set(row.key, row);
    else conflicts.delete(row.key);
  }
  function removeKey(item) {
    return perform(async () => {
      if (edits.has(item.key)) return App.toast(tr("finishDraft"), true);
      if (!(await App.confirm(tr("deleteConfirm", { key: item.key }))) || !root.isConnected) return;
      await request("/keys/" + encodeURIComponent(item.key), { method: "DELETE", body: { version: item.keyVersion } });
      selectedKeys.delete(item.key);
      rowOverrides.delete(item.key);
      history.replaceChildren();
      pendingRefresh = true;
      App.toast(tr("deleted", { key: item.key }));
      await App.refreshTranslations();
    });
  }
  function cardFor(item, index) {
    const row = edits.get(item.key) || item;
    const card = node("div", "", "border rounded px-3 py-2");
    card.dataset.catalogKey = item.key;
    const header = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    if (!reviewTools.hidden) {
      const box = node("input", "", "form-check-input flex-shrink-0");
      box.type = "checkbox";
      box.dataset.reviewKey = item.key;
      box.setAttribute("aria-label", tr("selectKey", { key: item.key }));
      box.checked = selectedKeys.has(item.key);
      box.addEventListener("change", () => {
        if (box.checked) selectedKeys.add(item.key);
        else selectedKeys.delete(item.key);
        syncSelection();
      });
      header.append(box);
    }
    const label = node("div", "", "language-key-label d-flex flex-wrap align-items-center gap-2 flex-grow-1");
    label.append(node("span", item.key, "fw-semibold text-gray-900 text-break font-monospace fs-7"));
    const state = node("span", "", "badge text-wrap");
    const mark = () => {
      const changed = edits.has(item.key);
      state.textContent = conflicts.has(item.key)
        ? w("conflict")
        : changed
          ? w("modified")
          : item.suggestion
            ? tr("review")
            : tr(item.origin);
      const color = conflicts.has(item.key)
        ? "danger"
        : changed
          ? "primary"
          : item.suggestion
            ? "warning"
            : item.origin === "machine"
              ? "success"
              : "secondary";
      state.className = "badge text-wrap badge-light-" + color;
    };
    mark();
    label.append(state);
    if (row.stale) label.append(node("span", tr("stale"), "badge badge-light-warning"));
    header.append(label);
    const body = node("div");
    body.id = "translation-content-" + index;
    const toggle = button(
      "",
      () => {
        if (body.hidden === editMode.checked) rowOverrides.delete(item.key);
        else rowOverrides.add(item.key);
        render(body.hidden);
      },
      "btn btn-sm btn-light-primary"
    );
    toggle.dataset.editKey = item.key;
    toggle.setAttribute("aria-controls", body.id);
    function render(open) {
      body.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? tr("collapse") : writable ? App.t("admin.edit") : tr("view");
      toggle.setAttribute("aria-label", toggle.textContent + " " + item.key);
      if (open) body.replaceChildren(editorFor(item, mark));
      else body.replaceChildren();
    }
    render(rowOverrides.has(item.key) ? !editMode.checked : editMode.checked);
    header.append(toggle);
    if (writable && selected && item.keyVersion) {
      const remove = button(tr("deleteKey"), () => removeKey(item), "btn btn-sm btn-light-danger");
      remove.dataset.deleteKey = item.key;
      header.append(remove);
    }
    card.append(header, body);
    return card;
  }
  function editorFor(item, mark) {
    const row = edits.get(item.key) || item;
    const card = node("div", "", "website-translation");
    const reference = node("p", "", "fw-semibold mb-3 text-break");
    reference.append(
      node("span", App.t("frontend.language_editor.reference_text"), "form-label d-block"),
      source.value === "vi" ? row.source : row.en
    );
    card.append(reference);
    const input = node("textarea", "", "form-control");
    input.rows = 2;
    input.dataset.translationKey = item.key;
    input.disabled = !writable;
    input.value = row.value;
    input.placeholder = row[selected === "en" ? "en" : "vi"];
    const check = () => {
      const ok = valid({ ...row, value: input.value });
      input.setCustomValidity(
        ok ? "" : App.t("frontend.language_editor.preserve_these_variables") + row.variables.join(", ")
      );
      input.classList.toggle("is-invalid", !ok);
    };
    input.addEventListener("input", () => {
      change(item, input.value);
      mark();
      check();
    });
    check();
    const wrap = node("label", "", "d-block");
    wrap.append(node("span", App.t("frontend.language_editor.translation"), "form-label"), input);
    card.append(wrap);
    if (row.variables.length)
      card.append(
        node(
          "small",
          App.t("frontend.language_editor.preserve") + row.variables.map(v => "{{" + v + "}}").join(" · "),
          "text-muted text-break"
        )
      );
    if (item.suggestion) {
      const suggestion = node("div", item.suggestion, "website-review text-break");
      if (writable)
        suggestion.append(
          button(tr("accept"), () => {
            input.value = item.suggestion;
            input.dispatchEvent(new Event("input"));
            input.focus();
          })
        );
      card.append(suggestion);
    }
    if (conflicts.has(row.key)) {
      const other = conflicts.get(row.key);
      const resolve = take => {
        conflicts.delete(row.key);
        if (take) edits.delete(row.key);
        else edits.set(row.key, { ...other, base: other.value, value: row.value });
        edited();
        void draw();
      };
      const box = node("div", w("conflict"), "website-review text-break");
      box.append(
        node("p", other.value),
        button(w("keep"), () => resolve(false)),
        button(w("take"), () => resolve(true))
      );
      card.append(box);
    }
    return card;
  }
  function query() {
    return { q: search.value.trim(), filter: filter.value, module: area.value, page };
  }
  async function draw(preserve = false) {
    const id = ++requestId;
    const current = query();
    batchScope.textContent = tr("batchScope", {
      module: current.module || tr("allModules"),
      query: current.q || tr("allTerms")
    });
    reviewTools.hidden = true;
    const focus = preserve && rows.contains(document.activeElement) ? document.activeElement : null;
    const local =
      ["changed", "conflict"].includes(current.filter) || (current.filter === "invalid" && jump.hidden === false);
    try {
      let matching, total;
      if (local) {
        const result = [...edits.values()].filter(
          item =>
            (current.filter !== "conflict" || conflicts.has(item.key)) &&
            (current.filter !== "invalid" || !valid(item)) &&
            (!current.module || (item.key.includes(".") ? item.key.split(".")[0] : "common") === current.module) &&
            [item.key, item.value, item.vi, item.en].some(s => s.toLowerCase().includes(current.q.toLowerCase()))
        );
        total = result.length;
        page = Math.max(0, Math.min(page, Math.ceil(total / pageSize) - 1));
        matching = result.slice(page * pageSize, (page + 1) * pageSize);
      } else {
        const data = await request("/" + (selected || "vi") + "/catalog?" + new URLSearchParams(current));
        if (id !== requestId || !root.isConnected) return;
        if (active && data.generation !== active.generation) throw new Error(wn("conflict"));
        total = data.total;
        page = data.page;
        matching = data.rows.map(item =>
          selected ? item : { ...item, value: "", suggestion: null, origin: "missing" }
        );
        for (const row of matching) merge(row);
      }
      if (writable && selected && current.filter === "review" && total) {
        reviewTools.hidden = false;
        approveAll.dataset.count = total;
        approveAll.textContent = tr("reviewAll", { count: total });
      }
      const target = focus === document.activeElement ? focus?.dataset.translationKey : null;
      const pos = target ? [focus.selectionStart, focus.selectionEnd] : null;
      rows.replaceChildren(...matching.map(cardFor));
      if (!reviewTools.hidden) syncSelection();
      if (!matching.length)
        rows.append(node("p", App.t("frontend.language_editor.no_matching_translations"), "text-muted"));
      prev.disabled = page === 0;
      next.disabled = (page + 1) * pageSize >= total;
      status.textContent =
        App.t("frontend.language_editor.page") +
        " " +
        (page + 1) +
        "/" +
        Math.max(1, Math.ceil(total / pageSize)) +
        " · " +
        total;
      updateCounter();
      if (target) {
        const replacement = [...rows.querySelectorAll("textarea")].find(
          input => input.dataset.translationKey === target
        );
        replacement?.focus({ preventScroll: true });
        replacement?.setSelectionRange(...pos);
      }
    } catch (error) {
      if (id === requestId) {
        report(error);
        rows.replaceChildren(button(App.t("frontend.scripts.try_again"), () => draw()));
      }
    }
  }
  async function open(item, initialFilter = "all") {
    const current = ++session;
    ++requestId;
    clearTimeout(timer);
    form.hidden = false;
    keyForm.hidden = true;
    active = item;
    selected = item?.code || null;
    dirty = false;
    draftId = "";
    review.hidden = true;
    review.replaceChildren();
    history.replaceChildren();
    rows.replaceChildren();
    rowOverrides.clear();
    selectedKeys.clear();
    editMode.checked = false;
    file.value = "";
    automatic.hidden = !selected;
    renderTargets();
    if (!selected) {
      settings.open = false;
      metadata.after(choices);
    } else if (choices.parentNode !== automatic) automatic.insertBefore(choices, unavailable);
    bulk.hidden = !selected;
    bulk.open = false;
    renderMode(item?.translation.mode || "review");
    code.disabled = !!item;
    code.value = selected || "";
    codeFlag.replaceChildren(flag(code.value));
    countryWrap.hidden = !!selected;
    resetPicker();
    name.value = item?.name || "";
    heading.textContent = item
      ? (writable ? App.t("frontend.language_editor.edit_language") : "") + item.name
      : App.t("frontend.language_editor.add_language");
    save.textContent = item ? tr("draft") : App.t("frontend.language_editor.save_language");
    source.value = selected === "vi" ? "en" : "vi";
    copy.value = area.value = search.value = "";
    filter.value = initialFilter;
    page = 0;
    edits.clear();
    conflicts.clear();
    if (writable && selected) {
      const stored = await request("/" + selected + "/draft");
      if (current !== session || !root.isConnected) return;
      if (stored) {
        draftId = stored.id;
        name.value = stored.name;
        for (const row of stored.changes) {
          edits.set(row.key, row);
          merge({ ...row, value: row.current, source: row.currentSource });
        }
        if (initialFilter === "all") filter.value = conflicts.size ? "conflict" : "changed";
        preview(stored, false);
      }
    }
    await draw();
  }
  function toggleFor(item) {
    const enabled = item.enabled !== false;
    const locked = item.code === schema.defaultLanguage;
    const label = node("label", "", "form-check form-switch form-check-custom form-check-solid gap-2");
    const control = node("input", "", "form-check-input");
    control.type = "checkbox";
    control.setAttribute("role", "switch");
    control.setAttribute("aria-label", tr("visibility", { name: item.name }));
    control.dataset.languageEnabled = item.code;
    control.checked = enabled;
    control.disabled = locked || !writable;
    if (locked) label.title = tr("defaultLocked");
    label.append(control, node("span", tr(enabled ? "enabled" : "disabled"), "fs-7 fw-semibold"));
    control.addEventListener("change", () => {
      control.checked = enabled;
      void perform(async () => {
        if (enabled && !(await App.confirm(tr("confirmDisable", { name: item.name })))) return;
        if (!root.isConnected) return;
        await request("/" + item.code + "/enabled", {
          method: "PUT",
          body: { enabled: !enabled, generation: item.generation }
        });
        pendingRefresh = true;
        App.toast(tr(enabled ? "disabledName" : "enabledName", { name: item.name }));
      });
    });
    return label;
  }
  const formats = ["xlsx", "json", "csv"];
  function downloadLanguage(item, format) {
    if (item.code === selected && dirty) return App.toast(wn("saveFirst"), true);
    const link = node("a");
    link.href = "/api/admin/languages/" + item.code + (format === "xlsx" ? "/workbook" : "/export?format=" + format);
    link.download = "translations-" + item.code + "." + format;
    link.click();
  }
  function drawList() {
    list.replaceChildren();
    renderTargets();
    while (copy.options.length > 1) copy.remove(1);
    for (const item of items) {
      copy.add(new Option(emoji(regionOf(item.code)) + " " + item.name + " (" + item.code + ")", item.code));
      const row = node("div", "", "language-overview border rounded p-4");
      const info = node("div", "", "language-info text-break");
      const state = item.translation;
      const title =
        item.name +
        " (" +
        item.code +
        ")" +
        (item.code === schema.defaultLanguage ? App.t("frontend.language_editor.default") : "");
      const progress = node("progress", "", "w-100 d-block my-2");
      progress.max = schema.total;
      progress.value = schema.total - state.missing;
      progress.setAttribute("aria-label", title);
      const message = node(
        "div",
        tr("status", { total: schema.total, missing: state.missing, review: state.review }),
        "small text-muted"
      );
      message.dataset.translationStatus = item.code;
      if (state.status)
        message.append(
          " · " +
            (state.manualPause
              ? tr("paused")
              : state.error === "variables"
                ? modeText("unsafe")
                : App.t(["language_auto", state.status].join(".")))
        );
      if (state.retryAt && state.status === "paused" && !state.manualPause)
        message.append(" · " + modeText("retry_at", { time: App.formatDateTime(state.retryAt) }));
      const color = modes.find(([id]) => id === state.mode)?.[1] || "warning";
      const badge = node(
        "span",
        modeText("mode_" + state.mode),
        "badge badge-light-" + color + " text-wrap text-start"
      );
      const label = node("div", "", "d-flex gap-2 align-items-center flex-wrap mb-2");
      label.append(node("strong", item.name, "fs-5 text-gray-900"), node("span", item.code, "text-gray-600 fs-7"));
      if (item.code === schema.defaultLanguage)
        label.append(node("span", tr("defaultLanguage"), "badge badge-light-primary"));
      label.append(badge);
      const summary = node("div", "", "flex-grow-1");
      summary.append(label, progress, message);
      info.append(flag(item.code, 36), summary);
      row.dataset.languageRow = item.code;
      const controlsRow = node("div", "", "language-controls d-flex align-items-center flex-wrap gap-3");
      row.append(info, controlsRow);
      const show = async section => {
        let focus;
        await perform(async () => {
          if (item.code !== selected || form.hidden) {
            if (!(await canDiscard())) return;
            await open(item, section === "review" ? "review" : "all");
          } else if (section === "review") showFilter("review");
          if (section === "auto") {
            settings.open = true;
            focus = target;
          } else if (section === "review") {
            focus = rowTools;
          } else if (section === "import") {
            bulk.open = true;
            focus = file;
          } else focus = heading;
        });
        focus?.focus();
      };
      if (state.review) {
        const reviewLink = button(
          tr("reviewCount", { count: state.review }),
          () => show("review"),
          "btn btn-sm btn-light-warning"
        );
        reviewLink.dataset.pendingReview = item.code;
        controlsRow.append(reviewLink);
      }
      controlsRow.append(toggleFor(item));
      const controls = [
        {
          label: App.t(writable ? "admin.edit" : "frontend.language_editor.reference_text"),
          action: () => show("edit")
        }
      ];
      if (writable)
        controls.push(
          { label: modeText("settings"), action: () => show("auto") },
          { label: tr("import"), action: () => show("import") }
        );
      for (const format of formats)
        controls.push({
          label: tr("export", { format: format.toUpperCase() }),
          action: () => downloadLanguage(item, format)
        });
      if (writable) {
        if (item.enabled && state.mode !== "manual") {
          controlsRow.append(translationControls(item));
          if (!state.manualPause)
            controls.push({ label: App.t("language_auto.retry"), action: () => controlTranslation(item, false) });
        }
        if (item.code !== schema.defaultLanguage)
          controls.push(
            { divider: true },
            {
              label: App.t("admin.delete"),
              danger: true,
              action: () =>
                perform(async () => {
                  if (
                    !(await canDiscard()) ||
                    !(await App.confirm(App.t("frontend.language_editor.delete_language") + item.name + "?"))
                  )
                    return;
                  await request("/" + item.code, { method: "DELETE" });
                  await reload();
                  await open(items[0]);
                  App.toast(App.t("frontend.language_editor.language_deleted"));
                })
            }
          );
      }
      controlsRow.append(App.actionMenu(controls, { label: App.t("login_security.actions") }));
      list.append(row);
    }
  }
  async function reload() {
    // This read already covers socket notifications received before the request.
    pendingRefresh = false;
    const prior = schema;
    schema = await request("/schema?compact=1");
    if (
      !saving &&
      !savedKeys.querySelector("input:checked") &&
      ![...savedKeys.querySelectorAll("input[type=number]")].some(input => input.value) &&
      savedRefs.join() !== schema.translation.laraKeyRefs.join()
    )
      showSavedKeys();
    else if (prior.translation.provider !== schema.translation.provider) renderUsage();
    const availability = rows =>
      rows
        .filter(row => row.enabled)
        .map(row => row.code)
        .join();
    const changed = availability(items) !== availability(schema.languages);
    const listChanged =
      prior.total !== schema.total ||
      prior.defaultLanguage !== schema.defaultLanguage ||
      JSON.stringify(items) !== JSON.stringify(schema.languages);
    items = schema.languages;
    if (listChanged) drawList();
    if (changed) await App.refreshTranslations();
    const previous = area.value;
    area.replaceChildren(new Option(tr("allModules"), ""), ...schema.modules.map(key => new Option(key, key)));
    area.value = schema.modules.includes(previous) ? previous : "";
  }
  function applyChanges(changes) {
    for (const item of changes) {
      const base = item.base ?? item.value;
      if (base !== item.value) edits.set(item.key, { ...item, base });
    }
    edited();
    showFilter("changed");
  }
  const copyButton = button(
    App.t("frontend.language_editor.copy"),
    () =>
      perform(async () => {
        if (!copy.value || !(await canDiscard())) return;
        const result = await request("/" + (selected || "-") + "/copy?from=" + encodeURIComponent(copy.value));
        edits.clear();
        conflicts.clear();
        applyChanges(result);
      }),
    "btn btn-sm btn-light-primary"
  );
  copyWrap.append(copyButton);
  const file = node("input", "", "form-control");
  file.type = "file";
  file.accept = ".xlsx,.csv,.json";
  file.setAttribute("aria-label", tr("import"));
  file.dataset.languageImport = "1";
  for (const format of formats)
    batch.append(button(tr("export", { format: format.toUpperCase() }), () => downloadLanguage(active, format)));
  const upload = button(tr("import"), () =>
    perform(async () => {
      if (dirty || edits.size) return App.toast(wn("saveFirst"), true);
      const input = file.files[0];
      if (!input || input.size > 4 * 1024 * 1024) return App.toast(wn("xlsxInvalid"), true);
      const format = input.name.split(".").pop().toLowerCase();
      const revision = active.translation.revision;
      let changes;
      if (format === "xlsx") {
        const content = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(wn("xlsxInvalid")));
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.readAsDataURL(input);
        });
        ({ changes } = await request("/" + selected + "/workbook", { method: "POST", body: { content, revision } }));
      } else {
        ({ changes } = await request("/" + selected + "/import", {
          method: "POST",
          body: { content: await input.text(), revision, format }
        }));
      }
      if (!changes.length) return App.toast(wn("empty"));
      if (!(await App.confirm(wn("xlsxConfirm", { count: changes.length })))) return;
      file.value = "";
      applyChanges(changes);
    })
  );
  const translate = button(wn("batch"), () =>
    perform(async () => {
      if (dirty || edits.size) return App.toast(wn("saveFirst"), true);
      if (!(await App.confirm(active.translation.mode === "auto" ? modeText("run_auto") : wn("batchAsk")))) return;
      const data = await request("/" + selected + "/batch", {
        method: "POST",
        body: { filter: query(), revision: active.translation.revision }
      });
      App.toast(data.count ? wn("batchSent", { count: data.count }) : wn("empty"));
      pendingRefresh = true;
    })
  );
  translate.dataset.translationBatch = "1";
  batchControls.append(node("h4", tr("batchTitle"), "fs-6 mb-2"), batchScope, translate);
  const showHistory = button(tr("history"), () =>
    perform(async () => {
      if (history.childElementCount) {
        history.replaceChildren();
        return;
      }
      const entries = await request("/" + selected + "/history");
      history.append(node("h4", tr("history")));
      if (!entries.length) history.append(node("p", wn("empty")));
      for (const changeRow of entries) {
        const box = node("div", "", "website-review text-break my-3");
        box.append(
          node("strong", changeRow.key || App.t("setup.name")),
          node("small", changeRow.actor + " · " + App.formatDateTime(changeRow.at)),
          node("p", changeRow.before + " → " + changeRow.after)
        );
        if (writable)
          box.append(
            button(tr("restore"), async () => {
              if (!(await App.confirm(tr("restoreConfirm")))) return;
              if (changeRow.key) {
                edits.set(changeRow.key, { ...changeRow.entry, base: changeRow.current, value: changeRow.before });
                showFilter("changed");
              } else name.value = changeRow.before;
              edited();
            })
          );
        history.append(box);
      }
    })
  );
  batch.append(showHistory);
  const glossary = button(tr("glossary"), () =>
    perform(async () => {
      const data = await request("/" + selected + "/glossary");
      const field = node("textarea", "", "form-control");
      field.rows = 6;
      field.value = data.map(term => term.source + " = " + term.value).join("\n");
      field.setAttribute("aria-label", tr("glossary"));
      const saveTerms = button(App.t("admin.save"), () =>
        perform(async () => {
          const terms = field.value
            .split(/\r?\n/)
            .filter(line => line.trim())
            .map(line => {
              const [first, ...rest] = line.split(" = ");
              return { source: first, value: rest.join(" = ") };
            });
          await request("/" + selected + "/glossary", { method: "PUT", body: { terms } });
          history.replaceChildren();
          App.toast(App.t("frontend.language_editor.language_saved"));
        })
      );
      history.replaceChildren(node("h4", tr("glossary")), node("p", tr("glossaryHint")), field, saveTerms);
    })
  );
  if (writable) batch.append(glossary, file, upload);
  function preview(stored, show = true) {
    review.hidden = false;
    const title = node("h4", tr("preview", { count: stored.changes.length }) + " · " + stored.name);
    if (!show) {
      const viewDraft = button(tr("viewDraft"), () => preview(stored), "btn btn-sm btn-light-primary");
      viewDraft.dataset.viewLanguageDraft = "1";
      review.replaceChildren(title, viewDraft);
      return;
    }
    const container = node("div");
    const publish = button(
      tr("publish"),
      () =>
        perform(async () => {
          if (dirty || conflicts.size || draftId !== stored.id) return App.toast(wn("conflict"), true);
          if (!(await App.confirm(tr("publishConfirm")))) return;
          const result = await request("/" + selected + "/publish", { method: "POST", body: { id: stored.id } });
          draftId = "";
          dirty = false;
          edits.clear();
          conflicts.clear();
          review.hidden = true;
          App.toast(App.t("frontend.language_editor.language_saved"));
          await reload();
          await open(items.find(item => item.code === result.code));
          await App.refreshTranslations();
        }),
      "btn btn-sm btn-primary"
    );
    publish.dataset.languagePublish = "1";
    review.replaceChildren(title, container, publish);
    function render(offset) {
      container.replaceChildren();
      for (const row of stored.changes.slice(offset, offset + pageSize)) {
        const box = node("div", "", "website-comparison text-break");
        const before = node("span", row.base || "—");
        if (!row.base && row.source) {
          before.replaceChildren(
            node("small", App.t("frontend.language_editor.reference_text"), "d-block text-muted"),
            row.source
          );
        }
        box.append(node("strong", row.key), before, node("span", row.next || row.value || tr("fallback")));
        container.append(box);
      }
      if (offset) container.append(button(App.t("frontend.language_editor.previous"), () => render(offset - pageSize)));
      if (offset + pageSize < stored.changes.length)
        container.append(button(App.t("frontend.language_editor.next"), () => render(offset + pageSize)));
    }
    render(0);
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!writable || !form.reportValidity()) return;
    void perform(async () => {
      if (conflicts.size) return showFilter("conflict");
      if ([...edits.values()].some(item => !valid(item))) return showFilter("invalid");
      const changes = [...edits.values()].map(({ key, value, base, suggestion, source }) => ({
        key,
        value,
        base,
        original: source,
        ...(value === suggestion ? { suggestion } : {})
      }));
      if (!selected) {
        const created = await request("", {
          method: "POST",
          body: {
            code: code.value,
            name: name.value,
            translationMode: chosen(),
            translations: changes.map(({ key, value }) => ({ key, value }))
          }
        });
        dirty = false;
        await reload();
        await open(items.find(item => item.code === created.code));
        return App.toast(App.t("frontend.language_editor.language_saved"));
      }
      if (!changes.length && name.value === active.name) return App.toast(wn("empty"));
      const stored = await request("/" + selected + "/draft", {
        method: "PUT",
        body: {
          draftId,
          generation: active.generation,
          revision: active.translation.revision,
          baseName: active.name,
          name: name.value,
          changes
        }
      });
      draftId = stored.id;
      dirty = false;
      preview(stored);
      App.toast(tr("stored"));
    });
  });
  name.addEventListener("input", edited);
  code.addEventListener("input", () => {
    codeFlag.replaceChildren(flag(code.value));
    if (country.value && country.value !== code.value) {
      country.value = "";
      picker?.trigger("change.select2");
    }
    edited();
  });
  for (const control of [filter, area, source, search])
    control.addEventListener(control === search ? "input" : "change", () => {
      ++requestId;
      page = 0;
      selectedKeys.clear();
      reviewTools.hidden = true;
      clearTimeout(timer);
      if (control === search) timer = setTimeout(draw, 180);
      else void draw();
    });
  const addLanguage = button(
    App.t("frontend.language_editor.add_language"),
    async () => {
      if (!saving && (await canDiscard())) {
        await open(null);
        (picker?.data("select2").$selection[0] || country).focus();
      }
    },
    "btn btn-sm btn-primary"
  );
  addLanguage.dataset.addLanguage = "1";
  toolbar.append(addLanguage);
  const keyForm = node("form", "", "border rounded p-4 p-md-6 mb-6");
  keyForm.hidden = true;
  keyForm.dataset.languageKeyForm = "1";
  const key = node("input", "", "form-control");
  key.required = true;
  if (!App.adminEditorUnlimited) key.maxLength = 160;
  key.pattern = "[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)*";
  key.placeholder = "system";
  key.dataset.newTranslationKey = "1";
  const keyFields = node("div", "", "row g-4 mb-5");
  const keySave = node("button", App.t("frontend.language_editor.save_key_and_translations"), "btn btn-sm btn-primary");
  keySave.type = "submit";
  const keyAuto = node("input", "", "form-check-input");
  keyAuto.type = "checkbox";
  keyAuto.checked = true;
  keyAuto.dataset.autoTranslate = "key";
  const keyAutoWrap = node("label", "", "form-check d-flex gap-3 mb-4");
  keyAutoWrap.append(keyAuto, node("span", App.t("language_auto.new_key"), "form-check-label text-gray-800"));
  keyForm.append(keyAutoWrap);
  keyForm.append(node("h3", App.t("frontend.language_editor.add_translation_key"), "fs-3 mb-5"));
  field(App.t("frontend.language_editor.new_key"), key, keyForm, "d-block mb-4");
  keyForm.append(
    node(
      "p",
      App.t("frontend.language_editor.enter_translations_for_each_language_use_a_unique_key_at_least_on"),
      "text-muted fs-7"
    ),
    keyFields,
    keySave
  );
  keyForm.append(
    button(
      App.t("common.cancel"),
      async () => {
        if (saving || !(await canDiscard())) return;
        keyForm.hidden = true;
        form.hidden = false;
        await open(selected ? items.find(item => item.code === selected) : null);
      },
      "btn btn-sm btn-light ms-3"
    )
  );
  root.insertBefore(keyForm, form);
  toolbar.append(
    button(
      App.t("frontend.language_editor.add_translation_key"),
      async () => {
        if (saving || !(await canDiscard())) return;
        await open(selected ? items.find(item => item.code === selected) : null);
        form.hidden = automatic.hidden = true;
        keyForm.hidden = false;
        key.value = "";
        keyFields.replaceChildren();
        for (const item of items) {
          const input = node("textarea", "", "form-control");
          input.rows = 2;
          if (!App.adminEditorUnlimited) input.maxLength = 10000;
          input.dataset.newKeyLanguage = item.code;
          input.placeholder =
            item.code === "vi" ? App.t("frontend.language_editor.vietnam") : item.code === "en" ? "Vietnam" : "";
          field(item.name + " (" + item.code + ") · " + modeText("mode_" + item.translation.mode), input, keyFields);
          input.previousElementSibling.prepend(flag(item.code, 20), " ");
        }
        key.focus();
      },
      "btn btn-sm btn-light-primary"
    )
  );
  keyForm.addEventListener("input", () => {
    dirty = true;
  });
  keyForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !keyForm.reportValidity()) return;
    saving = true;
    const controls = [...keyForm.querySelectorAll("input, textarea, button")];
    controls.forEach(input => {
      input.disabled = true;
    });
    try {
      await request("/keys", {
        method: "POST",
        body: {
          key: key.value,
          autoTranslate: keyAuto.checked,
          translations: [...keyFields.querySelectorAll("textarea")].map(input => ({
            code: input.dataset.newKeyLanguage,
            value: input.value
          }))
        }
      });
      await App.refreshTranslations();
      await reload();
      if (!root.isConnected) return;
      await open(items.find(item => item.code === selected) || items[0]);
      search.value = key.value.trim();
      await draw();
      App.toast(App.t("frontend.language_editor.key_and_translations_added"));
    } catch (error) {
      report(error);
    } finally {
      saving = false;
      controls.forEach(input => (input.disabled = false));
      if (pendingRefresh) void refreshStatus();
    }
  });
  const translationForm = node("form", "", "card card-body border mb-6");
  translationForm.append(node("h3", tr("services"), "fs-5 mb-4"));
  const provider = node("select", "", "form-select");
  for (const [value, key] of [
    ["auto", "language_auto.auto"],
    ["google", "language_auto.google"],
    ["lara", "language_auto.lara"],
    ["mymemory", "language_auto.mymemory"]
  ]) {
    const option = node("option", App.t(key));
    option.value = value;
    provider.append(option);
  }
  provider.value = schema.translation?.provider || "auto";
  const googleKey = node("input", "", "form-control");
  googleKey.type = "password";
  googleKey.autocomplete = "new-password";
  googleKey.placeholder = App.t(
    schema.translation?.hasGoogleKey ? "language_auto.key_configured" : "language_auto.key_empty"
  );
  const lara = node("fieldset", "", "border rounded p-4 mb-4");
  const laraTitle = node("legend", "", "fs-6 fw-bold mb-2");
  const settings = node("details", "", "mb-5");
  const savedPanel = node("details", "", "border rounded p-3 mb-4");
  savedPanel.dataset.laraSaved = "1";
  const savedSummary = node("summary", "", "fw-semibold cursor-pointer text-primary");
  const savedKeys = node("div", "", "d-flex flex-column gap-3 mt-3");
  let savedRefs = [];
  const keyRows = node("div");
  const keyFile = node("input", "", "form-control");
  keyFile.type = "file";
  keyFile.accept = ".json,application/json";
  keyFile.dataset.laraImport = "1";
  const addPair = () => {
    const row = node("div", "", "row g-3 align-items-end mb-3");
    for (const key of ["lara_id", "lara_secret"]) {
      const input = node("input", "", "form-control");
      input.type = "password";
      input.autocomplete = "new-password";
      input.dataset.laraField = key;
      field(modeText(key), input, row, "col-12 col-md");
    }
    const actions = node("div", "", "col-12 col-md-auto");
    actions.append(button(modeText("lara_remove_row"), () => row.remove(), "btn btn-light-danger btn-sm"));
    row.append(actions);
    keyRows.append(row);
  };
  const keyCards = new Map();
  const usageInfo = node("div", "", "mb-4");
  const usageHint = node("p", "", "fs-7 text-gray-700 mb-2");
  const refreshUsage = button(modeText("lara_refresh"), loadUsage, "btn btn-sm btn-light-primary");
  usageInfo.append(usageHint, refreshUsage);
  let usageTimer,
    clockOffset = 0,
    usageRequest = 0;
  const numbers = new Intl.NumberFormat(App.i18n?.locale || document.documentElement.lang || undefined);
  function renderUsage() {
    clearTimeout(usageTimer);
    if (!settings.open || !savedPanel.open || !root.isConnected) return;
    const now = Date.now() + clockOffset;
    const enabled = ["auto", "lara"].includes(schema.translation.provider);
    let next = enabled;
    let refreshAt = Infinity;
    for (const card of keyCards.values()) {
      const { row, badge, amount, bar, retry, dates, adjust, inputs } = card;
      if (!row) continue;
      const blocked = row.retryAt > now;
      let state = "disabled";
      if (blocked) state = row.reason;
      else if (row.activeUntil > now) state = "active";
      else if (next) state = "next";
      else if (enabled) state = "ready";
      if (!blocked) next = false;
      for (const at of [row.retryAt, row.activeUntil, row.resetAt]) if (at > now) refreshAt = Math.min(refreshAt, at);
      if (card.rendered === row && badge.dataset.laraState === state) continue;
      card.rendered = row;
      const color =
        { active: "success", next: "primary", quota: "danger", rate: "warning", waiting: "warning" }[state] ||
        "secondary";
      badge.className = "badge badge-light-" + color + " text-wrap";
      badge.textContent = modeText("lara_" + state);
      badge.dataset.laraState = state;
      retry.textContent = blocked ? modeText("lara_retry", { time: App.formatDateTime(row.retryAt) }) : "";
      retry.hidden = !blocked;
      amount.textContent =
        row.remaining === null
          ? modeText("lara_unknown")
          : modeText("lara_remaining", {
              remaining: numbers.format(row.remaining),
              limit: numbers.format(row.limit)
            });
      bar.hidden = row.remaining === null;
      bar.max = row.limit;
      bar.value = row.remaining || 0;
      bar.setAttribute("aria-label", amount.textContent);
      dates.textContent = [
        row.lastUsedAt && modeText("lara_last", { time: App.formatDateTime(row.lastUsedAt) }),
        modeText("lara_reset", { time: App.formatDateTime(row.resetAt) })
      ]
        .filter(Boolean)
        .join(" · ");
      adjust.hidden = false;
      for (const key of Object.keys(inputs)) inputs[key].placeholder = row[key] ?? "";
    }
    // Refresh once at a status boundary. Longer monthly cycles exceed the browser timer range.
    if (Number.isFinite(refreshAt)) usageTimer = setTimeout(loadUsage, Math.min(2147483647, refreshAt - now + 100));
  }
  function acceptUsage(row) {
    const card = keyCards.get(row.ref);
    if (card && (!card.row || row.revision >= card.row.revision)) card.row = row;
  }
  async function loadUsage() {
    clearTimeout(usageTimer);
    const current = ++usageRequest;
    if (!writable || !settings.open || !savedPanel.open || !savedRefs.length || !root.isConnected) return;
    if (!keyCards.size) renderSavedKeys();
    usageHint.textContent = modeText("lara_loading");
    refreshUsage.disabled = true;
    try {
      const data = await request("/translation/lara");
      if (current !== usageRequest || !root.isConnected) return;
      clockOffset = data.now - Date.now();
      data.rows.forEach(acceptUsage);
      usageHint.textContent = modeText("lara_estimate");
      renderUsage();
    } catch (error) {
      if (current !== usageRequest || !root.isConnected) return;
      usageHint.textContent = modeText("lara_load_error");
      App.toast(error.message, true);
    } finally {
      if (current === usageRequest) refreshUsage.disabled = false;
    }
  }
  const onUsage = row => {
    if (!settings.open || !savedPanel.open || !keyCards.has(row.ref)) return;
    acceptUsage(row);
    renderUsage();
  };
  settings.addEventListener("toggle", loadUsage);
  savedPanel.addEventListener("toggle", loadUsage);
  function showSavedKeys() {
    savedRefs = schema.translation.laraKeyRefs;
    laraTitle.textContent = modeText("lara_saved", { count: savedRefs.length });
    savedPanel.hidden = !savedRefs.length;
    exportKeys.hidden = !savedRefs.length;
    savedSummary.textContent = tr("keyDetails", { count: savedRefs.length });
    keyCards.clear();
    savedKeys.replaceChildren();
    void loadUsage();
  }
  function renderSavedKeys() {
    savedRefs.forEach((ref, index) => {
      const card = node("details", "", "border rounded p-3 text-break");
      card.dataset.laraKey = ref;
      const title = node("summary", "", "cursor-pointer fw-semibold");
      const identity = { number: index + 1, ref: ref.slice(0, 8) };
      const badge = node("span");
      const label = node("label", "", "form-check form-check-custom gap-2 ms-auto");
      const box = node("input", "", "form-check-input");
      box.type = "checkbox";
      box.value = ref;
      box.setAttribute("aria-label", modeText("lara_remove", identity));
      label.append(box, node("span", modeText("lara_detach"), "fs-7 text-danger"));
      title.append(node("strong", modeText("lara_key", identity)), " ", badge);
      const actions = node("div", "", "d-flex flex-wrap gap-2 align-items-center my-3");
      actions.append(label);
      box.addEventListener("change", () => title.classList.toggle("text-danger", box.checked));
      const amount = node("div", "", "fw-semibold");
      const bar = node("progress", "", "w-100 h-6px mb-2");
      bar.hidden = true;
      const retry = node("div", "", "fw-bold text-gray-900");
      const dates = node("div", "", "fs-7 text-gray-700");
      const adjust = node("details", "", "mt-3");
      adjust.hidden = true;
      const fields = node("div", "", "row g-3 mt-1");
      const inputs = {};
      for (const [key, caption, min, max] of [
        ["limit", "lara_monthly", 1, 1000000000],
        ["remaining", "lara_balance", 0, 1000000000],
        ["resetDay", "lara_day", 1, 31]
      ]) {
        const input = node("input", "", "form-control form-control-sm");
        input.type = "number";
        input.min = min;
        input.max = max;
        input.dataset.laraBudget = key;
        inputs[key] = input;
        field(modeText(caption), input, fields, "col-12 col-md");
      }
      adjust.append(node("summary", modeText("lara_adjust"), "fw-semibold fs-7 text-primary"), fields);
      card.append(title, actions, amount, bar, retry, dates, adjust);
      savedKeys.append(card);
      keyCards.set(ref, { badge, amount, bar, retry, dates, adjust, box, inputs });
    });
  }
  function budgetEdits() {
    const changes = [];
    for (const [ref, { row, box, inputs }] of keyCards) {
      if (box.checked || !row || !Object.values(inputs).some(input => input.value !== "")) continue;
      const limit = Number(inputs.limit.value || row.limit);
      const resetDay = Number(inputs.resetDay.value || row.resetDay);
      const remaining = inputs.remaining.value === "" ? undefined : Number(inputs.remaining.value);
      if (remaining > limit) throw new Error(modeText("lara_budget_invalid"));
      changes.push({ ref, limit, resetDay, remaining });
    }
    return changes.length ? changes : undefined;
  }
  function resetKeys() {
    keyFile.value = "";
    keyRows.replaceChildren();
    showSavedKeys();
    addPair();
  }
  const exportKeys = button(
    tr("exportKeys"),
    () =>
      perform(async () => {
        if (!(await App.ensureRecentAuth({ sensitive: true, strict: true })) || !root.isConnected) return;
        const password = await App.prompt(tr("setPassword"), "", { password: true });
        if (password === null || !root.isConnected) return;
        if (password.trim().length < 12 || password.length > 128) return App.toast(tr("passwordLength"), true);
        const confirmation = await App.prompt(tr("confirmPassword"), "", { password: true });
        if (confirmation === null || !root.isConnected) return;
        if (confirmation !== password) return App.toast(tr("passwordMismatch"), true);
        const backup = await request("/translation/lara/export", { method: "POST", body: { password } });
        if (!root.isConnected) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
        const link = node("a");
        link.href = url;
        link.download = "lara-keys.json";
        try {
          link.click();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }),
    "btn btn-sm btn-light-primary mt-3"
  );
  exportKeys.dataset.laraExport = "1";
  savedPanel.append(savedSummary, usageInfo, savedKeys);
  resetKeys();
  lara.append(
    laraTitle,
    savedPanel,
    node("p", modeText("lara_help"), "fs-7 text-gray-700"),
    keyRows,
    button(modeText("lara_add"), addPair, "btn btn-sm btn-light-primary mb-4")
  );
  field(modeText("lara_import"), keyFile, lara, "d-block mb-2");
  lara.append(node("code", '[{"id":"ACCESS_KEY_ID","secret":"ACCESS_KEY_SECRET"}]', "text-break d-block"));
  if (ctx?.hasGrant("secrets.write")) lara.append(exportKeys);
  async function newKeys() {
    const laraKeys = [];
    for (const row of keyRows.children) {
      const [id, secret] = [...row.querySelectorAll("input")].map(input => input.value.trim());
      if (id || secret) laraKeys.push({ id, secret });
    }
    const file = keyFile.files[0];
    if (!file) return { laraKeys };
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
    } catch {
      throw new Error(modeText("lara_invalid"));
    }
    if (data?.format === "lara-keys-v1") {
      const password = await App.prompt(tr("openBackup"), "", { password: true });
      return password === null ? null : { laraKeys, laraBackup: { file: data, password } };
    }
    const rows = Array.isArray(data) ? data : data?.laraKeys;
    if (!Array.isArray(rows) || !rows.length) throw new Error(modeText("lara_invalid"));
    for (const row of rows) laraKeys.push({ id: row?.id, secret: row?.secret });
    return { laraKeys };
  }
  const email = node("input", "", "form-control");
  email.type = "email";
  email.value = schema.translation?.email || "";
  field(App.t("language_auto.provider"), provider, translationForm, "d-block mb-3");
  field(App.t("language_auto.google_key"), googleKey, translationForm, "d-block mb-3");
  translationForm.append(lara);
  field(App.t("language_auto.email"), email, translationForm, "d-block mb-3");
  translationForm.append(node("p", App.t("language_auto.help"), "text-muted fs-7"));
  const settingsSave = node("button", App.t("admin.save"), "btn btn-sm btn-primary align-self-start");
  settingsSave.type = "submit";
  translationForm.append(settingsSave);
  settings.dataset.automaticTranslation = "1";
  settings.append(
    node("summary", App.t("language_auto.settings"), "fw-bold fs-5 cursor-pointer mb-3"),
    automatic,
    translationForm
  );
  if (writable) root.insertBefore(settings, keyForm);
  else {
    toolbar.querySelectorAll("button").forEach(el => el.remove());
    actions.remove();
    copyWrap.remove();
    hint.remove();
    name.disabled = true;
    keyForm.remove();
  }
  const draft = writable ? App.watchFormDraft?.(translationForm) : null;
  const unregister = App.addNavigationGuard?.(() => !root.isConnected || canDiscard());
  translationForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !translationForm.reportValidity()) return;
    saving = true;
    root.inert = true;
    const controls = [...translationForm.querySelectorAll("input, select, button")];
    controls.forEach(item => (item.disabled = true));
    try {
      const imported = await newKeys();
      if (!imported || !root.isConnected) return;
      const removeLaraKeys = [...savedKeys.querySelectorAll("input:checked")].map(box => box.value);
      if (
        provider.value === "lara" &&
        !imported.laraKeys.length &&
        !imported.laraBackup &&
        removeLaraKeys.length === savedRefs.length
      )
        return App.toast(modeText("lara_pair"), true);
      if (removeLaraKeys.length && !(await App.confirm(modeText("lara_confirm", { count: removeLaraKeys.length }))))
        return;
      if (!root.isConnected) return;
      schema.translation = await request("/translation/settings", {
        method: "PUT",
        body: {
          provider: provider.value,
          googleKey: googleKey.value,
          email: email.value,
          ...imported,
          removeLaraKeys,
          laraBudgets: budgetEdits()
        }
      });
      googleKey.value = "";
      resetKeys();
      draft?.markClean();
      googleKey.placeholder = App.t(
        schema.translation.hasGoogleKey ? "language_auto.key_configured" : "language_auto.key_empty"
      );
      App.toast(App.t("frontend.language_editor.language_saved"));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saving = false;
      root.inert = false;
      controls.forEach(item => (item.disabled = false));
      if (pendingRefresh) void refreshStatus();
    }
  });
  let refreshing = false;
  async function refreshStatus() {
    if (!root.isConnected) return;
    if (refreshing || saving) {
      pendingRefresh = true;
      return;
    }
    pendingRefresh = false;
    refreshing = true;
    const opened = session;
    try {
      await reload();
      if (opened !== session || !root.isConnected || !selected || form.hidden) return;
      const current = items.find(item => item.code === selected);
      if (!current || current.generation !== active.generation) return App.toast(wn("conflict"), true);
      const visibilityChanged = active.enabled !== current.enabled;
      if (
        current.translation.revision !== active.translation.revision ||
        edits.size ||
        visibilityChanged ||
        active.translation.manualPause !== current.translation.manualPause
      ) {
        if (edits.size) {
          const result = await request("/" + selected + "/compare", {
            method: "POST",
            body: { keys: [...edits.keys()] }
          });
          if (opened !== session || !root.isConnected) return;
          for (const row of result) merge(row);
        }
        if (name.value === active.name) name.value = current.name;
        else if (active.name !== current.name) return App.toast(wn("conflict"), true);
        const translationChanged = current.translation.revision !== active.translation.revision;
        const changedMode = active.translation.mode !== current.translation.mode;
        active = current;
        if (changedMode || visibilityChanged) renderMode(current.translation.mode);
        else renderMode(chosen());
        if (translationChanged && current.code === App.i18n?.language) await App.refreshTranslations();
      }
      if (opened === session) await draw(true);
    } catch (error) {
      report(error);
    } finally {
      refreshing = false;
      if (pendingRefresh && !saving) void refreshStatus();
    }
  }
  const onLanguages = event => {
    void refreshStatus();
    if (!event?.code && !saving) void loadUsage();
  };
  if (writable) App.socket?.on("admin:lara-usage", onUsage);
  App.socket?.on("admin:languages", onLanguages);
  App.socket?.on("connect", onLanguages);
  const cleanup = () => {
    picker?.off(".languageCountry").select2("destroy");
    picker = null;
    ++session;
    ++requestId;
    clearTimeout(timer);
    clearTimeout(usageTimer);
    ++usageRequest;
    if (writable) App.socket?.off("admin:lara-usage", onUsage);
    unregister?.();
    draft?.destroy();
    App.socket?.off("admin:languages", onLanguages);
    App.socket?.off("connect", onLanguages);
    observer.disconnect();
  };
  const observer = new MutationObserver(() => {
    if (!root.isConnected) cleanup();
  });
  observer.observe(panel, { childList: true });
  App.onPageCleanup?.(cleanup);
  drawList();
  await open(items[0]);
};
