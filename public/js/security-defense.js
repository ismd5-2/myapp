"use strict";

window.renderSecurityDefense = async (panel, vi) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (url, options) => (await App.request(url, options)).data;
  const root = document.querySelector("[data-admin-root]");
  const grants = JSON.parse(root?.dataset.adminGrants || "[]");
  const canWrite = grants.includes("*") || grants.includes("security.write");
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const eventName = value =>
    ({
      "ip.quarantined": App.t("frontend.security_defense.ip_quarantined"),
      "ip.released": App.t("frontend.security_defense.ip_released"),
      "attack.critical": App.t("frontend.security_defense.attack_critical"),
      "attack.detected": App.t("frontend.security_defense.attack_detected"),
      "traffic.suspicious": App.t("frontend.security_defense.traffic_suspicious"),
      "cloudflare.under_attack_enabled": App.t("frontend.security_defense.cloudflare_under_attack_enabled"),
      "cloudflare.under_attack_disabled": App.t("frontend.security_defense.cloudflare_under_attack_disabled")
    })[value] || value;
  const messageText = value =>
    ({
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
  let timer = null;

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
  panel.replaceChildren(header);

  const stateHost = node("div");
  panel.append(stateHost);

  const alertHost = node("div", "", "mb-6");
  panel.append(alertHost);

  const controls = node("div", "", "row g-5 mb-6");
  panel.append(controls);

  const settingsCard = node("div", "", "card border border-gray-200 h-100");
  const settingsHead = node("div", "", "card-header border-0 pt-5");
  settingsHead.append(node("h3", App.t("frontend.security_defense.automatic_policy"), "card-title fw-bold"));
  const settingsBody = node("div", "", "card-body pt-2");
  const settingsForm = document.createElement("form");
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
  cfBody.append(cfForm);
  cfCard.append(cfHead, cfBody);
  const cfCol = node("div", "", "col-xl-6");
  cfCol.append(cfCard);
  controls.append(cfCol);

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
  quarantineBody.append(quarantineTable.wrap);

  const eventTable = tableShell([
    App.t("frontend.core_platform.event"),
    App.t("frontend.security_defense.level"),
    "IP",
    App.t("frontend.security_defense.score"),
    App.t("frontend.security_defense.message"),
    App.t("login_security.time")
  ]);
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
  settingsForm.append(localGrid, node("div", "", "d-flex justify-content-end gap-2 mt-5"));
  settingsForm.lastElementChild.append(resetBaseline, saveLocal);

  const cfEnabled = switchControl(App.t("frontend.security_defense.enable_cloudflare_integration"));
  const cfAuto = switchControl(App.t("frontend.security_defense.auto_enable_under_attack_on_critical"));
  const cfEdge = switchControl(App.t("frontend.security_defense.mirror_quarantined_ips_to_cloudflare"));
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

  const cfGrid = node("div", "", "row g-4");
  const cfSwitches = node("div", "", "col-12 d-flex flex-column gap-3");
  cfSwitches.append(cfEnabled.wrap, cfAuto.wrap, cfEdge.wrap);
  cfGrid.append(
    cfSwitches,
    field(App.t("frontend.security_defense.zone_id"), zoneId, "col-12"),
    field(App.t("frontend.security_defense.api_token"), apiToken, "col-12"),
    field(App.t("frontend.security_defense.ip_action"), edgeMode, "col-12")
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
  manualForm.append(manualGrid);
  manualWrap.append(manualForm);
  if (canWrite) quarantineBody.prepend(manualWrap);

  function stateColor(value) {
    return (
      { normal: "success", suspicious: "warning", attack: "danger", critical: "danger", recovery: "info" }[value] ||
      "secondary"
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
    const row = node("div", "", "row g-4 mb-6");
    const values = [
      [App.t("login_security.state"), data.state.level.toUpperCase(), stateColor(data.state.level)],
      [
        App.t("frontend.security_defense.threat_score"),
        data.state.score,
        data.state.score >= 90 ? "danger" : data.state.score >= 50 ? "warning" : "success"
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
    if (!data.state.cloudflareProxyObserved) {
      const alert = node(
        "div",
        App.t("frontend.security_defense.no_recent_cloudflare_proxy_signal_was_observed_verify_proxied_dns"),
        "alert alert-light-warning mb-0"
      );
      alertHost.append(alert);
    } else if (data.state.level === "critical") {
      alertHost.append(
        node(
          "div",
          App.t("frontend.security_defense.critical_traffic_anomaly_detected_local_defense_is_active_and_clo"),
          "alert alert-light-danger mb-0"
        )
      );
    }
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
    zoneId.value = cf.zoneId || "";
    edgeMode.value = cf.edgeMode || "managed_challenge";
    apiToken.placeholder = cf.hasToken
      ? App.t("frontend.security_defense.token_saved_leave_blank_to_keep")
      : App.t("frontend.security_defense.cloudflare_api_token");
    underAttack.textContent = cf.managedUnderAttack
      ? App.t("frontend.security_defense.disable_under_attack")
      : App.t("frontend.security_defense.enable_under_attack");
    underAttack.className = cf.managedUnderAttack ? "btn btn-sm btn-light-success" : "btn btn-sm btn-light-danger";
  }

  function renderQuarantines(items) {
    quarantineTable.body.replaceChildren();
    for (const item of items) {
      const tr = node("tr");
      tr.append(node("td", item.ip, "fw-bold font-monospace"));
      tr.append(node("td", reasonText(item.reason) || "—", "text-muted"));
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
                    await request("/api/admin/security-defense/quarantine/release", {
                      method: "POST",
                      body: { ip: item.ip }
                    });
                    App.toast(App.t("frontend.security_defense.ip_released"));
                    await load(false);
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: App.t("login_security.actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      quarantineTable.body.append(tr);
    }
    if (!items.length) {
      const tr = node("tr");
      const td = node("td", App.t("frontend.security_defense.no_quarantined_ips"), "text-center text-muted py-8");
      td.colSpan = 6;
      tr.append(td);
      quarantineTable.body.append(tr);
    }
  }

  function renderEvents(items) {
    eventTable.body.replaceChildren();
    for (const item of items) {
      const tr = node("tr");
      tr.append(node("td", eventName(item.type), "fw-bold"));
      const levelCell = node("td");
      levelCell.append(badge(item.level, eventColor(item.level)));
      tr.append(levelCell, node("td", item.ip || "—", "font-monospace fs-7"), node("td", String(item.score || 0)));
      tr.append(
        node("td", messageText(item.message) || "—", "text-muted"),
        node("td", fmt(item.createdAt), "text-nowrap")
      );
      eventTable.body.append(tr);
    }
    if (!items.length) {
      const tr = node("tr");
      const td = node("td", App.t("frontend.security_defense.no_defense_events_yet"), "text-center text-muted py-8");
      td.colSpan = 6;
      tr.append(td);
      eventTable.body.append(tr);
    }
  }

  async function load(first = false) {
    const data = await request("/api/admin/security-defense?limit=30");
    if (destroyed) return;
    current = data;
    renderSummary(data);
    renderQuarantines(data.quarantines || []);
    renderEvents(data.events || []);
    if (first) fillForms(data);
  }

  settingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite) return;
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
      App.toast(App.t("frontend.security_defense.defense_policy_saved"));
      await load(true);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saveLocal.disabled = false;
    }
  });

  resetBaseline.addEventListener("click", async () => {
    if (!canWrite) return;
    try {
      await request("/api/admin/security-defense/baseline/reset", { method: "POST", body: {} });
      App.toast(App.t("frontend.security_defense.traffic_baseline_reset"));
      await load(false);
    } catch (error) {
      App.toast(error.message, true);
    }
  });

  cfForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite) return;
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
          edgeMode: edgeMode.value
        }
      });
      apiToken.value = "";
      App.toast(App.t("frontend.security_defense.cloudflare_settings_saved"));
      await load(true);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      saveCf.disabled = false;
    }
  });

  testCf.addEventListener("click", async () => {
    testCf.disabled = true;
    try {
      const result = await request("/api/admin/security-defense/cloudflare/test", { method: "POST", body: {} });
      App.toast(App.t("frontend.security_defense.cloudflare_connected_security_level") + result.securityLevel);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      testCf.disabled = false;
    }
  });

  underAttack.addEventListener("click", async () => {
    if (!canWrite || !current) return;
    const enabled = current.cloudflare?.managedUnderAttack !== true;
    if (
      enabled &&
      !(await App.confirm(
        App.t("frontend.security_defense.enable_cloudflare_under_attack_for_the_whole_zone_this_may_challe")
      ))
    )
      return;
    underAttack.disabled = true;
    try {
      await request("/api/admin/security-defense/cloudflare/under-attack", {
        method: "POST",
        body: { enabled }
      });
      App.toast(
        enabled
          ? App.t("frontend.security_defense.under_attack_enabled")
          : App.t("frontend.security_defense.under_attack_disabled")
      );
      await load(true);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      underAttack.disabled = false;
    }
  });

  manualForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!canWrite) return;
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
      App.toast(App.t("frontend.security_defense.ip_quarantined"));
      await load(false);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      submitQ.disabled = false;
    }
  });

  if (!canWrite) {
    for (const control of settingsForm.querySelectorAll("input,textarea,select,button")) control.disabled = true;
    for (const control of cfForm.querySelectorAll("input,textarea,select,button")) control.disabled = true;
  }

  refresh.addEventListener("click", () => load(false).catch(error => App.toast(error.message, true)));

  await load(true);
  timer = setInterval(() => {
    if (!destroyed && !document.hidden) load(false).catch(() => {});
  }, 5000);

  return () => {
    destroyed = true;
    if (timer) clearInterval(timer);
  };
};
