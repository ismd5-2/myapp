"use strict";

window.renderSecurityDefense = (container, vi, loadBlocklist) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const tablist = node("div", "", "nav nav-tabs mb-6");
  tablist.setAttribute("role", "tablist");
  const overviewTab = node("button", App.t("frontend.admin.security_defense_center"), "nav-link active");
  const rulesTab = node("button", App.t("url_blocklist.title"), "nav-link");
  const panel = node("div");
  const rulesPanel = node("div");
  const tabs = [
    [overviewTab, panel, "overview"],
    [rulesTab, rulesPanel, "blocklist"]
  ];
  let closeRules;
  for (const [tab, pane, id] of tabs) {
    tab.type = "button";
    tab.id = "defense-tab-" + id;
    tab.dataset.bsToggle = "tab";
    tab.dataset.bsTarget = "#defense-pane-" + id;
    tab.setAttribute("role", "tab");
    pane.id = "defense-pane-" + id;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", tab.id);
    pane.className = id === "overview" ? "tab-pane active" : "tab-pane";
    tablist.append(tab);
  }
  const content = node("div", "", "tab-content");
  content.append(panel, rulesPanel);
  container.replaceChildren(tablist, content);
  rulesTab.addEventListener("shown.bs.tab", async () => {
    rulesPanel.textContent = App.t("url_blocklist.loading");
    try {
      await loadBlocklist();
      if (!destroyed && rulesTab.classList.contains("active") && !closeRules)
        closeRules = window.renderUrlBlocklist(rulesPanel);
    } catch (error) {
      if (!destroyed) App.toast(error.message, true);
    }
  });
  rulesTab.addEventListener("hidden.bs.tab", () => {
    closeRules?.();
    closeRules = null;
  });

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
  const root = document.querySelector("[data-admin-root]");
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
  const field = (label, control, cls = "col-md-6", hint = "") => {
    const col = node("div", "", cls);
    col.append(node("label", label, "form-label fw-semibold"), control);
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
    return { wrap, body };
  };

  let destroyed = false;
  let current = null;
  let summaryController = null;
  let summaryGeneration = 0;
  let metricsVersion = 0;
  let formsReady = false;
  let limitSettings = null;
  let limitDirty = false;
  let quarantinePager = null;
  let eventPager = null;

  const header = node("div", "", "d-flex flex-wrap align-items-start justify-content-between gap-4 mb-6");
  const title = node("div");
  title.append(
    node("h2", App.t("frontend.admin.security_defense_center"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.security_defense.detect_anomalies_automatically_throttle_quarantine_and_escalate_c"),
      "text-muted fs-7"
    )
  );
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  header.append(title, refresh);
  if (grants.some(grant => ["*", "updates.read", "updates.write"].includes(grant))) {
    const packages = node("a", App.t("packages.security"), "btn btn-sm btn-light-primary");
    packages.href = "/admin?tab=core&coreTab=packages&packageFilter=risks";
    header.append(packages);
  }
  header.dataset.defenseToolbar = "1";
  panel.replaceChildren(header);

  const stateHost = node("div");
  stateHost.dataset.defenseSummary = "1";
  panel.append(stateHost);
  const loadStatus = node("div", "", "text-muted mb-4");
  loadStatus.dataset.defenseStatus = "1";
  loadStatus.setAttribute("role", "status");
  panel.append(loadStatus);

  const alertHost = node("div", "", "mb-6");
  panel.append(alertHost);

  const controls = node("div", "", "row g-5 mb-6");
  panel.append(controls);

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
  previousPolicy.disabled = !canWrite;
  const nodeStatus = node("div", "", "mt-3 text-break");
  limitsForm.append(observeLabel, limitsGrid, previousPolicy, limitActions);
  limitsBody.append(nodeStatus);
  limitsBody.append(limitsForm);
  limitsCard.append(limitsHead, limitsBody);
  panel.append(limitsCard);
  const emergencyCard = node("section", "", "card card-body mb-6");
  const emergencyBody = node("div");
  const trend = node("div");
  emergencyCard.append(
    node("h3", App.t("frontend.security_defense.emergency_controls")),
    emergencyBody,
    node("h3", App.t("frontend.security_defense.error_rates_before_and_after_changes")),
    trend
  );
  panel.append(emergencyCard);
  function renderEmergency(data) {
    emergencyBody.replaceChildren();
    for (const gate of data.emergency || []) {
      const label =
        gate.feature === "registration"
          ? App.t("frontend.security_defense.public_registration")
          : App.t("frontend.security_defense.file_manager_upload");
      const row = node("p", label + " · " + (gate.active ? fmt(gate.until) : App.t("frontend.security_defense.open")));
      if (canWrite && (grants.includes("*") || grants.includes("settings.write"))) {
        const button = node(
          "button",
          gate.active ? App.t("frontend.security_defense.reopen") : App.t("frontend.security_defense.pause"),
          "btn btn-sm btn-light ms-2"
        );
        button.onclick = async () => {
          try {
            const value = gate.active
              ? 0
              : await App.prompt(App.t("frontend.security_defense.pause_for_how_many_minutes_1_1440"), "15");
            if (value === null || value === undefined) return;
            const minutes = Number(value);
            if (!Number.isInteger(minutes) || minutes > 1440 || minutes < (gate.active ? 0 : 1))
              throw Error(App.t("errors.validation"));
            if (!(await App.confirm([label, button.textContent, minutes ? minutes + " min" : ""].join(" ")))) return;
            await request("/api/admin/security-defense/emergency/" + gate.feature, {
              method: "PUT",
              body: { minutes, revision: gate.revision }
            });
            notify(label + " · " + button.textContent);
            await load();
          } catch (error) {
            if (error.name !== "AbortError") notify(error.message, true);
          }
        };
        row.append(button);
      }
      emergencyBody.append(row);
    }
    trend.replaceChildren();
    const missing = App.t("frontend.security_defense.insufficient_data");
    if (!data.deploymentData) trend.append(node("p", "Deploy · " + missing));
    for (const marker of data.markers || []) {
      const row = node("div", [fmt(marker.at), marker.kind, marker.label].join(" · "), "mb-3");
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
  quarantineCard.append(quarantineHead, quarantineBody);
  panel.append(quarantineCard);

  const eventCard = node("div", "", "card border border-gray-200");
  const eventHead = node("div", "", "card-header border-0 pt-5");
  eventHead.append(node("h3", App.t("frontend.security_defense.defense_timeline"), "card-title fw-bold"));
  const eventBody = node("div", "", "card-body pt-0");
  eventCard.append(eventHead, eventBody);
  panel.append(eventCard);

  const quarantineTable = tableShell([
    "IP",
    App.t("frontend.security_defense.reason"),
    App.t("frontend.security_defense.score"),
    App.t("mode"),
    App.t("login_security.expires"),
    App.t("login_security.actions")
  ]);
  quarantineTable.body.dataset.defenseQuarantines = "1";
  quarantineTable.wrap.querySelector("table").style.minWidth = "820px";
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
  eventTable.wrap.querySelector("table").style.minWidth = "820px";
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
  const allowlist = document.createElement("textarea");
  allowlist.className = "form-control";
  allowlist.rows = 3;
  allowlist.placeholder = App.t("frontend.security_defense.one_ip_per_line");

  const localGrid = node("div", "", "row g-4");
  const switches = node("div", "", "col-12 d-flex flex-column gap-3");
  switches.append(localEnabled.wrap, autoLocal.wrap);
  localGrid.append(
    switches,
    field("RPS / IP", perIpRps, "col-md-6"),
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

  const manualWrap = node("div", "", "border rounded p-4 mb-5 bg-light");
  const manualForm = document.createElement("form");
  const manualGrid = node("div", "", "row g-3 align-items-end");
  const manualIp = input();
  manualIp.placeholder = "203.0.113.10";
  const manualMinutes = input("30", "number");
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
  manualReason.placeholder = App.t("frontend.security_defense.quarantine_reason");
  const submitQ = node("button", App.t("frontend.security_defense.quarantine_ip"), "btn btn-sm btn-danger");
  submitQ.type = "submit";
  manualGrid.append(
    field("IP", manualIp, "col-lg-3"),
    field(App.t("minutes"), manualMinutes, "col-lg-2"),
    field(App.t("mode"), manualMode, "col-lg-3"),
    field(App.t("frontend.security_defense.reason"), manualReason, "col-lg-3")
  );
  const actionCol = node("div", "", "col-lg-1");
  actionCol.append(submitQ);
  manualGrid.append(actionCol);
  manualForm.dataset.defenseManual = "1";
  manualForm.append(manualGrid);
  manualWrap.append(manualForm);
  if (canWrite) quarantineBody.prepend(manualWrap);

  function stateColor(value) {
    return (
      {
        disabled: "secondary",
        normal: "success",
        suspicious: "warning",
        attack: "danger",
        critical: "danger",
        recovery: "info"
      }[value] || "secondary"
    );
  }

  function eventColor(value) {
    return (
      { info: "secondary", suspicious: "warning", attack: "danger", critical: "danger", recovery: "info" }[value] ||
      "secondary"
    );
  }

  function renderSummary(data) {
    stateHost.replaceChildren();
    const mode =
      data.state.mode || (!data.settings.enabled ? "disabled" : data.settings.autoLocal ? "active" : "monitor");
    const modeName =
      mode === "disabled"
        ? App.t("security_defense.mode_disabled")
        : mode === "monitor"
          ? App.t("security_defense.mode_monitor")
          : App.t("security_defense.mode_active");
    const context = node(
      "div",
      modeName + " · " + App.t("security_defense.process_scope", { node: data.state.nodeId || "—" }),
      "text-muted text-break mb-3"
    );
    context.dataset.defenseMode = mode;
    const sync = node(
      "div",
      App.t("security_defense.sync_state", {
        status:
          data.state.quarantineSyncStatus === "ready"
            ? App.t("security_defense.sync_ready")
            : App.t("security_defense.sync_stale"),
        at: fmt(data.state.quarantineSyncedAt)
      }),
      "text-muted text-break mb-4"
    );
    stateHost.append(context, sync);
    updateProvider(data.cloudflare);
    const row = node("div", "", "row g-4 mb-6");
    const values = [
      [
        App.t("login_security.state"),
        data.state.level === "disabled" ? App.t("security_defense.mode_disabled") : data.state.level.toUpperCase(),
        stateColor(data.state.level)
      ],
      [
        App.t("frontend.security_defense.threat_score"),
        data.state.score,
        data.state.score >= data.settings.criticalScore
          ? "danger"
          : data.state.score >= data.settings.throttleScore
            ? "warning"
            : "success"
      ],
      ["RPS", data.metrics.rps, "primary"],
      [App.t("frontend.security_defense.baseline_rps"), data.metrics.baselineRps, "info"],
      [
        App.t("frontend.security_defense.attack_type"),
        data.metrics.attackType || "none",
        data.metrics.attackType === "none" ? "success" : "warning"
      ],
      [App.t("frontend.security_defense.current_ips"), data.metrics.uniqueIps, "primary"],
      [
        App.t("frontend.security_defense.quarantined_ips_2"),
        data.metrics.quarantined,
        data.metrics.quarantined ? "danger" : "success"
      ]
    ];
    for (const [label, value, color] of values) {
      const col = node("div", "", "col-6 col-xl-2");
      const card = node("div", "", "card card-flush border border-gray-200 h-100");
      const body = node("div", "", "card-body p-4");
      body.append(
        node("div", label, "text-muted fs-8 fw-semibold mb-2"),
        node("div", String(value), "fs-3 fw-bold text-" + color)
      );
      card.append(body);
      col.append(card);
      row.append(col);
    }
    stateHost.append(row);

    const scoreCard = node("div", "", "card border border-gray-200 mb-6");
    const body = node("div", "", "card-body p-5");
    body.append(
      node("div", App.t("frontend.security_defense.aggregate_threat_level"), "fw-bold mb-3"),
      (() => {
        const progress = node("div", "", "progress h-8px mb-3");
        const bar = node("div", "", "progress-bar");
        bar.style.width = Math.min(100, data.state.score) + "%";
        bar.classList.add("bg-" + stateColor(data.state.level));
        progress.append(bar);
        return progress;
      })(),
      node(
        "div",
        App.t("frontend.security_defense.score_combines_traffic_spikes_rps_auth_404_429_5xx_errors_and_abu"),
        "text-muted fs-7"
      )
    );
    scoreCard.append(body);
    stateHost.append(scoreCard);

    alertHost.replaceChildren();
    if (
      data.state.quarantineEvents?.dropped ||
      data.state.quarantineEscalation?.degraded ||
      data.state.quarantineEscalation?.dropped
    )
      alertHost.append(
        node("div", App.t("frontend.security_defense.quarantine_counters_degraded"), "alert alert-light-warning mb-0")
      );
    if (mode !== "disabled" && !data.state.cloudflareProxyObserved) {
      const alert = node(
        "div",
        App.t("frontend.security_defense.no_recent_cloudflare_proxy_signal_was_observed_verify_proxied_dns"),
        "alert alert-light-warning mb-0"
      );
      alertHost.append(alert);
    } else if (mode !== "disabled" && data.state.level === "critical") {
      alertHost.append(
        node(
          "div",
          App.t("frontend.security_defense.critical_traffic_anomaly_detected_local_defense_is_active_and_clo"),
          "alert alert-light-danger mb-0"
        )
      );
    }
  }

  function updateProvider(cf = {}) {
    const status =
      cf.actionStatus === "pending" || cf.actionStatus === "unknown"
        ? App.t("security_defense.provider_pending")
        : cf.actionStatus === "error"
          ? App.t("security_defense.provider_error")
          : cf.actionStatus === "confirmed"
            ? App.t("security_defense.provider_confirmed")
            : App.t("security_defense.provider_unverified");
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
      ["pending", "unknown"].includes(cf.actionStatus) ||
      (cf.observedSecurityLevel === "under_attack" && !cf.managedUnderAttack);
  }

  function fillForms(data) {
    const s = data.settings;
    localEnabled.check.checked = s.enabled;
    autoLocal.check.checked = s.autoLocal;
    perIpRps.value = s.perIpRps;
    globalRps.value = s.globalRps;
    quarantineMinutes.value = s.quarantineMinutes;
    recoveryMinutes.value = s.recoveryMinutes;
    allowlist.value = (s.allowlist || []).join("\n");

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
    updateProvider(cf);
  }

  function fillRequestLimits(settings) {
    if (!settings?.limits?.length) return;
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
        const column = field(label, control, "col-6");
        column.firstElementChild.htmlFor = control.id;
        row.append(column);
      }
      group.append(row);
      col.append(group);
      limitsGrid.append(col);
    }
  }

  function renderQuarantines(items, { target }) {
    for (const item of items) {
      const tr = node("tr");
      tr.dataset.defenseQuarantine = String(item._id);
      tr.append(node("td", item.ip, "fw-bold font-monospace"));
      tr.append(node("td", reasonText(item.reason) || "—", "text-muted text-break mw-300px"));
      const score = node("td");
      score.append(badge(String(item.score || 0), item.score >= 90 ? "danger" : "warning"));
      tr.append(score);
      const mode = node("td");
      mode.append(
        badge(
          item.mode || "local",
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
                    await refreshAll(false);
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
      target.append(tr);
    }
  }

  function renderEvents(items, { target }) {
    for (const item of items) {
      const tr = node("tr");
      tr.dataset.defenseEvent = String(item._id);
      tr.append(node("td", eventName(item.type), "fw-bold"));
      const levelCell = node("td");
      levelCell.append(badge(item.level, eventColor(item.level)));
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
            : messageText(item.message) || "—",
          "text-muted text-break mw-300px"
        ),
        node("td", fmt(item.createdAt), "text-nowrap")
      );
      const cell = tr.children[4];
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
            await refreshAll(false);
          } catch (error) {
            if (error.name !== "AbortError") notify(error.message, true);
          } finally {
            button.disabled = false;
          }
        };
        cell.append(button);
      }
      target.append(tr);
    }
  }

  function acceptSummary(data, fill = false) {
    if (destroyed || !data?.state || !data.metrics) return;
    current = data;
    renderSummary(data);
    if (!formsReady || fill) {
      fillForms(data);
      formsReady = true;
      if (canWrite)
        for (const el of panel.querySelectorAll("form input,form textarea,form select,form button"))
          el.disabled = false;
    }
    updateProvider(data.cloudflare);
    loadStatus.replaceChildren();
  }

  async function load(first = false) {
    if (destroyed) return;
    summaryController?.abort();
    const controller = new AbortController();
    summaryController = controller;
    const generation = ++summaryGeneration,
      version = metricsVersion;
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
      if (version === metricsVersion) acceptSummary(data, first);
    } catch (error) {
      if (destroyed || controller.signal.aborted || generation !== summaryGeneration || version !== metricsVersion)
        return;
      const retry = node("button", App.t("frontend.security_defense.retry_snapshot"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.dataset.defenseRetry = "1";
      retry.addEventListener("click", () => void load(!formsReady));
      loadStatus.replaceChildren(node("span", error.message, "me-3"), retry);
    }
  }

  async function refreshAll(fill = false) {
    if (destroyed) return;
    await Promise.all([load(fill), quarantinePager?.refresh(), eventPager?.refresh()]);
  }

  limitsForm.addEventListener("input", () => {
    limitDirty = true;
  });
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
    if (!canWrite || destroyed) return;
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
      notify(App.t("frontend.security_defense.defense_policy_saved"));
      await refreshAll(true);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      saveLocal.disabled = false;
    }
  });

  resetBaseline.addEventListener("click", async () => {
    if (!canWrite || destroyed) return;
    try {
      await request("/api/admin/security-defense/baseline/reset", { method: "POST", body: {} });
      notify(App.t("frontend.security_defense.traffic_baseline_reset"));
      await refreshAll(false);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    }
  });

  cfForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed) return;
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
      notify(App.t("frontend.security_defense.cloudflare_settings_saved"));
      await refreshAll(true);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      saveCf.disabled = false;
    }
  });

  testCf.addEventListener("click", async () => {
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
    if (!canWrite || !current || destroyed) return;
    const enabled = current.cloudflare?.managedUnderAttack !== true;
    if (
      enabled &&
      !(await App.confirm(
        App.t("frontend.security_defense.enable_cloudflare_under_attack_for_the_whole_zone_this_may_challe")
      ))
    )
      return;
    if (destroyed) return;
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
      await refreshAll(true);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      if (current) updateProvider(current.cloudflare);
    }
  });

  manualForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite || destroyed) return;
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
      notify(App.t("frontend.security_defense.ip_quarantined"));
      await refreshAll(false);
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      submitQ.disabled = false;
    }
  });

  if (!canWrite) {
    for (const control of settingsForm.querySelectorAll("input,textarea,select,button")) control.disabled = true;
    for (const control of cfForm.querySelectorAll("input,textarea,select,button")) control.disabled = true;
  }

  // Disable writes until a valid snapshot, preserving read-only grants.
  for (const el of panel.querySelectorAll("form input,form textarea,form select,form button")) el.disabled = true;
  quarantinePager = App.ui.dataTable({
    tableId: "admin.security-quarantines",
    emptyLabel: App.t("frontend.security_defense.no_quarantined_ips"),
    target: quarantineTable.body,
    mode: "cursor",
    search: true,
    isActive: () => !destroyed && quarantineCard.isConnected,
    fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
      const query = new URLSearchParams({ limit, ...filters, ...(numbered ? { page } : cursor ? { cursor } : {}) });
      return request("/api/admin/security-defense/quarantines?" + query, { signal });
    },
    append: renderQuarantines
  });
  eventPager = App.ui.dataTable({
    tableId: "admin.security-events",
    emptyLabel: App.t("frontend.security_defense.no_defense_events_yet"),
    target: eventTable.body,
    mode: "cursor",
    search: true,
    isActive: () => !destroyed && eventCard.isConnected,
    fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
      const query = new URLSearchParams({ limit, ...filters, ...(numbered ? { page } : cursor ? { cursor } : {}) });
      return request("/api/admin/security-defense/events?" + query, { signal });
    },
    append: renderEvents
  });
  const socket = App.socket;
  const onMetrics = data => {
    if (destroyed || !data?.state || !data.metrics) return;
    metricsVersion += 1;
    acceptSummary(data);
  };
  const onChanged = () => {
    void refreshAll(false);
  };
  socket?.on("security:defense:metrics", onMetrics);
  const stopFeed = App.watchAdminFeed?.("defense", onChanged);
  socket?.on("security:defense", onChanged);
  socket?.on("connect", onChanged);
  refresh.addEventListener("click", onChanged);
  void load(true);

  return () => {
    destroyed = true;
    closeRules?.();
    bootstrap.Tab.getInstance(overviewTab)?.dispose();
    bootstrap.Tab.getInstance(rulesTab)?.dispose();
    summaryGeneration += 1;
    readController.abort();
    summaryController?.abort();
    quarantinePager?.destroy();
    eventPager?.destroy();
    stopFeed?.();
    socket?.off("security:defense:metrics", onMetrics);
    socket?.off("security:defense", onChanged);
    socket?.off("connect", onChanged);
  };
};
