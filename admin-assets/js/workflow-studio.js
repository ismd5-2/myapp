"use strict";

window.renderWorkflowStudio = async (host, { vi, has, visible, fullCi }) => {
  const edits = window.WorkflowEdits;
  const base = "/api/admin/code-editor",
    tasks = "/api/admin/system/tasks",
    prefix = ".github/workflows/";
  const params = new URLSearchParams(location.search);
  const ctrl = new AbortController();
  const active = () => visible() && !ctrl.signal.aborted && host.isConnected;
  const api = async (url, body) =>
    (await App.request(url, { signal: ctrl.signal, ...(body ? { method: "POST", body } : {}) })).data;
  const t = (key, vars) => App.t(["workflow_studio", key].join("."), vars);
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const catalog = await api(base + "/workflows");
  if (!active()) return;
  const writable = catalog.level >= 2;
  const canPush = catalog.level >= 3 && has("updates.write");
  const canRun = catalog.level >= 4 && has("updates.write");
  const state = {
    tab: "files",
    mode: "graph",
    query: "",
    page: 0,
    path: "",
    text: "",
    saved: "",
    revision: "",
    model: null,
    job: "",
    undo: [],
    redo: [],
    task: "",
    busy: false,
    unsaved: false
  };
  const dirty = () => state.text !== state.saved || state.unsaved;
  const val = (item, key) => item?.fields.find(f => f.key === key)?.value;
  const node = (tag, label = "", cls = "") => {
    const el = document.createElement(tag);
    el.className = cls;
    if (["a", "button", "summary", "select", "input", "textarea"].includes(tag)) {
      el.style.minHeight = "44px";
      el.style.minWidth = "44px";
    }
    el.textContent = label;
    return el;
  };
  const row = () => node("div", "", "d-flex flex-wrap gap-2 align-items-center");
  const muted = s => node("div", s, "text-muted fs-7 text-break my-2");
  const title = s => node("h4", s, "fw-bold fs-5 my-3 text-break");
  const tag = (s, tone = "primary") => node("span", s, "badge text-wrap text-break badge-light-" + tone);
  const card = () => node("section", "", "border rounded p-4 mb-3 min-w-0 text-break");
  const link = (name, url) => {
    const a = node("a", name, "btn btn-sm btn-light-primary text-wrap");
    a.href = url;
    return a;
  };
  const editorLink = () =>
    link(
      t("editor"),
      "/admin?tab=core&coreTab=codeEditor" + (state.path ? "&ciFile=" + encodeURIComponent(state.path) : "")
    );
  const status = s => App.t(`frontend.task_center_v2.status_${s}`);
  const formatPath = s => (s?.startsWith(prefix) ? s.slice(prefix.length) : "");
  const icons = {
    files: "M3 5h7l2 3h9v12H3z M3 10h18",
    design: "M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4",
    tests: "M8 3h8M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8",
    runs: "M4 4v16l16-8z",
    overview: "M4 4v16h17M8 15v-4M13 15V6M18 15V9",
    releases: "M12 3v13m-6-7l6-6 6 6M4 15v6h16v-6",
    graph: "M3 3h6v6H3zM15 15h6v6h-6zM9 6h6v6h3v3M6 9v9h9",
    form: "M3 6h18M3 12h18M3 18h18M7 4v4M16 10v4M9 16v4",
    yaml: "M7 6l-5 6 5 6M17 6l5 6-5 6M14 3l-4 18",
    simulate: "M8 5l10 7-10 7z",
    review: "M4 7h16l-4-4M20 17H4l4 4",
    go: "M9 5l7 7-7 7"
  };
  function icon(key, size = 18) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: "ci-icon"
    }))
      svg.setAttribute(k, v);
    const stroke = document.createElementNS(svg.namespaceURI, "path");
    stroke.setAttribute("d", icons[key]);
    svg.append(stroke);
    return svg;
  }
  const sheet = node("link");
  sheet.rel = "stylesheet";
  sheet.href = "/api/admin/assets/css/workflow-studio.css?v=" + encodeURIComponent(catalog.runtimeSha || "dev");
  const head = node("header", "", "ci-head"),
    brand = node("span", "", "ci-brand"),
    id = node("div", "", "ci-id");
  const versions = node("div", "", "ci-versions"),
    nav = node("nav", "", "ci-tabs"),
    space = node("div", "", "ci-space"),
    feedback = node("div", "", "ci-note");
  nav.setAttribute("aria-label", t("title"));
  feedback.setAttribute("role", "status");
  brand.append(icon("graph", 25));
  id.append(node("strong", t("title")), node("small", catalog.repository));
  head.append(brand, id);
  function updateVersions() {
    const row = node("span", t("workspace_label"));
    row.append(node("code", catalog.baseSha?.slice(0, 10) || "—"));
    versions.replaceChildren(node("span", t("source", { runtime: catalog.runtimeSha?.slice(0, 10) || "—" })));
    if (catalog.baseSha && catalog.runtimeSha !== catalog.baseSha) versions.append(row);
  }
  updateVersions();
  host.classList.add("qci");
  host.replaceChildren(sheet, head, versions, nav, feedback, space);
  const searchBox = (key, value = "") => {
    const input = node("input", "", "form-control ci-search");
    input.type = "search";
    input.value = value;
    input.placeholder = t(key);
    input.setAttribute("aria-label", t(key));
    input.maxLength = 150;
    return input;
  };
  const moreTools = (label, ...controls) => {
    const wrapper = node("details", "", "mb-2");
    const controlsRow = node("div", "", "ci-tools");
    controlsRow.append(...controls);
    wrapper.append(node("summary", t(label), "fw-semibold"), controlsRow);
    return wrapper;
  };

  let refreshTimer,
    live,
    drag = -1,
    epoch = 0,
    queuedRefresh = false;
  const run = async fn => {
    if (!active() || state.busy) return;
    if (state.tab === "runs") ++epoch;
    state.busy = true;
    host.setAttribute("aria-busy", "true");
    space.inert = true;
    try {
      await fn();
    } catch (error) {
      if (active() && error.name !== "AbortError") {
        const msg = ["shared", "complex", "step", "dependency", "job", "jobs"].includes(error.message)
          ? t(error.message)
          : error.message || t("failed");
        feedback.textContent = msg;
        App.toast(msg, true);
      }
    } finally {
      state.busy = false;
      space.inert = false;
      host.removeAttribute("aria-busy");
      if (queuedRefresh) {
        queuedRefresh = false;
        schedule();
      }
    }
  };
  const button = (name, fn, kind = "light-primary", disabled = false) => {
    const b = node("button", name, "btn btn-sm btn-" + kind + " text-wrap");
    b.type = "button";
    b.disabled = disabled;
    b.onclick = () => run(fn);
    return b;
  };
  function tabs(target, keys, current, choose) {
    target.replaceChildren();
    for (const key of keys) {
      const b = button(
        t(key),
        () => (target === nav && key === "runs" ? chooseScope("all_runs") : choose(key)),
        "link"
      );
      b.className = "ci-tab";
      if (target === nav) b.prepend(icon(key));
      b.dataset.ciTab = key;
      if (key === current) b.setAttribute("aria-current", "page");
      target.append(b);
    }
  }
  function input(label, value = "", large = false) {
    const group = node("label", "", "d-block w-100 my-2 min-w-0 fw-semibold text-break");
    const el = node(large ? "textarea" : "input", "", "form-control mt-1");
    if (large) {
      el.rows = Math.max(3, Math.min(14, value.split("\n").length + 1));
      el.classList.add("font-monospace");
    }
    el.value = value;
    el.spellcheck = false;
    el.autocapitalize = "off";
    el.autocomplete = "off";
    group.append(document.createTextNode(label), el);
    return [group, el];
  }
  const pathKey = path => path.slice(prefix.length);
  const pick = () => state.model?.jobs.find(j => j.id === state.job) || state.model?.jobs[0];
  const inspect = content => api(base + "/workflows/inspect", { content });
  const confirmDiscard = async () => !dirty() || (await App.confirm(t("discard")));
  function mark() {
    feedback.textContent = dirty() ? t("unsaved") : state.path ? t("synced") : "";
  }
  function remember(stack, value) {
    stack.push(value);
    if (stack.length > 30) stack.shift();
  }
  async function edit(text, kind = "edit") {
    if (state.unsaved && ["undo", "redo"].includes(kind)) throw Error(t("apply_first"));
    if (!writable || text === state.text) {
      state.unsaved = false;
      renderDesigner();
      return;
    }
    const model = await inspect(text);
    if (!active()) return;
    if (model.issues.length && kind === "edit") {
      const issue = model.issues[0];
      App.toast(t(issue.code) + " · " + t("line", { line: issue.line }), true);
      return;
    }
    if (kind === "undo") {
      remember(state.redo, state.text);
      state.undo.pop();
    } else {
      remember(state.undo, state.text);
      if (kind === "redo") state.redo.pop();
      else state.redo = [];
    }
    state.text = text;
    state.model = model;
    state.unsaved = false;
    if (model.issues.length) state.mode = "yaml";
    renderDesigner();
  }
  async function openFile(path, quick = false) {
    if (state.path === path && dirty()) return show("design");
    if (!catalog.files.some(file => file.path === path) || !(await confirmDiscard())) return;
    const file = await api(base + "/file?" + new URLSearchParams({ path }));
    const model = await inspect(file.content);
    if (!active()) return;
    Object.assign(state, {
      path,
      text: file.content,
      saved: file.content,
      savedModel: model,
      revision: file.revision,
      model,
      job: model.jobs[0]?.id || "",
      undo: [],
      redo: [],
      unsaved: false,
      mode: model.issues.length ? "yaml" : quick ? "form" : "graph",
      quick
    });
    await show("design");
    if (active()) host.scrollIntoView({ block: "start" });
  }
  async function githubFiles(page = 1) {
    const data = await api("/api/admin/system/updates/github?kind=workflows&page=" + page);
    if (!active()) return;
    if (data.repositoryId !== catalog.repositoryId || data.repository !== catalog.repository) throw Error(t("changed"));
    const back = button(t("back"), renderFiles);
    space.replaceChildren(back, muted(t("live_info")));
    for (const item of data.rows) {
      const file = formatPath(item.workflowPath),
        panel = card(),
        actions = row();
      panel.append(title(item.title), muted(file + " · " + item.status));
      if (catalog.files.some(draft => draft.path === item.workflowPath))
        actions.append(button(t("visual"), () => openFile(item.workflowPath)));
      if (/^[\w.-]+\.ya?ml$/.test(file)) {
        actions.append(
          link(
            t("actions"),
            "https://github.com/" + catalog.repository + "/actions/workflows/" + encodeURIComponent(file)
          )
        );
      }
      if (["portable-build-ghcr.yml", "quangpro-lab-ci.yml"].includes(file)) panel.append(muted(t("owner_runner")));
      if (
        canRun &&
        ["standalone-image-preview.yml", "admission-shadow.yml"].includes(file) &&
        Number.isSafeInteger(item.workflowId) &&
        ["active", "disabled_manually"].includes(item.status)
      ) {
        const enabled = item.status !== "active";
        const toggle = button(
          t(enabled ? "enable" : "disable"),
          async () => {
            if (
              !(await App.confirm(
                t("toggle_confirm", {
                  file,
                  repo: catalog.repository,
                  sha: catalog.baseSha,
                  action: t(enabled ? "enable" : "disable")
                })
              )) ||
              !active()
            )
              return;
            if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: ctrl.signal })) || !active())
              return;
            toggle.disabled = true;
            const { repositoryId, generation, baseSha } = catalog;
            await api(base + "/workflows/state", {
              file,
              workflowId: item.workflowId,
              enabled,
              repositoryId,
              generation,
              sha: baseSha
            });
            App.toast(t("confirmed"));
            await githubFiles(page);
          },
          enabled ? "light-primary" : "light-danger"
        );
        actions.append(toggle);
      }
      panel.append(actions);
      space.append(panel);
    }
    const paging = row();
    paging.append(
      button(t("prev"), () => githubFiles(page - 1), "light", page === 1),
      tag(String(page)),
      button(t("next"), () => githubFiles(page + 1), "light", !data.next)
    );
    space.append(paging);
  }
  const primaryFiles = new Map([
    ["deploy.yml", "Deploy Production"],
    ["ci.yml", "CI"],
    ["full-ci.yml", "Full CI"],
    ["quangpro-lab-ci.yml", "Lab CI"],
    ["portable-build-ghcr.yml", "Build GHCR"],
    ["ci-selected.yml", t("tests")]
  ]);
  const isActive = task =>
    !task.isTerminal && ["running", "queued", "waiting", "retrying", "blocked", "scheduled"].includes(task.status);
  const hasError = task => ["failed", "timed_out", "interrupted"].includes(task.status);
  const monitor = {
    scope: "all_runs",
    query: "",
    file: "",
    rows: [],
    next: "",
    expanded: new Map(),
    logQuery: "",
    errorsOnly: false
  };
  const chooseScope = (scope, file = "", query = "") => {
    Object.assign(monitor, { scope, query, file, rows: [], next: "", paged: false });
    state.task = "";
    return show("runs");
  };
  const subset = (rows, key) =>
    key === "active_runs" ? rows.filter(isActive) : key === "bad_runs" ? rows.filter(hasError) : rows;
  function activity(rows, scope, choose) {
    const meters = node("div", "", "ci-activity");
    for (const key of ["all_runs", "active_runs", "bad_runs"]) {
      const b = button("", () => choose(key));
      b.className = "ci-inline ci-meter";
      b.dataset.scope = key;
      if (scope) b.setAttribute("aria-pressed", String(scope === key));
      b.append(node("strong", String(subset(rows, key).length)), node("span", t(key)));
      meters.append(b);
    }
    return meters;
  }
  const runPage = cursor => {
    const q = new URLSearchParams({ limit: "20", taskGroup: "github" });
    if (cursor) q.set("cursor", cursor);
    return api(tasks + "/list?" + q);
  };
  async function refreshWorkspace(sync = false) {
    if (dirty()) throw Error(t("save_workspace"));
    if (sync) {
      if (!writable || !has("layout.code") || !(await App.confirm(t("sync_prompt"))) || !active()) return;
      if (!(await App.ensureRecentAuth({ signal: ctrl.signal })) || !active()) return;
    }
    const fresh = await api(base + "/workflows");
    if (!active()) return;
    if (
      fresh.repositoryId !== catalog.repositoryId ||
      fresh.generation !== catalog.generation ||
      fresh.level !== catalog.level ||
      fresh.runtimeSha !== catalog.runtimeSha
    )
      throw Error(t("changed"));
    let snapshot = fresh,
      message = "";
    if (sync) {
      feedback.textContent = t("sync_wait");
      const result = await api(base + "/sync", {});
      if (!active()) return;
      snapshot = await api(base + "/workflows");
      if (!active()) return;
      if (
        snapshot.repositoryId !== catalog.repositoryId ||
        snapshot.generation !== catalog.generation ||
        snapshot.level !== catalog.level ||
        snapshot.runtimeSha !== catalog.runtimeSha
      )
        throw Error(t("changed"));
      const conflicts = result.conflicts?.length || 0;
      message = conflicts ? t("sync_conflicts", { count: conflicts }) : t("sync_done", { count: result.updated });
    }
    Object.assign(catalog, snapshot);
    Object.assign(state, { path: "", model: null, query: "", page: 0, text: "", saved: "", unsaved: false });
    updateVersions();
    await show("files");
    feedback.textContent = message;
  }
  function renderFiles() {
    space.replaceChildren();
    const remote = button(t("live_files"), () => githubFiles());
    const sync = () => {
      const b = button(t("sync_now"), () => refreshWorkspace(true), "primary");
      b.dataset.ciSync = "";
      b.disabled = dirty();
      return b;
    };
    const canSync = writable && has("layout.code");
    const refresh = button(t("refresh"), () => refreshWorkspace(), "light-primary", dirty());
    const summary = node("div");
    if (has("tasks.read") || has("*")) {
      runPage()
        .then(data => {
          if (!active() || !summary.isConnected || state.tab !== "files") return;
          const rows = data.items.filter(matches);
          if (rows.length)
            summary.append(
              node("div", t("recent_activity"), "ci-sub mt-2"),
              activity(rows, "", key => chooseScope(key))
            );
        })
        .catch(() => {
          /* Recent activity is optional while editing a local draft. */
        });
    }
    if (state.path && dirty()) space.append(button(t("keep_draft"), () => show("design"), "primary"));
    if (!catalog.files.length) {
      const empty = node("section", "", "ci-empty");
      empty.append(icon("graph", 32), node("strong", t("sync_empty")), node("p", t(canSync ? "sync_help" : "sync")));
      if (canSync) empty.append(sync());
      empty.append(remote);
      const bar = node("div", "", "ci-tools");
      bar.append(editorLink(), refresh);
      space.append(empty, bar, summary);
      return;
    }
    const search = searchBox("file_search", state.query);
    search.dataset.ciSearch = "";
    const list = node("div", "", "ci-files"),
      paging = node("div", "", "ci-bar ci-pager");
    const count = node("strong"),
      header = node("div", "", "ci-bar");
    const enrich = async () => {
      const fresh = await api(base + "/workflows?details=1");
      if (!active()) return;
      if (
        fresh.repositoryId !== catalog.repositoryId ||
        fresh.generation !== catalog.generation ||
        fresh.baseSha !== catalog.baseSha
      )
        throw Error(t("changed"));
      catalog.files = fresh.files;
      search.placeholder = t("wildcard");
      draw();
    };
    const tools = moreTools(
      "more_tools",
      button(t("index"), enrich),
      remote,
      editorLink(),
      refresh,
      ...(canSync ? [sync()] : [])
    );
    tools.className = "";
    header.append(count, tools);
    space.append(header, search, list, paging, summary);
    function draw() {
      const priority = [...primaryFiles.keys()];
      const items = catalog.files
        .map(f => {
          const name = pathKey(f.path),
            alias = primaryFiles.get(name),
            i = priority.indexOf(name);
          return { ...f, name, label: f.name || alias || name, alias, order: i < 0 ? 10 : i };
        })
        .filter(f =>
          [f.name, f.label, f.alias, ...(f.events || []), ...(f.runners || [])]
            .join(" ")
            .toLowerCase()
            .includes(state.query.trim().toLowerCase())
        )
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
      count.textContent = t("file_count", { count: items.length });
      list.replaceChildren();
      paging.replaceChildren();
      const max = Math.max(1, Math.ceil(items.length / 10));
      state.page = Math.min(max - 1, state.page);
      for (const f of items.slice(state.page * 10, state.page * 10 + 10)) {
        const box = node("article", "", "ci-panel"),
          b = button("", () => openFile(f.path));
        b.className = "ci-open";
        b.dataset.ciPath = f.path;
        const label = node("span");
        label.append(
          node("strong", f.label),
          node(
            "span",
            [f.name === f.label ? "" : f.name, t(f.modified ? "modified" : f.tracked ? "tracked" : "draft")]
              .filter(Boolean)
              .join(" · "),
            "ci-sub"
          )
        );
        if (f.events) label.append(node("span", [...f.events, ...f.runners].join(" · "), "ci-sub"));
        b.append(icon(f.name === "deploy.yml" ? "releases" : "graph"), label, icon("go"));
        const foot = node("div", "", "ci-foot"),
          quick = button(t("quick_edit"), () => openFile(f.path, true));
        quick.dataset.ciQuick = f.path;
        quick.className = "ci-inline";
        if (writable) foot.append(quick);
        if (has("tasks.read") || has("*")) {
          const track = button(t("run_file"), () => chooseScope("all_runs", f.path));
          track.className = "ci-inline";
          track.dataset.ciTrack = f.path;
          foot.append(track);
        }
        box.append(b);
        if (foot.childElementCount) box.append(foot);
        list.append(box);
      }
      if (!items.length)
        list.append(
          muted(t("empty")),
          button(t("reset_filter"), () => {
            state.query = search.value = "";
            draw();
          })
        );
      if (max > 1)
        paging.append(
          button(
            t("prev"),
            () => {
              state.page--;
              draw();
              search.scrollIntoView({ block: "nearest" });
            },
            "light",
            state.page === 0
          ),
          muted(state.page + 1 + " / " + max),
          button(
            t("next"),
            () => {
              state.page++;
              draw();
              search.scrollIntoView({ block: "nearest" });
            },
            "light",
            state.page + 1 >= max
          )
        );
    }
    search.oninput = () => {
      state.query = search.value;
      state.page = 0;
      draw();
    };
    draw();
  }

  function selectJob(job, mode = "form") {
    if (state.unsaved) {
      App.toast(t("apply_first"), true);
      return;
    }
    state.job = job.id;
    state.mode = mode;
    renderDesigner();
  }
  function graph() {
    const model = state.model;
    const start = row();
    for (const r of model.triggers) start.append(tag([r.event, ...r.branches].join(" · "), "info"));
    const query = searchBox("jump_job");
    query.dataset.ciJobSearch = "";
    const none = muted(t("empty"));
    none.hidden = true;
    const layers = [];
    query.oninput = () => {
      let found = false;
      for (const layer of layers) {
        const jobs = [...layer.querySelectorAll("[data-ci-job]")];
        for (const job of jobs) job.hidden = !job.textContent.toLowerCase().includes(query.value.toLowerCase().trim());
        layer.hidden = jobs.every(job => job.hidden);
        if (!layer.hidden) found = true;
      }
      none.hidden = found;
    };
    space.append(start, muted(t("graph_hint")), query, none);
    const ready = new Set(),
      pending = new Set(model.jobs);
    let level = 0;
    while (pending.size) {
      const layer = [...pending].filter(j => j.needs.every(id => ready.has(id)));
      if (!layer.length) break;
      const stage = node("div", "", "ci-layer");
      layers.push(stage);
      stage.append(node("div", t("stage", { count: ++level }), "ci-layer-label"));
      const group = node("div", "", "d-grid gap-2 mb-3");
      group.style.gridTemplateColumns = "repeat(auto-fit,minmax(min(100%, 230px),1fr))";
      for (const job of layer) {
        pending.delete(job);
        ready.add(job.id);
        const b = button("", () => selectJob(job), "light");
        b.className = "ci-job";
        b.dataset.ciJob = job.id;
        if (job.needs.length) b.append(muted(job.needs.join(" + ") + " →"));
        b.append(node("strong", val(job, "name") || job.id, "d-block mb-2 text-break"), tag(job.id));
        const info = [
          val(job, "runs-on"),
          val(job, "timeout-minutes") && t("minutes", { count: val(job, "timeout-minutes") }),
          t("steps", { count: job.steps.length })
        ].filter(Boolean);
        b.append(muted(info.join(" · ")));
        if (job.shared.length) b.append(tag(t("linked"), "warning"));
        if (job.fields.some(f => f.key === "if")) b.append(tag(t("conditional"), "info"));
        group.append(b);
      }
      stage.append(group);
      space.append(stage);
    }
    if (model.calls.length) {
      space.append(title(t("calls")));
      for (const name of model.calls)
        space.append(
          catalog.files.some(file => file.path === prefix + name)
            ? button(name, () => openFile(prefix + name))
            : muted(name)
        );
    }
    const callers = catalog.files.filter(f => f.calls?.includes(pathKey(state.path)));
    if (callers.length) {
      space.append(title(t("callers")));
      for (const file of callers) space.append(button(pathKey(file.path), () => openFile(file.path)));
    }
    if (writable && model.jobArea) space.append(button(t("add_job"), () => changeJob("add")));
  }
  async function changeJob(action) {
    const current = action === "add" ? null : pick();
    if (state.unsaved) throw Error(t("apply_first"));
    const id = action === "delete" ? null : await App.prompt(t("job_id"), action === "rename" ? current.id : "");
    if (action === "delete" ? !(await App.confirm(t("delete_job") + " · " + current.id)) : !id) return;
    const next = edits.job(state.text, state.model, current, action, id);
    await edit(next);
    if (state.model.jobs.some(j => j.id === id)) selectJob({ id });
  }
  function fieldEditor(item, f, shared = []) {
    const existing = item.fields.includes(f);
    const wrapper = node("details", "", "border-bottom py-2");
    const key = f.key;
    const fieldName = {
      "timeout-minutes": "timeout_label",
      "runs-on": "runner_label",
      needs: "needs_label",
      if: "condition_label"
    }[key];
    const caption = node(
      "summary",
      typeof fieldName === "string" ? t(fieldName) : key,
      "fw-semibold text-break cursor-pointer py-2"
    );
    caption.dataset.ciField = key;
    if (f.kind !== "yaml" && existing)
      caption.append(node("span", "  " + String(f.value).slice(0, 110), "text-muted fw-normal text-break"));
    wrapper.append(caption);
    if (f.alias || f.anchor) {
      wrapper.append(muted(t("linked") + " · " + (f.alias || f.anchor)));
      return wrapper;
    }
    if (f.children?.length) {
      for (const child of f.children) wrapper.append(fieldEditor({ fields: f.children }, child, shared));
      return wrapper;
    }
    const raw = existing && (f.kind === "yaml" || f.kind === "boolean" || key === "needs" || key === "timeout-minutes");
    const value = existing ? (raw ? state.text.slice(f.start, f.end) : String(f.value)) : "";
    const [group, el] = input(key, value, (raw && f.kind === "yaml") || key === "run" || key === "if");
    if (key === "timeout-minutes" && /^\d*$/.test(value)) el.inputMode = "numeric";
    el.readOnly = !writable;
    el.dataset.ciInput = key;
    el.oninput = () => {
      state.unsaved = el.value !== value.replace(/\r\n/g, "\n");
      for (const other of space.querySelectorAll("[data-ci-input]")) if (other !== el) other.disabled = state.unsaved;
      mark();
    };
    wrapper.append(group);
    if (key === "timeout-minutes" && writable && /^\d*$/.test(value)) {
      const preset = row();
      for (const n of [5, 10, 15, 20, 30, 45, 60]) {
        const option = button(
          String(n),
          () => {
            if (el.disabled) throw Error(t("apply_first"));
            el.value = String(n);
            el.dispatchEvent(new Event("input", { bubbles: true }));
          },
          "light"
        );
        option.dataset.ciMinutes = String(n);
        option.setAttribute("aria-label", t("minutes", { count: n }));
        preset.append(option);
      }
      wrapper.append(preset);
    }
    if (key === "cron") {
      const zone = val(item, "timezone") || "UTC";
      const preview = node("div");
      wrapper.append(
        muted(t("cron")),
        button(t("next_runs"), () => {
          const dates = edits.schedule(el.value, zone);
          const vietnam = new Intl.DateTimeFormat(vi ? "vi-VN" : "en-GB", {
            timeZone: "Asia/Ho_Chi_Minh",
            dateStyle: "medium",
            timeStyle: "short"
          });
          preview.replaceChildren(muted(zone + " → Asia/Ho_Chi_Minh"), ...dates.map(at => muted(vietnam.format(at))));
          if (!dates.length) preview.append(muted(t("unknown")));
        }),
        preview
      );
      el.addEventListener("input", () => preview.replaceChildren());
    }
    if (writable) {
      const apply = button(t("apply"), async () => {
        if (el.disabled) throw Error(t("apply_first"));
        if (shared.length && !(await App.confirm(t("impact", { jobs: shared.join(", ") })))) return;
        const next = edits.field(state.text, item, key, el.value);
        await edit(next);
      });
      apply.dataset.ciApply = key;
      wrapper.append(
        apply,
        button(
          t("reset"),
          () => {
            state.unsaved = false;
            renderDesigner();
          },
          "light"
        )
      );
    }
    return wrapper;
  }
  function form() {
    const j = pick();
    if (!j) return;
    const meta = node("details", "", "mb-4 border rounded p-3");
    meta.append(node("summary", t("workflow_fields"), "fw-bold cursor-pointer"));
    for (const f of state.model.fields.filter(f => f.key !== "jobs")) meta.append(fieldEditor(state.model, f));
    const selector = node("select", "", "form-select mb-3");
    selector.setAttribute("aria-label", t("choose_job"));
    for (const item of state.model.jobs) selector.add(new Option(item.id, item.id, false, item.id === j.id));
    selector.onchange = () => {
      selectJob({ id: selector.value });
      selector.value = pick().id;
    };
    selector.dataset.ciJobPicker = "";
    space.append(node("label", t("quick_jobs"), "fw-semibold mb-2"), selector);
    const overview = card(),
      ops = row();
    overview.append(title(j.id));
    for (const group of j.shared)
      overview.append(muted(t("impact", { jobs: group.jobs.join(", ") }) + " · " + group.prop + " &" + group.anchor));
    const fields = j.fields.filter(f => f.key !== "steps");
    for (const key of j.uses ? ["name", "if", "needs"] : ["name", "runs-on", "timeout-minutes", "if", "needs"])
      if (!fields.some(f => f.key === key) && j.area) fields.push({ key, kind: "string" });
    const frequent = ["timeout-minutes", "runs-on", "if", "needs"];
    const more = node("details");
    more.append(node("summary", t("job_options"), "fw-semibold"));
    for (const key of frequent) {
      const item = fields.find(f => f.key === key);
      if (!item) continue;
      const field = fieldEditor(j, item);
      if (state.quick && key === "timeout-minutes") field.open = true;
      overview.append(field);
    }
    for (const f of fields.filter(f => !frequent.includes(f.key))) more.append(fieldEditor(j, f));
    if (writable && j.area) {
      ops.append(
        button(t("rename"), () => changeJob("rename")),
        button(t("copy"), () => changeJob("copy")),
        button(t("delete_job"), () => changeJob("delete"), "light-danger")
      );
      more.append(ops);
    }
    overview.append(more);
    space.append(overview, meta);
    const shared = j.shared.find(s => s.prop === "steps")?.jobs || [];
    const transform = async fn => {
      if (state.unsaved) throw Error(t("apply_first"));
      if (shared.length && !(await App.confirm(t("impact", { jobs: shared.join(", ") })))) return;
      await edit(fn());
    };
    if (j.steps.length) space.append(title(t("steps", { count: j.steps.length })), muted(t("drag")));
    j.steps.forEach((step, i) => {
      const section = card(),
        head = row(),
        actions = row();
      head.append(
        tag(String(i + 1)),
        node("strong", val(step, "name") || val(step, "uses") || t("line", { line: step.line }), "text-break")
      );
      section.append(head);
      const move = to => transform(() => edits.reorder(state.text, j.steps, i, to));
      if (writable && step.start !== null) {
        section.draggable = true;
        section.ondragstart = e => {
          drag = i;
          e.dataTransfer.setData("text/plain", String(i));
        };
        section.ondragend = () => (drag = -1);
        section.ondragover = e => e.preventDefault();
        section.ondrop = e => {
          e.preventDefault();
          const from = drag;
          drag = -1;
          if (from >= 0) void run(() => transform(() => edits.reorder(state.text, j.steps, from, i)));
        };
        actions.append(
          button(t("up"), () => move(i - 1), "light", i === 0),
          button(t("down"), () => move(i + 1), "light", i === j.steps.length - 1)
        );
        for (const action of ["add", "copy", "delete"])
          actions.append(
            button(
              t(action),
              async () => {
                if (action !== "delete" || (await App.confirm(t("delete_step"))))
                  await transform(() => edits.step(state.text, j, i, action));
              },
              action === "delete" ? "light-danger" : "light",
              action === "delete" && j.steps.length === 1
            )
          );
        section.append(actions);
      }
      for (const script of step.scripts || []) {
        section.append(
          link(
            t("editor") + " · " + script,
            "/admin?tab=core&coreTab=codeEditor&ciScript=" + encodeURIComponent(script)
          )
        );
      }
      for (const f of step.fields) section.append(fieldEditor(step, f, shared));
      space.append(section);
    });
  }
  function yamlView() {
    const [group, el] = input(t("yaml"), state.text, true);
    el.rows = 18;
    el.readOnly = !writable;
    el.dataset.ciYaml = "";
    el.oninput = () => {
      state.unsaved = el.value !== state.text.replace(/\r\n/g, "\n");
      mark();
    };
    space.append(group);
    if (writable)
      space.append(
        button(
          t("validate"),
          async () => {
            const text = state.text.includes("\r\n") ? el.value.replace(/\n/g, "\r\n") : el.value;
            await edit(text, "raw");
            if (!state.model.issues.length) App.toast(t("valid"));
          },
          "primary"
        ),
        button(
          t("reset"),
          () => {
            state.unsaved = false;
            renderDesigner();
          },
          "light"
        )
      );
  }
  function simulate() {
    const picker = node("select", "", "form-select mb-3");
    picker.setAttribute("aria-label", t("event"));
    for (const name of new Set([
      "pull_request",
      "push",
      "workflow_dispatch",
      ...state.model.triggers.map(r => r.event)
    ]))
      picker.add(new Option(name, name));
    const [g, branch] = input(t("branch"), "main"),
      results = node("div");
    const refresh = () => {
      results.replaceChildren();
      if (
        branch.value === "main" &&
        ["push", "workflow_dispatch"].includes(picker.value) &&
        ["ci.yml", "deploy.yml", "quangpro-lab-ci.yml", "portable-build-ghcr.yml"].includes(formatPath(state.path))
      )
        results.append(muted(t("may_release")));
      for (const item of edits.simulate(state.model, picker.value, branch.value)) {
        const line = row();
        line.append(
          tag(
            t(item.status),
            item.status === "expected" ? "success" : item.status === "skip" ? "secondary" : "warning"
          ),
          muted(item.id + " · " + item.reason)
        );
        const steps = state.model.jobs.find(j => j.id === item.id)?.steps || [];
        if (!steps.length) results.append(line);
        else {
          const details = node("details"),
            summary = node("summary", "", "py-2 cursor-pointer");
          details.dataset.ciSimulation = item.id;
          summary.append(line);
          details.append(summary);
          for (const step of steps) {
            const condition = step.fields.find(f => f.key === "if");
            const status =
              item.status === "skip" || condition?.value === false ? "skip" : condition ? "unknown" : item.status;
            const stepRow = row();
            stepRow.append(
              tag(t(status)),
              muted(val(step, "name") || val(step, "uses") || t("line", { line: step.line })),
              muted(condition ? "if" : item.reason)
            );
            details.append(stepRow);
          }
          results.append(details);
        }
      }
    };
    picker.onchange = branch.oninput = refresh;
    space.append(muted(t("dry")), picker, g, results);
    refresh();
  }

  function preview() {
    const affected = edits.impact(state.saved, state.savedModel, state.text, state.model);
    const diff = affected.delta;
    space.append(title(t("review")), muted(t("scope")));
    if (diff.removed.length || diff.added.length) {
      if (!state.model.issues.length && !state.savedModel.issues.length) {
        const scope = node("div");
        scope.dataset.ciChanges = "";
        if (affected.jobs.length) scope.append(muted(t("changed_jobs", { jobs: affected.jobs.join(", ") })));
        if (affected.global.length) scope.append(muted(t("global_change")));
        if (affected.fields.length) scope.append(tag(affected.fields.join(" · "), "warning"));
        for (const jobs of affected.shared) scope.append(muted(t("impact", { jobs })));
        space.append(scope);
      }
      space.append(muted(t("line", { line: diff.line })));
      for (const [rows, sign, cls] of [
        [diff.removed, "−", "danger"],
        [diff.added, "+", "success"]
      ]) {
        if (!rows.length) continue;
        const box = node(
          "pre",
          rows.map(x => sign + " " + x).join("\n"),
          "p-3 rounded text-break bg-light-" + cls + " text-" + cls
        );
        box.style.whiteSpace = "pre-wrap";
        space.append(box);
      }
    } else space.append(muted(t("no_change")));
    const actions = row(),
      history = node("div");
    actions.append(
      button(t("history"), async () => {
        const data = await api(base + "/history?" + new URLSearchParams({ path: state.path }));
        history.replaceChildren();
        if (!data.length) history.append(muted(t("empty")));
        for (const entry of data)
          history.append(
            button(
              date(entry.at),
              async () => {
                if (!(await App.confirm(t("restore")))) return;
                const old = await api(base + "/version?" + new URLSearchParams({ path: state.path, id: entry.id }));
                await edit(old.content, "raw");
              },
              "light",
              !writable
            )
          );
      })
    );
    actions.append(editorLink());
    space.append(actions, history);
  }
  async function save() {
    if (state.unsaved) throw Error(t("apply_first"));
    if (!(await App.ensureRecentAuth()) || !active()) return;
    const { baseSha, repositoryId, generation } = catalog;
    try {
      const result = await api(base + "/workflows/save", {
        path: state.path,
        content: state.text,
        revision: state.revision,
        baseSha,
        repositoryId,
        generation
      });
      if (!active()) return;
      state.saved = state.text;
      state.savedModel = state.model;
      const row = catalog.files.find(f => f.path === state.path);
      if (row) {
        row.name = state.model.name;
        row.events = state.model.triggers.map(t => t.event);
        row.runners = [...new Set(state.model.jobs.flatMap(j => j.runners))];
        row.calls = state.model.calls;
        delete row.modified;
      }
      state.revision = result.revision;
      App.toast(t("saved"));
      renderDesigner();
    } catch (error) {
      if (error.status !== 409) throw error;
      const server = await api(base + "/file?" + new URLSearchParams({ path: state.path }));
      space.replaceChildren(title(t("conflict")), muted(t("compare")));
      for (const [key, value] of [
        ["original", state.saved],
        ["mine", state.text],
        ["theirs", server.content]
      ]) {
        const [g, el] = input(t(key), value, true);
        el.readOnly = true;
        space.append(g);
      }
      space.append(
        button(t("back"), renderDesigner),
        button(t("rebase"), async () => {
          if (!(await App.confirm(t("confirm_rebase")))) return;
          state.savedModel = await inspect(server.content);
          state.saved = server.content;
          state.revision = server.revision;
          state.mode = "yaml";
          renderDesigner();
        })
      );
    }
  }
  async function reviewBatch() {
    if (dirty()) throw Error(t("save_first"));
    const [changes, target] = await Promise.all([api(base + "/changes"), api(base + "/publication/target")]);
    if (target.repository !== catalog.repository || changes.baseSha !== catalog.baseSha) throw Error(t("changed"));
    if (!changes.files.length) throw Error(t("no_change"));
    const summary = card();
    summary.append(title(t("batch")), muted(target.repository + " · " + target.branch + " · " + changes.baseSha));
    for (const file of changes.files)
      summary.append(muted(file.path + " · " + App.t(`code_editor.change_${file.action}`)));
    summary.append(muted(t("pr_warning")));
    const go = editorLink();
    go.textContent = t("review_editor");
    summary.append(go, button(t("back"), renderDesigner));
    space.replaceChildren(summary);
  }
  function renderDesigner() {
    if (!active()) return;
    space.replaceChildren();
    mark();
    const modes = node("nav", "", "ci-tabs"),
      tools = row();
    const invalid = state.model.issues.length > 0;
    tabs(modes, invalid ? ["yaml", "review"] : ["graph", "form", "yaml", "simulate", "review"], state.mode, mode => {
      if (state.unsaved) throw Error(t("apply_first"));
      state.mode = mode;
      renderDesigner();
    });
    if (writable) {
      tools.append(
        button(t("undo"), () => edit(state.undo.at(-1), "undo"), "light", !state.undo.length),
        button(t("redo"), () => edit(state.redo.at(-1), "redo"), "light", !state.redo.length)
      );
      const saveButton = button(t("save"), save, "primary", invalid || state.saved === state.text);
      saveButton.dataset.ciSave = "";
      tools.append(saveButton);
    }
    const extra = [];
    if (canPush) extra.push(button(t("batch"), reviewBatch, "light-info", invalid || dirty()));
    if (!dirty()) extra.push(editorLink());
    if (has("tasks.read") || has("*")) extra.push(button(t("run_file"), () => chooseScope("all_runs", state.path)));
    const heading = node("div", "", "ci-bar");
    heading.append(title(formatPath(state.path)));
    if (extra.length) heading.append(moreTools("view_more", ...extra));
    tools.className = "ci-tools mb-3";
    modes.setAttribute("aria-label", t("design"));
    space.append(heading, tools, modes);
    for (const issue of state.model.issues)
      space.append(node("div", t("line", { line: issue.line }) + " · " + t(issue.code), "text-danger text-break py-2"));
    ({ graph, form, yaml: yamlView, simulate, review: preview })[state.mode]();
  }
  const matches = task =>
    task?.sourceNamespace === "github-actions" &&
    task.metadata?.repositoryId === catalog.repositoryId &&
    task.sourceId === [catalog.repositoryId, task.metadata.runId, task.metadata.runAttempt].join(":");
  const taskLink = id => link(t("task"), "/admin?tab=tasks&taskTab=github&task=" + encodeURIComponent(id));
  const dot = task =>
    tag(
      status(task.status),
      task.status === "success"
        ? "success"
        : task.status === "failed"
          ? "danger"
          : task.status === "running"
            ? "primary"
            : "info"
    );
  function elapsed(start, end, running = false) {
    const from = Date.parse(start);
    const to = end ? Date.parse(end) : running ? Date.now() : NaN;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "";
    const seconds = Math.floor((to - from) / 1000);
    const pad = n => String(n).padStart(2, "0");
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(":");
  }
  function describe(task, ci) {
    const c = node("section", "", "ci-panel ci-run"),
      m = task.metadata,
      top = node("div", "", "ci-bar");
    c.dataset.status = task.status;
    const filename = formatPath(m.workflow);
    top.append(node("strong", primaryFiles.get(filename) || filename || task.title), dot(task));
    c.append(
      top,
      muted("#" + m.runId + " · " + t("attempt", { count: m.runAttempt }) + " · " + (m.sha || "").slice(0, 10))
    );
    if (filename === "ci-selected.yml") c.append(muted(task.title));
    const mode = ci?.progress?.mode || task.progressMode;
    const pct = mode === "indeterminate" ? null : ci?.progress ? ci.progress.percent : task.progress;
    const total = ci?.progress ? ci.progress.total : task.progressTotal;
    const done = ci?.progress ? ci.progress.completed : task.progressCompleted;
    if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
      const bar = node("div", "", "ci-bar");
      bar.append(
        node(
          "span",
          total && Number.isFinite(done)
            ? t((ci?.unit || task.progressUnit) === "jobs" ? "job_done" : "step_done", { done, total })
            : t("progress"),
          "ci-sub"
        ),
        node("strong", pct + "%")
      );
      const progress = node("progress", "", "ci-progress");
      progress.max = 100;
      progress.value = pct;
      progress.setAttribute("aria-label", t("progress"));
      c.append(bar, progress);
    }
    const start = ci?.startedAt || task.startedAt;
    const duration = elapsed(start, task.finishedAt, isActive(task));
    const eta = ci?.estimatedAt || m.ciEstimatedAt;
    const times = node("div", "", "ci-time");
    if (start || task.queuedAt)
      times.append(node("span", start ? t("start_time") + " " + date(start) : date(task.queuedAt)));
    if (duration) {
      const timer = node("span", t("duration") + " " + duration);
      if (isActive(task) && !task.finishedAt) timer.dataset.ciSince = start;
      times.append(timer);
    }
    if (eta && !task.isTerminal) times.append(node("span", t("eta") + " " + date(eta)));
    if (times.childElementCount) c.append(times);
    const current = ci?.currentStep || m.ciCurrentStep;
    if (current && !task.isTerminal) c.append(node("div", t("active_step") + " · " + current, "ci-summary"));
    return c;
  }
  const logFailed = job => hasError(job) || job.errors?.length || job.steps?.some(hasError);
  function stepLog(jobs) {
    const log = node("section");
    if (!jobs.length) {
      log.append(muted(t("waiting_steps")));
      return log;
    }
    const header = node("div", "", "ci-bar"),
      search = searchBox("steps_search", monitor.logQuery),
      body = node("div");
    search.dataset.ciLogSearch = "";
    const toggle = button("", () => {
      monitor.errorsOnly = !monitor.errorsOnly;
      draw();
    });
    toggle.dataset.ciErrors = "";
    header.append(
      title(t("step_timeline")),
      tag(t(jobs.length === 1 ? "single_job" : "job_count", { count: jobs.length })),
      toggle
    );
    log.append(header, search, body);
    const first = jobs.find(logFailed);
    if (first) {
      const error = first.steps?.find(hasError);
      const alert = node("div", "", "ci-alert");
      alert.append(
        node("strong", t(error ? "failed_step" : "job_error") + " · " + first.name),
        node("div", error ? error.number + " · " + error.name : "")
      );
      const jump = button(
        t("jump_first"),
        () => {
          monitor.errorsOnly = true;
          monitor.logQuery = search.value = "";
          draw();
          const target = body.querySelector("details");
          if (target) {
            target.open = true;
            target.scrollIntoView({ block: "start" });
          }
        },
        "light-danger"
      );
      jump.dataset.ciFirstError = "";
      alert.append(jump);
      log.prepend(alert);
    }
    const draw = () => {
      toggle.textContent = t(monitor.errorsOnly ? "all_steps" : "errors_only");
      toggle.setAttribute("aria-pressed", String(monitor.errorsOnly));
      const q = monitor.logQuery.trim().toLowerCase();
      const includes = v =>
        String(v || "")
          .toLowerCase()
          .includes(q);
      body.replaceChildren();
      jobs.forEach((job, i) => {
        const failed = logFailed(job);
        if (monitor.errorsOnly && !failed) return;
        const all = job.steps || [],
          errors = job.errors || [],
          whole = !q || includes(job.name);
        const errorMatch = errors.some(includes);
        const steps = all.filter(
          step =>
            (!monitor.errorsOnly || hasError(step)) &&
            (whole || errorMatch || includes(step.name) || includes(status(step.status)))
        );
        if (!whole && !steps.length && !errorMatch) return;
        const box = node("details", "", "ci-panel ci-log"),
          summary = node("summary");
        const done = all.filter(step => ["success", "failed", "skipped"].includes(step.status)).length;
        const duration = elapsed(job.startedAt, job.finishedAt, job.status === "running");
        summary.append(
          dot(job),
          document.createTextNode(job.name),
          node(
            "span",
            [all.length ? t("step_done", { done, total: all.length }) : "", duration].filter(Boolean).join(" · "),
            "ci-sub"
          )
        );
        box.append(summary);
        const key = i + ":" + job.name;
        box.open = Boolean(
          q ||
          monitor.errorsOnly ||
          (monitor.expanded.get(key) ?? (failed || job.status === "running" || jobs.length === 1))
        );
        box.ontoggle = () => {
          if (box.isConnected && !monitor.logQuery && !monitor.errorsOnly) monitor.expanded.set(key, box.open);
        };
        for (const step of steps) {
          const stage = node("div", "", "ci-step");
          stage.dataset.status = step.status;
          const h = node("div", "", "ci-bar");
          h.append(node("strong", step.number + " · " + step.name), dot(step));
          stage.append(h);
          const span = elapsed(step.startedAt, step.finishedAt, step.status === "running");
          if (step.startedAt)
            stage.append(node("div", [date(step.startedAt), span].filter(Boolean).join(" · "), "ci-sub"));
          box.append(stage);
        }
        if (errors.length) {
          box.append(node("div", t("job_error"), "fw-bold text-danger my-2"));
          for (const msg of errors) box.append(node("pre", msg));
        }
        body.append(box);
      });
      if (!body.childElementCount) body.append(muted(t("empty")));
    };
    search.oninput = () => {
      monitor.logQuery = search.value;
      draw();
    };
    draw();
    return log;
  }

  const submitted = new Set();
  async function act(task, verb) {
    const id = task.id;
    if (!canRun || submitted.has(id)) return;
    if (
      !(await App.confirm(
        t(verb) + " · " + catalog.repository + " · #" + task.metadata.runId + " · " + task.metadata.sha
      )) ||
      !(await App.ensureRecentAuth()) ||
      !active()
    )
      return;
    submitted.add(id);
    try {
      await api(tasks + "/" + id + "/actions/" + verb, {});
      App.toast(t("requested"));
      await runs();
    } catch (error) {
      if (error.status >= 400 && error.status < 500) submitted.delete(id);
      throw error;
    }
  }
  let connected = false,
    pendingEvent = false;
  function updateLiveLabel() {
    const badge = space.querySelector("[data-ci-live]");
    if (!badge) return;
    const watching = connected && (state.task || !monitor.paged);
    badge.textContent = t(watching ? "live" : "manual");
    badge.dataset.ciLive = watching ? "online" : "manual";
  }
  const syncStamp = (at = new Date()) => {
    const time = new Intl.DateTimeFormat(vi ? "vi-VN" : "en-GB", { timeStyle: "medium", hour12: false }).format(at);
    const line = node("div", "", "ci-bar ci-sub my-2");
    const badge = node("span", "", "ci-live");
    badge.dataset.ciLive = "";
    line.append(badge, node("span", t("updated", { time })));
    return line;
  };
  const paused = () =>
    document.hidden ||
    (space.contains(document.activeElement) && document.activeElement.matches("input,textarea,select")) ||
    !window.getSelection()?.isCollapsed;
  function canRender(version, background) {
    if (!active() || version !== epoch) return false;
    if (background && paused()) {
      pendingEvent = true;
      return false;
    }
    return true;
  }
  async function runs(cursor = "", append = false, background = false) {
    pendingEvent = false;
    const version = ++epoch,
      target = state.task;
    if (target) {
      const { task, ciProgress } = await api(tasks + "/" + target + "?nativeProgress=true");
      if (!canRender(version, background)) return;
      if (!matches(task) || task.id !== target) throw Error(t("changed"));
      const index = monitor.rows.findIndex(item => item.id === task.id);
      if (index !== -1) monitor.rows[index] = task;
      const detail = describe(task, ciProgress),
        operations = row();

      if (canRun && task.capabilities?.manage) {
        if (task.capabilities.retry) {
          if (task.status === "failed")
            operations.append(
              button(t("failed_jobs"), () => act(task, "failed_jobs"), "primary", submitted.has(target))
            );
          operations.append(button(t("retry"), () => act(task, "retry"), "light", submitted.has(target)));
        }
        if (task.capabilities.cancel)
          operations.append(button(t("cancel"), () => act(task, "cancel"), "light-danger", submitted.has(target)));
      }
      const path = task.metadata.workflow;
      if (catalog.files.some(f => f.path === path)) operations.append(button(t("current_file"), () => openFile(path)));
      detail.append(syncStamp());
      if (!ciProgress?.jobs?.length || ciProgress.truncated) detail.append(muted(t("partial")));
      const runLink = link(
        t("on_github"),
        "https://github.com/" +
          catalog.repository +
          "/actions/runs/" +
          task.metadata.runId +
          "/attempts/" +
          task.metadata.runAttempt
      );
      const links = node("div", "", "ci-tools");
      links.append(
        button(t("back"), () => {
          state.task = "";
          if (monitor.paged) {
            renderRunList();
            space.querySelector('[data-ci-detail="' + target + '"]')?.scrollIntoView({ block: "center" });
            return;
          }
          return runs();
        }),
        button(t("refresh"), () => runs())
      );
      links.firstElementChild.dataset.ciBack = "";
      const shortcuts = node("div", "", "ci-tools");
      shortcuts.append(taskLink(target), runLink);
      detail.append(shortcuts);
      const more = moreTools("view_more", operations);
      more.append(muted(t("run_hint")));
      if (background && space.querySelector("[data-ci-actions]")?.open) more.open = true;
      more.dataset.ciActions = "";
      space.replaceChildren(
        links,
        detail,
        ...(operations.childElementCount ? [more] : []),
        stepLog(ciProgress?.jobs || [])
      );
      updateLiveLabel();
      feedback.textContent = "";
      return;
    }
    const data = await runPage(cursor);
    if (!canRender(version, background)) return;
    monitor.paged = append;
    const page = data.items.filter(matches);
    const previous = monitor.rows;
    const unique = new Map();
    for (const item of append ? [...previous, ...page] : page) unique.set(item.id, item);
    monitor.rows = [...unique.values()];
    monitor.next = data.nextCursor || "";
    monitor.asOf = new Date();
    renderRunList();
  }
  function renderRunList() {
    const tools = row();
    tools.append(
      button(t("refresh"), () => runs()),
      link(t("task"), "/admin?tab=tasks&taskTab=github")
    );
    if (canRun) tools.append(button(t("full_ci"), () => fullCi.scrollIntoView({ block: "start" })));
    const search = searchBox("search_runs", monitor.query),
      filters = node("div"),
      list = node("div");
    search.dataset.ciRunSearch = "";
    const draw = () => {
      const q = monitor.query.trim().toLowerCase();
      let rows = monitor.rows.filter(task => {
        const m = task.metadata;
        if (monitor.file && m.workflow !== monitor.file) return false;
        return [m.runId, m.workflow, primaryFiles.get(formatPath(m.workflow)), m.sha, task.title, m.ciCurrentStep].some(
          s =>
            String(s || "")
              .toLowerCase()
              .includes(q)
        );
      });
      filters.replaceChildren(
        activity(rows, monitor.scope, key => {
          monitor.scope = key;
          draw();
        })
      );
      rows = subset(rows, monitor.scope);
      list.replaceChildren();
      if (monitor.file || q || monitor.scope !== "all_runs") {
        const clear = button(t("reset_filter"), () => {
          monitor.file = "";
          monitor.query = search.value = "";
          monitor.scope = "all_runs";
          draw();
        });
        clear.className = "ci-inline";
        const bar = node("div", "", "ci-bar");
        bar.append(node("span", formatPath(monitor.file), "ci-sub"), clear);
        list.append(bar);
      }
      if (!rows.length) list.append(muted(t("empty")));
      for (const task of rows) {
        const c = describe(task),
          actions = node("div", "", "ci-tools");
        const details = button(
          t("details"),
          () => {
            state.task = task.id;
            monitor.expanded.clear();
            monitor.logQuery = "";
            monitor.errorsOnly = false;
            return runs().then(() => {
              if (active()) space.scrollIntoView({ block: "start" });
            });
          },
          "primary"
        );
        details.dataset.ciDetail = task.id;
        actions.append(details, taskLink(task.id));
        c.append(actions);
        list.append(c);
      }
      if (monitor.next) {
        const more = button(t("more_runs"), () => runs(monitor.next, true));
        more.dataset.nextPage = "";
        list.append(more);
      }
    };
    search.oninput = () => {
      monitor.query = search.value;
      draw();
    };
    const stamp = syncStamp(monitor.asOf);
    draw();
    space.replaceChildren(tools, muted(t("filter_hint", { count: monitor.rows.length })), filters, search, stamp, list);
    updateLiveLabel();
    feedback.textContent = "";
  }

  const selection = { files: new Set(), caseItem: null, query: "test/unit/", priority: "", page: 1, requestId: "" };
  async function tests() {
    const testPath = "ci-selected.yml";
    const [group, query] = input(t("test_filter"), selection.query);
    query.type = "search";
    query.maxLength = 100;
    query.dataset.ciQuery = "";
    const priority = node("select", "", "form-select w-auto");
    priority.setAttribute("aria-label", t("test_priority"));
    for (const p of ["", "P0", "P1", "P2"])
      priority.add(new Option(p || t("test_priority"), p, false, p === selection.priority));
    const controls = row(),
      list = node("div"),
      picked = card(),
      pager = row(),
      notice = node("div");
    const github = link(t("actions"), "https://github.com/" + catalog.repository + "/actions/workflows/" + testPath);
    const reset = () => {
      selection.files.clear();
      selection.caseItem = null;
    };
    const refresh = () => tests();
    const search = () => {
      selection.query = query.value.trim();
      selection.priority = priority.value;
      selection.page = 1;
      return refresh();
    };
    controls.append(priority, button(t("test_search"), search, "primary"), github);
    query.onkeydown = e => {
      if (e.key === "Enter") {
        e.preventDefault();
        void run(search);
      }
    };
    const filters = new URLSearchParams({
      query: selection.query,
      priority: selection.priority,
      page: selection.page,
      limit: 12
    });
    const data = await api("/api/admin/system/updates/ci/registry?" + filters);
    if (!active()) return;
    const pages = Math.max(1, Math.ceil(data.matched / data.pageSize));
    const shift = delta => {
      selection.page += delta;
      return refresh();
    };
    pager.append(
      button(t("prev"), () => shift(-1), "light", selection.page <= 1),
      muted(selection.page + " / " + pages + " · " + data.matched + " / " + data.total),
      button(t("next"), () => shift(1), "light", selection.page >= pages)
    );
    const renderPicked = () => {
      const files = [...selection.files];
      const top = row();
      top.append(
        title(t("test_picked", { count: files.length })),
        tag("main · " + (catalog.runtimeSha || "—").slice(0, 12))
      );
      picked.replaceChildren(top);
      for (const file of files) {
        const entry = row();
        entry.append(
          muted(file),
          button(
            t("test_remove"),
            () => {
              selection.files.delete(file);
              selection.caseItem = null;
              draw();
            },
            "light"
          )
        );
        picked.append(entry);
      }
      if (selection.caseItem) picked.append(muted(selection.caseItem.name));
      if (!canRun || !catalog.runtimeSha) picked.append(muted(t("test_readonly")));
      if (files.length && canRun && catalog.runtimeSha) {
        const start = button(
          t("test_start"),
          async () => {
            const { repository, repositoryId, generation, runtimeSha: sha } = catalog;
            const label = selection.caseItem?.name || t("test_whole");
            if (
              !(await App.confirm([t("test_confirm"), repository + " · main · " + sha, ...files, label].join("\n"))) ||
              !active()
            )
              return;
            if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: ctrl.signal })) || !active())
              return;
            start.disabled = true;
            try {
              const result = await api(base + "/workflows/selected", {
                repositoryId,
                generation,
                sha,
                files,
                caseId: selection.caseItem?.id || ""
              });
              if (!result.accepted || !/^[0-9a-f]{24}$/.test(result.requestId)) throw Error(t("test_unconfirmed"));
              selection.requestId = result.requestId;
              reset();
              draw();
              notice.scrollIntoView({ block: "nearest" });
            } catch (error) {
              if (error.status >= 400 && error.status < 500) start.disabled = false;
              else notice.replaceChildren(muted(t("test_unconfirmed")));
              throw error;
            }
          },
          "primary"
        );
        start.dataset.ciStart = "";
        picked.append(start);
      }
    };
    const draw = () => {
      if (selection.requestId)
        notice.replaceChildren(
          muted(t("test_requested", { id: selection.requestId })),
          button(t("runs"), () => chooseScope("all_runs", "", selection.requestId))
        );
      renderPicked();
      list.replaceChildren();
      for (const entry of data.entries) {
        const { file, selectable, priority, suites } = entry;
        const section = card(),
          top = row(),
          actions = row(),
          casesHost = node("div");
        top.append(tag(priority, priority === "P0" ? "warning" : "info"), node("strong", file, "text-break"));
        section.append(top);
        if (suites.length) section.append(muted(suites.join(" · ")));
        if (selectable) {
          const full = selection.files.has(file) && !selection.caseItem;
          const toggle = button(
            t(full ? "test_remove" : "test_whole"),
            () => {
              if (full) selection.files.delete(file);
              else {
                if (selection.caseItem) reset();
                selection.files.add(file);
              }
              draw();
            },
            full ? "primary" : "light-primary",
            !full && selection.files.size >= 8
          );
          toggle.dataset.ciSelect = file;
          toggle.setAttribute("aria-pressed", String(full));
          const pickCase = button(t("test_cases"), async () => {
            if (casesHost.childElementCount) {
              casesHost.replaceChildren();
              return;
            }
            const details = await api(base + "/workflows/cases?" + new URLSearchParams({ file }));
            if (!details.synced || !details.cases.length) {
              casesHost.append(muted(t(details.synced ? "test_dynamic" : "test_sync")));
              return;
            }
            for (const item of details.cases) {
              const b = button(
                item.line + " · " + item.name,
                () => {
                  reset();
                  selection.files.add(file);
                  selection.caseItem = item;
                  draw();
                  picked.scrollIntoView({ block: "nearest" });
                },
                "light"
              );
              b.dataset.ciCase = item.id;
              b.classList.add("w-100", "text-break", "text-start", "mt-2");
              casesHost.append(b);
            }
          });
          pickCase.dataset.ciCases = file;
          actions.append(toggle, pickCase);
        } else section.append(muted(t("test_group_only")));
        if (/^(scripts|test)\/[\w./-]+\.(?:[cm]?js|sh|php|py)$/.test(file) && !file.includes(".."))
          actions.append(link(t("editor"), "/admin?tab=core&coreTab=codeEditor&ciScript=" + encodeURIComponent(file)));
        section.append(actions, casesHost);
        list.append(section);
      }
      if (!data.entries.length) list.append(muted(t("empty")));
    };
    space.replaceChildren(title(t("tests")), muted(t("test_scope")), notice, picked, group, controls, pager, list);
    draw();
  }

  async function overview() {
    const [group, budget] = input(t("budget"), "0");
    budget.type = "number";
    budget.min = "0";
    budget.max = "999999";
    const results = node("div");
    const load = async () => {
      const data = await api("/api/admin/system/updates/ci/cost?budget=" + encodeURIComponent(budget.value || "0"));
      if (data.repository !== catalog.repository) throw Error(t("changed"));
      results.replaceChildren(muted(t("samples", { count: data.sampleRuns }) + " · " + date(data.checkedAt)));
      const meters = row();
      for (const key of ["hostedMinutes", "selfHostedMinutes", "unknownMinutes"])
        meters.append(tag(t(key) + " · " + Number(data[key]).toFixed(1)));
      results.append(meters);
      if (data.budgetMinutes && data.budgetSampleRatio >= 0.8) results.append(muted(t("near")));
      for (const w of data.workflows) {
        const c = card();
        c.append(title(formatPath(w.workflow)), muted(t("summary", { runs: w.runs, failed: w.failed })));
        const mins = (w.hostedSeconds + w.selfHostedSeconds + w.unknownSeconds) / 60;
        c.append(
          muted(
            w.runs >= 2 && !data.unmeasured ? t("average", { count: (mins / w.runs).toFixed(1) }) : t("insufficient")
          )
        );
        results.append(c);
      }
    };
    space.append(title(t("costs")), muted(t("estimated")), group, button(t("estimate"), load), results);
    await load();
  }
  async function releases() {
    const data = await api("/api/admin/system/updates");
    const production = data.production;
    if (production?.repositoryId && production.repositoryId !== catalog.repositoryId) throw Error(t("changed"));
    space.append(
      title(t("production")),
      muted(t("verified")),
      muted(t("base_summary", { sha: catalog.runtimeSha || "—", remote: data.remoteSha || "—" }))
    );
    for (const item of production?.runs?.slice(0, 6) || []) {
      const c = card(),
        observed = item.host?.runtime?.deployedSha;
      c.append(
        title("#" + item.runId + " · " + (item.sha || "").slice(0, 12)),
        muted(date(item.startedAt || item.createdAt))
      );
      if (item.outcome === "deployed" && observed && observed === item.sha)
        c.append(tag(t("verified_host"), "success"));
      else
        c.append(
          tag(item.outcome === "deployed" ? t("pending_host") : item.outcome || item.status || t("unknown"), "info")
        );
      space.append(c);
    }
    space.append(link(canRun ? t("deploy") : t("history"), "/admin?tab=updates"), muted(t("manual")));
    if (canRun) space.append(button(t("full_ci"), () => fullCi.scrollIntoView({ block: "start" })));
    const history = await api(base + "/publication/history");
    for (const item of history.slice(0, 6)) {
      const c = card();
      c.append(muted([item.mode, item.status, item.baseSha?.slice(0, 12)].filter(Boolean).join(" · ")));
      if (item.repository === catalog.repository && Number.isSafeInteger(item.prNumber))
        c.append(link("PR #" + item.prNumber, "https://github.com/" + catalog.repository + "/pull/" + item.prNumber));
      space.append(c);
    }
  }
  let refreshing = false;
  function schedule() {
    if (!active() || state.tab !== "runs" || refreshTimer) return;
    refreshTimer = setTimeout(async () => {
      refreshTimer = null;
      if (!active() || state.tab !== "runs" || (monitor.paged && !state.task)) return;
      if (paused()) {
        pendingEvent = true;
        return;
      }
      if (state.busy || refreshing) {
        queuedRefresh = true;
        return;
      }
      refreshing = true;
      const token = epoch + 1;
      try {
        await runs("", false, true);
      } catch (error) {
        if (active() && epoch === token && error.name !== "AbortError") feedback.textContent = t("refresh_failed");
      } finally {
        refreshing = false;
        if (queuedRefresh) {
          queuedRefresh = false;
          schedule();
        }
      }
    }, 1000);
  }
  // Only the elapsed clock ticks locally. Network updates come from Task Center events or explicit refresh.
  const clock = setInterval(() => {
    if (document.hidden || !active() || state.tab !== "runs") return;
    for (const timer of space.querySelectorAll("[data-ci-since]")) {
      timer.textContent = t("duration") + " " + elapsed(timer.dataset.ciSince, null, true);
    }
  }, 1000);
  const resume = () => {
    if (pendingEvent) schedule();
  };
  space.addEventListener("focusout", resume, { signal: ctrl.signal });
  document.addEventListener("selectionchange", resume, { signal: ctrl.signal });
  document.addEventListener("visibilitychange", schedule, { signal: ctrl.signal });
  async function show(tab) {
    if (state.unsaved) throw Error(t("apply_first"));
    ++epoch;
    state.tab = tab;
    if (tab !== "runs") state.task = "";
    tabs(nav, ["files", ...(state.path ? ["design"] : []), "tests", "runs", "overview", "releases"], tab, show);
    space.replaceChildren();
    feedback.textContent = "";
    if (tab === "files") renderFiles();
    if (tab === "design") renderDesigner();
    if (tab === "tests") await tests();
    if (tab === "runs") await runs();
    if (tab === "overview") await overview();
    if (tab === "releases") await releases();
  }
  const unload = e => {
    if (dirty()) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  const guard = App.addNavigationGuard?.(() => !active() || !dirty() || App.confirm(t("discard")));
  window.addEventListener("beforeunload", unload);
  const path = params.get("ciFile"),
    task = params.get("ciTask");
  live = window.TaskCenterLive?.acquire({
    onChanged: change => {
      if (!state.task || !change?.taskId || change.taskId === state.task) schedule();
    },
    onSnapshot: schedule,
    onState: s => {
      connected = s === "online";
      updateLiveLabel();
      if (connected) schedule();
    }
  });
  await run(async () => {
    if (/^[a-f0-9]{24}$/.test(task || "")) {
      state.task = task;
      await show("runs");
    } else if (params.get("ciTests") === "1") await show("tests");
    else if (path && catalog.files.some(item => item.path === path)) await openFile(path);
    else if (params.get("ciRuns") === "1") await show("runs");
    else await show("files");
  });
  return () => {
    ++epoch;
    ctrl.abort();
    clearTimeout(refreshTimer);
    clearInterval(clock);
    host.classList.remove("qci");
    if (typeof guard === "function") guard();
    live?.();
    window.removeEventListener("beforeunload", unload);
  };
};
