"use strict";
window.renderRepairCenter = (host, { has, fmt, alive }) => {
  const t = (key, vars) => App.t(`repair_center.${key}`, vars);
  const el = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  let disposed = false,
    pager,
    selected = null,
    stateEpoch = 0,
    catalogEpoch = 0,
    detailEpoch = 0;
  const controllers = new Set();
  const valid = () => !disposed && alive() && host.isConnected;
  const request = async (path, options = {}) => {
    const read = !options.method || options.method === "GET";
    const controller = read ? new AbortController() : null;
    if (controller) controllers.add(controller);
    try {
      return (
        await App.request("/api/admin/core/repair" + path, {
          ...options,
          ...(controller ? { signal: controller.signal } : {})
        })
      ).data;
    } finally {
      if (controller) controllers.delete(controller);
    }
  };
  const button = (text, action, cls = "btn-light-primary") => {
    const item = el("button", text, "btn btn-sm " + cls);
    item.type = "button";
    item.addEventListener("click", async () => {
      if (item.disabled) return;
      item.disabled = true;
      try {
        await action();
      } catch (error) {
        if (valid() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        item.disabled = false;
      }
    });
    return item;
  };
  const link = (label, tab) => {
    const item = el("a", label, "btn btn-sm btn-light me-2 mb-2");
    item.href = "/admin?tab=core&coreTab=" + tab;
    return item;
  };
  const evidence = value => {
    const block = el("pre", JSON.stringify(value, null, 2), "bg-light rounded p-4 fs-8 mb-0");
    block.style.whiteSpace = "pre-wrap";
    block.style.overflowWrap = "anywhere";
    return block;
  };
  const badge = status =>
    el(
      "span",
      t(status),
      "badge badge-light-" +
        ({
          success: "success",
          healthy: "success",
          unknown: "warning",
          failed: "danger",
          attention: "warning",
          partial: "warning"
        }[status] || "primary")
    );
  host.dataset.repairCenter = "1";
  const nav = el("ul", "", "nav nav-tabs nav-line-tabs mb-5");
  nav.setAttribute("role", "tablist");
  const content = el("div", "", "tab-content");
  const panes = {};
  for (const [index, id] of ["overview", "tools", "active", "history"].entries()) {
    const li = el("li", "", "nav-item");
    const tab = el("button", t(id), "nav-link" + (index === 0 ? " active" : ""));
    tab.type = "button";
    tab.dataset.bsToggle = "tab";
    tab.dataset.bsTarget = "#repair-pane-" + id;
    tab.setAttribute("role", "tab");
    const pane = el("div", "", "tab-pane fade" + (index === 0 ? " show active" : ""));
    pane.id = "repair-pane-" + id;
    pane.setAttribute("role", "tabpanel");
    panes[id] = pane;
    li.append(tab);
    nav.append(li);
    content.append(pane);
  }
  const toolbar = el("div", "", "d-flex flex-wrap gap-3 mb-5");
  toolbar.append(
    button(t("rescan"), () => refreshCatalog()),
    button(t("refresh"), () => refreshState())
  );
  const details = el("section", "", "card card-bordered mt-5");
  details.dataset.repairDetail = "1";
  details.hidden = true;
  host.replaceChildren(toolbar, nav, content, details);
  panes.overview.append(el("p", t("loading"), "text-muted"));
  panes.tools.append(el("p", t("loading"), "text-muted"));
  let catalog = null;
  function showTab(id) {
    bootstrap.Tab.getOrCreateInstance(nav.querySelector('[data-bs-target="#repair-pane-' + id + '"]')).show();
  }
  function rowCard(row) {
    const card = el("div", "", "border rounded p-4 mb-3");
    const heading = el("div", "", "d-flex flex-wrap gap-3 align-items-center");
    heading.append(
      el("strong", t("tool_" + row.tool)),
      badge(row.status),
      button(t("details"), () => open(row.id))
    );
    card.append(heading, el("div", fmt(row.startedAt || row.createdAt), "text-muted fs-8 mt-2"));
    if (row.taskId) card.append(el("code", row.taskId, "d-block text-break fs-8"));
    return card;
  }
  async function refreshState() {
    const epoch = ++stateEpoch;
    const state = await request("/state");
    if (!valid() || epoch !== stateEpoch) return;
    panes.active.replaceChildren(...state.active.map(rowCard));
    if (!state.active.length) panes.active.append(el("p", t("no_active"), "text-muted"));
    panes.overview.replaceChildren(el("h3", t("recent"), "fs-5"), ...state.recent.map(rowCard));
    if (!state.recent.length) panes.overview.append(el("p", t("empty"), "text-muted"));
    const links = el("div", "", "mt-5");
    if (has("incidents.read")) links.append(link(t("incidents"), "incidents"));
    if (has("modules.read")) links.append(link(t("automatic"), "modules"));
    if (has("storage.read")) links.append(link(t("storage"), "storage"));
    panes.overview.append(links);
    if (state.automatic) {
      const automatic = el("details", "", "mt-4");
      automatic.append(el("summary", t("automatic")), evidence(state.automatic));
      panes.overview.append(automatic);
    }
  }
  async function refreshCatalog() {
    const epoch = ++catalogEpoch;
    const result = await request("");
    if (!valid() || epoch !== catalogEpoch) return;
    catalog = result;
    panes.tools.replaceChildren(
      el("p", t("scan_time") + " " + fmt(result.checkedAt) + " · " + result.host, "text-muted fs-8")
    );
    for (const item of result.items) {
      const card = el("div", "", "card card-bordered mb-4");
      card.dataset.repairTool = item.id;
      const body = el("div", "", "card-body p-5");
      const heading = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-3");
      heading.append(
        el("h3", t("tool_" + item.id), "fs-5 mb-0"),
        badge(item.diagnosis),
        el("span", t("risk_" + item.risk), "badge badge-light-warning")
      );
      body.append(heading, el("p", t("desc_" + item.id), "text-muted"));
      if (item.destructive) body.append(el("p", t("irreversible"), "text-danger fs-8"));
      const info = el("details");
      info.append(el("summary", t("evidence")), evidence(item.before));
      body.append(info);
      if (item.id === "orphan_media_cleanup") {
        if (has("storage.read")) body.append(link(t("storage"), "storage"));
      } else if (has("repair.write") && item.diagnosis !== "unavailable") {
        const preview = button(t("preview"), async () => {
          const epoch = ++detailEpoch;
          const plan = await request("/" + item.id + "/preview", { method: "POST", body: {} });
          if (valid() && epoch === detailEpoch) renderPlan(plan);
        });
        preview.dataset.repairPreview = item.id;
        body.append(preview);
      }
      card.append(body);
      panes.tools.append(card);
    }
  }
  function renderPlan(plan) {
    const epoch = ++detailEpoch;
    selected = null;
    details.hidden = false;
    details.replaceChildren();
    const body = el("div", "", "card-body p-5");
    body.append(
      el("h3", t("preview_title"), "fs-4"),
      el("p", t("expires") + " " + fmt(plan.expiresAt)),
      el("p", t("host") + " " + plan.host, "text-muted fs-8"),
      evidence(plan.before)
    );
    for (const code of plan.blockers) body.append(el("p", t(code), "text-danger"));
    if (!plan.blockers.length) {
      const confirm = button(
        t("execute"),
        async () => {
          if (!(await App.confirm(t(plan.destructive ? "confirm_delete" : "confirm")))) return;
          if (!valid() || epoch !== detailEpoch) return;
          const result = await request("/runs/" + plan.id + "/execute", { method: "POST", body: { confirmed: true } });
          if (!valid()) return;
          App.toast(t("accepted"));
          showTab("active");
          await open(result.id);
          await refreshState();
          await pager.reload();
        },
        plan.destructive ? "btn-danger" : "btn-primary"
      );
      confirm.dataset.repairExecute = plan.id;
      body.append(confirm);
    }
    body.append(
      button(t("close"), () => {
        details.hidden = true;
        ++detailEpoch;
        selected = null;
      })
    );
    details.append(body);
  }
  async function open(id) {
    const epoch = ++detailEpoch;
    selected = id;
    const row = await request("/runs/" + id);
    if (!valid() || epoch !== detailEpoch || selected !== id) return;
    details.hidden = false;
    const body = el("div", "", "card-body p-5");
    body.append(el("h3", t("tool_" + row.tool), "fs-4"), badge(row.status));
    body.append(
      el(
        "p",
        t("stage") +
          " " +
          t(
            ["queued", "revalidate", "execute", "verify", "completed", "verify_required", "blocked"].includes(row.stage)
              ? row.stage
              : "execute"
          ),
        "mt-3"
      )
    );
    const progress = el("div", "", "progress h-8px mb-3");
    const bar = el("div", "", "progress-bar");
    bar.style.width = Math.min(100, Math.max(0, row.progress || 0)) + "%";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuenow", row.progress || 0);
    progress.append(bar);
    body.append(progress, el("p", t("progress_hint"), "text-muted fs-8"));
    body.append(
      el("p", t("identity") + " " + (row.actorName || row.actor) + " · " + (row.sourceSha || "—"), "text-break fs-8")
    );
    body.append(el("p", fmt(row.startedAt) + " → " + fmt(row.finishedAt), "text-muted fs-8"));
    if (row.error) body.append(el("p", App.t(row.error), "text-danger"));
    if (row.status === "unknown") body.append(el("p", t("unknown_help"), "text-warning"));
    for (const key of ["events", "before", "result", "after"]) {
      const section = el("details", "", "mt-4");
      section.append(el("summary", t(key)), evidence(row[key]));
      body.append(section);
    }
    body.append(
      button(t("refresh"), () => open(id)),
      button(t("close"), () => {
        selected = null;
        ++detailEpoch;
        details.hidden = true;
      })
    );
    details.replaceChildren(body);
  }
  const filters = el("div", "", "d-flex flex-wrap gap-3 mb-4");
  const toolFilter = el("select", "", "form-select w-auto mw-100"),
    statusFilter = el("select", "", "form-select w-auto mw-100");
  for (const [control, values] of [
    [
      toolFilter,
      [
        "",
        "cache_rebuild",
        "cache_reconnect",
        "expired_auth_cleanup",
        "missing_indexes",
        "config_repair",
        "orphan_media_cleanup"
      ]
    ],
    [statusFilter, ["", "queued", "running", "success", "partial", "failed", "unknown"]]
  ]) {
    for (const value of values) {
      const option = el("option", value ? t(control === toolFilter ? "tool_" + value : value) : t("all"));
      option.value = value;
      control.append(option);
    }
  }
  filters.append(toolFilter, statusFilter);
  const wrap = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-4");
  const head = el("thead"),
    tr = el("tr");
  ["tool", "status", "time", "actions"].forEach(key => tr.append(el("th", t(key))));
  head.append(tr);
  const tbody = el("tbody");
  table.append(head, tbody);
  wrap.append(table);
  panes.history.append(filters, wrap);
  pager = App.ui.remoteTable({
    target: tbody,
    isActive: valid,
    fetchPage: async ({ cursor, signal }) => {
      const params = new URLSearchParams({ tool: toolFilter.value, status: statusFilter.value });
      if (cursor) params.set("cursor", cursor);
      return (await App.request("/api/admin/core/repair/history?" + params, { signal })).data;
    },
    append: items =>
      items.forEach(row => {
        const tr = el("tr");
        tr.append(el("td", t("tool_" + row.tool)));
        const status = el("td");
        status.append(badge(row.status));
        const actions = el("td");
        actions.append(button(t("details"), () => open(row.id)));
        tr.append(status, el("td", fmt(row.createdAt)), actions);
        tbody.append(tr);
      }),
    onEmpty: () => {
      const row = el("tr"),
        cell = el("td", t("empty"), "text-muted");
      cell.colSpan = 4;
      row.append(cell);
      tbody.append(row);
    },
    onError: error => {
      if (valid() && error.name !== "AbortError") App.toast(error.message, true);
    }
  });
  toolFilter.addEventListener("change", () => pager.reload());
  statusFilter.addEventListener("change", () => pager.reload());
  toolFilter.setAttribute("aria-label", t("tool"));
  statusFilter.setAttribute("aria-label", t("status"));
  let refreshing = false,
    dirty = false;
  const changed = async () => {
    dirty = true;
    if (refreshing || !valid()) return;
    refreshing = true;
    try {
      do {
        dirty = false;
        await refreshState();
        if (selected) await open(selected);
        await pager.reload();
      } while (dirty && valid());
    } catch (error) {
      if (valid() && error.name !== "AbortError") App.toast(error.message, true);
    } finally {
      refreshing = false;
    }
  };
  const dispose = () => {
    disposed = true;
    delete host.dataset.repairCenter;
    controllers.forEach(controller => controller.abort());
    pager.destroy();
    App.socket?.off("repair:changed", changed);
    App.socket?.off("core:incidents", changed);
    App.socket?.off("connect", changed);
    nav.querySelectorAll('[data-bs-toggle="tab"]').forEach(tab => bootstrap.Tab.getInstance(tab)?.dispose());
  };
  App.socket?.on("repair:changed", changed);
  App.socket?.on("core:incidents", changed);
  App.socket?.on("connect", changed);
  (async () => {
    try {
      await Promise.all([refreshCatalog(), refreshState(), pager.ready]);
      if (!valid()) {
        dispose();
        return dispose;
      }
      App.adminUI?.prepare?.(filters);
      const tool = new URLSearchParams(location.search).get("repairTool");
      if (tool && catalog.items.some(item => item.id === tool)) showTab("tools");
    } catch (error) {
      if (valid() && error.name !== "AbortError") {
        App.toast(error.message, true);
        panes.overview.append(
          button(t("retry"), async () => {
            await refreshCatalog();
            await refreshState();
          })
        );
      }
    }
  })().catch(error => {
    if (valid()) App.toast(error.message, true);
  });
  return dispose;
};
