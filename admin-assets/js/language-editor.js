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
  let schema = await request("/schema");
  if (ctx && !ctx.isActive("languages")) return;
  const root = node("section");
  root.dataset.languageEditor = "1";
  panel.replaceChildren(root);
  let items = schema.languages,
    selected = null,
    values = {},
    initialValues = {},
    editingRevision = 0,
    dirty = false,
    page = 0,
    saving = false;
  const pageSize = 25;
  const toolbar = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-5");
  toolbar.append(node("h2", App.t("frontend.language_editor.manage_languages"), "fs-2 mb-0"));
  const button = (text, action, cls = "btn btn-sm btn-light") => {
    const element = node("button", text, cls);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  };
  const list = node("div", "", "d-flex flex-column gap-3 mb-7");
  const form = node("form", "", "border rounded p-4 p-md-6");
  const heading = node("h3", "", "fs-3 mb-5");
  const metadata = node("div", "", "row g-4 mb-5");
  const field = (caption, control, target = metadata, cls = "col-md-6") => {
    const wrap = node("label", "", cls);
    wrap.append(node("span", caption, "form-label d-block"), control);
    target.append(wrap);
  };
  const autoTranslate = node("input", "", "form-check-input");
  autoTranslate.type = "checkbox";
  autoTranslate.checked = true;
  autoTranslate.dataset.autoTranslate = "language";
  const autoWrap = node("label", "", "form-check d-flex gap-3 col-12");
  autoWrap.append(autoTranslate, node("span", App.t("language_auto.new_language"), "form-check-label text-gray-800"));
  metadata.append(autoWrap);
  const code = node("input", "", "form-control");
  code.required = true;
  code.pattern = "[a-z]{2}";
  code.maxLength = 2;
  code.placeholder = "vi, en, fr…";
  code.dataset.languageCode = "1";
  const name = node("input", "", "form-control");
  name.required = true;
  if (!App.adminEditorUnlimited) name.maxLength = 80;
  name.dataset.languageName = "1";
  field(App.t("frontend.language_editor.language_code_2_letters"), code);
  field(App.t("setup.name"), name);
  const copy = node("select", "", "form-select");
  const emptyCopy = node("option", App.t("frontend.language_editor.do_not_copy"));
  emptyCopy.value = "";
  copy.append(emptyCopy);
  const copyWrap = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-5");
  field(App.t("frontend.language_editor.copy_translations_from"), copy, copyWrap, "flex-grow-1");
  const copyButton = button(
    App.t("frontend.language_editor.copy"),
    async () => {
      if (!copy.value || saving) return;
      if (
        dirty &&
        !(await App.confirm(App.t("frontend.language_editor.replace_your_current_translations_with_a_copy")))
      )
        return;
      values = { ...items.find(item => item.code === copy.value).values };
      dirty = true;
      draw();
    },
    "btn btn-sm btn-light-primary"
  );
  copyWrap.append(copyButton);
  const tools = node("div", "", "row g-3 mb-5");
  const search = node("input", "", "form-control");
  search.type = "search";
  search.placeholder = App.t("frontend.language_editor.search_text_or_translation_keys");
  search.dataset.translationSearch = "1";
  const filter = node("select", "", "form-select");
  for (const [value, title] of [
    ["all", App.t("frontend.language_editor.all_translations")],
    ["missing", App.t("frontend.language_editor.empty_translations")],
    ["changed", w("modified")],
    ["invalid", w("invalid")],
    ["conflict", w("conflict")]
  ]) {
    const option = node("option", title);
    option.value = value;
    filter.append(option);
  }
  const source = node("select", "", "form-select");
  for (const [value, title] of [
    ["vi", App.t("frontend.language_editor.vietnamese")],
    ["en", App.t("frontend.language_editor.english")]
  ]) {
    const option = node("option", title);
    option.value = value;
    source.append(option);
  }
  field(App.t("admin.search"), search, tools, "col-md-6");
  field(App.t("frontend.language_editor.show"), filter, tools, "col-md-3");
  field(App.t("frontend.language_editor.reference_text"), source, tools, "col-md-3");
  const hint = node(
    "p",
    App.t("frontend.language_editor.leave_a_translation_empty_to_use_its_fallback_keys_are_read_only_"),
    "text-muted fs-7"
  );
  const counter = node("p", "", "text-muted fs-7");
  counter.setAttribute("aria-live", "polite");
  const rows = node("div", "", "d-flex flex-column gap-4");
  rows.dataset.translationRows = "1";
  const pagination = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 my-5");
  const status = node("span", "", "text-muted fs-7");
  const previous = button(App.t("frontend.language_editor.previous"), () => {
    page--;
    draw();
  });
  const next = button(App.t("frontend.language_editor.next"), () => {
    page++;
    draw();
  });
  pagination.append(previous, status, next);
  const changed = key => (values[key] || "") !== (initialValues[key] || "");
  const validEntry = (item, value) => {
    if (!value.trim()) return true;
    if (!value.includes("{{")) return !item.variables.length;
    const actual = [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map(match => match[1]))].sort();
    return JSON.stringify(actual) === JSON.stringify(item.variables);
  };
  const jump = button(w("next_error"), () => {
    const invalid = schema.keys.filter(item => !validEntry(item, values[item.key] || ""));
    const idx = invalid.findIndex(item => item.key === jump.dataset.last);
    const item = invalid[(idx + 1) % invalid.length];
    if (!item) return;
    jump.dataset.last = item.key;
    search.value = "";
    filter.value = "invalid";
    page = Math.floor(((idx + 1) % invalid.length) / pageSize);
    draw();
    Array.from(rows.querySelectorAll("textarea"))
      .find(el => el.dataset.translationKey === item.key)
      ?.focus();
  });
  const showConflicts = button(
    w("remaining"),
    () => {
      filter.value = "conflict";
      search.value = "";
      page = 0;
      draw();
    },
    "btn btn-sm btn-light-warning"
  );
  const actions = node("div", "", "d-flex justify-content-end gap-3 mt-5");
  const save = node("button", App.t("frontend.language_editor.save_language"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.languageSave = "1";
  const cancel = button(App.t("frontend.language_editor.cancel_changes"), async () => {
    if (saving || !(await canDiscard())) return;
    open(selected ? items.find(item => item.code === selected) : null);
  });
  actions.append(cancel, save);
  const bulk = node("details", "", "website-review");
  const file = node("input", "", "form-control");
  file.type = "file";
  file.accept = ".xlsx";
  file.setAttribute("aria-label", wn("xlsxImport"));
  const download = button(wn("xlsxExport"), () => {
    if (!selected || dirty) return App.toast(wn("saveFirst"), true);
    const link = node("a");
    link.href = "/api/admin/languages/" + encodeURIComponent(selected) + "/workbook";
    link.download = "translations-" + selected + ".xlsx";
    link.click();
  });
  const upload = button(wn("xlsxImport"), async () => {
    const input = file.files[0];
    if (!selected || dirty) return App.toast(wn("saveFirst"), true);
    if (!input || input.size > 2800000) return App.toast(wn("xlsxInvalid"), true);
    const code = selected,
      revision = editingRevision;
    upload.disabled = true;
    try {
      const content = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(wn("xlsxInvalid")));
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.readAsDataURL(input);
      });
      const { changes } = await request("/" + code + "/workbook", { method: "POST", body: { content, revision } });
      if (!root.isConnected) return;
      if (!changes.length) return App.toast(wn("empty"));
      if (!(await App.confirm(wn("xlsxConfirm", { count: changes.length })))) return;
      if (!root.isConnected || selected !== code || editingRevision !== revision || dirty || saving)
        return App.toast(wn("conflict"), true);
      for (const change of changes) values[change.key] = change.value;
      dirty = true;
      file.value = "";
      filter.value = "changed";
      search.value = "";
      page = 0;
      draw();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      upload.disabled = false;
    }
  });
  const translate = button(wn("batch"), async () => {
    if (!selected || dirty) return App.toast(wn("saveFirst"), true);
    const query = search.value.trim().toLowerCase();
    const keys = schema.keys
      .filter(
        row => !values[row.key]?.trim() && [row.key, row.vi, row.en].some(text => text.toLowerCase().includes(query))
      )
      .slice(0, 500)
      .map(row => row.key);
    if (!keys.length) return App.toast(wn("empty"));
    const code = selected,
      revision = editingRevision;
    translate.disabled = true;
    try {
      if (
        !(await App.confirm(wn("batchAsk") + " (" + keys.length + ")")) ||
        !root.isConnected ||
        code !== selected ||
        revision !== editingRevision ||
        dirty
      )
        return;
      const result = await request("/" + code + "/batch", { method: "POST", body: { keys, revision } });
      App.toast(result.count ? wn("batchSent", { count: result.count }) : wn("empty"));
      await refreshStatus();
    } catch (e) {
      App.toast(e.message, true);
    } finally {
      translate.disabled = false;
    }
  });
  bulk.append(
    node("summary", wn("xlsxExport") + (writable ? " · " + wn("batch") : ""), "fw-bold cursor-pointer"),
    node("small", wn("xlsxHint"), "text-muted"),
    download
  );
  if (writable) bulk.append(file, upload, translate);
  form.append(heading, metadata, copyWrap, hint, tools, counter, bulk, jump, showConflicts, rows, pagination, actions);
  root.append(toolbar, list, form);

  async function canDiscard() {
    return !dirty || (await App.confirm(App.t("frontend.language_editor.you_have_unsaved_changes_discard_them")));
  }
  function updateCounter() {
    let filled = 0,
      same = 0,
      modified = 0,
      invalid = 0;
    for (const item of schema.keys) {
      if (changed(item.key)) modified++;
      if (!values[item.key]?.trim()) continue;
      filled++;
      if (values[item.key].trim() === (item[source.value] || "").trim()) same++;
      if (!validEntry(item, values[item.key])) invalid++;
    }
    jump.hidden = !invalid;
    jump.textContent = w("next_error") + " (" + invalid + ")";
    showConflicts.hidden = !conflicts.size;
    const meter = [...list.querySelectorAll("[data-translation-edits]")].find(
      el => el.dataset.translationEdits === selected
    );
    if (meter) meter.textContent = w("key_count", { count: modified });
    counter.textContent = wn("quality", { filled, total: schema.keys.length, invalid, same });
  }
  function draw() {
    const query = search.value.trim().toLowerCase();
    const matching = schema.keys.filter(
      item =>
        (filter.value !== "missing" || !values[item.key]?.trim()) &&
        (filter.value !== "invalid" || !validEntry(item, values[item.key] || "")) &&
        (filter.value !== "changed" || changed(item.key)) &&
        (filter.value !== "conflict" || conflicts.has(item.key)) &&
        [item.key, item.vi, item.en, values[item.key] || ""].some(text => text.toLowerCase().includes(query))
    );
    page = Math.max(0, Math.min(page, Math.ceil(matching.length / pageSize) - 1));
    updateCounter();
    rows.replaceChildren();
    for (const item of matching.slice(page * pageSize, (page + 1) * pageSize)) {
      const card = node("div", "", "website-translation");
      card.append(
        node("div", item.key, "text-muted fs-8 mb-2 text-break"),
        node("p", item[source.value], "fw-semibold mb-3 text-break")
      );
      const input = node("textarea", "", "form-control");
      input.rows = 2;
      if (!App.adminEditorUnlimited) input.maxLength = 10000;
      input.dataset.translationKey = item.key;
      input.disabled = saving || !writable;
      input.value = values[item.key] || "";
      input.placeholder = item[selected === "en" ? "en" : "vi"];
      const check = () => {
        const valid = validEntry(item, input.value);
        input.setCustomValidity(
          valid ? "" : App.t("frontend.language_editor.preserve_these_variables") + item.variables.join(", ")
        );
        input.classList.toggle("is-invalid", !valid);
        return valid;
      };
      input.addEventListener("input", () => {
        values[item.key] = input.value;
        dirty = true;
        updateCounter();
        check();
      });
      input.addEventListener("change", check);
      check();
      const wrap = node("label", "", "d-block");
      wrap.append(node("span", App.t("frontend.language_editor.translation"), "form-label"), input);
      card.append(wrap);
      if (item.variables.length)
        card.append(
          node(
            "div",
            App.t("frontend.language_editor.preserve") + item.variables.map(value => "{{" + value + "}}").join(" · "),
            "form-text text-break"
          )
        );
      if (conflicts.has(item.key)) {
        const conflict = node("div", "", "website-review");
        const resolve = useRemote => {
          if (useRemote) values[item.key] = conflicts.get(item.key);
          conflicts.delete(item.key);
          draw();
        };
        conflict.append(
          node("b", w("conflict")),
          node("p", conflicts.get(item.key), "text-break"),
          button(w("keep"), () => resolve(false)),
          button(w("take"), () => resolve(true))
        );
        card.append(conflict);
      }
      rows.append(card);
    }
    if (!matching.length)
      rows.append(node("p", App.t("frontend.language_editor.no_matching_translations"), "text-muted"));
    previous.disabled = saving || page === 0;
    next.disabled = saving || (page + 1) * pageSize >= matching.length;
    status.textContent =
      App.t("frontend.language_editor.page") +
      " " +
      (page + 1) +
      "/" +
      Math.max(1, Math.ceil(matching.length / pageSize));
  }
  function open(item) {
    form.hidden = false;
    keyForm.hidden = true;
    selected = item?.code || null;
    file.value = "";
    bulk.hidden = !selected;
    values = { ...item?.values };
    conflicts.clear();
    initialValues = { ...values };
    list.querySelectorAll("[data-translation-edits]").forEach(el => (el.textContent = ""));
    editingRevision = item?.translation?.revision || 0;
    dirty = false;
    page = 0;
    autoWrap.hidden = Boolean(item);
    autoTranslate.checked = true;
    code.value = item?.code || "";
    code.disabled = Boolean(item);
    name.value = item?.name || "";
    heading.textContent = item
      ? App.t("frontend.language_editor.edit_language") + item.name
      : App.t("frontend.language_editor.add_language");
    source.value = selected === "vi" ? "en" : "vi";
    search.value = "";
    filter.value = "all";
    copy.value = "";
    draw();
  }
  function drawList() {
    list.replaceChildren();
    while (copy.options.length > 1) copy.remove(1);
    for (const item of items) {
      const option = node("option", item.name);
      option.value = item.code;
      copy.append(option);
      const row = node(
        "div",
        "",
        "d-flex flex-wrap justify-content-between align-items-center gap-3 border rounded p-4"
      );
      row.append(
        node(
          "span",
          item.name +
            " (" +
            item.code +
            ")" +
            (item.code === schema.defaultLanguage ? App.t("frontend.language_editor.default") : "")
        )
      );
      const progress = node("div", "", "text-muted fs-7 w-100");
      progress.dataset.translationStatus = item.code;
      const state = item.translation || {};
      const statusLabels = {
        queued: App.t("language_auto.queued"),
        running: App.t("language_auto.running"),
        paused: App.t("language_auto.paused"),
        failed: App.t("language_auto.failed"),
        completed: App.t("language_auto.completed")
      };
      progress.textContent =
        (statusLabels[state.status] || "") + " · " + App.t("language_auto.missing", { count: state.missing || 0 });
      const edits = node("span", "", "text-primary fs-7");
      edits.dataset.translationEdits = item.code;
      row.append(progress, edits);
      if (!writable) {
        row.append(button(App.t("frontend.language_editor.reference_text"), () => open(item)));
        list.append(row);
        continue;
      }
      row.append(
        App.actionMenu(
          [
            {
              label: App.t("admin.edit"),
              action: async () => {
                if (!saving && (await canDiscard())) {
                  open(item);
                  name.focus();
                }
              }
            },
            {
              label: App.t("language_auto.retry"),
              action: async () => {
                if (saving) return;
                try {
                  await request("/" + item.code + "/translate", { method: "POST" });
                  App.toast(App.t("language_auto.started"));
                  await refreshStatus();
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            },
            { divider: true },
            {
              label: App.t("admin.delete"),
              danger: true,
              action: async () => {
                if (
                  saving ||
                  !(await canDiscard()) ||
                  !(await App.confirm(App.t("frontend.language_editor.delete_language") + item.name + "?"))
                )
                  return;
                try {
                  await request("/" + item.code, { method: "DELETE" });
                  items = items.filter(value => value.code !== item.code);
                  drawList();
                  open(null);
                  App.toast(App.t("frontend.language_editor.language_deleted"));
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
      list.append(row);
    }
  }
  toolbar.append(
    button(
      App.t("frontend.language_editor.add_language"),
      async () => {
        if (!saving && (await canDiscard())) {
          open(null);
          code.focus();
        }
      },
      "btn btn-sm btn-primary"
    )
  );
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
        open(selected ? items.find(item => item.code === selected) : null);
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
        open(selected ? items.find(item => item.code === selected) : null);
        form.hidden = true;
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
          field(item.name + " (" + item.code + ")", input, keyFields);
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
      const fresh = await request("/schema");
      if (!root.isConnected) return;
      schema = fresh;
      items = fresh.languages;
      keyForm.hidden = true;
      form.hidden = false;
      drawList();
      const added = key.value.trim();
      open(items.find(item => item.code === selected) || items[0]);
      search.value = added;
      draw();
      App.toast(App.t("frontend.language_editor.key_and_translations_added"));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saving = false;
      controls.forEach(input => {
        input.disabled = false;
      });
      draw();
    }
  });
  code.addEventListener("input", () => {
    code.value = code.value.toLowerCase();
    dirty = true;
  });
  name.addEventListener("input", () => {
    dirty = true;
  });
  for (const control of [search, filter, source])
    control.addEventListener(control === search ? "input" : "change", () => {
      page = 0;
      draw();
    });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !writable) return;
    if (conflicts.size) {
      showConflicts.click();
      return;
    }
    // Check every row, including values on filtered or paginated-out pages.
    const invalid = schema.keys.find(item => !validEntry(item, values[item.key] || ""));
    if (invalid) {
      search.value = invalid.key;
      filter.value = "all";
      page = 0;
      draw();
      const target = [...rows.querySelectorAll("textarea")].find(el => el.dataset.translationKey === invalid.key);
      target?.focus();
      target?.reportValidity();
      App.toast(App.t("frontend.language_editor.check_variables_in_translation") + invalid.key, true);
      return;
    }
    if (!form.reportValidity()) return;
    saving = true;
    save.disabled = true;
    save.textContent = App.t("frontend.language_editor.saving");
    // Keep inputs stable while the request is in flight without losing edit/create state.
    for (const input of form.querySelectorAll("input, textarea, select, button"))
      input.dataset.wasDisabled = input.disabled ? "1" : "0";
    for (const input of form.querySelectorAll("input, textarea, select, button")) input.disabled = true;
    try {
      const item = await request(selected ? "/" + selected : "", {
        method: selected ? "PUT" : "POST",
        body: {
          code: code.value,
          name: name.value,
          autoTranslate: !selected && autoTranslate.checked,
          translationRevision: editingRevision,
          translations: schema.keys.map(item => ({ key: item.key, value: values[item.key] || "" }))
        }
      });
      await App.refreshTranslations();
      const fresh = await request("/schema");
      items = fresh.languages;
      schema = fresh;
      if (!root.isConnected) return;
      drawList();
      open(items.find(value => value.code === item.code));
      App.toast(App.t("frontend.language_editor.language_saved"));
    } catch (error) {
      App.toast(error.message, true);
      await refreshStatus();
    } finally {
      saving = false;
      for (const input of form.querySelectorAll("input, textarea, select, button"))
        input.disabled = input.dataset.wasDisabled === "1";
      code.disabled = Boolean(selected);
      save.disabled = false;
      save.textContent = App.t("frontend.language_editor.save_language");
      draw();
    }
  });
  const translationForm = node("form", "", "card card-body border mb-6");
  translationForm.append(node("h3", App.t("language_auto.settings"), "fs-4"));
  const provider = node("select", "", "form-select");
  for (const [value, key] of [
    ["auto", "language_auto.auto"],
    ["google", "language_auto.google"],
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
  const email = node("input", "", "form-control");
  email.type = "email";
  email.value = schema.translation?.email || "";
  field(App.t("language_auto.provider"), provider, translationForm, "d-block mb-3");
  field(App.t("language_auto.google_key"), googleKey, translationForm, "d-block mb-3");
  field(App.t("language_auto.email"), email, translationForm, "d-block mb-3");
  translationForm.append(node("p", App.t("language_auto.help"), "text-muted fs-7"));
  const settingsSave = node("button", App.t("admin.save"), "btn btn-sm btn-primary align-self-start");
  settingsSave.type = "submit";
  translationForm.append(settingsSave);
  const settings = node("details", "", "mb-5");
  settings.append(node("summary", App.t("language_auto.settings"), "fw-semibold mb-3"), translationForm);
  if (writable) root.insertBefore(settings, list);
  else {
    toolbar.querySelectorAll("button").forEach(el => el.remove());
    actions.remove();
    copyWrap.remove();
    name.disabled = true;
    keyForm.remove();
  }
  const draft = writable ? App.watchFormDraft?.(translationForm) : null;
  const unregister = App.addNavigationGuard?.(() => !root.isConnected || canDiscard());
  translationForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (saving || !translationForm.reportValidity()) return;
    saving = true;
    const controls = [...translationForm.querySelectorAll("input, select, button")];
    controls.forEach(item => (item.disabled = true));
    try {
      schema.translation = await request("/translation/settings", {
        method: "PUT",
        body: { provider: provider.value, googleKey: googleKey.value, email: email.value }
      });
      googleKey.value = "";
      draft?.markClean();
      googleKey.placeholder = App.t(
        schema.translation.hasGoogleKey ? "language_auto.key_configured" : "language_auto.key_empty"
      );
      App.toast(App.t("frontend.language_editor.language_saved"));
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saving = false;
      controls.forEach(item => (item.disabled = false));
    }
  });
  let refreshing = false,
    refreshAgain = false;
  async function refreshStatus() {
    if (!root.isConnected) return;
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    try {
      const fresh = await request("/schema");
      if (!root.isConnected) return;
      const current = fresh.languages.find(item => item.code === selected);
      if (current) {
        for (const key of new Set([
          ...Object.keys(values),
          ...Object.keys(current.values),
          ...Object.keys(initialValues)
        ])) {
          const next = current.values[key] || "";
          if (!changed(key) || values[key] === next) {
            values[key] = next;
            conflicts.delete(key);
          } else if (next !== (initialValues[key] || "")) conflicts.set(key, next);
        }
        initialValues = { ...current.values };
        editingRevision = current.translation?.revision || 0;
      }
      items = fresh.languages;
      schema = fresh;
      if (current) {
        for (const input of rows.querySelectorAll("textarea[data-translation-key]")) {
          const next = values[input.dataset.translationKey] || "";
          if (input.value !== next) {
            input.value = next;
            input.dispatchEvent(new Event("change"));
          }
        }
      }
      drawList();
      updateCounter();
      if (filter.value === "conflict" || rows.querySelector(".website-review")) draw();
      await App.refreshTranslations();
    } catch (error) {
      if (root.isConnected) App.toast(error.message, true);
    } finally {
      refreshing = false;
      if (refreshAgain) {
        refreshAgain = false;
        void refreshStatus();
      }
    }
  }
  const onLanguages = () => {
    void refreshStatus();
  };
  App.socket?.on("admin:languages", onLanguages);
  App.socket?.on("connect", onLanguages);
  const cleanup = () => {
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
  open(items[0] || null);
};
