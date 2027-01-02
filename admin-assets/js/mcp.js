"use strict";

/** Every registration has a fixed permission set. Only the client receives OAuth tokens. */
window.renderMcp = (panel, active) => {
  const t = key => App.t(["mcp", key].join("."));
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
  };
  const box = cls => el("div", "", cls);
  const icon = name => {
    const i = el("i", "", "ki-outline ki-" + name + " fs-3");
    i.setAttribute("aria-hidden", "true");
    return i;
  };
  const row = "d-flex flex-wrap align-items-center justify-content-between gap-3";
  const wrap = "text-break text-wrap";
  const root = box("d-flex flex-column gap-5 min-w-0");
  root.dataset.mcp = "server";
  const controller = new AbortController();
  const { signal } = controller;
  const live = () => !signal.aborted && active() && root.isConnected;
  const request = async (path = "", method = "GET", body) =>
    (await App.request("/api/admin/core/mcp" + path, { method, body, signal })).data;
  const date = value => (value ? App.formatDateTime(value) : t("never"));
  const copy = value => App.copyText(value, { isActive: live });
  function button(key, style, run, glyph) {
    const node = el("button", t(key), "btn btn-sm btn-" + style + " text-wrap");
    node.type = "button";
    node.style.scrollMarginTop = "7rem";
    node.dataset.mcpAction = key;
    if (glyph) node.prepend(icon(glyph));
    if (run) node.addEventListener("click", run);
    return node;
  }
  function line(key, value, code = false) {
    const item = box("min-w-0");
    item.append(
      el("div", t(key), "fs-7 fw-semibold text-gray-600 mb-1"),
      el("div", value, "text-gray-900 " + wrap + (code ? " font-monospace fs-7" : " fw-semibold"))
    );
    return item;
  }
  const note = (key, tone = "warning") => el("div", t(key), "alert alert-light-" + tone + " mb-0 " + wrap);
  const review = box(""),
    summary = box(""),
    editor = box(""),
    inspector = box(""),
    list = box(""),
    message = box("");
  for (const item of [review, summary, editor, inspector, list, message]) item.hidden = true;
  message.setAttribute("role", "status");
  const workspace = box("min-w-0");
  const clients = box("d-flex flex-column gap-5 min-w-0");
  clients.append(editor, inspector, list);
  root.append(review, message, summary, workspace);
  panel.replaceChildren(root);
  const handle = /^#mcp-request=([\w-]{43})$/.exec(location.hash)?.[1];
  const planCallback = location.hash.startsWith("#chatgpt=")
    ? Object.fromEntries(new URLSearchParams(location.hash.slice(9)))
    : null;
  if (handle || planCallback) history.replaceState(history.state, "", location.pathname + location.search);
  let timer,
    expires,
    clearPreview,
    inspected,
    busy = false,
    reading = false,
    queued = false,
    data;
  function feedback(msg) {
    message.hidden = !msg;
    message.replaceChildren();
    if (msg) message.append(msg);
  }
  const bots = ["zalo", "telegram"].map(channel => ({
    channel,
    api: window.mcpZalo({
      channel,
      snapshot: () => data,
      editor,
      el,
      box,
      row,
      live,
      request,
      act,
      refresh,
      closeForm,
      closeInspector,
      date,
      signal
    })
  }));
  function closeForm() {
    for (const { api } of bots) api.clear();
    App.ui.unmount(editor);
    editor.replaceChildren();
    editor.hidden = true;
  }
  const connected = client =>
    data.enabled && !client.paused && !client.originChanged && Date.parse(client.authorizedUntil) > Date.now();
  const canPreview = client =>
    data.canManage &&
    data.enabled &&
    !client.paused &&
    !client.originChanged &&
    client.tools.every(name => data.readTools.includes(name) || (name === "addon_report" && data.tools.includes(name)));
  const reportLabel = item =>
    [item.id + " @ " + item.version, item.name, t("projection_" + item.projection)].join(" · ");
  function metrics(entries) {
    const grid = box("row g-3 mt-1");
    for (const [key, value, tone] of entries) {
      const column = box("col-12 col-sm-4");
      const item = box(
        "rounded bg-light-" + tone + " py-3 px-4 h-100 d-flex align-items-center justify-content-between gap-2"
      );
      item.append(
        el("span", t(key), "fw-semibold text-gray-700 fs-7 " + wrap),
        el("strong", String(value), "fs-4 text-" + tone + " " + wrap)
      );
      column.append(item);
      grid.append(column);
    }
    return grid;
  }
  function loading() {
    const status = box("d-flex align-items-center gap-3 py-6 text-gray-600");
    status.append(box("spinner-border spinner-border-sm text-primary"), el("span", t("loading")));
    feedback(status);
  }
  async function act({ confirm, secure = true, perform, success }) {
    if (!live() || busy) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      if (confirm && (!(await App.confirm(t(confirm))) || !live())) return;
      if (secure && (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !live())) return;
      await perform();
      if (!live()) return;
      if (success) {
        App.toast(t(success));
        queued = true;
      }
    } catch (error) {
      if (live()) {
        App.toast(error.message || t("failed"), true);
        queued = true;
      }
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
      if (queued && live()) refresh();
    }
  }
  function showSummary() {
    const { enabled, endpoint, canSwitch, revision } = data;
    const shell = box("card card-flush border");
    const body = box("card-body p-5 p-md-7");
    const heading = box(row);
    const group = box("d-flex flex-wrap align-items-center gap-3");
    const badge = el("span", t(enabled ? "on" : "off"), "badge badge-light-" + (enabled ? "success" : "secondary"));
    badge.dataset.mcpState = enabled ? "on" : "off";
    group.append(icon("shield-tick"), el("h3", t("access"), "fs-4 fw-bold mb-0"), badge);
    heading.append(group);
    if (canSwitch && !data.halted && (endpoint || enabled)) {
      heading.append(
        button(enabled ? "disable" : "enable", enabled ? "light-danger" : "primary", () =>
          act({
            confirm: enabled ? "confirmDisable" : "confirmEnable",
            secure: !enabled,
            perform: () => request("/policy", "PUT", { enabled: !enabled, revision }),
            success: enabled ? "stopped" : "started"
          })
        )
      );
    }
    body.append(heading, el("p", t(enabled ? "online" : "offline"), "text-gray-700 mt-3 mb-5"));
    if (data.halted) body.append(note("halted", "danger"));
    if (canSwitch) {
      const actions = box("d-flex flex-wrap gap-2 mb-4");
      const change = action =>
        act({
          confirm: action + "Confirm",
          perform: () => request("/control", "PUT", { action, revision, operationsRevision: data.operationsRevision }),
          success: "savedControl"
        });
      if (!data.halted) {
        const key = data.operations ? "disableOps" : "enableOps";
        actions.append(button(key, "light-primary", () => change(key)));
      }
      const key = data.halted ? "releaseHalt" : "haltAll";
      actions.append(button(key, "light-danger", () => change(key)));
      body.append(actions);
      if (data.operations && data.actions?.length) {
        const toggles = el("details", "", "mb-4");
        toggles.append(el("summary", t("approvals"), "fw-semibold text-gray-900 cursor-pointer"));
        for (const item of data.actions) {
          const entry = box(row + " py-3 border-bottom");
          const key = item.revision ? "denyRequest" : "grantRequest";
          entry.append(
            el("span", t(item.name), "text-wrap"),
            button(key, item.revision ? "light-danger" : "light-primary", () =>
              act({
                confirm: key + "Confirm",
                success: "savedControl",
                perform: () =>
                  request("/action", "PUT", {
                    name: item.name,
                    operationsRevision: data.operationsRevision,
                    previous: item.revision,
                    enabled: !item.revision
                  })
              })
            )
          );
          toggles.append(entry);
        }
        body.append(toggles);
      }
    }
    if (endpoint) {
      const address = box(row + " bg-light rounded p-4");
      address.append(
        line("endpoint", endpoint, true),
        button("copy", "light-primary", () => copy(endpoint), "copy")
      );
      body.append(address);
    } else body.append(note("configure"));
    if (data.clients.length)
      body.append(
        metrics([
          ["approved", data.clients.filter(connected).length, "success"],
          ["paused", data.clients.filter(c => c.paused).length, "warning"],
          ["calls", data.clients.reduce((total, c) => total + c.calls, 0), "primary"]
        ])
      );
    shell.append(body);
    summary.replaceChildren(shell);
    summary.hidden = false;
  }
  function registration() {
    if (!data.canManage || !editor.hidden) return;
    closeInspector();
    const form = el("form", "", "card card-flush border border-primary p-5 p-md-7");
    form.dataset.uiValidate = "";
    form.autocomplete = "off";
    form.append(el("h3", t("new"), "fs-4 mb-2"), el("p", t("hint"), "text-gray-600 mb-5"));
    const fields = box("row g-5");
    const input = (key, limit, type = "text") => {
      const group = box("col-12 col-xl-6 fv-row min-w-0");
      const label = el("label", t(key), "form-label required");
      const control = el("input", "", "form-control form-control-solid");
      control.type = type;
      control.id = label.htmlFor = "mcp-" + key;
      control.required = true;
      control.name = key;
      if (type !== "number") {
        control.maxLength = limit;
        control.dataset.uiMaxlength = "";
      }
      group.append(label, control);
      fields.append(group);
      return control;
    };
    function hint(control, key) {
      // The Admin counter straddles the bottom border of length-limited inputs.
      const help = el("div", t(key), control.hasAttribute("maxlength") ? "form-text mt-6" : "form-text");
      help.id = control.id + "-hint";
      control.setAttribute("aria-describedby", help.id);
      control.parentElement.append(help);
    }
    const name = input("name", 64);
    name.placeholder = t("example");
    const redirect = input("redirectUri", 512, "url");
    redirect.placeholder = "https://app.example.com/callback";
    hint(redirect, "redirectHint");
    if (data.canChatgpt && data.endpoint)
      redirect.parentElement.append(
        button("cg_preset", "light-primary", () => {
          redirect.value = new URL(data.endpoint).origin + "/mcp/chatgpt/local";
          if (!name.value) name.value = t("chatgpt");
        })
      );
    const choices = el("fieldset", "", "col-12");
    choices.append(el("legend", t("choose"), "form-label required"));
    const options = box("row g-3");
    choices.append(options);
    fields.append(choices);
    const bundle = box("col-12");
    bundle.id = "mcp-bundle-options";
    const nested = box("rounded border p-4 p-md-5");
    const checkList = box("row g-3");
    nested.append(el("h4", t("readTools"), "fs-5 mb-2"), el("p", t("readCount"), "text-gray-600 mb-4"), checkList);
    const preset = el("select", "", "form-select form-select-solid mb-4");
    preset.setAttribute("aria-label", t("presetGrant"));
    preset.append(new Option(t("presetGrant"), ""));
    for (const key of Object.keys(data.directory.profiles)) preset.append(new Option(t("label" + key), key));
    nested.insertBefore(preset, checkList);
    const controls = [];
    for (const name of data.readTools) {
      const column = box("col-12 col-lg-6 min-w-0");
      const check = el("input", "", "form-check-input flex-shrink-0");
      check.type = "checkbox";
      check.value = name;
      check.id = "mcp-read-" + name;
      const label = el(
        "label",
        "",
        "form-check form-check-custom form-check-solid align-items-start gap-3 cursor-pointer"
      );
      label.htmlFor = check.id;
      const description = box("min-w-0 " + wrap);
      description.append(
        el("div", t(name), "fw-semibold text-gray-900"),
        el("div", t(name + "Hint"), "fs-7 text-gray-600")
      );
      label.append(check, description);
      column.append(label);
      checkList.append(column);
      controls.push(check);
    }
    const selected = () => controls.filter(c => c.checked).map(c => c.value);
    preset.addEventListener("change", () => {
      if (!preset.value) return;
      for (const c of controls) c.checked = data.directory.profiles[preset.value].includes(c.value);
      choose("bundle");
    });
    const restrict = box("row g-4 mt-2");
    for (const key of ["targetRef", "validMinutes"]) {
      const group = box("col-12 col-lg-6"),
        label = el("label", t(key), "form-label"),
        field = el("input", "", "form-control form-control-solid");
      field.id = label.htmlFor = "mcp-" + key;
      field.name = key;
      if (key === "validMinutes") {
        field.type = "number";
        field.min = 1;
        field.max = 129600;
      } else {
        field.maxLength = 16;
        field.pattern = "[0-9a-f]{16}";
      }
      group.append(label, field);
      restrict.append(group);
    }
    nested.append(restrict, el("p", t("targetRefHelp"), "text-gray-600 mt-2 fs-7"), line("boundEnv", data.environment));
    bundle.append(nested);
    fields.append(bundle);
    const duration = box("d-flex flex-wrap gap-2 mt-2");
    const warning = note("longWarning");
    warning.classList.add("mt-3");
    warning.hidden = true;
    for (const hours of data.canSwitch ? [8, 24, 168, 720, 2160, 0] : [8]) {
      const opt = el("input", "", "btn-check");
      opt.type = "radio";
      opt.name = "durationHours";
      opt.id = "mcp-duration-" + hours;
      opt.value = String(hours);
      opt.checked = hours === 8;
      opt.addEventListener("change", () => {
        warning.hidden = hours === 8;
      });
      const label = el(
        "label",
        t("duration" + hours),
        "btn btn-sm btn-light btn-active-light-primary border border-dashed text-wrap"
      );
      label.htmlFor = opt.id;
      duration.append(opt, label);
    }
    const lifetime = box("col-12");
    lifetime.append(el("h4", t("duration"), "fs-5 mt-3"), duration, warning);
    fields.append(lifetime);
    const task = input("taskId", 24);
    task.pattern = "[a-f0-9]{24}";
    hint(task, "taskHint");
    const groupIds = box("col-12 col-xl-6 fv-row min-w-0");
    const labelIds = el("label", t("taskIds"), "form-label required");
    const ids = el("textarea", "", "form-control form-control-solid font-monospace fs-7");
    ids.id = labelIds.htmlFor = "mcp-taskIds";
    ids.name = "taskIds";
    ids.rows = 3;
    ids.maxLength = 180;
    ids.dataset.uiAutosize = "1";
    ids.spellcheck = false;
    const parseIds = () =>
      ids.value
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
    const validateIds = () => {
      const values = parseIds();
      const valid =
        values.length >= 2 &&
        values.length <= 5 &&
        values.every(v => /^[a-f0-9]{24}$/.test(v)) &&
        new Set(values).size === values.length;
      ids.setCustomValidity(ids.disabled || valid ? "" : t("invalidIds"));
    };
    ids.addEventListener("input", validateIds);
    groupIds.append(labelIds, ids);
    hint(ids, "watchHint");
    fields.append(groupIds);
    const quota = input("perMinute", null, "number");
    quota.min = "1";
    quota.max = quota.value = "30";
    quota.step = "1";
    hint(quota, "quotaHint");
    const hourly = input("perHour", null, "number"),
      daily = input("perDay", null, "number"),
      ips = input("allowedIps", 380);
    for (const [control, maximum] of [
      [hourly, 1800],
      [daily, 43200]
    ]) {
      control.min = "1";
      control.max = String(maximum);
      control.placeholder = t("optional");
    }
    hint(ips, "ipHint");
    for (const field of [hourly, daily, ips]) {
      field.required = false;
      field.parentElement.querySelector("label").classList.remove("required");
    }
    const alertRow = box("col-12");
    const alertBox = el("input", "", "form-check-input flex-shrink-0");
    alertBox.type = "checkbox";
    alertBox.id = "mcp-alertRequests";
    const alertLabel = el("label", "", "form-check form-check-custom form-check-solid gap-3");
    alertLabel.append(alertBox, el("span", t("alertRequests")));
    alertRow.append(alertLabel);
    fields.append(alertRow);
    const reports = data.extensions || [];
    const reportRow = box("col-12");
    const reportLabelNode = el("label", t("extensionSelect"), "form-label required");
    const report = el("select", "", "form-select form-select-solid");
    report.id = reportLabelNode.htmlFor = "mcp-addon-report";
    report.name = "report";
    const placeholder = el("option", t("extensionChoose"));
    placeholder.value = "";
    report.append(placeholder);
    for (const item of reports) {
      const option = el("option", reportLabel(item));
      option.value = item.revision;
      report.append(option);
    }
    reportRow.append(reportLabelNode, report, el("p", t("extensionHint"), "fs-7 mt-2 text-gray-600"));
    fields.append(reportRow);
    const phone = el("input", "", "form-control");
    phone.name = "mikaDevice";
    phone.placeholder = t("mikaDevice");
    phone.pattern = "[a-f0-9]{24}";
    phone.setAttribute("aria-label", phone.placeholder);
    fields.append(phone);
    const facebook = el("fieldset", "", "col-12 vstack gap-3");
    const channel = el("select", "", "form-select form-select-solid");
    channel.id = "mcp-facebook-channel";
    channel.name = "facebookChannel";
    const fbLabel = el("label", t("facebookChannel"), "form-label required");
    fbLabel.htmlFor = channel.id;
    channel.append(new Option(t("facebookChoose"), ""));
    for (const key of data.facebookChannels || []) channel.append(new Option(facebookLabel(key), key));
    const option = key => {
      const label = el("label", "", "form-check form-check-custom gap-2 align-items-start");
      const input = el("input", "", "form-check-input flex-shrink-0");
      input.type = "checkbox";
      input.id = "mcp-" + key;
      label.append(input, el("span", t(key), "form-check-label text-break"));
      facebook.append(label);
      return input;
    };
    facebook.append(fbLabel, channel, note("facebookNotice", "info"));
    const facebookConversations = option("facebookConversations");
    const facebookRecent = option("facebookRecent");
    const facebookAck = option("facebookAck");
    const facebookReply = option("facebookReply");
    const facebookAttachments = option("facebookAttachments");
    const facebookPhotos = option("facebookPhotos");
    const syncPhotos = () => {
      facebookPhotos.disabled = facebookAttachments.disabled || !facebookReply.checked;
      if (facebookPhotos.disabled) facebookPhotos.checked = false;
    };
    facebookReply.addEventListener("change", syncPhotos);
    const facebookNotify = data.facebookNotify && option("facebookNotify");
    facebook.append(note("fbAgentHelp", "info"));
    const flags = Object.fromEntries(
      "context pageHistory pageInbox pageFaq pageTyping events handoff draft sources health media transcribe assets typing react read manage groups groupSend requests market notifications posts reports"
        .split(" ")
        .map(key => [key, option("fbGrant_" + key)])
    );
    const dependencies = {
      groupSend: "groups",
      draft: "context",
      handoff: "context",
      pageHistory: "context",
      pageInbox: "pageHistory",
      pageTyping: "pageHistory",
      pageFaq: "pageInbox",
      transcribe: "media"
    };
    const commerce = ["posts", "market", "notifications", "reports", "health"];
    const managedOnly = [
      "groups",
      "groupSend",
      "requests",
      "market",
      "notifications",
      "posts",
      "typing",
      "react",
      "read",
      "assets",
      "manage"
    ];
    function updateGrants() {
      const slot = data.facebookSetup?.channels.find(c => c.slot === channel.value);
      for (const [key, field] of Object.entries(flags)) {
        const visible =
          slot &&
          (!key.startsWith("page") || slot.channel === "page") &&
          (key !== "media" || slot.managed) &&
          (key !== "transcribe" || slot.managed || slot.channel === "page") &&
          (!managedOnly.includes(key) || slot.managed) &&
          (!["typing", "read"].includes(key) || slot.e2ee);
        field.parentElement.classList.toggle("d-none", !visible);
        field.disabled =
          !visible ||
          (flags.posts.checked && !commerce.includes(key)) ||
          (["draft", "manage", "pageTyping", "pageFaq"].includes(key) && !facebookReply.checked);
        if (field.disabled) field.checked = false;
      }
      for (const input of [facebookReply, facebookAck, facebookNotify, facebookRecent, facebookConversations].filter(
        Boolean
      )) {
        input.disabled =
          flags.posts.checked ||
          (input === facebookNotify && !slot?.notify) ||
          (input === facebookRecent && !slot?.managed);
        if (input.disabled) input.checked = false;
      }
    }
    facebookAttachments.addEventListener("change", () => {
      if (!facebookAttachments.checked) flags.transcribe.checked = false;
    });
    facebookReply.addEventListener("change", updateGrants);
    for (const [key, input] of Object.entries(flags))
      input.addEventListener("change", () => {
        if (input.checked) {
          if (key === "transcribe" && /^page(?:-|$)/.test(channel.value)) facebookAttachments.checked = true;
          else {
            for (let parent = dependencies[key]; parent; parent = dependencies[parent]) flags[parent].checked = true;
            if (key === "pageFaq")
              for (const needed of ["events", "handoff", "draft", "sources"]) flags[needed].checked = true;
          }
        } else {
          for (const child of Object.keys(dependencies))
            for (let parent = dependencies[child]; parent; parent = dependencies[parent])
              if (key === parent) flags[child].checked = false;
          if (["events", "handoff", "draft", "sources"].includes(key)) flags.pageFaq.checked = false;
        }
        updateGrants();
      });
    const resetChannel = () => {
      facebookAck.checked = facebookReply.checked = facebookConversations.checked = facebookRecent.checked = false;
      facebookRecent.disabled = !data.facebookSetup?.channels.some(c => c.slot === channel.value && c.managed);
      facebookRecent.parentElement.classList.toggle("d-none", facebookRecent.disabled);
      const page = /^page(?:-|$)/.test(channel.value);
      for (const input of [facebookAttachments, facebookPhotos]) {
        input.checked = false;
        input.disabled = !page;
        input.parentElement.classList.toggle("d-none", !page);
      }
      syncPhotos();
      for (const input of Object.values(flags)) input.checked = false;
      updateGrants();
      if (facebookNotify) {
        facebookNotify.checked = false;
        const available = data.facebookSetup?.channels.some(c => c.slot === channel.value && c.notify);
        facebookNotify.disabled = !available;
        facebookNotify.parentElement.classList.toggle("d-none", !available);
      }
    };
    channel.addEventListener("change", resetChannel);
    resetChannel();
    fields.append(facebook);
    const destinations = bots.map(({ channel, api }) => {
      const groups = box("col-12");
      const options = data[channel + "Groups"] || [];
      groups.append(note(options.length ? channel + "Groups" : channel + "Empty", "info"));
      const choices = options.map(item => {
        const line = box("d-flex flex-wrap gap-4 py-3 border-bottom");
        const destination = el("label", "", "d-flex gap-2 align-items-center text-break");
        const enabled = el("input", "", "form-check-input flex-shrink-0");
        enabled.type = "checkbox";
        enabled.checked = false;
        const mode = el("label", "", "d-flex gap-2 align-items-center text-break");
        const auto = el("input", "", "form-check-input flex-shrink-0");
        auto.type = "checkbox";
        auto.disabled = !enabled.checked || !data[channel + "GroupSend"];
        enabled.addEventListener("change", () => {
          auto.disabled = !enabled.checked || !data[channel + "GroupSend"];
          if (!enabled.checked) auto.checked = false;
        });
        destination.append(enabled, el("span", item.bot + " · " + item.alias));
        mode.append(auto, el("span", t(channel + "Auto")));
        line.append(destination, mode);
        groups.append(line);
        return { item, enabled, auto };
      });
      const privateBot = api.registration(groups);
      fields.append(groups);
      return { channel, groups, choices, privateBot };
    });
    const target = el("textarea", "", "form-control font-monospace");
    target.rows = 5;
    target.maxLength = 1000;
    target.setAttribute("aria-label", t("requestParams"));
    const targetBox = box("col-12");
    targetBox.append(el("span", t("requestParams"), "form-label"), target);
    fields.append(targetBox);
    target.addEventListener("input", () => target.setCustomValidity(""));
    const choose = tool => {
      const action = data.actions?.find(x => x.name === tool);
      targetBox.hidden = target.disabled = !action;
      target.required = !!action;
      target.value = action ? JSON.stringify(action.sample, null, 2) : "";
      target.setCustomValidity("");
      facebook.hidden = facebook.disabled = tool !== "facebook_messages_list";
      facebook.classList.toggle("d-none", facebook.hidden);
      channel.required = !facebook.disabled;
      for (const { groups, channel } of destinations) groups.hidden = tool !== channel + "_group_send";
      phone.hidden = phone.disabled = tool !== "mika_task_propose";
      phone.required = !phone.disabled;
      reportRow.hidden = report.disabled = tool !== "addon_report";
      report.required = !report.disabled;
      alertRow.hidden = tool !== "task_retry_request" || !data.tools.includes("notifyvn_send");
      const many = tool === "bundle";
      bundle.hidden = !many;
      for (const field of bundle.querySelectorAll("input")) field.disabled = !many;
      for (const field of [hourly, daily, ips]) {
        field.parentElement.hidden = !many;
        field.disabled = !many;
      }
      const chosen = many ? selected() : [tool];
      task.disabled = !chosen.includes("task_status") && tool !== "task_retry_request";
      task.parentElement.hidden = task.disabled;
      task.required = !task.disabled;
      ids.disabled = !chosen.includes("task_watchlist");
      groupIds.hidden = ids.disabled;
      ids.required = !ids.disabled;
      validateIds();
      if (!ids.disabled) window.autosize?.update?.(ids);
    };
    for (const check of controls) check.addEventListener("change", () => choose("bundle"));
    const direct = data.tools.filter(name =>
      name === "addon_report"
        ? reports.length > 0
        : !data.readTools.includes(name) ||
          ["task_status", "task_watchlist", "system_health", "system_version"].includes(name)
    );
    if (data.readTools.length) direct.push("bundle");
    for (const tool of direct) {
      const group = box("col-12 col-md-6");
      const control = el("input", "", "btn-check");
      control.type = "radio";
      control.name = "tool";
      control.id = "mcp-" + tool;
      control.value = tool;
      control.checked = tool === direct[0];
      control.addEventListener("change", () => choose(tool));
      const label = el(
        "label",
        "",
        "btn btn-outline btn-outline-dashed btn-active-light-primary d-flex text-start gap-3 align-items-center p-4 h-100"
      );
      label.htmlFor = control.id;
      const text = box("min-w-0");
      text.append(
        el("div", t(tool), "fw-bold text-gray-900 " + wrap),
        el("div", t(tool + "Hint"), "fs-7 text-gray-600 fw-normal " + wrap)
      );
      const glyphs = {
        task_status: "check-square",
        task_watchlist: "element-11",
        system_health: "pulse",
        system_version: "code",
        notifyvn_send: "notification"
      };
      label.append(icon(glyphs[tool] || "category"), text);
      group.append(control, label);
      options.append(group);
    }
    choose(direct[0]);
    const actions = box("d-flex flex-wrap justify-content-end gap-3 mt-5");
    const submit = button("register", "primary");
    submit.type = "submit";
    actions.append(
      button("cancel", "light", () => {
        if (!busy) closeForm();
      }),
      submit
    );
    form.append(fields, actions);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!form.reportValidity() || !live()) return;
      const values = Object.fromEntries(new FormData(form));
      values.name = values.name.trim();
      values.redirectUri = values.redirectUri.trim();
      values.durationHours = Number(values.durationHours);
      values.perMinute = Number(values.perMinute);
      if (values.tool === "facebook_messages_list") {
        const selected = Object.keys(flags).filter(k => flags[k].checked && !flags[k].disabled);
        if (selected.length) values.facebookFeatures = selected;
        values.facebookConversations = facebookConversations.checked;
        values.facebookRecent = !facebookRecent.disabled && facebookRecent.checked;
        values.facebookAck = facebookAck.checked;
        values.facebookReply = facebookReply.checked;
        values.facebookNotify = !!facebookNotify?.checked;
        values.facebookAttachments = !facebookAttachments.disabled && facebookAttachments.checked;
        values.facebookPhotos = !facebookPhotos.disabled && facebookPhotos.checked;
      }
      const destination = destinations.find(d => values.tool === d.channel + "_group_send");
      if (destination) {
        const { channel, choices, privateBot } = destination;
        const checked = choices.filter(c => c.enabled.checked);
        if (!checked.length && privateBot?.value) {
          const bot = data[channel + "Bots"].find(b => b.botRef === privateBot.value);
          if (!bot) return App.toast(t(channel + "Empty"), true);
          values[channel + "BotRef"] = bot.botRef;
          values.privatePolicy = {
            ...bot.defaults,
            allowInitiate: false,
            audience: "linked",
            readIncoming: true,
            ackIncoming: true,
            allowReply: true
          };
        } else if (privateBot?.value || checked.length > 20 || new Set(checked.map(c => c.item.botRef)).size !== 1)
          return App.toast(t(channel + "Groups"), true);
        values[channel + "Groups"] = checked.map(c => ({
          groupRef: c.item.groupRef,
          automatic: c.auto.checked,
          ...(!data[channel + "GroupSend"] && {
            policy: {
              ...data[channel + "Bots"].find(b => b.botRef === c.item.botRef).defaults,
              allowInitiate: false,
              readIncoming: true
            }
          })
        }));
      }
      if (!target.disabled) {
        try {
          values.parameters = JSON.parse(target.value);
        } catch {
          target.setCustomValidity(t("requestParams"));
          target.reportValidity();
          return;
        }
      }
      if (!ids.disabled) values.taskIds = parseIds();
      if (values.tool === "addon_report") {
        const binding = reports.find(item => item.revision === values.report);
        if (!binding) return App.toast(t("extensionStale"), true);
        const { id, name, revision } = binding;
        values.extension = { id, name, revision };
        delete values.report;
      }
      if (values.tool === "task_retry_request") values.alertRequests = !alertRow.hidden && alertBox.checked;
      if (values.tool === "bundle") {
        values.tools = selected();
        values.boundary = data.environment;
        if (!values.targetRef) delete values.targetRef;
        if (values.validMinutes) values.validMinutes = Number(values.validMinutes);
        else delete values.validMinutes;
        if (!values.tools.length || values.tools.length > 12) return App.toast(t("readCount"), true);
        values.allowedIps = ips.value
          .trim()
          .split(/[\s,]+/)
          .filter(Boolean);
        for (const key of ["perHour", "perDay"])
          if (values[key]) values[key] = Number(values[key]);
          else delete values[key];
      }
      act({
        perform: async () => {
          await request("/clients", "POST", values);
          if (live()) closeForm();
        },
        success: "registered"
      });
    });
    editor.hidden = false;
    editor.append(form);
    App.ui.mount(form);
    name.focus();
  }
  function identity(client) {
    const fields = box("d-flex flex-column gap-3");
    fields.append(
      line("clientId", client.id, true),
      line("redirectUri", client.redirectUri, true),
      line("scope", client.scope, true)
    );
    if (client.facebookChannel) {
      fields.append(
        line("facebookChannel", facebookLabel(client.facebookChannel)),
        line("permission", client.tools.map(t).join(" · ")),
        note("facebookNotice", "info")
      );
      if (client.tools.includes("facebook_conversations_list")) fields.append(note("facebookConversations", "info"));
      if (client.tools.includes("facebook_recent_conversations")) fields.append(note("facebookRecent"));
      if (client.facebookNotify) fields.append(note("facebookNotify", "info"));
      if (client.tools.includes("facebook_reply_send")) fields.append(note("facebookReply"));
      if (client.tools.includes("facebook_attachment_read")) fields.append(note("facebookAttachments"));
      if (client.tools.includes("facebook_photo_upload")) fields.append(note("facebookPhotos"));
    }
    for (const { channel, api } of bots)
      if (client[channel]) {
        fields.append(
          note(channel + "_group_sendHint"),
          line(channel + "Bot", client[channel].bot),
          line(channel + "Daily", client[channel].daily),
          line(channel + "Rate", client[channel].groupRate),
          note(channel + "Session", "info")
        );
        api.summary(fields, client);
      }
    if (client.extension) fields.append(line("extensionSelect", reportLabel(client.extension), true));
    if (client.parameters)
      fields.append(line("requestParams", JSON.stringify(client.parameters), true), line("boundEnv", client.boundary));
    if (client.taskId) fields.append(line("taskId", client.taskId, true));
    if (client.alertRequests) fields.append(note("alertRequests", "info"));
    if (client.taskIds?.length) {
      const selected = box("d-flex flex-column gap-1");
      selected.append(el("span", t("taskIds"), "fs-7 fw-semibold text-gray-600"));
      for (const id of client.taskIds) selected.append(el("code", id, "text-gray-900 fs-7 " + wrap));
      fields.append(selected);
    }
    fields.append(line("duration", t("duration" + (client.durationHours ?? 8))));
    if (client.tool === "bundle") {
      fields.append(line("readTools", client.tools.map(t).join(" · ")));
      if (client.validUntil) fields.append(line("untilGrant", date(client.validUntil)));
      if (client.boundary) fields.append(line("boundEnv", client.boundary));
      if (client.targetRef) fields.append(line("targetRef", client.targetRef, true));
      if (client.allowedIps?.length) fields.append(line("allowedIps", client.allowedIps.join(", "), true));
      if (client.perHour) fields.append(line("perHour", client.hourlyUsed + " / " + client.perHour));
      if (client.perDay) fields.append(line("perDay", client.dailyUsed + " / " + client.perDay));
    }
    fields.append(line("perMinute", String(client.perMinute)));
    return fields;
  }
  function closeInspector(restore = false) {
    clearTimeout(clearPreview);
    const opener = inspected;
    inspected = null;
    for (const tab of inspector.querySelectorAll('[data-bs-toggle="tab"]'))
      window.bootstrap?.Tab.getInstance(tab)?.dispose();
    inspector.replaceChildren();
    inspector.hidden = true;
    if (restore && opener) {
      const card = Array.from(list.querySelectorAll("[data-mcp-client]")).find(
        item => item.dataset.mcpClient === opener.id
      );
      const trigger = card?.querySelector('[data-mcp-action="details"]');
      if (trigger) {
        trigger.focus({ preventScroll: true });
        window.scrollTo({ top: opener.scrollY, behavior: "instant" });
        const bounds = trigger.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > innerHeight)
          trigger.scrollIntoView({ block: "center", behavior: "instant" });
      }
    }
  }
  function fingerprint(client) {
    return JSON.stringify([
      client.id,
      client.paused,
      client.originChanged,
      client.authorizedUntil,
      client.sessions?.map(g => g.id),
      client.durationHours,
      client.durationRevision,
      data.canSwitch,
      data.revision,
      data.canAudit,
      canPreview(client),
      data.endpoint
    ]);
  }
  function toolArgs(client, name) {
    if (name === "task_retry_request") return { eventId: "example-1" };
    if (name === "knowledge_fetch") return { id: "ops:connect" };
    if (name === "incident_timeline") return { incidentId: "0".repeat(24) };
    if (name === "github_pr_details") return { number: 1 };
    if (name === "release_compare") return { from: { runId: 1, attempt: 1 }, to: { runId: 2, attempt: 1 } };
    if (name === "recovery_preview") return { store: "local" };
    if (
      [
        "release_assessment",
        "github_ci_diagnostics",
        "deployment_timeline",
        "rollback_preview",
        "deployment_verify"
      ].includes(name)
    )
      return { runId: 1, attempt: 1 };
    const refs = {
      vps_maintenance_preview: "nodeRef",
      vps_capacity_forecast: "reporterRef",
      docker_diagnostics: "containerRef"
    };
    if (Object.hasOwn(refs, name)) return { [refs[name]]: "0000000000000000" };
    if (name === "dns_change_preview")
      return { zoneRef: "0".repeat(16), recordRef: "0".repeat(16), version: "0".repeat(16), ttl: 300 };
    if (["domain_health", "cloudflare_traffic", "dns_diagnostics", "dns_list"].includes(name))
      return { zoneRef: "0000000000000000" };
    return name === "task_status" ? { taskId: client.taskId } : {};
  }
  function showInspector(client) {
    if (busy) return;
    closeInspector();
    const state = { id: client.id, binding: fingerprint(client), scrollY: window.scrollY };
    inspected = state;
    const attached = () => live() && inspected === state;
    const path = "/clients/" + encodeURIComponent(client.id);
    const card = box("card card-flush border border-primary p-5 p-md-7");
    card.dataset.mcpInspector = client.id;
    card.setAttribute("role", "region");
    const head = box(row);
    const name = el("h3", client.name, "fs-4 mb-0 " + wrap);
    name.id = "mcp-inspector-title";
    name.dir = "auto";
    name.tabIndex = -1;
    card.setAttribute("aria-labelledby", name.id);
    head.append(
      name,
      button("close", "light", () => closeInspector(true), "cross")
    );
    const tabs = el("ul", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fw-semibold gap-4 flex-wrap mt-3 mb-5");
    tabs.setAttribute("role", "tablist");
    const panels = box("tab-content");
    function tab(key) {
      const first = !tabs.childElementCount;
      const item = el("li", "", "nav-item");
      item.setAttribute("role", "presentation");
      const link = el("button", t(key), "nav-link mx-0" + (first ? " active" : ""));
      link.type = "button";
      link.id = "mcp-tab-" + key;
      link.dataset.bsToggle = "tab";
      link.dataset.bsTarget = "#mcp-pane-" + key;
      link.setAttribute("role", "tab");
      link.setAttribute("aria-controls", "mcp-pane-" + key);
      link.setAttribute("aria-selected", String(first));
      item.append(link);
      tabs.append(item);
      const pane = box("tab-pane" + (first ? " show active" : ""));
      pane.id = "mcp-pane-" + key;
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", link.id);
      panels.append(pane);
      return pane;
    }
    function format(value) {
      const code = el(
        "pre",
        JSON.stringify(value, null, 2),
        "bg-light rounded text-gray-900 p-4 fs-7 font-monospace mb-0 text-break"
      );
      code.style.whiteSpace = "pre-wrap";
      code.style.overflowWrap = "anywhere";
      return code;
    }
    const sending = client.tool === "notifyvn_send";
    const config = tab("connection");
    if (connected(client) && client.tool !== "bundle" && client.durationHours !== 8)
      config.append(note(client.independent ? "independentGrant" : "legacyGrant", "info"));
    if (data.canSwitch && !client.paused && client.durationRevision) {
      const label = el("label", t("duration"), "form-label");
      const select = el("select", "", "form-select form-select-sm w-auto mw-100");
      select.id = label.htmlFor = "mcp-edit-duration";
      for (const hours of [8, 24, 168, 720, 2160, 0])
        select.append(new Option(t("duration" + hours), String(hours), false, hours === client.durationHours));
      const save = button("saveDuration", "primary", () => {
        const durationHours = Number(select.value);
        act({
          confirm: client.telegram
            ? "confirmTelegramDuration"
            : client.zalo
              ? "confirmZaloDuration"
              : "confirmDuration",
          perform: async () => {
            await request(path + "/duration", "PUT", { revision: client.durationRevision, durationHours });
            if (attached()) closeInspector();
          },
          success: "durationSaved"
        });
      });
      const warning = note("longWarning");
      const sync = () => {
        save.disabled = Number(select.value) === client.durationHours;
        warning.hidden = select.value === "8";
      };
      select.addEventListener("change", sync);
      sync();
      const controls = box("d-flex flex-wrap gap-2 align-items-center mb-3");
      controls.append(select, save);
      config.append(label, controls, warning);
    }
    if (!data.endpoint || client.originChanged) config.append(note("originChanged"));
    else {
      const settings = {
        resource: data.endpoint,
        client_id: client.id,
        redirect_uri: client.redirectUri,
        scope: client.scope,
        token_endpoint_auth_method: "none",
        code_challenge_method: "S256"
      };
      const example = { name: client.tools[0], arguments: toolArgs(client, client.tools[0]) };
      if (sending) {
        example.arguments = { eventId: "example-1", message: t("exampleMessage") };
        config.append(note("notifyvn_sendHint"));
      }
      const configBlock = (key, value) => {
        const heading = box(row + " mb-2");
        heading.append(
          el("h5", t(key), "fs-6 mb-0 " + wrap),
          button("copy", "light-primary", () => copy(JSON.stringify(value, null, 2)), "copy")
        );
        const code = format(value);
        const boxItem = box("mt-4 min-w-0");
        boxItem.append(heading, code);
        return boxItem;
      };
      config.append(
        el("p", t("configHint"), "text-gray-600 mb-3"),
        configBlock("oauthSettings", settings),
        configBlock("exampleCall", example)
      );
    }
    const guide = el("details", "", "mt-5");
    guide.append(
      el("summary", t("guide"), "cursor-pointer text-primary fw-semibold"),
      el("p", t("guideClients"), "mt-3"),
      el("p", t("guideTest"), "mb-0")
    );
    config.append(guide);
    if (data.canManage) {
      const check = box("mt-3");
      check.setAttribute("role", "status");
      config.append(
        button(
          "diagnose",
          "light-primary mt-4",
          () =>
            act({
              secure: false,
              perform: async () => {
                const result = await request(path + "/diagnostics");
                if (attached())
                  check.replaceChildren(
                    note(
                      result.connected ? "preflightLive" : result.ready ? "preflightOk" : "preflightMissing",
                      result.ready ? "success" : "warning"
                    )
                  );
              }
            }),
          "verify"
        ),
        check
      );
    }
    if (client.tool === "bundle") {
      const pane = tab("sessions");
      pane.append(el("p", t("sessionLimit"), "text-gray-600"));
      if (!client.sessions.length) pane.append(note("noSessions", "info"));
      for (const session of client.sessions) {
        const container = box("d-flex flex-wrap gap-5 py-4 border-top align-items-end");
        container.append(
          ...(session.background ? [note(session.independent ? "independentGrant" : "legacyGrant", "info")] : []),
          line("sessionStart", date(session.issuedAt)),
          line("sessionRenewed", date(session.renewedAt)),
          line("lastCall", date(session.lastRequestAt)),
          line("until", date(session.authorizedUntil))
        );
        if (data.canManage)
          container.append(
            button("revokeSession", "light-danger", () =>
              act({
                secure: false,
                confirm: "confirmSession",
                perform: () => request(path + "/sessions/" + encodeURIComponent(session.id), "DELETE"),
                success: "revoked"
              })
            )
          );
        pane.append(container);
      }
    }
    if (
      data.canManage &&
      !sending &&
      !client.parameters &&
      client.tool !== "task_retry_request" &&
      client.tool !== "chatgpt_exchange"
    ) {
      const preview = tab("preview");
      if (canPreview(client)) {
        const result = box("mt-4");
        result.setAttribute("role", "status");
        let sequence = 0;
        const clear = () => {
          sequence++;
          clearTimeout(clearPreview);
          result.replaceChildren();
        };
        const edit = box("mb-4");
        const tools = box("d-flex gap-2 flex-wrap mb-4");
        let selected = client.tools[0];
        const json = el("textarea", "", "form-control form-control-solid font-monospace fs-7");
        json.id = "mcp-arguments";
        json.rows = 3;
        json.maxLength = 1500;
        json.spellcheck = false;
        json.value = JSON.stringify(toolArgs(client, selected), null, 2);
        const label = el("label", t("arguments"), "form-label");
        label.htmlFor = json.id;
        for (const tool of client.tools) {
          const opt = el("input", "", "btn-check");
          opt.type = "radio";
          opt.name = "previewTool";
          opt.value = tool;
          opt.checked = tool === selected;
          opt.id = "mcp-test-" + tool;
          const item = el("label", t(tool), "btn btn-sm btn-outline btn-outline-dashed btn-active-light-primary");
          item.htmlFor = opt.id;
          opt.addEventListener("change", () => {
            clear();
            selected = tool;
            json.value = JSON.stringify(toolArgs(client, selected), null, 2);
          });
          tools.append(opt, item);
        }
        if (client.tools.length > 1) edit.append(el("div", t("selectTool"), "form-label"), tools);
        json.addEventListener("input", clear);
        edit.append(label, json);
        const run = button(
          "runPreview",
          "light-primary",
          () => {
            if (!attached() || busy) return;
            clear();
            const activePreview = sequence;
            act({
              perform: async () => {
                if (!attached() || activePreview !== sequence) return;
                run.disabled = true;
                result.replaceChildren(el("span", t("loading"), "text-gray-600"));
                try {
                  let args;
                  try {
                    args = JSON.parse(json.value);
                    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error();
                  } catch {
                    throw new Error(t("jsonError"));
                  }
                  const started = performance.now();
                  const sample = await request(path + "/preview", "POST", { tool: selected, arguments: args });
                  const elapsed = Math.round(performance.now() - started);
                  if (!attached() || activePreview !== sequence) return;
                  const code = format(sample.result);
                  code.dataset.mcpPreview = "result";
                  const caption = box(row + " mb-3");
                  caption.append(
                    line("sampleTime", date(sample.observedAt)),
                    line("elapsed", elapsed),
                    button("clear", "light", clear)
                  );
                  result.replaceChildren(caption);
                  if (selected === "deployment_timeline") {
                    const comparison = box("row g-3 mb-4");
                    for (const key of ["before", "after"]) {
                      const sampleWindow = sample.result[key],
                        col = box("col-12 col-md-6");
                      const tile = box("border rounded p-3 h-100");
                      tile.append(el("h5", t("window_" + key)));
                      if (sampleWindow?.ratePct != null) {
                        const bar = el("progress", "", "w-100");
                        bar.max = 100;
                        bar.value = sampleWindow.ratePct;
                        bar.setAttribute("aria-label", t("errorRate"));
                        tile.append(
                          line("errorRate", sampleWindow.ratePct.toFixed(2) + "%"),
                          bar,
                          line("p95Ms", sampleWindow.worstP95Ms ?? "—"),
                          line("sampleTime", date(sampleWindow.at))
                        );
                      } else tile.append(note("unmeasured", "info"));
                      col.append(tile);
                      comparison.append(col);
                    }
                    result.append(comparison);
                  }
                  result.append(code);
                  clearPreview = setTimeout(clear, 60000);
                } catch (err) {
                  if (attached()) clear();
                  throw err;
                } finally {
                  run.disabled = false;
                }
              }
            });
          },
          "eye"
        );
        preview.append(el("p", t("previewHint"), "text-gray-600 mb-4"), edit, run, result);
        tabs.querySelector("#mcp-tab-preview").addEventListener("hidden.bs.tab", clear);
      } else preview.append(note("previewDenied"));
    }
    if (data.canAudit) {
      const history = tab("activity");
      const output = box("");
      output.setAttribute("role", "status");
      let loaded = false;
      const read = async () => {
        if (!attached() || reload.disabled) return;
        reload.disabled = true;
        output.replaceChildren(el("div", t("loading"), "py-4 text-gray-600"));
        try {
          const sample = await request(path + "/activity");
          if (!attached()) return;
          loaded = true;
          if (!sample.items.length) {
            output.replaceChildren(el("p", t("noActivity"), "my-5 text-gray-600"));
            return;
          }
          output.replaceChildren(
            metrics([
              ["allowed", sample.allowed, "success"],
              ["denied", sample.denied, "danger"],
              ["avgTime", sample.averageMs ?? "–", "primary"]
            ])
          );
          const items = el("ol", "", "list-unstyled mb-0 mt-5");
          for (const entry of sample.items) {
            const item = el("li", "", row + " py-3 border-top border-gray-200");
            const meta = box("d-flex flex-column gap-1 min-w-0");
            meta.append(
              el(
                "span",
                entry.method === "other" ? t("other") : entry.method,
                "fw-semibold text-gray-900 fs-7 font-monospace " + wrap
              ),
              el("time", date(entry.at), "fs-8 text-gray-600")
            );
            const detail = box("d-flex flex-wrap align-items-center gap-2");
            if (entry.durationMs !== null) detail.append(el("span", entry.durationMs + " ms", "fs-7 text-gray-700"));
            detail.append(
              el(
                "span",
                t("outcome_" + entry.reason),
                "badge badge-light-" + (entry.allowed ? "success" : "danger") + " " + wrap
              )
            );
            item.append(meta, detail);
            items.append(item);
          }
          output.append(items);
        } catch {
          if (attached()) output.replaceChildren(note("historyError", "danger"));
        } finally {
          reload.disabled = false;
        }
      };
      const reload = button("refreshActivity", "light-primary", read, "arrows-circle");
      history.append(el("p", t("activityHint"), "text-gray-600"), reload, output);
      tabs.querySelector("#mcp-tab-activity").addEventListener("shown.bs.tab", () => {
        if (!loaded) read();
      });
    }
    card.append(head, tabs, panels);
    inspector.replaceChildren(card);
    inspector.hidden = false;
    name.focus({ preventScroll: true });
    inspector.scrollIntoView({ block: "center" });
  }
  function clientCard(client) {
    const column = box(data.clients.length > 1 ? "col-12 col-xl-6 min-w-0" : "col-12 min-w-0");
    if (data.clients.length === 1) column.classList.add("px-0");
    const card = box("card card-flush border h-100");
    card.dataset.mcpClient = client.id;
    const body = box("card-body p-5 d-flex flex-column gap-4");
    const head = box(row);
    const title = el("h4", client.name, "fs-5 text-gray-900 mb-0 " + wrap);
    title.dir = "auto";
    head.append(title);
    const path = "/clients/" + encodeURIComponent(client.id);
    const items = [
      { label: t("copyId"), action: () => copy(client.id) },
      { label: t("copyScope"), action: () => copy(client.scope) }
    ];
    if (data.canManage)
      items.push(
        { divider: true },
        {
          label: t(client.paused ? "resume" : "pause"),
          action: () =>
            act({
              secure: client.paused,
              confirm: client.paused ? "confirmResume" : "confirmPause",
              perform: () =>
                request(
                  path + (client.paused ? "/resume" : "/pause"),
                  "POST",
                  client.paused ? { pauseId: client.pauseId } : {}
                ),
              success: client.paused ? "resumed" : "pauseDone"
            })
        },
        {
          label: t("revoke"),
          action: () =>
            act({
              secure: false,
              confirm: "confirmRevoke",
              perform: () => request(path + "/revoke", "POST", {}),
              success: "revoked"
            })
        },
        {
          label: t("remove"),
          danger: true,
          action: () => act({ confirm: "confirmRemove", perform: () => request(path, "DELETE"), success: "removed" })
        }
      );
    head.append(App.actionMenu(items, { label: t("actions") }));
    const meta = box("d-flex flex-wrap align-items-center gap-2");
    const valid = connected(client);
    meta.append(
      el("span", t(client.tool), "badge badge-light-primary " + wrap),
      el(
        "span",
        t(client.paused ? "paused" : valid ? "approved" : "inactive"),
        "badge badge-light-" + (client.paused ? "warning" : valid ? "success" : "secondary") + " " + wrap
      )
    );
    body.append(head, meta);
    if (client.originChanged) body.append(note("originChanged"));
    for (const { channel, api } of bots) if (client[channel] && data.canManage) api.openButton(body, client);
    body.append(identity(client));
    const footer = box(row + " border-top border-gray-200 pt-4 mt-auto");
    footer.append(
      line("calls", String(client.calls)),
      line("window", client.used + " / " + client.perMinute),
      line("lastUsed", date(client.lastUsedAt))
    );
    if (valid) footer.append(line("until", date(client.authorizedUntil)));
    body.append(
      footer,
      button("details", "light-primary", () => showInspector(client), "setting-2")
    );
    card.append(body);
    column.append(card);
    return column;
  }
  function facebookLabel(key) {
    const slot = data.facebookSetup?.channels.find(item => item.slot === key);
    return [t("facebook_" + (slot?.channel || key.split("-")[0])), slot?.label, slot?.account]
      .filter(Boolean)
      .join(" · ");
  }
  let selectedFacebook = /^#facebook-register=((?:page|personal)(?:-[\w-]{24})?)$/.exec(location.hash)?.[1];
  if (selectedFacebook) history.replaceState(history.state, "", location.pathname + location.search);
  function openFacebook() {
    const key = selectedFacebook;
    selectedFacebook = null;
    if (
      !data.canManage ||
      !data.enabled ||
      !data.endpoint ||
      !data.facebookChannels?.includes(key) ||
      data.clients.some(c => c.facebookChannel === key)
    )
      return;
    registration();
    editor.querySelector("#mcp-facebook_messages_list")?.click();
    const select = editor.querySelector("#mcp-facebook-channel");
    if (select) {
      select.value = key;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  const batchSize = 24;
  let visibleClients = batchSize;
  function showClients() {
    const header = box(row + " mb-4");
    const tools = box("d-flex flex-wrap gap-2");
    tools.append(button("reload", "light", () => refresh(), "arrows-circle"));
    const { clients, canManage, endpoint } = data;
    if (canManage && endpoint && data.tools.length) tools.append(button("new", "light-primary", registration, "plus"));
    header.append(el("h3", t("clients") + " (" + clients.length + ")", "fs-4 fw-bold mb-0"), tools);
    list.replaceChildren(header);
    if (!canManage || !data.tools.length || !endpoint) closeForm();
    for (const { api } of bots) api.reconcile(clients);
    if (clients.length) {
      const grid = box("row gy-4 mx-0");
      list.append(grid);
      const more = button("moreClients", "light-primary", () => {
        visibleClients += batchSize;
        appendCards();
      });
      function appendCards() {
        for (const client of clients.slice(grid.childElementCount, visibleClients)) grid.append(clientCard(client));
        more.hidden = grid.childElementCount >= clients.length;
      }
      appendCards();
      list.append(more);
    } else {
      const empty = box("rounded border border-dashed text-center py-8 px-4");
      empty.append(
        icon("abstract-26"),
        el("h4", t("empty"), "fs-5 mt-3"),
        el("div", t(canManage ? "start" : "readOnly"), "text-gray-600")
      );
      list.append(empty);
    }
    if (canManage && !data.tools.length) list.append(note("noTools"));
    list.hidden = false;
  }
  const pages = window.mcpWorkspace({
    workspace,
    clients,
    t,
    el,
    box,
    button,
    icon,
    line,
    row,
    wrap,
    act,
    metrics,
    request,
    live,
    date,
    note,
    signal,
    snapshot: () => data,
    registerReport: revision => {
      if (!editor.hidden || !data.canManage) return;
      registration();
      editor.querySelector('input[name="tool"][value="addon_report"]')?.click();
      const select = editor.querySelector("#mcp-addon-report");
      if (select) {
        select.value = revision;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    },
    dismiss: () => {
      closeForm();
      closeInspector();
    }
  });
  async function refresh() {
    if (!live()) return;
    if (reading || busy || list.querySelector(".dropdown-menu.show")) {
      queued = true;
      return;
    }
    queued = false;
    reading = true;
    try {
      const snapshot = await request();
      if (!live()) return;
      if (busy || list.querySelector(".dropdown-menu.show")) {
        queued = true;
        return;
      }
      // A socket echo may arrive while the administrator is using a menu.
      // Avoid replacing focused controls with an identical snapshot.
      if (data && !list.hidden && workspace.childElementCount && JSON.stringify(snapshot) === JSON.stringify(data))
        return;
      data = snapshot;
      if (inspected) {
        const current = data.clients.find(client => client.id === inspected.id);
        if (!current || fingerprint(current) !== inspected.binding) closeInspector();
      }
      const requestClient = review.querySelector("[data-mcp-review]")?.dataset.mcpReview;
      if (requestClient && !data.clients.some(c => c.id === requestClient && !c.paused && !c.originChanged))
        expireReview();
      feedback(null);
      showSummary();
      showClients();
      pages.update();
      if (selectedFacebook) openFacebook();
      if (!data.enabled || !data.canManage) expireReview();
    } catch {
      if (!live()) return;
      closeForm();
      closeInspector();
      pages.clear();
      list.hidden = summary.hidden = true;
      list.replaceChildren();
      summary.replaceChildren();
      expireReview();
      const retry = note("failed", "danger");
      retry.append(button("reload", "light", () => refresh()));
      feedback(retry);
    } finally {
      reading = false;
      if (live() && queued && !busy && !list.querySelector(".dropdown-menu.show")) changed();
    }
  }
  function expireReview() {
    if (review.hidden) return;
    clearTimeout(expires);
    review.replaceChildren(note("request_expired"));
  }
  async function inspect() {
    if (!handle || !live()) return;
    review.hidden = false;
    try {
      const { client, expiresAt } = await request("/consent/inspect", "POST", { request: handle });
      if (!live()) return;
      const remaining = Date.parse(expiresAt) - Date.now();
      if (!data?.enabled || !data.canManage || remaining <= 0) return expireReview();
      const card = box("border border-primary rounded p-5 d-flex flex-column gap-4");
      card.setAttribute("role", "region");
      card.dataset.mcpReview = client.id;
      card.setAttribute("aria-label", t("consent"));
      card.append(
        el("h3", t("consent"), "fs-4 mb-0"),
        note("review"),
        el("h4", client.name, "fs-5 mb-0 " + wrap),
        line("permission", t(client.tool)),
        identity(client),
        line("expires", date(expiresAt))
      );
      const sending = client.tool === "notifyvn_send";
      const proposing = client.tool === "task_retry_request";
      if (client.mikaDevice)
        card.append(line("mikaDevice", client.mikaDevice), note("mika_task_proposeHint", "warning"));
      if (client.parameters) card.append(note(client.tool + "Hint", "warning"));
      if (proposing) card.append(note("task_retry_requestHint"));
      if (sending) card.append(note("notifyvn_sendHint"));
      if (client.tool === "chatgpt_exchange") card.append(note("chatgpt_exchangeHint"));
      const background = (client.durationHours ?? 8) !== 8;
      card.append(note(background ? "longWarning" : "loginWarning", background ? "warning" : "info"));
      const decide = accept =>
        act({
          secure: accept,
          confirm: accept
            ? background
              ? "confirmBackground"
              : client.parameters
                ? "confirmApp"
                : proposing
                  ? "confirmRequests"
                  : sending
                    ? "confirmSend"
                    : "confirmApprove"
            : null,
          perform: async () => {
            const { redirect } = await request("/consent/decide", "POST", {
              request: handle,
              accept,
              ...(accept && background ? { background: true, independent: true } : {})
            });
            if (!live()) return;
            const url = new URL(redirect);
            if (
              url.origin + url.pathname !== client.redirectUri ||
              url.hash ||
              url.username ||
              url.password ||
              !["https:", "http:"].includes(url.protocol)
            )
              throw new Error(t("invalid"));
            expireReview();
            location.replace(url.href);
          }
        });
      const actions = box("d-flex flex-wrap gap-3");
      actions.append(
        button("decline", "light-danger", () => decide(false)),
        button(proposing ? "allowRequests" : sending ? "approveSend" : "approve", "primary", () => decide(true))
      );
      card.append(actions);
      review.replaceChildren(card);
      expires = setTimeout(expireReview, remaining);
    } catch {
      if (live()) expireReview();
    }
  }
  function changed() {
    if (!live()) return;
    if (!busy) pages.changed();
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  }
  root.addEventListener("hidden.bs.dropdown", () => {
    if (queued) changed();
  });
  const permissionsChanged = () => {
    pages.clear();
    closeInspector();
    closeForm();
    expireReview();
    changed();
  };
  const socket = App.socket;
  socket?.on("permissions:changed", permissionsChanged);
  for (const event of ["mcp:changed", "connect"]) socket?.on(event, changed);
  loading();
  refresh().then(async () => {
    if (planCallback && data?.canChatgpt && live()) {
      const pane = root.querySelector("#mcp-nav-chatgpt");
      await act({
        perform: async () => {
          const state = await request("/chatgpt/view", "POST", {});
          const res = await request("/chatgpt/finish", "POST", { ...planCallback, revision: state.revision });
          App.toast(t(res.error ? "cg_" + res.error : "cg_connected"), !!res.error);
        }
      });
      if (live() && pane) window.bootstrap.Tab.getOrCreateInstance(pane).show();
    } else await inspect();
  });
  return () => {
    controller.abort();
    closeForm();
    pages.clear();
    closeInspector();
    socket?.off("permissions:changed", permissionsChanged);
    clearTimeout(timer);
    clearTimeout(expires);
    for (const event of ["mcp:changed", "connect"]) socket?.off(event, changed);
    App.ui.unmount(root);
    root.remove();
  };
};
