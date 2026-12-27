"use strict";
window.renderPackages = (host, active, tableShell, summary) => {
  const t = (key, vars) => App.t(`packages.${key}`, vars);
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  const row = () => el("div", "", "d-flex align-items-center flex-wrap gap-3");
  const page = el("section", "", "d-flex flex-column gap-5 min-w-0");
  const nav = row(),
    status = el("span", "", "fs-7 text-gray-600"),
    body = el("div", "", "d-flex flex-column gap-5 min-w-0");
  page.append(nav, status, body);
  host.append(page);
  const controller = new AbortController();
  const alive = () => active() && !controller.signal.aborted;
  const date = ms => (ms ? App.formatDateTime(new Date(ms).toISOString()) : "—");
  const selected = new Map();
  let scope = "core",
    state,
    tab = "list",
    filter = new URLSearchParams(location.search).get("packageFilter") === "risks" ? "risks" : "direct",
    pager,
    busy = false,
    pending = false;
  async function api(path = "", values = {}) {
    if (path && !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: controller.signal })))
      throw new DOMException("Cancelled", "AbortError");
    const options = { signal: controller.signal };
    if (path) Object.assign(options, { method: "POST", body: { ...values, scope } });
    const response = await App.request("/api/admin/core/packages" + (path ? "/" + path : "?scope=" + scope), options);
    if (!alive()) throw new Error("disposed");
    return response.data;
  }
  function report(err) {
    if (alive() && err.name !== "AbortError") App.toast(err.message, true);
  }
  async function run(fn) {
    if (busy || !alive()) return;
    busy = true;
    page.setAttribute("aria-busy", "true");
    page.inert = true;
    status.textContent = t("working");
    try {
      await fn();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
      page.inert = false;
      page.removeAttribute("aria-busy");
      if (alive()) {
        stamp();
        if (pending) {
          pending = false;
          changed();
        }
      }
    }
  }
  function stamp() {
    status.textContent = state
      ? [
          state.version,
          state.node,
          state.release.releaseSha?.slice(0, 9),
          state.scan ? date(state.scan.at) : t("notScanned"),
          state.scan && !state.scan.audited ? t("auditFailed") : "",
          state.scan?.missing.length ? t("missing") + " " + state.scan.missing.join(", ") : "",
          state.error
            ? t("paused") + " · " + (state.error.startsWith("packages.") ? t(state.error.slice(9)) : state.error)
            : ""
        ]
          .filter(Boolean)
          .join(" · ")
      : t("retry");
  }
  function button(key, fn, style = "light-primary") {
    const b = el("button", t(key), "btn btn-sm btn-" + style + " text-wrap");
    b.type = "button";
    b.dataset.packageAction = key;
    b.onclick = () => run(fn);
    return b;
  }
  function link(label, href, external = false) {
    const a = el("a", label, "fw-semibold text-break");
    a.href = href;
    if (external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    return a;
  }
  function select(options, value) {
    const n = el("select", "", "form-select form-select-sm w-auto mw-100");
    for (const [id, label] of options) n.append(new Option(label, id, false, value === id));
    return n;
  }
  function input(v, type = "text") {
    const n = el("input", "", "form-control form-control-sm");
    n.type = type;
    n.value = v;
    return n;
  }
  function card(label) {
    const c = el("article", "", "card card-flush border border-gray-200 min-w-0");
    const box = el("div", "", "card-body p-4 p-lg-6 d-flex flex-column gap-4 min-w-0");
    box.append(el("h3", label, "fs-4 fw-bold text-break mb-0"));
    c.append(box);
    body.append(c);
    return box;
  }
  function text(parent, value) {
    parent.append(el("div", value, "text-gray-700 text-break fs-7"));
  }
  function pre(parent, value) {
    parent.append(el("pre", value, "bg-light rounded p-4 mb-0 overflow-auto mw-100 mh-350px"));
  }
  function reset() {
    pager?.destroy();
    pager = null;
    App.ui.unmount(body);
    body.replaceChildren();
  }
  async function load() {
    state = await api();
    if (["detail", "preview"].includes(tab)) tab = "list";
    return paint();
  }
  function navigation() {
    nav.replaceChildren();
    for (const key of ["core", "soketi"])
      nav.append(
        button(
          key,
          async () => {
            scope = key;
            filter = "direct";
            selected.clear();
            tab = "list";
            state = null;
            reset();
            navigation();
            await load();
          },
          scope === key ? "primary" : "light"
        )
      );
    nav.append(button("refresh", load));
    if (!state) return;
    if (state.canEdit)
      nav.append(
        button("scan", async () => {
          await api("scan");
          await load();
          App.toast(t("scanned"));
        })
      );
    const tabs = ["list", "history", ...(state.canEdit ? ["policy", "sources"] : [])];
    for (const key of tabs)
      nav.append(
        button(
          key,
          () => {
            tab = key;
            return paint();
          },
          key === tab ? "light-primary" : "light"
        )
      );
  }
  function paint() {
    reset();
    navigation();
    if (tab === "policy") return settings();
    if (tab === "history") return history();
    if (tab === "sources") return sources();
    list();
  }
  function list() {
    const direct = state.rows.filter(x => x.section !== "indirect");
    const updates = direct.filter(x => ["patch", "minor", "major"].includes(x.kind));
    const issues = new Set(state.rows.filter(x => x.advisory).map(x => x.name));
    body.append(
      summary([
        [t("direct"), direct.length],
        [t("updates"), state.scan ? updates.length : "—", "primary"],
        [t("risks"), state.scan?.audited ? issues.size : "—", "danger"],
        [t("deprecated"), state.rows.filter(x => x.deprecated).length, "warning"]
      ])
    );
    const box = card(t("list") + " · " + t(scope));
    if (state.active)
      box.append(
        button("running", () => {
          tab = "history";
          paint();
        })
      );
    if (updates.length) {
      const bar = el("div", "", "progress h-8px"),
        legend = row();
      for (const [key, color] of [
        ["patch", "success"],
        ["minor", "warning"],
        ["major", "danger"]
      ]) {
        const count = updates.filter(p => p.kind === key).length;
        const part = el("div", "", "progress-bar bg-" + color);
        part.style.width = (100 * count) / updates.length + "%";
        bar.append(part);
        legend.append(el("span", t(key) + " · " + count, "badge badge-light-" + color));
      }
      box.append(bar, legend);
    }
    const tools = row(),
      fields = ["direct", "indirect", "updates", "risks", "deprecated", "incompatible", "locked", "all"];
    const field = select(
      fields.map(k => [k, t(k)]),
      filter
    );
    field.setAttribute("aria-label", t("filter"));
    field.onchange = () => {
      filter = field.value;
      paint();
    };
    tools.append(field);
    const preview = button("preview", () => plan([...selected.values()]), "primary");
    const count = () => {
      preview.textContent = t("preview") + " (" + selected.size + ")";
      preview.disabled = !selected.size;
    };
    count();
    if (state.canEdit)
      tools.append(
        button("add", () => add()),
        preview,
        button(
          "clear",
          () => {
            selected.clear();
            paint();
          },
          "light"
        )
      );
    const items = state.rows.filter(
      p =>
        ({
          direct: p.section !== "indirect",
          indirect: p.section === "indirect",
          updates: updates.includes(p),
          risks: p.advisory,
          deprecated: p.deprecated,
          incompatible: p.incompatible,
          locked: state.policy.locked.includes(p.name),
          all: true
        })[filter]
    );
    const shell = tableShell(["name", "lockedVersion", "latest", "risk", "actions"].map(k => t(k)));
    box.append(tools, shell.wrap);
    pager = App.ui.snapshotTable({
      tableId: "admin.packages",
      items,
      target: shell.body,
      isActive: () => alive() && shell.body.isConnected,
      searchText: p => [p.name, p.path, p.version, p.latest, p.section, p.kind, p.advisory?.severity].join(" "),
      emptyLabel: t("empty"),
      onError: report,
      append: (rows, { target }) => {
        for (const p of rows) {
          const tr = el("tr");
          const cell = () => {
            const td = el("td", "", "text-break");
            tr.append(td);
            return td;
          };
          const name = cell(),
            label = el("label", "", "d-flex align-items-center gap-2 fw-bold text-break");
          const locked = state.policy.locked.includes(p.name);
          if (state.canEdit && !locked && updates.includes(p)) {
            const check = input("", "checkbox");
            check.className = "form-check-input flex-shrink-0";
            check.checked = selected.has(p.name);
            check.onchange = () => {
              if (check.checked) selected.set(p.name, { action: "set", name: p.name, version: p.latest });
              else selected.delete(p.name);
              count();
            };
            label.append(check);
          }
          label.append(el("span", p.name));
          name.append(label);
          text(name, p.range || p.path);
          const version = cell();
          version.append(el("code", p.version));
          if (p.section !== "indirect") text(version, t("installed") + " " + (p.installed || "—"));
          const latest = cell();
          latest.append(el("span", p.latest || "—"));
          if (p.latest)
            latest.append(
              el(
                "div",
                t(p.kind),
                "fs-8 fw-bold text-" + ({ patch: "success", minor: "warning", major: "danger" }[p.kind] || "gray-600")
              )
            );
          const risk = cell();
          if (p.advisory) risk.append(el("span", p.advisory.severity, "badge badge-light-danger"));
          for (const k of ["deprecated", "incompatible", "script"]) if (p[k]) text(risk, t(k));
          if (locked) text(risk, t("locked"));
          if (!risk.childElementCount) text(risk, "—");
          const actions = cell();
          if (state.canEdit) {
            const menu = [{ label: t("details"), action: () => run(() => details(p)) }];
            if (p.section !== "indirect") {
              menu.push({
                label: t(locked ? "unlock" : "lock"),
                action: () =>
                  run(async () => {
                    if (!(await App.confirm(t(locked ? "unlock" : "lock") + " · " + p.name + "?"))) return;
                    const lockedNames = locked
                      ? state.policy.locked.filter(n => n !== p.name)
                      : [...state.policy.locked, p.name];
                    await save({ ...state.policy, locked: lockedNames });
                    selected.delete(p.name);
                    await load();
                  })
              });
              if (!locked)
                menu.push({
                  label: t("remove"),
                  danger: true,
                  action: () => run(() => plan([{ action: "remove", name: p.name }]))
                });
            }
            actions.append(App.actionMenu(menu));
          } else actions.append(link("npm", "https://www.npmjs.com/package/" + encodeURIComponent(p.name), true));
          target.append(tr);
        }
      }
    });
    if (Object.keys(state.overrides).length) {
      const more = el("details");
      more.append(el("summary", t("overrides")));
      pre(more, JSON.stringify(state.overrides, null, 2));
      box.append(more);
    }
  }
  async function details(p) {
    const info = await api("detail", { name: p.name });
    reset();
    tab = "detail";
    navigation();
    const box = card(info.name + " · " + info.version);
    const links = row();
    links.append(link("npm", "https://www.npmjs.com/package/" + encodeURIComponent(info.name), true));
    if (info.repo) links.append(link(t("changelog"), info.repo + "/releases", true));
    box.append(links);
    text(box, p.section + " · " + (p.range || p.path) + " · Node " + (p.engine || "—"));
    if (p.deprecated) text(box, p.deprecated);
    if (p.advisory) pre(box, JSON.stringify(p.advisory, null, 2));
    text(box, t("refs"));
    pre(box, info.files.join("\n") || t("noRefs"));
    if (Object.keys(info.peers).length) pre(box, JSON.stringify(info.peers, null, 2));
    const versions = select(
      info.versions.map(v => [v, v]),
      info.latest
    );
    versions.setAttribute("aria-label", t("version"));
    const controls = row();
    controls.append(versions);
    if (p.section !== "indirect" && !state.policy.locked.includes(p.name))
      controls.append(
        button("preview", () => plan([{ action: "set", name: p.name, version: versions.value }]), "primary")
      );
    controls.append(
      button("ai", async () => {
        if (!(await App.confirm(t("confirmAi")))) return;
        const result = await api("analyze", { name: p.name, version: versions.value });
        pre(box, result.text);
      }),
      button("back", back)
    );
    box.append(controls, link(t("editor"), "/admin?tab=core&coreTab=codeEditor"));
  }
  function back() {
    tab = "list";
    paint();
  }
  function add() {
    reset();
    tab = "detail";
    navigation();
    const box = card(t("add"));
    const name = input(""),
      version = input(""),
      section = select(
        ["dependencies", "devDependencies"].map(v => [v, v]),
        "dependencies"
      );
    for (const [k, v] of [
      ["name", name],
      ["version", version],
      ["section", section]
    ]) {
      const label = el("label", t(k), "fw-semibold");
      label.append(v);
      box.append(label);
    }
    const controls = row();
    controls.append(
      button(
        "preview",
        () => plan([{ action: "add", name: name.value.trim(), version: version.value.trim(), section: section.value }]),
        "primary"
      ),
      button("back", back)
    );
    box.append(controls);
  }
  async function plan(changes) {
    const request = { changes, digest: state.digest };
    const v = await api("preview", request);
    reset();
    tab = "preview";
    navigation();
    const box = card(t("preview") + " · " + v.repository);
    text(box, v.sha);
    text(box, t(v.blocked ? "unsafe" : v.review ? "review" : "automatic"));
    for (const c of v.changes) {
      text(box, c.name + " · " + (c.from || "—") + " → " + (c.version || "—") + " · " + t(c.kind));
      if (c.files.length) pre(box, c.files.join("\n"));
    }
    text(box, t("risks") + " · " + v.before.length + " → " + v.after.length);
    if (v.before.length || v.after.length) {
      const audit = el("details");
      audit.append(el("summary", t("risks")));
      pre(audit, JSON.stringify(v.before, null, 2) + "\n→\n" + JSON.stringify(v.after, null, 2));
      box.append(audit);
    }
    text(box, t("changes") + " · " + v.diff.length);
    pre(
      box,
      v.diff
        .map(d => d.path + " · " + (d.from || "—") + " → " + (d.to || "—") + (d.script ? " · " + t("script") : ""))
        .join("\n")
    );
    const controls = row();
    controls.append(button("back", back));
    if (!v.blocked)
      controls.append(
        button(
          "publish",
          async () => {
            if (!(await App.confirm(t(v.review ? "review" : "automatic") + " " + v.repository + "?"))) return;
            await api("publish", { ...request, revision: v.revision });
            selected.clear();
            tab = "history";
            await load();
            App.toast(t("submitted"));
          },
          "primary"
        )
      );
    box.append(controls);
  }
  async function save(policy) {
    await api("settings", { policy, rev: state.rev });
    App.toast(t("saved"));
  }
  function settings() {
    const box = card(t("policy"));
    text(box, t("policyHint"));
    const fields = {},
      grid = el("div", "", "row g-4");
    box.append(grid);
    for (const [key, value] of Object.entries(state.policy)) {
      const label = el("label", "", "col-12 col-md-6 fw-semibold text-break");
      const n =
        key === "interval"
          ? select(
              [6, 12, 24].map(v => [String(v), String(v)]),
              String(value)
            )
          : input(Array.isArray(value) ? value.join(", ") : value, typeof value === "number" ? "number" : "text");
      if (typeof value === "boolean") {
        n.type = "checkbox";
        n.checked = value;
        n.className = "form-check-input me-2";
        label.append(n, el("span", t(key)));
      } else label.append(el("span", t(key), "d-block mb-2"), n);
      fields[key] = n;
      grid.append(label);
    }
    box.append(
      button(
        "save",
        async () => {
          const policy = {};
          for (const [key, field] of Object.entries(fields)) {
            const old = state.policy[key];
            policy[key] = Array.isArray(old)
              ? field.value.split(/[,\s]+/).filter(Boolean)
              : typeof old === "boolean"
                ? field.checked
                : Number(field.value);
          }
          if (!(await App.confirm(t(policy.enabled ? "confirmEnable" : "save") + "?"))) return;
          await save(policy);
          selected.clear();
          await load();
        },
        "primary"
      )
    );
  }
  function history() {
    const box = card(t("history"));
    const items = [state.active, ...state.history].filter(Boolean);
    const durations = state.history
      .filter(i => i.status === "deployed" && i.updated > i.at)
      .slice(0, 10)
      .map(i => i.updated - i.at)
      .sort((a, b) => a - b);
    if (state.active && durations.length && state.active.status !== "review_required") {
      const end = state.active.at + durations[Math.floor(durations.length / 2)];
      if (end > Date.now()) text(box, t("eta") + " · " + date(end));
    }
    if (!items.length) text(box, t("empty"));
    for (const i of items) {
      const heading = row();
      heading.append(el("strong", t(i.scope) + " · " + t(i.status)), el("span", date(i.at), "text-gray-600"));
      if (i.prNumber)
        heading.append(link("#" + i.prNumber, "https://github.com/" + i.repository + "/pull/" + i.prNumber, true));
      box.append(heading);
      const bar = el("div", "", "progress h-6px");
      const part = el(
        "div",
        "",
        "progress-bar " +
          (["failed", "review_closed"].includes(i.status)
            ? "bg-danger"
            : i === state.active
              ? "bg-primary"
              : "bg-success")
      );
      part.style.width =
        { queued: 5, checking: 20, pushing: 35, ci: 50, merging: 75, deploying: 85, review_required: 50, unknown: 5 }[
          i.status
        ] + "%";
      if (i !== state.active) part.style.width = "100%";
      bar.append(part);
      box.append(bar);
      text(box, i.changes.map(c => c.name + " " + (c.from || "—") + " → " + (c.version || "—")).join(" · "));
      text(box, [i.step, i.code, i.mergeSha || i.sha].filter(Boolean).join(" · "));
      if (state.canEdit) {
        const area = el("div");
        box.append(
          button("logs", async () => {
            const data = await api("logs", { id: i.id });
            area.replaceChildren();
            pre(
              area,
              Object.entries(data.logs)
                .map(([k, x]) => k + "\n" + x.lines.join("\n"))
                .join("\n") || t("empty")
            );
          }),
          area
        );
      }
    }
    box.append(link(t("tasks"), "/admin?tab=tasks"), link(t("rollback"), "/admin?tab=updates"));
  }
  async function sources() {
    const data = await api("sources");
    const box = card(t("sources"));
    text(box, t("readOnly"));
    text(box, t("runtime") + " · " + state.release.coreVersion + " · " + (state.release.releaseSha || "—"));
    for (const node of data.nodes)
      text(box, node.label + " · " + node.state + " · " + (node.sha || "—") + " → " + (node.target || "—"));
    for (const p of data.projects) {
      const d = el("details");
      d.append(el("summary", p.label));
      pre(d, p.items?.join("\n") || t("empty"));
      box.append(d);
    }
  }
  function changed() {
    if (!alive() || !["history", "list"].includes(tab)) return;
    if (busy) {
      pending = true;
      return;
    }
    run(async () => {
      state = await api();
      if (tab === "history" || !selected.size) paint();
    });
  }
  navigation();
  run(load);
  App.socket?.on("packages:changed", changed);
  App.socket?.on("connect", changed);
  return () => {
    controller.abort();
    App.socket?.off("packages:changed", changed);
    App.socket?.off("connect", changed);
    pager?.destroy();
    App.ui.unmount(page);
    page.remove();
  };
};
