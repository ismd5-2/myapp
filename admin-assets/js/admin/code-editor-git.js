"use strict";
window.createCodeEditorGit = ctx => {
  const {
    App,
    workspace,
    node,
    button,
    t,
    request,
    signal,
    base,
    alive,
    changed,
    perform,
    mutate,
    open,
    active,
    notify,
    reviewChange,
    monaco,
    language
  } = ctx;
  const panel = node("details", "", "mb-3");
  const list = node("div", "", "py-2 text-break");
  const title = node("summary", t("draft_branches"), "fw-semibold py-2");
  panel.dataset.editorBranches = "1";
  panel.append(title, list);
  const ready = () => {
    if (!changed()) return true;
    App.toast(t("save_all_first"), true);
    return false;
  };
  const link = id => {
    const url = new URL(location.href);
    url.searchParams.set("tab", "core");
    url.searchParams.set("coreTab", "codeEditor");
    for (const key of ["ciFile", "ciScript", "ciStudio"]) url.searchParams.delete(key);
    if (id) url.searchParams.set("editorBranch", id);
    else url.searchParams.delete("editorBranch");
    return url.href;
  };
  function option(id, name) {
    const item = node("a", name, "btn btn-sm btn-light d-block text-start text-break mb-2");
    item.dataset.editorSwitch = id || "main";
    item.href = link(id);
    if (id === workspace) {
      item.setAttribute("aria-current", "page");
      item.classList.add("active");
      title.textContent = t("draft_branches") + " · " + name;
    }
    item.addEventListener("click", event => {
      if (!ready()) event.preventDefault();
    });
    return item;
  }
  async function fork() {
    if (!ready()) return;
    const name = await App.prompt(t("branch_name"), "");
    if (!name || !alive()) return;
    if (await mutate("git/branches", { name }, ready)) await refresh();
  }
  let generation = 0;
  async function refresh() {
    const seq = ++generation;
    list.replaceChildren(option("", "main"));
    const data = await request(base + "/git/branches", { signal });
    if (!alive() || seq !== generation) return;
    for (const branch of data.items) list.append(option(branch.id, branch.name));
    const add = button(t("branch_create"), () => perform(fork));
    add.dataset.editorBranchCreate = "1";
    list.append(add, node("p", t("branch_hint"), "text-muted fs-8 mt-2"));
  }
  panel.addEventListener(
    "toggle",
    () => {
      if (panel.open) void refresh().catch(notify);
    },
    { signal }
  );
  if (workspace) panel.open = true;
  let chosen = null;
  function choices(data, host) {
    chosen = null;
    if (!data.canSelect || data.files.length < 2 || !ctx.canPublish) return () => {};
    const map = new Map(),
      pairs = new Map();
    for (const [from, to] of data.renames || []) {
      pairs.set(from, to);
      pairs.set(to, from);
    }
    const status = node("div", "", "text-muted fs-7");
    const all = button(
      t("select_every_file"),
      () => {
        for (const box of map.values()) box.checked = true;
        update();
      },
      "btn btn-sm btn-light"
    );
    host.append(node("p", t("partial_hint"), "fs-7 text-muted"), status, all);
    function update() {
      const selected = [...map].filter(([, box]) => box.checked).map(([path]) => path);
      chosen = selected.length === data.files.length ? null : { selected, revision: data.revision };
      status.textContent = t("partial_count", { count: selected.length, total: data.files.length });
    }
    return (row, file) => {
      const box = node("input", "", "form-check-input flex-shrink-0");
      box.type = "checkbox";
      box.checked = true;
      box.dataset.editorPublishFile = file.path;
      box.setAttribute("aria-label", t("partial_choose", { path: file.path }));
      box.addEventListener("change", () => {
        const peer = map.get(pairs.get(file.path));
        if (peer) peer.checked = box.checked;
        update();
      });
      map.set(file.path, box);
      row.append(box);
      if (pairs.has(file.path))
        row.append(node("span", t("paired_file", { path: pairs.get(file.path) }), "fs-8 text-muted text-break"));
      if (map.size === data.files.length) update();
    };
  }
  async function selected(load, apply) {
    if (!chosen) return load();
    if (apply) return (App.toast(t("apply_full"), true), null);
    if (!chosen.selected.length) return (App.toast(t("selection_changed"), true), null);
    return mutate("changes/selection", chosen, ready);
  }
  async function blame(start = 1) {
    const tab = active();
    if (!tab) return;
    const data = await request(base + "/git/blame?" + new URLSearchParams({ path: tab.path, start }), { signal });
    if (!alive() || tab !== active()) return;
    const host = node("div", "", "text-start text-break");
    const same = () => tab === active() && tab.model.getValue() === tab.saved && tab.revision === data.revision;
    host.append(node("code", data.sha));
    if (!same()) host.append(node("p", t("blame_stale"), "text-warning mt-2"));
    for (const line of data.lines) {
      const label = [line.number, line.sha.slice(0, 8), line.author, new Date(line.date).toLocaleDateString()].join(
        " · "
      );
      const row = button(
        label,
        () => window.Swal.close({ isConfirmed: true, value: line.number }),
        "btn btn-sm btn-light text-break text-start w-100 my-1"
      );
      row.disabled = !same();
      row.dataset.editorBlame = String(line.number);
      host.append(row);
    }
    const result = await window.Swal.fire({
      title: t("blame"),
      html: host,
      showCancelButton: true,
      cancelButtonText: t("apply_cancel"),
      showConfirmButton: !same(),
      confirmButtonText: t("git_diff"),
      showDenyButton: !!data.next,
      denyButtonText: t("search_next")
    });
    if (!alive() || active() !== tab) return;
    if (result.isDenied && data.next) return blame(data.next);
    if (result.isConfirmed) {
      if (same() && Number.isSafeInteger(result.value)) await open(tab.path, result.value, 1);
      else await reviewChange(tab.path);
    }
  }
  let disposeMerge;
  function merge(host, result, save) {
    disposeMerge?.();
    const shell = node("div", "", "border rounded p-2 mt-3");
    const selectors = node("div", "", "d-flex flex-wrap gap-2 align-items-center mb-3");
    const hunks = node("div", "", "d-flex flex-wrap gap-2 mt-2 overflow-auto");
    hunks.style.maxHeight = "160px";
    const view = node("div", "", "border rounded");
    view.style.height = "420px";
    const info = node("p", result.path + " · " + result.comparisonSha, "text-break text-muted fs-7");
    shell.append(info, node("p", t("merge_hint"), "fs-7"), selectors, view, hunks);
    host.append(shell);
    const diff = monaco.editor.createDiffEditor(view, {
      automaticLayout: true,
      readOnly: false,
      originalEditable: false,
      renderSideBySide: innerWidth >= 992,
      minimap: { enabled: false },
      diffWordWrap: "on"
    });
    const models = [result.theirs, result.base, result.merged, result.ours.content].map(text =>
      monaco.editor.createModel(text || "", language(result.path))
    );
    const destination = models[3],
      edit = diff.getModifiedEditor();
    const mode = node("select", "", "form-select mw-100 w-auto");
    mode.setAttribute("aria-label", t("merge_from"));
    for (const key of ["merge_incoming", "merge_base", "merge_auto"]) mode.append(node("option", t(key)));
    let disposed = false;
    function renderHunks() {
      if (disposed) return;
      hunks.replaceChildren();
      const original = models[mode.selectedIndex];
      const version = destination.getVersionId();
      for (const change of diff.getLineChanges() || []) {
        const {
          originalStartLineNumber: a,
          originalEndLineNumber: b,
          modifiedStartLineNumber: c,
          modifiedEndLineNumber: d
        } = change;
        const take = button(
          t("merge_take", { start: c, end: d || c }),
          () => {
            if (disposed || destination.getVersionId() !== version || diff.getModel()?.original !== original) return;
            const text = destination.getLinesContent();
            text.splice(
              d === 0 ? c : c - 1,
              d === 0 ? 0 : d - c + 1,
              ...(b === 0 ? [] : original.getLinesContent().slice(a - 1, b))
            );
            edit.pushUndoStop();
            edit.executeEdits("merge", [
              { range: destination.getFullModelRange(), text: text.join(destination.getEOL()) }
            ]);
            edit.pushUndoStop();
            edit.revealLineInCenter(Math.max(1, c));
            hunks.replaceChildren();
          },
          "btn btn-sm btn-light-primary"
        );
        take.dataset.editorHunk = String(c);
        take.addEventListener("focus", () => edit.revealLineInCenter(Math.max(1, c)));
        hunks.append(take);
      }
    }
    const handle = diff.onDidUpdateDiff(renderHunks);
    function load() {
      hunks.replaceChildren();
      diff.setModel({ original: models[mode.selectedIndex], modified: destination });
    }
    mode.addEventListener("change", load);
    const write = button(t("merge_save"), () =>
      perform(async () => {
        if (!ready() || disposed) return;
        const content = destination.getValue();
        if (/^(<<<<<<<|=======|>>>>>>>)/m.test(content) && !(await App.confirm(t("merge_markers")))) return;
        if (
          !(await App.confirm(t("merge_confirm"))) ||
          !ready() ||
          disposed ||
          !alive() ||
          content !== destination.getValue()
        )
          return;
        if (!(await App.ensureRecentAuth({ signal })) || !ready() || disposed || content !== destination.getValue())
          return;
        const saved = await save(content);
        if (!alive() || disposed) return;
        ctx.receive(result.path, { ...saved, content });
        if (content === destination.getValue()) disposeMerge();
        else App.toast(t("sync_tabs_preserved"), true);
      })
    );
    write.dataset.editorMergeSave = "1";
    selectors.append(
      mode,
      write,
      button(t("apply_cancel"), () => disposeMerge(), "btn btn-sm btn-light")
    );
    disposeMerge = () => {
      if (disposed) return;
      disposed = true;
      handle.dispose();
      diff.dispose();
      models.forEach(model => model.dispose());
      shell.remove();
    };
    load();
    return disposeMerge;
  }
  signal.addEventListener("abort", () => disposeMerge?.(), { once: true });
  return { panel, choices, selected, blame, merge };
};
