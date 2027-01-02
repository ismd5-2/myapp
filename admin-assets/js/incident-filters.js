"use strict";

window.incidentFiltersUI = ({ host, node, has, request, getFilters, changed, refresh }) => {
  const t = (key, vars) => App.t(`incidents_v2.${key}`, vars);
  const workspace = key => App.t(["admin_roadmap", key].join("."));
  const icon = name => {
    const element = node("i", "", "ki-outline ki-" + name);
    element.setAttribute("aria-hidden", "true");
    return element;
  };
  let selectId = 0;
  function select(label, choices) {
    const control = node("select", "", "form-select form-select-sm");
    control.setAttribute("aria-label", label);
    control.dataset.uiSelect = "plain";
    control.id = "incident-select-" + ++selectId;
    for (const [value, text] of choices) control.add(new Option(text, value));
    return control;
  }
  function action(label, name, handler) {
    const button = node("button", "", "btn btn-sm btn-icon btn-light");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.append(icon(name));
    button.addEventListener("click", handler);
    return button;
  }

  const params = new URLSearchParams(location.search);
  const group = params.get("group") || "";
  const grouped = !group && params.get("view") !== "records";
  const status = select(App.t("login_security.state"), [
    ["", App.t("frontend.core_platform.all_statuses")],
    ...["active", "open", "investigating", "mitigating", "monitoring", "resolved", "ignored"].map(key => [
      key,
      t("status_" + key)
    ])
  ]);
  const severity = select(App.t("frontend.core_platform.severity"), [
    ["", App.t("frontend.core_platform.all_severities")],
    ...["critical", "error", "warning"].map(key => [key, t("severity_" + key)])
  ]);
  const assignment = select(t("assignment_filter"), [
    ["", t("assignment_all")],
    ...["mine", "unassigned", "overdue"].map(key => [key, t("assignment_" + key)])
  ]);
  const sort = select(workspace("incident_sort"), [
    ["", workspace("incident_recent")],
    ["recurrence", workspace("incident_most_recurring")],
    ["oldest", workspace("incident_oldest")]
  ]);
  sort.value = ["recurrence", "oldest"].includes(params.get("order")) ? params.get("order") : "";

  const search = node("input", "", "form-control form-control-sm");
  search.type = "search";
  search.placeholder = t("search");
  search.maxLength = 100;
  search.setAttribute("aria-label", search.placeholder);
  const searchBox = node("div", "", "incident-search");
  searchBox.append(icon("magnifier"), search);
  const advanced = node("div", "", "incident-advanced");
  advanced.id = "incident-advanced";
  const extra = {};
  for (const key of ["host", "module", "code", "release", "from", "to"]) {
    const label = node("label", t(key), "form-label mb-0");
    const control = node("input", "", "form-control form-control-sm mt-1");
    if (key === "from" || key === "to") {
      control.type = "date";
      control.dataset.uiDate = "date";
    } else control.maxLength = key === "release" ? 40 : 100;
    control.setAttribute("aria-label", t(key));
    extra[key] = control;
    label.append(control);
    advanced.append(label);
  }
  const fields = { status, severity, assignment, q: search, ...extra };
  const setAdvanced = open => {
    advanced.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  const toggle = action(t("filters"), "filter", () => setAdvanced(advanced.hidden));
  toggle.setAttribute("aria-controls", advanced.id);
  const reset = node("button", t("reset_filters"), "btn btn-sm btn-link");
  reset.dataset.incidentReset = "1";
  reset.prepend(icon("cross-circle"));
  reset.addEventListener("click", () => {
    sort.value = "";
    apply({});
  });

  function setValues(values) {
    for (const [name, field] of Object.entries(fields)) {
      const value = values[name] || "";
      if (field._flatpickr) field._flatpickr.setDate(value, false);
      else field.value = value;
      if (field.tagName === "SELECT" && field.selectedIndex < 0) field.value = "";
    }
    setAdvanced(Object.values(extra).some(control => control.value));
  }
  function apply(values) {
    setValues(values);
    return changed();
  }
  setValues(history.state?.adminIncidentFilters || Object.fromEntries(params));
  const quick = node("div", "", "incident-quick");
  quick.setAttribute("role", "group");
  quick.setAttribute("aria-label", t("quick_scope"));
  const metrics = [];
  for (const [key, label, name, filter] of [
    ["open", "active_label", "pulse", {}],
    ["critical", "severity_critical", "information-2", { severity: "critical" }],
    ["overdue", "assignment_overdue", "time", { assignment: "overdue" }],
    ["unassigned", "assignment_unassigned", "people", { assignment: "unassigned" }],
    ["mine", "assignment_mine", "user-tick", { assignment: "mine" }]
  ]) {
    const preset = { status: "active", ...filter };
    const button = node("button", "", "incident-metric");
    button.type = "button";
    button.dataset.incidentQuick = key;
    button.title = t("quick_hint", { filter: t(label) });
    const count = node("strong", "—");
    button.append(icon(name), count, node("span", t(label)));
    button.addEventListener("click", () => apply(button.getAttribute("aria-pressed") === "true" ? {} : preset));
    quick.append(button);
    metrics.push({ key, button, count, preset });
  }

  const views = node("nav", "", "nav nav-line-tabs incident-views");
  views.setAttribute("aria-label", t("view_label"));
  const groups = node("a", workspace("view_groups"), "nav-link");
  const records = node("a", workspace("view_records"), "nav-link");
  groups.prepend(icon("element-11"));
  records.prepend(icon("row-horizontal"));
  const current = grouped ? groups : records;
  current.classList.add("active");
  current.setAttribute("aria-current", "page");
  current.addEventListener("click", event => event.preventDefault());
  views.append(groups, records);
  function link(values, options = {}) {
    const url = new URLSearchParams({ tab: "core", coreTab: "incidents", ...options });
    for (const [key, value] of Object.entries({ ...values, order: sort.value })) if (value) url.set(key, value);
    return "/admin?" + url;
  }
  function sync(values) {
    const active = Object.entries(values).filter(([, value]) => value);
    reset.hidden = !active.length && !sort.value;
    toggle.classList.toggle(
      "active",
      Object.values(extra).some(control => control.value)
    );
    for (const { button, preset } of metrics) {
      const match = active.length === Object.keys(preset).length && active.every(([k, v]) => preset[k] === v);
      button.setAttribute("aria-pressed", String(match));
    }
    groups.href = link(values);
    records.href = link(values, group ? { group } : { view: "records" });
  }
  const results = node("span", "", "incident-total");
  function update(result) {
    for (const { key, count } of metrics) count.textContent = result.summary[key] ?? "—";
    results.textContent = t("record_total", { count: result.recordTotal ?? result.total });
  }

  const savedPath = "/api/admin/core/operations/workspace";
  async function preferences(save, entry) {
    entry.disabled = true;
    try {
      const incidentFilters = getFilters();
      const saved = await request(savedPath, save ? { method: "PUT", body: { incidentFilters } } : {});
      if (!host.isConnected) return;
      if (save) App.toast(workspace("filters_saved"));
      else await apply(saved.incidentFilters || {});
    } catch (error) {
      if (host.isConnected) App.toast(error.message, true);
    } finally {
      entry.disabled = false;
    }
  }
  const menu = App.actionMenu(
    [
      { label: workspace("save_filters"), action: (_, entry) => preferences(true, entry) },
      { label: workspace("use_filters"), action: (_, entry) => preferences(false, entry) },
      has("system.read") && {
        label: App.t("frontend.system.system_alert_email"),
        href: "/admin?tab=logs#system-alert-email"
      }
    ],
    { label: t("list_options"), toggleClass: "btn btn-icon btn-light btn-sm" }
  );
  const more = menu.querySelector("button");
  more.setAttribute("aria-label", more.textContent);
  more.title = more.textContent;
  more.replaceChildren(icon("dots-horizontal"));
  const tools = node("div", "", "incident-tools");
  tools.append(toggle, action(App.t("login_security.refresh"), "arrows-circle", refresh), menu);
  const toolbar = node("div", "", "incident-filters");
  toolbar.append(searchBox, status, severity, assignment, tools);
  const header = node("div", "", "incident-view-line");
  const order = node("div", "", "incident-order");
  order.append(sort);
  header.append(views, results, reset, order);
  if (group) {
    groups.textContent = t("back_to_groups");
    records.textContent = t("in_group");
  } else host.append(quick);
  host.append(toolbar, advanced, header);
  return { status, severity, assignment, search, extra, sort, grouped, group, icon, select, sync, update, link };
};
