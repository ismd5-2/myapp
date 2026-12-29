"use strict";
window.createCodeEditorSearch = ctx => {
  const {
    App,
    node,
    button,
    input,
    t,
    request,
    base,
    signal,
    alive,
    perform,
    open,
    addAction,
    searchSummary,
    replaceInWorkspace
  } = ctx;
  const searchBox = node("form", "", "d-flex flex-wrap gap-2 mt-4 mb-3"),
    query = input("", "search"),
    mode = node("select", "", "form-select w-auto mw-100"),
    results = node("div", "", "d-flex flex-column gap-2 mb-4"),
    filters = node("details", "", "w-100");
  query.dataset.editorFileSearch = "1";
  query.placeholder = t("search_path_placeholder");
  query.setAttribute("aria-label", t("search"));
  query.classList.add("flex-grow-1", "w-auto", "mw-100");
  results.setAttribute("aria-live", "polite");
  mode.setAttribute("aria-label", t("search_mode"));
  for (const key of ["path", "content"]) {
    const option = node("option", t("search_mode_" + key));
    option.value = key;
    mode.append(option);
  }
  function check(key, dataset) {
    const label = node("label", "", "form-check d-flex align-items-center gap-2 mb-0");
    const field = node("input", "", "form-check-input mt-0");
    field.type = "checkbox";
    field.dataset[dataset] = "1";
    label.append(field, node("span", t(key), "form-check-label"));
    return { field, label };
  }
  const matchCase = check("match_case", "editorMatchCase");
  const word = check("search_word", "editorWord");
  const regex = check("search_regex", "editorRegex");
  const folder = input(),
    exclude = input();
  folder.dataset.editorFolder = "1";
  exclude.dataset.editorExclude = "1";
  folder.placeholder = t("search_folder");
  exclude.placeholder = t("search_exclude");
  for (const e of [folder, exclude]) {
    e.setAttribute("aria-label", e.placeholder);
    e.classList.add("mw-100", "w-auto", "flex-grow-1");
  }
  const settings = node("div", "", "d-flex flex-wrap gap-3 align-items-center mt-2");
  settings.append(word.label, regex.label, folder, exclude);
  filters.append(
    node("summary", t("search_options"), "fs-7 fw-semibold"),
    settings,
    node("div", t("search_hints"), "fs-8 text-muted mt-2")
  );
  const params = () =>
    new URLSearchParams({
      mode: mode.value,
      q: query.value,
      ...(mode.value === "content"
        ? {
            matchCase: matchCase.field.checked ? "1" : "0",
            word: word.field.checked ? "1" : "0",
            regex: regex.field.checked ? "1" : "0",
            folder: folder.value.trim(),
            exclude: exclude.value.trim()
          }
        : {})
    });
  let selection, running;
  function invalidate() {
    running?.abort();
    selection = null;
    results.replaceChildren();
    const content = mode.value === "content";
    query.placeholder = t(content ? "search_placeholder" : "search_path_placeholder");
    matchCase.label.classList.toggle("d-none", !content);
    filters.hidden = !content;
    replaceAction.hidden = !content;
  }
  searchBox.addEventListener("input", invalidate);
  searchBox.addEventListener("change", event => {
    if (event.target !== query) invalidate();
  });
  const cancel = button(
    t("cancel_search"),
    () => {
      running?.abort();
      App.toast(t("search_cancelled"));
    },
    "btn btn-sm btn-light-danger"
  );
  cancel.dataset.editorCancelSearch = "1";
  cancel.hidden = true;
  signal.addEventListener("abort", () => running?.abort(), { once: true });
  async function scan(fn) {
    const controller = new AbortController();
    running = controller;
    cancel.hidden = false;
    try {
      return await fn(controller.signal);
    } finally {
      running = null;
      cancel.hidden = true;
    }
  }
  async function search(cursor) {
    if (!query.value.trim()) return;
    const current = params();
    const requested = new URLSearchParams(current);
    if (cursor) requested.set("cursor", cursor);
    selection = null;
    results.replaceChildren();
    const data = await scan(s => request(base + "/search?" + requested, { signal: s }));
    if (!alive() || current.toString() !== params().toString()) return;
    if (cursor) results.append(button(t("search_start"), () => perform(search), "btn btn-sm btn-light-primary"));
    if (mode.value === "content") {
      results.append(searchSummary(data));
      if (data.skipped) results.append(node("span", t("search_reasons", data.reasons), "text-muted fs-7"));
      if (!cursor && !data.limited && data.matches.length) {
        selection = { key: current.toString(), boxes: [] };
        const select = check("search_select_all", "editorSearchAll");
        select.field.checked = true;
        select.field.addEventListener("change", () =>
          selection?.boxes.forEach(box => (box.checked = select.field.checked))
        );
        selection.all = select.field;
        results.append(select.label);
      }
    }
    for (const hit of data.matches) {
      const label = hit.line ? hit.path + ":" + hit.line + ":" + hit.column + " " + hit.text : hit.path;
      const item = button(
        label,
        () => perform(() => open(hit.path, hit.line, hit.column)),
        "btn btn-sm btn-light text-start text-break flex-grow-1 min-w-0"
      );
      item.dataset.editorSearchResult = hit.path;
      if (selection) {
        const row = node("div", "", "d-flex align-items-center gap-2 min-w-0");
        const box = node("input", "", "form-check-input flex-shrink-0");
        box.type = "checkbox";
        box.checked = true;
        box.value = hit.token;
        box.dataset.editorHit = hit.path;
        box.setAttribute("aria-label", t("search_choose", { position: label }));
        box.addEventListener("change", () => {
          if (!selection) return;
          const checked = selection.boxes.filter(b => b.checked).length;
          selection.all.checked = checked === selection.boxes.length;
          selection.all.indeterminate = checked > 0 && !selection.all.checked;
        });
        selection.boxes.push(box);
        row.append(box, item);
        results.append(row);
      } else results.append(item);
    }
    if (!data.matches.length) results.append(node("p", t("empty"), "text-muted"));
    if (data.next)
      results.append(button(t("search_next"), () => perform(() => search(data.next)), "btn btn-sm btn-light-primary"));
    if (data.limited || cursor)
      results.append(node("p", t(mode.value === "path" ? "search_path_limited" : "search_limited"), "text-muted"));
  }
  async function replace() {
    const current = params();
    if (!selection || selection.key !== current.toString()) {
      if (mode.value === "content" && query.value.trim()) await search();
      if (!selection || selection.key !== current.toString()) return App.toast(t("search_review"), true);
    }
    const selected = selection.boxes.filter(e => e.checked).map(e => e.value);
    if (!selected.length) return App.toast(t("search_review"), true);
    return replaceInWorkspace(current, selected, scan);
  }
  searchBox.append(mode, query, matchCase.label);
  addAction(searchBox, "search", search);
  const replaceAction = addAction(searchBox, "replace_workspace", replace);
  invalidate();
  searchBox.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || ![query, folder, exclude].includes(event.target)) return;
    event.preventDefault();
    searchBox.requestSubmit();
  });
  searchBox.addEventListener("submit", event => {
    event.preventDefault();
    perform(search);
  });
  return { searchBox, results, filters, query, mode, cancel };
};
