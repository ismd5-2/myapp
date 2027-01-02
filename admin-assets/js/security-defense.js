"use strict";

window.renderSecurityDefense = (container, vi, loadBlocklist) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const t = (key, vars) => App.t(`frontend.security_defense.center.${key}`, vars);
  const icon = name => {
    const el = node("i", "", "ki-outline ki-" + name);
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  const levelName = level => (level === "disabled" ? App.t("security_defense.mode_disabled") : t("levels." + level));
  const root = container.closest("[data-admin-root]");
  const sheet = node("link");
  sheet.rel = "stylesheet";
  sheet.href = "/api/admin/assets/css/security-defense.css?v=" + encodeURIComponent(root?.dataset.release || "dev");
  const center = node("div", "", "defense-center");
  const tablist = node("div", "", "nav nav-tabs nav-line-tabs defense-tabs");
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", App.t("frontend.admin.security_defense_center"));
  const content = node("div", "", "tab-content");
  const tabs = {};
  const panes = {};
  let activeTab = "overview";
  let closeRules;
  for (const [id, label, symbol] of [
    ["overview", t("overview"), "element-11"],
    ["quarantines", App.t("frontend.security_defense.quarantined_ips_2"), "shield-cross"],
    ["events", t("events"), "time"],
    ["policy", t("policy"), "setting-2"],
    ["blocklist", App.t("url_blocklist.title"), "shield-slash"]
  ]) {
    const active = id === activeTab;
    const tab = node("button", label, active ? "nav-link active" : "nav-link");
    tab.prepend(icon(symbol));
    tab.type = "button";
    tab.id = "defense-tab-" + id;
    tab.dataset.bsToggle = "tab";
    tab.dataset.bsTarget = "#defense-pane-" + id;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "defense-pane-" + id);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    const pane = node("section", "", active ? "tab-pane active" : "tab-pane");
    pane.id = "defense-pane-" + id;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", tab.id);
    if (!active) pane.dataset.uiInactive = "";
    tablist.append(tab);
    content.append(pane);
    tabs[id] = tab;
    panes[id] = pane;
    tab.addEventListener("hidden.bs.tab", () => {
      if (id === "blocklist") {
        closeRules?.();
        closeRules = null;
        pane.replaceChildren();
      }
      if (id === "quarantines" || id === "events") closeTable(id);
      pane.dataset.uiInactive = "";
      App.ui.unmount(pane);
    });
    tab.addEventListener("shown.bs.tab", () => {
      activeTab = id;
      refresh.hidden = id === "blocklist";
      delete pane.dataset.uiInactive;
      if (id === "blocklist") void openRules();
      if (id === "overview") overview.draw();
      if (id === "quarantines" || id === "events") openTable(id);
      App.adminUI.refresh(pane);
    });
  }
  function showTab(id) {
    bootstrap.Tab.getOrCreateInstance(tabs[id]).show();
    tabs[id].focus();
  }
  async function openRules() {
    const pane = panes.blocklist;
    pane.textContent = App.t("url_blocklist.loading");
    try {
      await loadBlocklist();
      if (!destroyed && activeTab === "blocklist" && !closeRules) closeRules = window.renderUrlBlocklist(pane);
    } catch (error) {
      if (destroyed || activeTab !== "blocklist") return;
      const retry = node("button", App.t("table_presentation.retry"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.onclick = openRules;
      pane.replaceChildren(node("p", error.message), retry);
    }
  }

  const readController = new AbortController();
  const request = async (url, options = {}) => {
    const read = ["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase());
    if (
      !read &&
      (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: readController.signal })) || destroyed)
    )
      throw new DOMException("Cancelled", "AbortError");
    const data = (
      await App.request(
        url,
        read
          ? {
              ...options,
              signal: options.signal ? AbortSignal.any([options.signal, readController.signal]) : readController.signal
            }
          : options
      )
    ).data;
    if (read && destroyed) throw new DOMException("View disposed", "AbortError");
    return data;
  };
  const notify = (...args) => {
    if (!destroyed) App.toast(...args);
  };
  const grants = JSON.parse(root?.dataset.adminGrants || "[]");
  const canWrite = grants.includes("*") || grants.includes("security.write");
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const eventName = value =>
    ({
      "admin.granted": App.t("frontend.security_defense.admin_role_granted"),
      "admin.email": App.t("frontend.security_defense.email_changed_by_admin"),
      "twofactor.disabled": App.t("frontend.security_defense.2fa_disabled"),
      "twofactor.failed": App.t("frontend.security_defense.failed_2fa_verification"),
      "login.failed": App.t("frontend.security_defense.failed_sign_in"),
      "key.privileged": App.t("frontend.security_defense.privileged_api_key_created"),
      "key.limited": App.t("frontend.security_defense.api_key_over_quota"),
      "integration.rejected": App.t("frontend.security_defense.webhook_request_rejected"),
      "quarantine.request": App.t("frontend.security_defense.quarantined_request"),
      "ip.quarantined": App.t("frontend.security_defense.ip_quarantined"),
      "ip.released": App.t("frontend.security_defense.ip_released"),
      "ip.edge_pending": App.t("frontend.security_defense.edge_escalation_pending"),
      "ip.edge_confirmed": App.t("frontend.security_defense.edge_escalation_confirmed"),
      "ip.edge_expired": App.t("frontend.security_defense.edge_escalation_expired"),
      "attack.critical": App.t("frontend.security_defense.attack_critical"),
      "attack.detected": App.t("frontend.security_defense.attack_detected"),
      "traffic.suspicious": App.t("frontend.security_defense.traffic_suspicious"),
      "cloudflare.under_attack_enabled": App.t("frontend.security_defense.cloudflare_under_attack_enabled"),
      "cloudflare.under_attack_disabled": App.t("frontend.security_defense.cloudflare_under_attack_disabled")
    })[value] || value;
  const messageText = value =>
    ({
      "security_defense.sensitive_path_quarantine": App.t("security_defense.sensitive_path_quarantine"),
      "Automatic quarantine expired": App.t("frontend.security_defense.automatic_quarantine_expired"),
      "Quarantine released by administrator": App.t("frontend.security_defense.quarantine_released_by_administrator"),
      "Critical traffic anomaly detected": App.t("frontend.security_defense.critical_traffic_anomaly_detected"),
      "Attack pattern detected": App.t("frontend.security_defense.attack_pattern_detected"),
      "Suspicious traffic anomaly detected": App.t("frontend.security_defense.suspicious_traffic_anomaly_detected"),
      "Cloudflare Under Attack mode enabled automatically": App.t(
        "frontend.security_defense.cloudflare_under_attack_mode_enabled_automatically"
      ),
      "Cloudflare Under Attack mode disabled after stable recovery": App.t(
        "frontend.security_defense.cloudflare_under_attack_mode_disabled_after_stable_recovery"
      )
    })[value] || value;
  const reasonText = value =>
    ({
      "Manual administrator quarantine": t("manual_reason"),
      "security_defense.sensitive_path_quarantine": App.t("security_defense.sensitive_path_quarantine"),
      "Repeated authentication failures and abusive traffic": App.t(
        "frontend.security_defense.repeated_authentication_failures_and_abusive_traffic"
      ),
      "High request rate across many routes": App.t("frontend.security_defense.high_request_rate_across_many_routes"),
      "Excessive abusive traffic": App.t("frontend.security_defense.excessive_abusive_traffic")
    })[value] || value;
  const badge = (text, kind = "secondary") => node("span", text, "badge badge-light-" + kind);
  const input = (value = "", type = "text") => {
    const el = document.createElement("input");
    el.type = type;
    el.value = value ?? "";
    el.className = "form-control";
    return el;
  };
  let fieldId = 0;
  const field = (label, control, cls = "col-md-6", hint = "") => {
    const col = node("div", "", cls);
    const caption = node("label", label, "form-label fw-semibold");
    control.id ||= "defense-field-" + ++fieldId;
    caption.htmlFor = control.id;
    col.append(caption, control);
    if (hint) col.append(node("div", hint, "form-text"));
    return col;
  };
  const tableShell = headers => {
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const thead = node("thead");
    const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    thead.append(tr);
    const body = node("tbody");
    table.append(thead, body);
    wrap.append(table);
    return { wrap, body, headers };
  };

  let destroyed = false;
  let current = null;
  let summaryController = null;
  let summaryGeneration = 0;
  let metricsVersion = 0;
  let formsReady = false;
  let limitSettings = null;
  let limitDirty = false;
  const socket = App.socket;
  const header = node("div", "", "admin-view-heading defense-heading");
  header.dataset.defenseToolbar = "1";
  const title = node("div", "", "me-auto");
  const name = node("div", "", "defense-line");
  const mode = node("span", "", "defense-mode");
  name.append(node("h2", App.t("frontend.admin.security_defense_center"), "fs-2 fw-bold mb-0"), mode);
  const meta = node("div", "", "defense-meta");
  const connection = node("span", "", "defense-connection");
  const scope = node("span");
  const updateConnection = () => {
    connection.dataset.connected = String(Boolean(socket?.connected));
    connection.textContent = socket?.connected ? t("connected") : t("disconnected");
  };
  updateConnection();
  meta.append(connection, scope);
  title.append(name, meta);
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.prepend(icon("arrows-circle"));
  refresh.type = "button";
  header.append(title);
  if (grants.some(grant => ["*", "updates.read", "updates.write"].includes(grant))) {
    const packages = node("a", App.t("packages.security"), "btn btn-sm btn-light");
    packages.href = "/admin?tab=core&coreTab=packages&packageFilter=risks";
    packages.prepend(icon("security-check"));
    header.append(packages);
  }
  header.append(refresh);
  const loadStatus = node("div", "", "defense-caption");
  loadStatus.dataset.defenseStatus = "1";
  loadStatus.setAttribute("role", "status");
  center.append(header, tablist, loadStatus, content);
  container.replaceChildren(sheet, center);
  bootstrap.Tab.getOrCreateInstance(tabs.overview);

  const overview = window.createDefenseOverview({
    node,
    icon,
    t,
    fmt,
    vi,
    showTab,
    levelName,
    providerStatus,
    mode,
    scope,
    scoreLabel: App.t("frontend.security_defense.threat_score")
  });
  panes.overview.append(overview.host);
  const controls = node("div", "", "row g-5 mb-5");
  panes.policy.append(controls);

  const settingsCard = node("div", "", "card border border-gray-200 h-100");
  const settingsHead = node("div", "", "card-header border-0 pt-5");
  settingsHead.append(node("h3", App.t("frontend.security_defense.automatic_policy"), "card-title fw-bold"));
  const settingsBody = node("div", "", "card-body pt-2");
  const settingsForm = document.createElement("form");
  settingsForm.dataset.editModal = "admin.edit";
  settingsBody.append(settingsForm);
  settingsCard.append(settingsHead, settingsBody);
  const settingsCol = node("div", "", "col-xl-6");
  settingsCol.append(settingsCard);
  controls.append(settingsCol);

  const cfCard = node("div", "", "card border border-gray-200 h-100");
  const cfHead = node("div", "", "card-header border-0 pt-5");
  cfHead.append(node("h3", App.t("frontend.security_defense.cloudflare_edge_defense"), "card-title fw-bold"));
  const cfBody = node("div", "", "card-body pt-2");
  const cfForm = document.createElement("form");
  cfForm.dataset.editModal = "admin.edit";
  cfBody.append(cfForm);
  const cfStatus = node("div", "", "text-muted text-break fs-7 mb-4");
  cfStatus.dataset.defenseCloudflareStatus = "1";
  cfBody.prepend(cfStatus);
  cfCard.append(cfHead, cfBody);
  const cfCol = node("div", "", "col-xl-6");
  cfCol.append(cfCard);
  controls.append(cfCol);

  const limitsCard = node("details", "", "card border border-gray-200 mb-6");
  const limitsHead = node("summary", App.t("security_defense.request_limits"), "px-6 py-4 fs-4 fw-bold cursor-pointer");
  const limitsBody = node("div", "", "card-body pt-2");
  limitsBody.append(node("p", App.t("security_defense.request_limits_admin"), "text-muted fs-7 mb-4"));
  const limitsForm = node("form");
  limitsForm.dataset.defenseRequestLimits = "1";
  const limitsGrid = node("div", "", "row g-4");
  const limitActions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-5");
  const defaultsButton = node("button", App.t("security_defense.request_limits_defaults"), "btn btn-sm btn-light");
  defaultsButton.type = "button";
  const saveLimits = node("button", App.t("frontend.security_defense.save_policy"), "btn btn-sm btn-primary");
  saveLimits.type = "submit";
  if (canWrite) {
    limitActions.append(defaultsButton, saveLimits);
    limitsForm.dataset.editModal = "admin.edit";
  }
  const observe = node("input");
  observe.type = "checkbox";
  observe.disabled = !canWrite;
  const observeLabel = node("label", "", "form-label");
  observeLabel.append(observe, document.createTextNode(App.t("frontend.security_defense.observe_proposed_limits")));
  const previousPolicy = node("select", "", "form-select");
  previousPolicy.setAttribute("aria-label", t("revision"));
  previousPolicy.disabled = !canWrite;
  const nodeStatus = node("div", "", "mt-3 text-break");
  limitsForm.append(observeLabel, limitsGrid, field(t("revision"), previousPolicy, "col-12"), limitActions);
  limitsBody.append(nodeStatus);
  limitsBody.append(limitsForm);
  limitsCard.append(limitsHead, limitsBody);
  panes.policy.append(limitsCard);
  const emergencyCard = node("section", "", "defense-box defense-emergency");
  emergencyCard.hidden = true;
  const emergencyBody = node("div", "", "defense-gates");
  const comparison = node("details");
  const trend = node("div", "", "defense-comparison");
  comparison.append(node("summary", App.t("frontend.security_defense.error_rates_before_and_after_changes")), trend);
  emergencyCard.append(node("h3", App.t("frontend.security_defense.emergency_controls")), emergencyBody, comparison);
  panes.overview.append(emergencyCard);
  function renderEmergency(data) {
    emergencyCard.hidden = false;
    emergencyBody.replaceChildren();
    for (const gate of data.emergency || []) {
      const label =
        gate.feature === "registration"
          ? App.t("frontend.security_defense.public_registration")
          : App.t("frontend.security_defense.file_manager_upload");
      const row = node("div", "", "defense-gate");
      const info = node("div", "", "me-auto");
      info.append(
        node("strong", label),
        node(
          "div",
          gate.active ? t("paused", { until: fmt(gate.until) }) : App.t("frontend.security_defense.open"),
          gate.active ? "text-warning" : "text-success"
        )
      );
      row.append(icon(gate.feature === "registration" ? "people" : "cloud"), info);
      if (canWrite && (grants.includes("*") || grants.includes("settings.write"))) {
        const button = node(
          "button",
          gate.active ? App.t("frontend.security_defense.reopen") : App.t("frontend.security_defense.pause"),
          gate.active ? "btn btn-sm btn-light-success" : "btn btn-sm btn-light"
        );
        button.type = "button";
        button.onclick = async () => {
          button.disabled = true;
          try {
            const value = gate.active
              ? 0
              : await App.prompt(App.t("frontend.security_defense.pause_for_how_many_minutes_1_1440"), "15");
            if (value === null || value === undefined) return;
            const minutes = Number(value);
            if (!Number.isInteger(minutes) || minutes > 1440 || minutes < (gate.active ? 0 : 1))
              throw Error(App.t("errors.validation"));
            if (!(await App.confirm([label, button.textContent, minutes ? t("duration", { minutes }) : ""].join(" "))))
              return;
            await request("/api/admin/security-defense/emergency/" + gate.feature, {
              method: "PUT",
              body: { minutes, revision: gate.revision }
            });
            notify(label + " · " + button.textContent);
            await load();
          } catch (error) {
            if (error.name !== "AbortError") notify(error.message, true);
          } finally {
            button.disabled = false;
          }
        };
        row.append(button);
      }
      emergencyBody.append(row);
    }
    trend.replaceChildren();
    const missing = App.t("frontend.security_defense.insufficient_data");
    if (!data.deploymentData) trend.append(node("p", t("deploy") + " · " + missing));
    else if (!data.markers?.length) trend.append(node("p", missing));
    for (const marker of data.markers || []) {
      const row = node(
        "div",
        [fmt(marker.at), marker.kind === "deploy" ? t("deploy") : t("policy"), marker.label].join(" · "),
        "mb-3"
      );
      for (const [title, value] of [
        [App.t("frontend.security_defense.before"), marker.before],
        [App.t("frontend.security_defense.after"), marker.after]
      ]) {
        const point = node("div", title + " · " + (value == null ? missing : value.toFixed(1) + "%"));
        if (value != null) {
          const bar = node("meter");
          bar.max = 100;
          bar.value = value;
          bar.setAttribute("aria-label", title);
          point.append(bar);
        }
        row.append(point);
      }
      trend.append(row);
    }
  }

  const quarantineCard = node("div", "", "card border border-gray-200 mb-6");
  const quarantineHead = node("div", "", "card-header border-0 pt-5");
  const qTitle = node("h3", App.t("frontend.security_defense.quarantined_ips"), "card-title fw-bold");
  quarantineHead.append(qTitle);
  const quarantineBody = node("div", "", "card-body pt-0");
  const disabledHint = node("p", t("inactive_local"), "alert alert-light-warning text-warning");
  disabledHint.hidden = true;
  quarantineCard.append(quarantineHead, quarantineBody);
  panes.quarantines.append(quarantineCard);

  const eventCard = node("div", "", "card border border-gray-200");
  const eventHead = node("div", "", "card-header border-0 pt-5");
  eventHead.append(node("h3", App.t("frontend.security_defense.defense_timeline"), "card-title fw-bold"));
  const eventBody = node("div", "", "card-body pt-0");
  eventCard.append(eventHead, eventBody);
  panes.events.append(eventCard);

  const quarantineTable = tableShell([
    "IP",
    App.t("frontend.security_defense.reason"),
    App.t("frontend.security_defense.score"),
    App.t("mode"),
    App.t("login_security.expires"),
    App.t("login_security.actions")
  ]);
  quarantineTable.body.dataset.defenseQuarantines = "1";
  quarantineBody.append(quarantineTable.wrap);

  const eventTable = tableShell([
    App.t("frontend.core_platform.event"),
    App.t("frontend.security_defense.level"),
    "IP",
    App.t("frontend.security_defense.score"),
    App.t("frontend.security_defense.message"),
    App.t("login_security.time")
  ]);
  eventTable.body.dataset.defenseEvents = "1";
  eventBody.append(eventTable.wrap);

  function switchControl(labelText) {
    const wrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
    const check = input("", "checkbox");
    check.className = "form-check-input";
    wrap.append(check, node("span", labelText, "form-check-label fw-semibold"));
    return { wrap, check };
  }

  const localEnabled = switchControl(App.t("frontend.security_defense.enable_security_defense"));
  const autoLocal = switchControl(App.t("frontend.security_defense.automatic_local_throttle_quarantine"));
  const perIpRps = input("", "number");
  const globalRps = input("", "number");
  const quarantineMinutes = input("", "number");
  const recoveryMinutes = input("", "number");
  for (const [control, min, max] of [
    [perIpRps, 2, 1000],
    [globalRps, 10, 100000],
    [quarantineMinutes, 1, 1440],
    [recoveryMinutes, 1, 180]
  ]) {
    control.min = min;
    control.max = max;
    control.required = true;
  }
  const allowlist = document.createElement("textarea");
  allowlist.className = "form-control";
  allowlist.rows = 3;
  allowlist.placeholder = App.t("frontend.security_defense.one_ip_per_line");

  const localGrid = node("div", "", "row g-4");
  const switches = node("div", "", "col-12 d-flex flex-column gap-3");
  switches.append(localEnabled.wrap, autoLocal.wrap);
  localGrid.append(
    switches,
    field(t("per_ip"), perIpRps, "col-md-6"),
    field(App.t("frontend.security_defense.global_rps"), globalRps, "col-md-6"),
    field(App.t("frontend.security_defense.quarantine_minutes"), quarantineMinutes, "col-md-6"),
    field(App.t("frontend.security_defense.stable_recovery_minutes"), recoveryMinutes, "col-md-6"),
    field(App.t("frontend.security_defense.ip_allowlist"), allowlist, "col-12")
  );
  const saveLocal = node("button", App.t("frontend.security_defense.save_policy"), "btn btn-sm btn-primary");
  saveLocal.type = "submit";
  const resetBaseline = node("button", App.t("frontend.security_defense.reset_baseline"), "btn btn-sm btn-light");
  resetBaseline.type = "button";
  settingsForm.dataset.defenseSettings = "1";
  settingsForm.append(localGrid, node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-5"));
  settingsForm.lastElementChild.append(resetBaseline, saveLocal);

  const cfEnabled = switchControl(App.t("frontend.security_defense.enable_cloudflare_integration"));
  const cfAuto = switchControl(App.t("frontend.security_defense.auto_enable_under_attack_on_critical"));
  const cfEdge = switchControl(App.t("frontend.security_defense.mirror_quarantined_ips_to_cloudflare"));
  const cfEscalate = switchControl(App.t("frontend.security_defense.edge_escalation_enabled"));
  const escalationThreshold = input("", "number");
  escalationThreshold.min = "1";
  escalationThreshold.max = "10000";
  escalationThreshold.required = true;
  const escalationMinutes = input("", "number");
  escalationMinutes.min = "1";
  escalationMinutes.max = "1440";
  escalationMinutes.required = true;
  const zoneId = input();
  zoneId.placeholder = App.t("frontend.security_defense.32_character_zone_id");
  const apiToken = input("", "password");
  apiToken.autocomplete = "new-password";
  apiToken.placeholder = App.t("frontend.security_defense.leave_blank_to_keep_current_token");
  const edgeMode = document.createElement("select");
  edgeMode.className = "form-select";
  for (const [value, label] of [
    ["managed_challenge", App.t("frontend.security_defense.managed_challenge")],
    ["block", App.t("frontend.security_defense.block")]
  ]) {
    const option = node("option", label);
    option.value = value;
    edgeMode.append(option);
  }

  cfForm.dataset.defenseCloudflare = "1";
  const cfGrid = node("div", "", "row g-4");
  const cfSwitches = node("div", "", "col-12 d-flex flex-column gap-3");
  cfSwitches.append(cfEnabled.wrap, cfAuto.wrap, cfEdge.wrap, cfEscalate.wrap);
  cfGrid.append(
    cfSwitches,
    field(App.t("frontend.security_defense.zone_id"), zoneId, "col-12"),
    field(App.t("frontend.security_defense.api_token"), apiToken, "col-12"),
    field(App.t("frontend.security_defense.ip_action"), edgeMode, "col-12"),
    field(App.t("frontend.security_defense.edge_escalation_threshold"), escalationThreshold, "col-md-6"),
    field(App.t("frontend.security_defense.edge_escalation_minutes"), escalationMinutes, "col-md-6"),
    node("div", App.t("frontend.security_defense.edge_escalation_zone_scope"), "col-12 form-text")
  );
  const saveCf = node("button", App.t("frontend.security_defense.save_cloudflare"), "btn btn-sm btn-primary");
  saveCf.type = "submit";
  const testCf = node("button", App.t("frontend.admin_operations.test_connection"), "btn btn-sm btn-light-primary");
  testCf.type = "button";
  const underAttack = node(
    "button",
    App.t("frontend.security_defense.enable_under_attack"),
    "btn btn-sm btn-light-danger"
  );
  underAttack.type = "button";
  cfForm.append(cfGrid, node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-5"));
  cfForm.lastElementChild.append(testCf, underAttack, saveCf);

  const manualWrap = node("details", "", "defense-manual mb-4");
  manualWrap.append(node("summary", App.t("frontend.security_defense.quarantine_ip")));
  const manualForm = document.createElement("form");
  const manualGrid = node("div", "", "row g-3 align-items-end mt-2");
  const manualIp = input();
  manualIp.placeholder = "203.0.113.10";
  manualIp.required = true;
  const manualMinutes = input("30", "number");
  manualMinutes.required = true;
  manualMinutes.min = "1";
  manualMinutes.max = "1440";
  const manualMode = document.createElement("select");
  manualMode.className = "form-select";
  for (const [value, label] of [
    ["local", App.t("frontend.security_defense.local_only")],
    ["managed_challenge", App.t("frontend.security_defense.cloudflare_managed_challenge")],
    ["block", App.t("frontend.security_defense.cloudflare_block")]
  ]) {
    const option = node("option", label);
    option.value = value;
    manualMode.append(option);
  }
  const manualReason = input();
  manualReason.maxLength = 500;
  manualReason.placeholder = App.t("frontend.security_defense.quarantine_reason");
  const submitQ = node("button", App.t("frontend.security_defense.quarantine_ip"), "btn btn-sm btn-danger");
  submitQ.type = "submit";
  manualGrid.append(
    field("IP", manualIp, "col-md-5"),
    field(App.t("minutes"), manualMinutes, "col-md-3"),
    field(App.t("mode"), manualMode, "col-md-4"),
    field(App.t("frontend.security_defense.reason"), manualReason, "col-md-8")
  );
  const actionCol = node("div", "", "col-md-4 text-end");
  actionCol.append(submitQ);
  manualGrid.append(actionCol);
  manualForm.dataset.defenseManual = "1";
  manualForm.append(manualGrid);
  manualWrap.append(manualForm);
  if (canWrite) quarantineBody.prepend(manualWrap);
  quarantineBody.prepend(disabledHint);

  function eventColor(value) {
    return (
      { info: "secondary", suspicious: "warning", attack: "danger", critical: "danger", recovery: "info" }[value] ||
      "secondary"
    );
  }

  function providerStatus(cf) {
    return cf.actionStatus === "pending" || cf.actionStatus === "unknown"
      ? App.t("security_defense.provider_pending")
      : cf.actionStatus === "error"
        ? App.t("security_defense.provider_error")
        : cf.actionStatus === "confirmed"
          ? App.t("security_defense.provider_confirmed")
          : App.t("security_defense.provider_unverified");
  }

  let changingProtection = false;
  function updateProvider(cf = {}) {
    const status = providerStatus(cf);
    cfStatus.textContent = App.t("security_defense.provider_state", {
      status,
      level: cf.observedSecurityLevel || "—",
      at: fmt(cf.observedAt)
    });
    if (cf.observedSecurityLevel === "under_attack" && !cf.managedUnderAttack)
      cfStatus.append(" · " + App.t("security_defense.provider_external"));
    underAttack.textContent = cf.managedUnderAttack
      ? App.t("frontend.security_defense.disable_under_attack")
      : App.t("frontend.security_defense.enable_under_attack");
    underAttack.className = cf.managedUnderAttack ? "btn btn-sm btn-light-success" : "btn btn-sm btn-light-danger";
    underAttack.disabled =
      !canWrite ||
      changingProtection ||
      ["pending", "unknown"].includes(cf.actionStatus) ||
      (cf.observedSecurityLevel === "under_attack" && !cf.managedUnderAttack);
  }

  function fillForms(data) {
    if (!dirtyForms.has(settingsForm)) {
      const s = data.settings;
      localEnabled.check.checked = s.enabled;
      autoLocal.check.checked = s.autoLocal;
      perIpRps.value = s.perIpRps;
      globalRps.value = s.globalRps;
      quarantineMinutes.value = s.quarantineMinutes;
      recoveryMinutes.value = s.recoveryMinutes;
      allowlist.value = (s.allowlist || []).join("\n");
    }
    if (dirtyForms.has(cfForm)) return;
    const cf = data.cloudflare;
    cfEnabled.check.checked = cf.enabled;
    cfAuto.check.checked = cf.autoUnderAttack;
    cfEdge.check.checked = cf.edgeQuarantine;
    cfEscalate.check.checked = cf.escalateBlockedRequests;
    escalationThreshold.value = cf.escalationThreshold;
    escalationMinutes.value = cf.escalationMinutes;
    zoneId.value = cf.zoneId || "";
    edgeMode.value = cf.edgeMode || "managed_challenge";
    apiToken.placeholder = cf.hasToken
      ? App.t("frontend.security_defense.token_saved_leave_blank_to_keep")
      : App.t("frontend.security_defense.cloudflare_api_token");
  }

  function fillRequestLimits(settings) {
    if (!settings?.limits?.length) return;
    observe.disabled = previousPolicy.disabled = saveLimits.disabled = defaultsButton.disabled = !canWrite;
    limitSettings = settings;
    limitDirty = false;
    observe.checked = Boolean(settings.proposal);
    previousPolicy.replaceChildren(new Option(App.t("frontend.security_defense.current_policy"), ""));
    for (const row of [...(settings.history || [])].reverse())
      previousPolicy.append(
        new Option(App.t("frontend.security_defense.restore_revision") + row.revision, row.revision)
      );
    limitsGrid.replaceChildren();
    const fields = [
      ["requests", App.t("security_defense.request_limit_requests"), settings.maxRequests],
      ["windowMinutes", App.t("security_defense.request_limit_minutes"), settings.maxWindowMinutes]
    ];
    for (const policy of settings.limits) {
      const col = node("div", "", "col-12 col-md-6");
      const group = node("fieldset", "", "border rounded h-100 p-3");
      group.append(node("legend", App.t(`security_defense.request_limit_scopes.${policy.scope}`), "fs-6 fw-semibold"));
      const row = node("div", "", "row gx-3 gy-2");
      for (const [name, label, max] of fields) {
        const control = input(settings.proposal?.[policy.scope]?.[name] ?? policy[name], "number");
        control.id = "defense-limit-" + policy.scope + "-" + name;
        control.name = policy.scope + "." + name;
        control.min = 1;
        control.max = max;
        control.required = true;
        control.readOnly = !canWrite;
        row.append(field(label, control, "col-6"));
      }
      group.append(row);
      col.append(group);
      limitsGrid.append(col);
    }
  }

  const levels = ["critical", "attack", "suspicious", "recovery", "info"];
  const tables = {
    quarantines: {
      ...quarantineTable,
      key: "source",
      values: ["automatic", "manual"],
      label: t("all_sources"),
      searchLabel: t("find_ip"),
      emptyLabel: App.t("frontend.security_defense.no_quarantined_ips"),
      append: renderQuarantines,
      query: {}
    },
    events: {
      ...eventTable,
      key: "level",
      values: levels,
      label: t("all_levels"),
      searchLabel: t("find_event"),
      emptyLabel: App.t("frontend.security_defense.no_defense_events_yet"),
      append: renderEvents,
      query: {}
    }
  };
  let pager;
  function openTable(id) {
    const table = tables[id];
    const { key, values, label, body, wrap, query, emptyLabel, searchLabel, append } = table;
    const toolbar = node("div", "", "defense-filters");
    table.toolbar = toolbar;
    const select = node("select", "", "form-select form-select-sm");
    select.id = "defense-filter-" + key;
    const caption = node("label", label, "visually-hidden");
    caption.htmlFor = select.id;
    select.append(new Option(label, ""));
    for (const value of values) select.append(new Option(key === "level" ? levelName(value) : t(value), value));
    select.value = query[key] || "";
    const reset = node("button", t("reset"), "btn btn-sm btn-light");
    reset.type = "button";
    reset.dataset.defenseReset = id;
    wrap.before(toolbar);
    pager = App.ui.dataTable({
      tableId: id === "events" ? "admin.security-events" : "admin.security-quarantines",
      emptyLabel,
      target: body,
      mode: "cursor",
      search: true,
      query,
      searchLabel,
      isActive: () => !destroyed && activeTab === id && body.isConnected,
      fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
        const params = new URLSearchParams({ limit, ...filters, ...(numbered ? { page } : cursor ? { cursor } : {}) });
        return request("/api/admin/security-defense/" + id + "?" + params, { signal });
      },
      append
    });
    const search = wrap.parentElement.querySelector('input[type="search"]');
    search.classList.remove("mb-3", "mw-350px");
    const choice = node("div");
    choice.append(caption, select);
    toolbar.append(search, choice, reset);
    const ipFilter = node("button", query.ip, "btn btn-sm btn-light-primary defense-ip-filter");
    if (query.ip) {
      ipFilter.type = "button";
      toolbar.append(ipFilter);
      ipFilter.append(icon("cross"));
      ipFilter.setAttribute("aria-label", t("clear_ip", { ip: query.ip }));
      ipFilter.onclick = () => apply("");
    }
    function apply(ip, q = search.value.trim()) {
      ipFilter.hidden = !ip;
      void pager.reload({ q, ...(ip ? { ip } : {}), ...(select.value ? { [key]: select.value } : {}) });
    }
    select.onchange = () => apply(pager.getQuery().ip);
    reset.onclick = () => {
      select.value = "";
      apply("", "");
      search.focus();
    };
  }
  function closeTable(id) {
    const table = tables[id];
    table.query = { ...pager.getQuery(), q: table.toolbar.querySelector("input[type=search]").value.trim() };
    pager.destroy();
    pager = null;
    table.toolbar.remove();
    table.toolbar = null;
    table.body.replaceChildren();
  }
  function viewIp(ip) {
    const button = node("button", ip, "defense-ip font-monospace");
    button.type = "button";
    button.title = t("inspect_events", { ip });
    button.setAttribute("aria-label", button.title);
    button.append(icon("arrow-right"));
    button.onclick = () => {
      tables.events.query = { ip };
      showTab("events");
    };
    return button;
  }
  function labelCells(tr, headers) {
    for (const [index, cell] of Array.from(tr.cells).entries()) cell.dataset.label = headers[index];
  }

  function renderQuarantines(items, { target }) {
    for (const item of items) {
      const tr = node("tr");
      tr.dataset.defenseQuarantine = String(item._id);
      const ip = node("td");
      ip.append(viewIp(item.ip), node("div", t(item.source === "manual" ? "manual" : "automatic"), "defense-caption"));
      tr.append(ip);
      tr.append(node("td", reasonText(item.reason) || "—", "text-muted text-break mw-300px"));
      const score = node("td");
      score.append(badge(String(item.score || 0), item.score >= 90 ? "danger" : "warning"));
      tr.append(score);
      const mode = node("td");
      mode.append(
        badge(
          item.mode === "block"
            ? App.t("frontend.security_defense.block")
            : item.mode === "managed_challenge"
              ? App.t("frontend.security_defense.managed_challenge")
              : App.t("frontend.security_defense.local_only"),
          item.mode === "block" ? "danger" : item.mode === "managed_challenge" ? "warning" : "secondary"
        )
      );
      if (item.edgePending) mode.append(node("div", App.t("security_defense.edge_pending"), "text-warning fs-8 mt-1"));
      else if (item.edgeError)
        mode.append(node("div", App.t("security_defense.edge_fallback"), "text-warning fs-8 mt-1"));
      tr.append(mode, node("td", fmt(item.expiresAt), "text-nowrap"));
      const actions = node("td");
      if (canWrite) {
        actions.append(
          App.actionMenu(
            [
              {
                label: App.t("frontend.security_defense.release"),
                action: async () => {
                  try {
                    if (!(await App.confirm(App.t("frontend.security_defense.release") + " · " + item.ip))) return;
                    await request("/api/admin/security-defense/quarantine/release", {
                      method: "POST",
                      body: { ip: item.ip, expectedId: String(item._id), expectedRevision: item.revision || 0 }
                    });
                    notify(App.t("frontend.security_defense.ip_released"));
                    await refreshAll();
                  } catch (error) {
                    if (error.name !== "AbortError") notify(error.message, true);
                  }
                }
              }
            ],
            { label: App.t("login_security.actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      labelCells(tr, quarantineTable.headers);
      target.append(tr);
    }
  }

  function renderEvents(items, { target }) {
    for (const item of items) {
      const tr = node("tr");
      tr.dataset.defenseEvent = String(item._id);
      tr.append(node("td", eventName(item.type), "fw-bold"));
      const levelCell = node("td");
      levelCell.append(badge(levelName(item.level), eventColor(item.level)));
      tr.append(levelCell, node("td", item.ip || "—", "font-monospace fs-7"), node("td", String(item.score || 0)));
      tr.append(
        node(
          "td",
          item.type === "quarantine.request"
            ? [
                App.t("frontend.security_defense.quarantined_request"),
                reasonText(item.message),
                item.requestId,
                item.metadata?.endpointGroup,
                item.metadata?.rule,
                item.metadata?.host
              ]
                .filter(Boolean)
                .join(" · ")
            : messageText(reasonText(item.message)) || "—",
          "text-muted text-break mw-300px"
        ),
        node("td", fmt(item.createdAt), "text-nowrap")
      );
      const cell = tr.children[4];
      if (item.type !== "quarantine.request" && item.requestId)
        cell.append(node("div", item.requestId, "font-monospace fs-8 mt-1"));
      if (item.occurrences) cell.append(node("div", "× " + item.occurrences));
      if (item.lastSeenAt && item.lastSeenAt !== item.createdAt)
        cell.append(
          node("div", App.t("frontend.security_defense.quarantine_last_seen") + " · " + fmt(item.lastSeenAt))
        );
      const targetKind =
        item.type === "quarantine.request" && item.metadata?.quarantineId ? "quarantine" : item.metadata?.kind;
      const grant = {
        user: "users.write",
        key: "api.write",
        integration: "settings.write",
        quarantine: "security.write"
      }[targetKind];
      if (canWrite && grant && (grants.includes("*") || grants.includes(grant))) {
        const label = {
          user: App.t("frontend.security_defense.sign_out_all_sessions"),
          key: App.t("frontend.security_defense.revoke_api_key"),
          integration: App.t("frontend.security_defense.pause_webhook_for_15_minutes"),
          quarantine: App.t("frontend.security_defense.release_quarantine")
        }[targetKind];
        const button = node("button", label, "btn btn-sm btn-light-danger");
        button.type = "button";
        button.onclick = async () => {
          button.disabled = true;
          try {
            const url = "/api/admin/security-defense/events/" + item._id + "/action";
            const scope = await request(url);
            if (!(await App.confirm(label + " · " + scope.target))) return;
            await request(url, { method: "POST", body: scope });
            notify(label + " · " + scope.target);
            await refreshAll();
          } catch (error) {
            if (error.name !== "AbortError") notify(error.message, true);
          } finally {
            button.disabled = false;
          }
        };
        cell.append(button);
      }
      labelCells(tr, eventTable.headers);
      target.append(tr);
    }
  }

  const dirtyForms = new Set();
  for (const form of [settingsForm, cfForm]) {
    const mark = () => dirtyForms.add(form);
    form.addEventListener("input", mark);
    form.addEventListener("change", mark);
  }

  function acceptSummary(data, fromHttp = false) {
    if (destroyed || !data?.state || !data.metrics) return;
    current = data;
    disabledHint.hidden = data.settings.enabled;
    overview.update(data);
    if (!formsReady || fromHttp) fillForms(data);
    if (!formsReady && canWrite) {
      for (const form of [settingsForm, cfForm, manualForm])
        for (const control of form.elements) control.disabled = false;
    }
    formsReady = true;
    updateProvider(data.cloudflare);
  }

  async function load() {
    if (destroyed) return;
    summaryController?.abort();
    const controller = new AbortController();
    summaryController = controller;
    const generation = ++summaryGeneration,
      version = metricsVersion;
    refresh.disabled = true;
    if (!formsReady) loadStatus.textContent = App.t("frontend.security_defense.loading_snapshot");
    try {
      const data = await request("/api/admin/security-defense?summary=1", { signal: controller.signal });
      if (destroyed || generation !== summaryGeneration) return;
      if (!limitDirty && data.requestLimits?.revision !== limitSettings?.revision)
        fillRequestLimits(data.requestLimits);
      renderEmergency(data);
      const rows = data.defenseNodes || [];
      nodeStatus.replaceChildren(
        ...rows.map(row => {
          const stale =
            row.draining ||
            Date.now() - Date.parse(row.lastSeenAt) >= 20000 ||
            row.defenseRevision !== data.requestLimits?.revision;
          const status = stale
            ? App.t("frontend.security_defense.out_of_sync")
            : App.t("frontend.security_defense.in_sync");
          const count = Object.values(row.defenseObserved || {}).reduce((a, b) => a + b, 0);
          return node(
            "p",
            [
              row.host,
              row.defenseRevision ?? "—",
              status,
              App.t("frontend.security_defense.over_proposed_limit") + count
            ].join(" · ")
          );
        })
      );
      if (!rows.length) nodeStatus.textContent = App.t("frontend.security_defense.no_server_data_available");
      if (version === metricsVersion) acceptSummary(data, true);
      loadStatus.replaceChildren();
    } catch (error) {
      if (destroyed || controller.signal.aborted || generation !== summaryGeneration) return;
      const retry = node("button", App.t("frontend.security_defense.retry_snapshot"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.dataset.defenseRetry = "1";
      retry.addEventListener("click", () => void load());
      loadStatus.replaceChildren(node("span", error.message, "me-3"), retry);
    } finally {
      if (generation === summaryGeneration) refresh.disabled = false;
    }
  }

  async function refreshAll() {
    if (destroyed) return;
    await Promise.all([load(), pager?.refresh()]);
  }

  const markLimitDirty = () => {
    limitDirty = true;
  };
  limitsForm.addEventListener("change", markLimitDirty);
  limitsForm.addEventListener("input", markLimitDirty);
  defaultsButton.addEventListener("click", () => {
    for (const { scope, defaults } of limitSettings?.limits || [])
      for (const [name, value] of Object.entries(defaults))
        limitsForm.elements.namedItem(scope + "." + name).value = value;
    limitDirty = true;
  });
  limitsForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed || !limitSettings || saveLimits.disabled) return;
    const read = (scope, name) => limitsForm.elements.namedItem(scope + "." + name).valueAsNumber;
    const limits = Object.fromEntries(
      limitSettings.limits.map(({ scope }) => [
        scope,
        { requests: read(scope, "requests"), windowMinutes: read(scope, "windowMinutes") }
      ])
    );
    saveLimits.disabled = true;
    defaultsButton.disabled = true;
    limitsGrid.querySelectorAll("input").forEach(control => (control.readOnly = true));
    try {
      if (previousPolicy.value && !(await App.confirm(previousPolicy.selectedOptions[0].textContent))) return;
      const settings = await request("/api/admin/security-defense/request-limits", {
        method: "PUT",
        body: {
          limits,
          revision: limitSettings.revision,
          mode: observe.checked ? "observe" : "enforce",
          ...(previousPolicy.value ? { restoreRevision: Number(previousPolicy.value) } : {})
        }
      });
      if (destroyed) return;
      fillRequestLimits(settings);
      App.editors.close(limitsForm);
      notify(App.t("security_defense.request_limits_saved"));
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      saveLimits.disabled = false;
      defaultsButton.disabled = false;
      limitsGrid.querySelectorAll("input").forEach(control => (control.readOnly = false));
    }
  });

  settingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed || saveLocal.disabled) return;
    saveLocal.disabled = true;
    try {
      await request("/api/admin/security-defense/settings", {
        method: "PUT",
        body: {
          enabled: localEnabled.check.checked,
          autoLocal: autoLocal.check.checked,
          perIpRps: Number(perIpRps.value),
          globalRps: Number(globalRps.value),
          quarantineMinutes: Number(quarantineMinutes.value),
          recoveryMinutes: Number(recoveryMinutes.value),
          allowlist: allowlist.value
            .split(/[\n,]+/)
            .map(value => value.trim())
            .filter(Boolean)
        }
      });
      dirtyForms.delete(settingsForm);
      notify(App.t("frontend.security_defense.defense_policy_saved"));
      await refreshAll();
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      saveLocal.disabled = false;
    }
  });

  resetBaseline.addEventListener("click", async () => {
    if (!canWrite || destroyed || resetBaseline.disabled) return;
    resetBaseline.disabled = true;
    try {
      if (!(await App.confirm(t("reset_baseline_confirm"))) || destroyed) return;
      await request("/api/admin/security-defense/baseline/reset", { method: "POST", body: {} });
      notify(App.t("frontend.security_defense.traffic_baseline_reset"));
      await refreshAll();
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      resetBaseline.disabled = false;
    }
  });

  cfForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed || saveCf.disabled) return;
    saveCf.disabled = true;
    try {
      await request("/api/admin/security-defense/cloudflare", {
        method: "PUT",
        body: {
          enabled: cfEnabled.check.checked,
          zoneId: zoneId.value.trim(),
          apiToken: apiToken.value.trim() || undefined,
          autoUnderAttack: cfAuto.check.checked,
          edgeQuarantine: cfEdge.check.checked,
          escalateBlockedRequests: cfEscalate.check.checked,
          escalationThreshold: Number(escalationThreshold.value),
          escalationMinutes: Number(escalationMinutes.value),
          edgeMode: edgeMode.value
        }
      });
      apiToken.value = "";
      dirtyForms.delete(cfForm);
      notify(App.t("frontend.security_defense.cloudflare_settings_saved"));
      await refreshAll();
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      saveCf.disabled = false;
    }
  });

  testCf.addEventListener("click", async () => {
    if (!canWrite || destroyed || testCf.disabled) return;
    testCf.disabled = true;
    try {
      const result = await request("/api/admin/security-defense/cloudflare/test", { method: "POST", body: {} });
      notify(App.t("frontend.security_defense.cloudflare_connected_security_level") + result.securityLevel);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      testCf.disabled = false;
    }
  });

  underAttack.addEventListener("click", async () => {
    if (!canWrite || !current || destroyed || underAttack.disabled) return;
    const enabled = current.cloudflare?.managedUnderAttack !== true;
    if (
      enabled &&
      !(await App.confirm(
        App.t("frontend.security_defense.enable_cloudflare_under_attack_for_the_whole_zone_this_may_challe")
      ))
    )
      return;
    if (destroyed || underAttack.disabled || current.cloudflare.managedUnderAttack === enabled) return;
    changingProtection = true;
    underAttack.disabled = true;
    try {
      const result = await request("/api/admin/security-defense/cloudflare/under-attack", {
        method: "POST",
        body: { enabled }
      });
      notify(
        result.enabled
          ? result.managed === false
            ? App.t("security_defense.provider_external")
            : App.t("frontend.security_defense.under_attack_enabled")
          : App.t("frontend.security_defense.under_attack_disabled")
      );
      await refreshAll();
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      changingProtection = false;
      if (current) updateProvider(current.cloudflare);
    }
  });

  manualForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed || submitQ.disabled) return;
    submitQ.disabled = true;
    try {
      await request("/api/admin/security-defense/quarantine", {
        method: "POST",
        body: {
          ip: manualIp.value.trim(),
          minutes: Number(manualMinutes.value),
          mode: manualMode.value,
          reason: manualReason.value.trim()
        }
      });
      manualIp.value = "";
      manualReason.value = "";
      manualWrap.open = false;
      notify(App.t("frontend.security_defense.ip_quarantined"));
      await refreshAll();
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      submitQ.disabled = false;
    }
  });

  // A socket frame has no request limits. Enable each form only when its data arrives.
  for (const form of [settingsForm, cfForm, manualForm, limitsForm])
    for (const control of form.elements) control.disabled = true;
  const onMetrics = data => {
    if (destroyed || !data?.state || !data.metrics) return;
    metricsVersion += 1;
    acceptSummary(data);
  };
  const onChanged = () => {
    updateConnection();
    void refreshAll();
  };
  socket?.on("security:defense:metrics", onMetrics);
  const stopFeed = App.watchAdminFeed?.("defense", onChanged);
  socket?.on("security:defense", onChanged);
  socket?.on("connect", onChanged);
  socket?.on("disconnect", updateConnection);
  refresh.addEventListener("click", onChanged);
  void load();

  return () => {
    destroyed = true;
    closeRules?.();
    overview.destroy();
    for (const tab of Object.values(tabs)) bootstrap.Tab.getInstance(tab)?.dispose();
    summaryGeneration += 1;
    readController.abort();
    summaryController?.abort();
    pager?.destroy();
    stopFeed?.();
    socket?.off("security:defense:metrics", onMetrics);
    socket?.off("security:defense", onChanged);
    socket?.off("connect", onChanged);
    socket?.off("disconnect", updateConnection);
  };
};
