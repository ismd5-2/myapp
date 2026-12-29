"use strict";
window.renderRepairCenter = (host, { has, fmt, alive }) => {
  const t = (key, vars) => App.t(`repair_center.${key}`, vars);
  const el = (tag, text = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = cls;
    return item;
  };
  const icon = (name, cls = "") => {
    const i = el("i", "", "ki-outline ki-" + name + " " + cls);
    i.setAttribute("aria-hidden", "true");
    return i;
  };
  const lifetime = new AbortController();
  let disposed = false,
    expiryTimer,
    recovery,
    catalogTarget,
    pager,
    selected = null,
    stateEpoch = 0,
    catalogEpoch = 0,
    detailEpoch = 0;
  const controllers = new Set();
  const valid = () => !disposed && alive() && host.isConnected;
  let target = null,
    dispatchBusy = false,
    refreshDispatch = null;
  const targetSelect = el("select", "", "form-select form-select-sm");
  targetSelect.disabled = true;
  targetSelect.setAttribute("aria-label", App.t("nc.repair_target"));
  const dispatchStatus = el("p", "", "text-muted fs-8 text-break");
  dispatchStatus.hidden = true;
  dispatchStatus.setAttribute("role", "status");
  const dispatchMessage = command => App.t(`nc.repair_dispatch_${command.status}`) + " · " + command.id;
  const dispatch = async (action, payload = {}) => {
    if (dispatchBusy) throw new Error(App.t("nc.repair_target_busy"));
    dispatchBusy = true;
    targetSelect.disabled = true;
    const selectedTarget = target,
      controller = new AbortController();
    controllers.add(controller);
    try {
      let command = (
        await App.request("/api/admin/repair-dispatch", {
          method: "POST",
          body: { target: selectedTarget.id, sourceSha: selectedTarget.sourceSha, action, ...payload }
        })
      ).data;
      if (controller.signal.aborted || !valid()) throw new DOMException("View disposed", "AbortError");
      if (["queued", "running"].includes(command.status))
        command = await new Promise((resolve, reject) => {
          let reading = false,
            dirty = false,
            ended = false;
          const cleanup = () => {
            ended = true;
            clearTimeout(deadline);
            refreshDispatch = null;
            dispatchStatus.hidden = true;
            App.socket?.off("repair:dispatch", event);
            App.socket?.off("connect", sync);
            controller.signal.removeEventListener("abort", abort);
          };
          const finish = value => {
            cleanup();
            resolve(value);
          };
          const abort = () => {
            cleanup();
            reject(new DOMException("View disposed", "AbortError"));
          };
          const sync = async () => {
            if (ended || !valid()) return;
            if (reading) {
              dirty = true;
              return;
            }
            reading = true;
            try {
              const value = (
                await App.request("/api/admin/repair-dispatch/" + command.id, { signal: controller.signal })
              ).data;
              if (ended) return;
              command = value;
              if (!["queued", "running"].includes(value.status)) finish(value);
              else dispatchStatus.textContent = dispatchMessage(value);
            } catch (error) {
              if (!ended && valid() && error.name !== "AbortError") App.toast(error.message, true);
            } finally {
              reading = false;
              if (dirty && !ended) {
                dirty = false;
                void sync();
              }
            }
          };
          const event = value => {
            if (value?.id === command.id) void sync();
          };
          // A command can spend five minutes queued and up to three minutes in a worker lease.
          const deadline = setTimeout(() => finish(command), 8 * 60 * 1000);
          dispatchStatus.textContent = dispatchMessage(command);
          dispatchStatus.hidden = false;
          refreshDispatch = sync;
          App.socket?.on("repair:dispatch", event);
          App.socket?.on("connect", sync);
          controller.signal.addEventListener("abort", abort, { once: true });
          void sync();
        });
      if (command.status !== "completed") {
        const key = command.error === "dispatch_expired" ? "nc.repair_dispatch_expired" : command.error;
        const reason = key ? App.t(key) : "";
        throw new Error(dispatchMessage(command) + (reason && reason !== key ? " · " + reason : ""));
      }
      return command.result;
    } finally {
      controllers.delete(controller);
      dispatchBusy = false;
      targetSelect.disabled = false;
    }
  };
  const request = async (path, options = {}) => {
    if (target && !target.local) {
      if (path === "") return dispatch("catalog");
      const preview = /^\/([^/]+)\/preview$/.exec(path),
        execute = /^\/runs\/([a-f0-9]{24})\/execute$/.exec(path);
      if (preview) return dispatch("preview", { tool: preview[1] });
      if (execute) return dispatch("execute", { runId: execute[1], confirmed: options.body?.confirmed });
    }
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
  const button = (text, action, cls = "btn-light-primary", symbol) => {
    const item = el("button", text, "btn btn-sm " + cls);
    item.type = "button";
    if (symbol) item.prepend(icon(symbol));
    item.addEventListener("click", async () => {
      if (item.disabled) return;
      item.disabled = true;
      try {
        await action();
      } catch (error) {
        if (valid() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        item.disabled = item.dataset.expired === "1";
      }
    });
    return item;
  };
  const link = (label, tab) => {
    const item = el("a", label, "btn btn-sm btn-light");
    item.href = "/admin?tab=core&coreTab=" + tab;
    return item;
  };
  const evidence = value => {
    const block = el("pre", JSON.stringify(value, null, 2), "bg-light rounded p-4 fs-8 mb-0 mh-300px overflow-auto");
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
          manual: "warning",
          unavailable: "danger",
          unknown: "warning",
          failed: "danger",
          attention: "warning",
          partial: "warning"
        }[status] || "primary")
    );
  host.dataset.repairCenter = "1";
  const sheet = el("link");
  sheet.rel = "stylesheet";
  sheet.href =
    "/api/admin/assets/css/repair-center.css?v=" +
    encodeURIComponent(host.closest("[data-admin-root]")?.dataset.release || "dev");
  const nav = el("ul", "", "nav nav-tabs nav-line-tabs repair-tabs");
  nav.setAttribute("role", "tablist");
  const content = el("div", "", "tab-content");
  const panes = {};
  for (const [index, id] of ["overview", "tools", "active", "history"].entries()) {
    const li = el("li", "", "nav-item");
    const tab = el("button", t(id), "nav-link" + (index === 0 ? " active" : ""));
    tab.prepend(icon(["element-11", "shield-search", "pulse", "time"][index]));
    tab.type = "button";
    tab.id = "repair-tab-" + id;
    tab.setAttribute("aria-controls", "repair-pane-" + id);
    tab.setAttribute("aria-selected", String(index === 0));
    tab.addEventListener("show.bs.tab", () => closeDetails());
    tab.dataset.bsToggle = "tab";
    tab.dataset.bsTarget = "#repair-pane-" + id;
    tab.setAttribute("role", "tab");
    const pane = el("div", "", "tab-pane fade" + (index === 0 ? " show active" : ""));
    pane.id = "repair-pane-" + id;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", tab.id);
    panes[id] = pane;
    li.append(tab);
    nav.append(li);
    content.append(pane);
  }
  const toolbar = el("div", "", "repair-toolbar repair-line");
  const scan = button(t("rescan"), () => refreshCatalog(), "btn-primary", "shield-search");
  const update = button(
    t("refresh"),
    () => Promise.all([changed(), refreshDispatch?.()]),
    "btn-light-primary",
    "arrows-circle"
  );
  scan.dataset.repairRescan = "1";
  update.dataset.repairRefresh = "1";
  const targetBox = el("div", "", "repair-target");
  targetSelect.id = "repair-machine";
  const targetLabel = el("label", App.t("nc.repair_target"), "form-label mb-0");
  targetLabel.htmlFor = targetSelect.id;
  targetLabel.prepend(icon("technology-2"));
  targetBox.append(targetLabel, targetSelect);
  toolbar.append(targetBox, scan, update);
  const details = el("section", "", "card card-bordered repair-detail");
  details.dataset.repairDetail = "1";
  details.tabIndex = -1;
  details.hidden = true;
  host.replaceChildren(sheet, toolbar, dispatchStatus, nav, details, content);
  function closeDetails() {
    clearInterval(expiryTimer);
    selected = null;
    detailEpoch++;
    details.hidden = true;
    details.replaceChildren();
    delete details.dataset.runId;
  }
  function revealDetails() {
    details.hidden = false;
    details.focus({ preventScroll: true });
    details.scrollIntoView({ block: "start" });
  }

  App.request("/api/admin/repair-dispatch/targets", { signal: lifetime.signal })
    .then(({ data }) => {
      if (!valid()) return;
      for (const item of data.items) {
        const option = el(
          "option",
          item.label + " · " + (item.sourceSha?.slice(0, 7) || App.t("nc.repair_target_unavailable"))
        );
        option.value = item.id;
        option.disabled = !item.sourceSha || item.available === false;
        targetSelect.append(option);
      }
      target = data.items.find(item => item.local) || null;
      targetSelect.value = target?.id || "";
      targetSelect.disabled = false;
      targetSelect.dispatchEvent(new Event("change"));
      targetSelect.addEventListener("change", () => {
        const next = data.items.find(item => item.id === targetSelect.value);
        if (!next || !next.sourceSha || next.available === false || dispatchBusy) {
          targetSelect.value = target?.id || "";
          return;
        }
        if (next === target) return;
        target = next;
        closeDetails();
        refreshCatalog().catch(report);
      });
    })
    .catch(report);

  const automatic = el("div");
  const diagnostics = el("section", "", "repair-summary");
  const recent = el("section");
  const activeCount = el("span", "", "badge badge-light-primary ms-2");
  activeCount.hidden = true;
  nav.querySelector("#repair-tab-active").append(activeCount);
  const links = el("div", "", "repair-line");
  if (has("incidents.read")) links.append(link(t("incidents"), "incidents"));
  if (has("modules.read")) links.append(link(App.t("frontend.core_platform.modules"), "modules"));
  if (has("storage.read")) links.append(link(t("storage"), "storage"));
  panes.overview.append(automatic, diagnostics, recent, links);
  function report(error) {
    if (valid() && error.name !== "AbortError") App.toast(error.message, true);
  }
  function loading() {
    const label = el("div", t("loading"), "repair-line repair-muted py-3");
    label.prepend(el("span", "", "spinner-border spinner-border-sm text-primary"));
    return label;
  }
  recent.append(loading());
  panes.active.append(loading());
  let catalog = null,
    scanPending = false;
  function showTab(id) {
    bootstrap.Tab.getOrCreateInstance(nav.querySelector('[data-bs-target="#repair-pane-' + id + '"]')).show();
  }
  function rowCard(row) {
    const card = el("div", "", "repair-run");
    const info = el("div");
    info.append(
      el("strong", t("tool_" + row.tool)),
      el(
        "div",
        [fmt(row.startedAt || row.createdAt), row.actorName, row.host].filter(Boolean).join(" · "),
        "repair-muted"
      )
    );
    if (row.taskId) info.append(el("code", row.taskId, "fs-8"));
    card.append(
      icon("wrench", "repair-symbol"),
      info,
      badge(row.status),
      button(t("details"), () => open(row.id))
    );
    return card;
  }
  async function refreshState() {
    const epoch = ++stateEpoch;
    let state;
    try {
      state = await request("/state");
    } catch (error) {
      if (valid() && epoch === stateEpoch && error.name !== "AbortError") {
        for (const container of [recent, panes.active]) container.replaceChildren(button(t("retry"), changed));
      }
      throw error;
    }
    if (!valid() || epoch !== stateEpoch) return;
    if (state.automatic || state.policy) {
      recovery ||= window.mountRepairRecovery(automatic, {
        el,
        t,
        icon,
        button,
        has,
        fmt,
        valid,
        signal: lifetime.signal,
        refresh: changed
      });
    }
    recovery?.(state);
    activeCount.textContent = String(state.active.length);
    activeCount.hidden = !state.active.length;
    panes.active.replaceChildren(...state.active.map(rowCard));
    if (!state.active.length) panes.active.append(el("p", t("no_active"), "repair-empty"));
    recent.replaceChildren(el("h3", t("recent"), "fs-5 mb-3"), ...state.recent.map(rowCard));
    if (!state.recent.length) recent.append(el("p", t("empty"), "repair-empty"));
  }

  const toolFilters = el("div", "", "repair-filters");
  const search = el("input", "", "form-control form-control-sm");
  search.type = "search";
  search.placeholder = t("search");
  search.setAttribute("aria-label", t("search"));
  search.dataset.repairSearch = "1";
  const diagnosis = el("select", "", "form-select form-select-sm");
  diagnosis.setAttribute("aria-label", t("status"));
  diagnosis.dataset.repairDiagnosis = "1";
  const groups = ["attention", "manual", "unavailable", "healthy"];
  for (const value of ["", ...groups, "storage"]) {
    const option = el("option", t(value ? "group_" + value : "all_statuses"));
    option.value = value;
    diagnosis.append(option);
  }
  const reset = button(t("reset"), () => filterBy(""), "btn-light");
  toolFilters.append(search, diagnosis, reset);
  const scanInfo = el("div", "", "repair-muted my-4");
  const tools = el("div", "", "repair-tools");
  const none = el("div", t("no_matches"), "repair-empty");
  none.hidden = true;
  panes.tools.append(toolFilters, scanInfo, tools, none);
  const normalize = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d").trim();
  function filterTools() {
    const term = normalize(search.value);
    reset.hidden = !term && !diagnosis.value;
    if (!catalog) return;
    let count = 0;
    for (const card of tools.children) {
      card.hidden =
        (diagnosis.value && card.dataset.status !== diagnosis.value) || !card.dataset.keywords.includes(term);
      if (!card.hidden) count++;
    }
    none.hidden = count !== 0;
  }
  function filterBy(value) {
    search.value = "";
    diagnosis.value = value;
    diagnosis.dispatchEvent(new Event("change", { bubbles: true }));
  }
  search.addEventListener("input", filterTools);
  diagnosis.addEventListener("change", filterTools);

  function renderSummary(result) {
    const line = el("div", "", "repair-line mb-3");
    line.append(
      el("h3", t("scan_results"), "fs-5 me-auto"),
      button(
        t("all_tools"),
        () => {
          filterBy("");
          showTab("tools");
        },
        "btn-link",
        "arrow-right"
      )
    );
    const metrics = el("div", "", "repair-metrics");
    for (const [index, key] of groups.entries()) {
      const count = result.items.filter(item => item.diagnosis === key).length;
      const metric = button(
        "",
        () => {
          filterBy(key);
          showTab("tools");
        },
        "repair-metric"
      );
      metric.dataset.repairFilter = key;
      metric.append(
        icon(["information-2", "security-user", "shield-cross", "check-circle"][index], "repair-symbol"),
        el("span", t("group_" + key)),
        el("strong", String(count))
      );
      metrics.append(metric);
    }
    diagnostics.replaceChildren(line, metrics, el("div", scanInfo.textContent, "repair-muted mt-3"));
  }
  function impact(before) {
    const row = el("div", "", "repair-impact");
    if (before?.candidateCount != null && !before.modules && !before.redis)
      row.append(el("strong", t("candidates", { total: before.candidateCount })));
    if (before?.ttlDriftCount) row.append(el("span", t("ttl_count", { total: before.ttlDriftCount })));
    if (before?.conflictCount) row.append(el("span", t("conflicts", { total: before.conflictCount })));
    if (before?.invalid?.length) row.append(el("span", t("invalid_count", { total: before.invalid.length })));
    if (before?.redis === "disabled") row.append(el("span", t("redis_disabled")));
    return row;
  }
  async function preview(id) {
    closeDetails();
    const epoch = detailEpoch;
    const plan = await request("/" + id + "/preview", { method: "POST", body: {} });
    if (valid() && epoch === detailEpoch) renderPlan(plan);
  }
  function toolCard(item) {
    const card = el("article", "", "repair-tool");
    card.dataset.repairTool = item.id;
    card.dataset.status = item.diagnosis;
    card.dataset.keywords = normalize([item.id, t("tool_" + item.id), t("desc_" + item.id)].join(" "));
    const heading = el("div", "", "repair-line");
    const symbol = {
      cache_rebuild: "arrows-loop",
      cache_reconnect: "cloud",
      expired_auth_cleanup: "key",
      missing_indexes: "data",
      config_repair: "shield-tick",
      orphan_media_cleanup: "folder"
    }[item.id];
    heading.append(icon(symbol, "repair-symbol"), el("h3", t("tool_" + item.id), "fs-5"));
    const labels = el("div", "", "repair-line");
    labels.append(
      item.diagnosis === "storage" ? el("span", t("group_storage"), "badge badge-light") : badge(item.diagnosis),
      el("span", t("risk_" + item.risk), "repair-muted")
    );
    card.append(heading, labels, el("div", t("desc_" + item.id), "repair-muted"));
    if (item.diagnosis === "unavailable") card.append(el("div", t("scan_failed"), "text-danger"));
    else card.append(impact(item.before));
    if (item.destructive) card.append(el("div", t("irreversible"), "text-danger fs-7"));
    const info = el("details", "", "mt-auto");
    info.append(el("summary", t("evidence")), evidence(item.before));
    card.append(info);
    if (item.id === "orphan_media_cleanup") {
      if (has("storage.read")) card.append(link(t("storage"), "storage"));
    } else if (has("repair.write") && item.diagnosis !== "unavailable") {
      const action = button(t("preview"), () => preview(item.id), "btn-light-primary", "shield-search");
      action.dataset.repairPreview = item.id;
      card.append(action);
    }
    return card;
  }
  async function refreshCatalog() {
    if (dispatchBusy || (scanPending && catalogTarget === target?.id)) return;
    if (!selected) closeDetails();
    const epoch = ++catalogEpoch;
    catalogTarget = target?.id;
    scanPending = scan.disabled = true;
    catalog = null;
    diagnostics.replaceChildren(loading());
    scanInfo.textContent = "";
    tools.replaceChildren(loading());
    none.hidden = true;
    try {
      const result = await request("");
      if (!valid() || epoch !== catalogEpoch) return;
      catalog = result;
      scanInfo.textContent = [t("scan_time") + " " + fmt(result.checkedAt), result.host].filter(Boolean).join(" · ");
      renderSummary(result);
      tools.replaceChildren(...result.items.map(toolCard));
      filterTools();
    } catch (error) {
      if (!valid() || epoch !== catalogEpoch || error.name === "AbortError") return;
      for (const container of [diagnostics, tools]) {
        container.replaceChildren(el("p", t("scan_failed"), "repair-muted"), button(t("retry"), refreshCatalog));
      }
      throw error;
    } finally {
      if (epoch === catalogEpoch) scanPending = scan.disabled = false;
    }
  }
  function renderPlan(plan) {
    closeDetails();
    const epoch = detailEpoch;
    const body = el("div", "", "card-body p-5");
    const top = el("div", "", "repair-line mb-3");
    const ttl = el("span", "", "repair-expiry");
    top.append(el("h3", t("preview_title") + " · " + t("tool_" + plan.tool), "fs-4 me-auto"), ttl);
    body.append(
      top,
      el("p", t("host") + " · " + plan.host + (plan.sourceSha ? " · " + plan.sourceSha : ""), "repair-muted"),
      el("p", t("expires") + " " + fmt(plan.expiresAt), "repair-muted"),
      el("p", t("desc_" + plan.tool)),
      impact(plan.before),
      evidence(plan.before)
    );
    if (plan.destructive) body.append(el("p", t("irreversible"), "text-danger mt-3"));
    for (const code of plan.blockers) body.append(el("p", t(code), "text-danger mt-3"));
    const actions = el("div", "", "repair-line mt-4");
    if (!plan.blockers.length) {
      const confirm = button(
        t("execute"),
        async () => {
          if (!(Date.parse(plan.expiresAt) > Date.now())) throw new Error(t("stale"));
          if (!(await App.confirm(t(plan.destructive ? "confirm_delete" : "confirm")))) return;
          if (!valid() || epoch !== detailEpoch) return;
          if (!(Date.parse(plan.expiresAt) > Date.now())) throw new Error(t("stale"));
          const result = await request("/runs/" + plan.id + "/execute", { method: "POST", body: { confirmed: true } });
          if (!valid()) return;
          App.toast(t("accepted"));
          if (epoch === detailEpoch) {
            closeDetails();
            showTab("active");
            selected = result.id;
          }
          await changed();
        },
        plan.destructive ? "btn-danger" : "btn-primary"
      );
      confirm.dataset.repairExecute = plan.id;
      const tick = () => {
        const seconds = Math.ceil((Date.parse(plan.expiresAt) - Date.now()) / 1000);
        if (!(seconds > 0)) {
          clearInterval(expiryTimer);
          confirm.disabled = true;
          confirm.dataset.expired = "1";
          ttl.textContent = t("expired");
          actions.prepend(button(t("renew"), () => preview(plan.tool)));
        } else {
          ttl.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
        }
      };
      actions.append(confirm);
      expiryTimer = setInterval(tick, 1000);
      tick();
    }
    actions.append(button(t("close"), closeDetails, "btn-light"));
    body.append(actions);
    details.append(body);
    revealDetails();
  }
  async function open(id) {
    if (selected !== id) closeDetails();
    const epoch = ++detailEpoch;
    selected = id;
    const row = await request("/runs/" + id);
    if (!valid() || epoch !== detailEpoch || selected !== id) return;
    const first = details.dataset.runId !== id;
    const expanded = !first
      ? new Set(Array.from(details.querySelectorAll("details[open]"), section => section.dataset.evidence))
      : new Set();
    details.dataset.runId = id;
    details.hidden = false;
    const body = el("div", "", "card-body p-5");
    const heading = el("div", "", "repair-line");
    heading.append(el("h3", t("tool_" + row.tool), "fs-4"), badge(row.status));
    body.append(heading);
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
    bar.setAttribute("aria-label", t("stage"));
    bar.setAttribute("aria-valuenow", row.progress || 0);
    progress.append(bar);
    body.append(progress, el("p", t("progress_hint"), "text-muted fs-8"));
    body.append(
      el(
        "p",
        t("identity") + " " + (row.actorName || row.actor || "—") + " · " + (row.sourceSha || "—"),
        "text-break fs-8"
      )
    );
    if (row.host) body.append(el("p", t("host") + " " + row.host, "text-muted text-break fs-8"));
    body.append(el("p", fmt(row.startedAt) + " → " + fmt(row.finishedAt), "text-muted fs-8"));
    if (row.error) body.append(el("p", App.t(row.error), "text-danger"));
    if (row.status === "unknown") body.append(el("p", t("unknown_help"), "text-warning"));
    for (const key of ["events", "before", "result", "after"]) {
      const section = el("details", "", "mt-4");
      section.dataset.evidence = key;
      section.open = expanded.has(key);
      section.append(el("summary", t(key)), evidence(row[key]));
      body.append(section);
    }
    const actions = el("div", "", "repair-line mt-4");
    actions.append(
      button(t("refresh"), () => open(id)),
      button(t("close"), closeDetails, "btn-light")
    );
    body.append(actions);
    details.replaceChildren(body);
    if (first) revealDetails();
  }
  const filters = el("div", "", "repair-filters mb-4");
  const toolFilter = el("select", "", "form-select form-select-sm"),
    statusFilter = el("select", "", "form-select form-select-sm");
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
      const option = el(
        "option",
        value
          ? t(control === toolFilter ? "tool_" + value : value)
          : t(control === toolFilter ? "all_tools" : "all_statuses")
      );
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
  const historyFilters = () => ({ tool: toolFilter.value, status: statusFilter.value });
  pager = App.ui.dataTable({
    tableId: "admin.repair-history",
    target: tbody,
    mode: "cursor",
    search: true,
    query: historyFilters(),
    isActive: valid,
    fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
      const params = new URLSearchParams({ limit, ...query, ...(numbered ? { page } : cursor ? { cursor } : {}) });
      return (await App.request("/api/admin/core/repair/history?" + params, { signal })).data;
    },
    append: (items, { target }) =>
      items.forEach(row => {
        const tr = el("tr");
        const tool = el("td", t("tool_" + row.tool));
        tool.append(el("div", [row.actorName, row.host].filter(Boolean).join(" · "), "repair-muted"));
        tr.append(tool);
        const status = el("td");
        status.append(badge(row.status));
        const actions = el("td");
        actions.append(button(t("details"), () => open(row.id)));
        tr.append(status, el("td", fmt(row.createdAt)), actions);
        target.append(tr);
      }),
    onError: error => {
      if (valid() && error.name !== "AbortError") App.toast(error.message, true);
    }
  });
  toolFilter.addEventListener("change", () => pager.reload(historyFilters()));
  statusFilter.addEventListener("change", () => pager.reload(historyFilters()));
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
        await refreshState().catch(report);
        if (!valid()) break;
        if (selected) await open(selected).catch(report);
        if (valid()) await pager.refresh();
      } while (dirty && valid());
    } catch (error) {
      if (valid() && error.name !== "AbortError") App.toast(error.message, true);
    } finally {
      refreshing = false;
    }
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lifetime.abort();
    clearInterval(expiryTimer);
    delete host.dataset.repairCenter;
    controllers.forEach(controller => controller.abort());
    pager.destroy();
    App.socket?.off("repair:changed", changed);
    App.socket?.off("core:incidents", incidentChanged);
    App.socket?.off("connect", changed);
    nav.querySelectorAll('[data-bs-toggle="tab"]').forEach(tab => bootstrap.Tab.getInstance(tab)?.dispose());
  };
  const incidentChanged = event => {
    if (!event?.type || event.type === "policy" || event.type?.startsWith?.("auto_")) void changed();
  };
  App.socket?.on("repair:changed", changed);
  App.socket?.on("core:incidents", incidentChanged);
  App.socket?.on("connect", changed);
  App.adminUI?.refresh?.(filters);
  const tool = new URLSearchParams(location.search).get("repairTool");
  if (tool && [...toolFilter.options].some(option => option.value === tool)) {
    search.value = t("tool_" + tool);
    showTab("tools");
  }
  refreshCatalog().catch(report);
  refreshState().catch(report);
  pager.ready.catch(report);
  return dispose;
};
