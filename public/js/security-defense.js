"use strict";

window.renderSecurityDefense = async (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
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
    vi
      ? {
          "ip.quarantined": "IP bị cách ly",
          "ip.released": "IP được gỡ cách ly",
          "attack.critical": "Phát hiện tấn công nghiêm trọng",
          "attack.detected": "Phát hiện tấn công",
          "traffic.suspicious": "Phát hiện lưu lượng đáng ngờ",
          "cloudflare.under_attack_enabled": "Đã bật Cloudflare Under Attack",
          "cloudflare.under_attack_disabled": "Đã tắt Cloudflare Under Attack"
        }[value] || value
      : value;
  const messageText = value =>
    vi
      ? {
          "Automatic quarantine expired": "Thời gian cách ly tự động đã hết.",
          "Quarantine released by administrator": "Quản trị viên đã gỡ cách ly.",
          "Critical traffic anomaly detected": "Phát hiện bất thường lưu lượng ở mức nghiêm trọng.",
          "Attack pattern detected": "Phát hiện mẫu tấn công.",
          "Suspicious traffic anomaly detected": "Phát hiện lưu lượng truy cập đáng ngờ.",
          "Cloudflare Under Attack mode enabled automatically": "Đã tự động bật chế độ Cloudflare Under Attack.",
          "Cloudflare Under Attack mode disabled after stable recovery":
            "Đã tắt Cloudflare Under Attack sau khi hệ thống ổn định."
        }[value] || value
      : value;
  const reasonText = value =>
    vi
      ? {
          "Repeated authentication failures and abusive traffic":
            "Đăng nhập sai nhiều lần kèm lưu lượng có dấu hiệu lạm dụng.",
          "High request rate across many routes": "Tần suất request cao trên nhiều đường dẫn.",
          "Excessive abusive traffic": "Lưu lượng lạm dụng vượt ngưỡng."
        }[value] || value
      : value;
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
    node("h2", t("Trung tâm phòng thủ", "Security Defense Center"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Phát hiện bất thường, tự giới hạn/cách ly và nâng mức bảo vệ Cloudflare khi cần.",
        "Detect anomalies, automatically throttle/quarantine, and escalate Cloudflare protection when needed."
      ),
      "text-muted fs-7"
    )
  );
  const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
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
  settingsHead.append(node("h3", t("Chính sách tự động", "Automatic policy"), "card-title fw-bold"));
  const settingsBody = node("div", "", "card-body pt-2");
  const settingsForm = document.createElement("form");
  settingsBody.append(settingsForm);
  settingsCard.append(settingsHead, settingsBody);
  const settingsCol = node("div", "", "col-xl-6");
  settingsCol.append(settingsCard);
  controls.append(settingsCol);

  const cfCard = node("div", "", "card border border-gray-200 h-100");
  const cfHead = node("div", "", "card-header border-0 pt-5");
  cfHead.append(node("h3", t("Phòng thủ biên Cloudflare", "Cloudflare Edge Defense"), "card-title fw-bold"));
  const cfBody = node("div", "", "card-body pt-2");
  const cfForm = document.createElement("form");
  cfBody.append(cfForm);
  cfCard.append(cfHead, cfBody);
  const cfCol = node("div", "", "col-xl-6");
  cfCol.append(cfCard);
  controls.append(cfCol);

  const quarantineCard = node("div", "", "card border border-gray-200 mb-6");
  const quarantineHead = node("div", "", "card-header border-0 pt-5");
  const qTitle = node("h3", t("IP đang cách ly", "Quarantined IPs"), "card-title fw-bold");
  quarantineHead.append(qTitle);
  const quarantineBody = node("div", "", "card-body pt-0");
  quarantineCard.append(quarantineHead, quarantineBody);
  panel.append(quarantineCard);

  const eventCard = node("div", "", "card border border-gray-200");
  const eventHead = node("div", "", "card-header border-0 pt-5");
  eventHead.append(node("h3", t("Dòng thời gian phòng thủ", "Defense timeline"), "card-title fw-bold"));
  const eventBody = node("div", "", "card-body pt-0");
  eventCard.append(eventHead, eventBody);
  panel.append(eventCard);

  const quarantineTable = tableShell([
    "IP",
    t("Lý do", "Reason"),
    t("Điểm", "Score"),
    t("Chế độ", "Mode"),
    t("Hết hạn", "Expires"),
    t("Thao tác", "Actions")
  ]);
  quarantineBody.append(quarantineTable.wrap);

  const eventTable = tableShell([
    t("Sự kiện", "Event"),
    t("Mức", "Level"),
    "IP",
    t("Điểm", "Score"),
    t("Nội dung", "Message"),
    t("Thời gian", "Time")
  ]);
  eventBody.append(eventTable.wrap);

  function switchControl(labelText) {
    const wrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
    const check = input("", "checkbox");
    check.className = "form-check-input";
    wrap.append(check, node("span", labelText, "form-check-label fw-semibold"));
    return { wrap, check };
  }

  const localEnabled = switchControl(t("Bật Trung tâm phòng thủ", "Enable Security Defense"));
  const autoLocal = switchControl(t("Tự động throttle/cách ly cục bộ", "Automatic local throttle/quarantine"));
  const perIpRps = input("", "number");
  const globalRps = input("", "number");
  const quarantineMinutes = input("", "number");
  const recoveryMinutes = input("", "number");
  const allowlist = document.createElement("textarea");
  allowlist.className = "form-control";
  allowlist.rows = 3;
  allowlist.placeholder = t("Mỗi IP một dòng", "One IP per line");

  const localGrid = node("div", "", "row g-4");
  const switches = node("div", "", "col-12 d-flex flex-column gap-3");
  switches.append(localEnabled.wrap, autoLocal.wrap);
  localGrid.append(
    switches,
    field("RPS / IP", perIpRps, "col-md-6"),
    field(t("RPS toàn hệ thống", "Global RPS"), globalRps, "col-md-6"),
    field(t("Cách ly (phút)", "Quarantine (minutes)"), quarantineMinutes, "col-md-6"),
    field(t("Phục hồi ổn định (phút)", "Stable recovery (minutes)"), recoveryMinutes, "col-md-6"),
    field(t("IP cho phép", "IP allowlist"), allowlist, "col-12")
  );
  const saveLocal = node("button", t("Lưu chính sách", "Save policy"), "btn btn-sm btn-primary");
  saveLocal.type = "submit";
  const resetBaseline = node("button", t("Học lại baseline", "Reset baseline"), "btn btn-sm btn-light");
  resetBaseline.type = "button";
  settingsForm.append(localGrid, node("div", "", "d-flex justify-content-end gap-2 mt-5"));
  settingsForm.lastElementChild.append(resetBaseline, saveLocal);

  const cfEnabled = switchControl(t("Bật tích hợp Cloudflare", "Enable Cloudflare integration"));
  const cfAuto = switchControl(t("Tự bật Under Attack khi Critical", "Auto-enable Under Attack on Critical"));
  const cfEdge = switchControl(t("Đưa IP cách ly lên Cloudflare", "Mirror quarantined IPs to Cloudflare"));
  const zoneId = input();
  zoneId.placeholder = "32-character Zone ID";
  const apiToken = input("", "password");
  apiToken.placeholder = t("Để trống để giữ token hiện tại", "Leave blank to keep current token");
  const edgeMode = document.createElement("select");
  edgeMode.className = "form-select";
  for (const [value, label] of [
    ["managed_challenge", "Managed Challenge"],
    ["block", "Block"]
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
    field("Zone ID", zoneId, "col-12"),
    field("API Token", apiToken, "col-12"),
    field(t("Chế độ IP", "IP action"), edgeMode, "col-12")
  );
  const saveCf = node("button", t("Lưu Cloudflare", "Save Cloudflare"), "btn btn-sm btn-primary");
  saveCf.type = "submit";
  const testCf = node("button", t("Kiểm tra kết nối", "Test connection"), "btn btn-sm btn-light-primary");
  testCf.type = "button";
  const underAttack = node("button", t("Bật Under Attack", "Enable Under Attack"), "btn btn-sm btn-light-danger");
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
    ["local", t("Chỉ local", "Local only")],
    ["managed_challenge", "Cloudflare Managed Challenge"],
    ["block", "Cloudflare Block"]
  ]) {
    const option = node("option", label);
    option.value = value;
    manualMode.append(option);
  }
  const manualReason = input();
  manualReason.placeholder = t("Lý do cách ly", "Quarantine reason");
  const submitQ = node("button", t("Cách ly IP", "Quarantine IP"), "btn btn-sm btn-danger");
  submitQ.type = "submit";
  manualGrid.append(
    field("IP", manualIp, "col-lg-3"),
    field(t("Phút", "Minutes"), manualMinutes, "col-lg-2"),
    field(t("Chế độ", "Mode"), manualMode, "col-lg-3"),
    field(t("Lý do", "Reason"), manualReason, "col-lg-3")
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
      [t("Trạng thái", "Status"), data.state.level.toUpperCase(), stateColor(data.state.level)],
      [
        t("Điểm đe dọa", "Threat score"),
        data.state.score,
        data.state.score >= 90 ? "danger" : data.state.score >= 50 ? "warning" : "success"
      ],
      ["RPS", data.metrics.rps, "primary"],
      [t("RPS cơ sở", "Baseline RPS"), data.metrics.baselineRps, "info"],
      [
        t("Loại tấn công", "Attack type"),
        data.metrics.attackType || "none",
        data.metrics.attackType === "none" ? "success" : "warning"
      ],
      [t("IP hiện tại", "Current IPs"), data.metrics.uniqueIps, "primary"],
      [t("IP cách ly", "Quarantined IPs"), data.metrics.quarantined, data.metrics.quarantined ? "danger" : "success"]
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
      node("div", t("Mức đe dọa tổng hợp", "Aggregate threat level"), "fw-bold mb-3"),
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
        t(
          "Điểm được tính từ spike traffic, RPS, lỗi auth/404/429/5xx và số IP có hành vi bất thường.",
          "Score combines traffic spikes, RPS, auth/404/429/5xx errors, and abusive IP count."
        ),
        "text-muted fs-7"
      )
    );
    scoreCard.append(body);
    stateHost.append(scoreCard);

    alertHost.replaceChildren();
    if (!data.state.cloudflareProxyObserved) {
      const alert = node(
        "div",
        t(
          "Chưa thấy dấu hiệu request đi qua Cloudflare trong 15 phút gần đây. Hãy kiểm tra proxy DNS và nên khóa origin 80/443 chỉ cho Cloudflare ở firewall/Nginx.",
          "No recent Cloudflare proxy signal was observed. Verify proxied DNS and restrict origin ports 80/443 to Cloudflare at the firewall/Nginx layer."
        ),
        "alert alert-light-warning mb-0"
      );
      alertHost.append(alert);
    } else if (data.state.level === "critical") {
      alertHost.append(
        node(
          "div",
          t(
            "Hệ thống đang ở mức CRITICAL. Local Defense đã hoạt động và Cloudflare sẽ được nâng cấp nếu Auto Under Attack bật.",
            "CRITICAL traffic anomaly detected. Local Defense is active and Cloudflare will escalate when Auto Under Attack is enabled."
          ),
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
      ? t("Token đã lưu · để trống để giữ nguyên", "Token saved · leave blank to keep")
      : t("Cloudflare API Token", "Cloudflare API Token");
    underAttack.textContent = cf.managedUnderAttack
      ? t("Tắt Under Attack", "Disable Under Attack")
      : t("Bật Under Attack", "Enable Under Attack");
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
                label: t("Gỡ cách ly", "Release"),
                action: async () => {
                  try {
                    await request("/api/admin/security-defense/quarantine/release", {
                      method: "POST",
                      body: { ip: item.ip }
                    });
                    App.toast(t("Đã gỡ cách ly IP.", "IP released."));
                    await load(false);
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      quarantineTable.body.append(tr);
    }
    if (!items.length) {
      const tr = node("tr");
      const td = node("td", t("Không có IP nào đang cách ly.", "No quarantined IPs."), "text-center text-muted py-8");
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
      const td = node("td", t("Chưa có sự kiện phòng thủ.", "No defense events yet."), "text-center text-muted py-8");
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
      App.toast(t("Đã lưu chính sách phòng thủ.", "Defense policy saved."));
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
      App.toast(t("Đã đặt lại baseline traffic.", "Traffic baseline reset."));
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
      App.toast(t("Đã lưu cấu hình Cloudflare.", "Cloudflare settings saved."));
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
      App.toast(
        t("Cloudflare kết nối thành công · Security Level: ", "Cloudflare connected · Security Level: ") +
          result.securityLevel
      );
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
        t(
          "Bật Cloudflare Under Attack cho toàn zone? Chế độ này có thể challenge cả API traffic.",
          "Enable Cloudflare Under Attack for the whole zone? This may challenge API traffic."
        )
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
          ? t("Đã bật Under Attack.", "Under Attack enabled.")
          : t("Đã tắt Under Attack.", "Under Attack disabled.")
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
      App.toast(t("Đã cách ly IP.", "IP quarantined."));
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
