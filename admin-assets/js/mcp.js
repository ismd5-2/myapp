"use strict";

/** The registration is bound to one tool. Only the client receives OAuth tokens. */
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
  root.append(review, message, summary, editor, inspector, list);
  panel.replaceChildren(root);
  const handle = /^#mcp-request=([\w-]{43})$/.exec(location.hash)?.[1];
  if (handle) history.replaceState(history.state, "", location.pathname + location.search);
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
  function closeForm() {
    App.ui.unmount(editor);
    editor.replaceChildren();
    editor.hidden = true;
  }
  const connected = client =>
    data.enabled && !client.paused && !client.originChanged && Date.parse(client.authorizedUntil) > Date.now();
  const canPreview = client =>
    data.canManage && data.enabled && !client.paused && !client.originChanged && data.tools.includes(client.tool);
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
      if (secure && (!(await App.ensureRecentAuth({ sensitive: true, signal })) || !live())) return;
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
    if (canSwitch && (endpoint || enabled)) {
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
    const choices = el("fieldset", "", "col-12");
    choices.append(el("legend", t("choose"), "form-label required"));
    const options = box("row g-3");
    choices.append(options);
    fields.append(choices);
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
    const choose = tool => {
      task.disabled = tool !== "task_status";
      task.parentElement.hidden = task.disabled;
      task.required = !task.disabled;
      ids.disabled = tool !== "task_watchlist";
      groupIds.hidden = ids.disabled;
      ids.required = !ids.disabled;
      validateIds();
      if (!ids.disabled) window.autosize?.update?.(ids);
    };
    for (const tool of data.tools) {
      const group = box("col-12 col-md-6");
      const control = el("input", "", "btn-check");
      control.type = "radio";
      control.name = "tool";
      control.id = "mcp-" + tool;
      control.value = tool;
      control.checked = tool === data.tools[0];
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
      label.append(icon(glyphs[tool]), text);
      group.append(control, label);
      options.append(group);
    }
    choose(data.tools[0]);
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
      values.perMinute = Number(values.perMinute);
      if (values.tool === "task_watchlist") values.taskIds = parseIds();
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
    if (client.taskId) fields.append(line("taskId", client.taskId, true));
    if (client.taskIds?.length) {
      const selected = box("d-flex flex-column gap-1");
      selected.append(el("span", t("taskIds"), "fs-7 fw-semibold text-gray-600"));
      for (const id of client.taskIds) selected.append(el("code", id, "text-gray-900 fs-7 " + wrap));
      fields.append(selected);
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
      data.revision,
      data.canAudit,
      canPreview(client),
      data.endpoint
    ]);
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
      const example = { name: client.tool, arguments: client.taskId ? { taskId: client.taskId } : {} };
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
    if (data.canManage && !sending) {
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
                  const sample = await request(path + "/preview", "POST", {});
                  if (!attached() || activePreview !== sequence) return;
                  const code = format(sample.result);
                  code.dataset.mcpPreview = "result";
                  const caption = box(row + " mb-3");
                  caption.append(line("sampleTime", date(sample.observedAt)), button("clear", "light", clear));
                  result.replaceChildren(caption, code);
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
        preview.append(el("p", t("previewHint"), "text-gray-600 mb-4"), run, result);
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
  function showClients() {
    const header = box(row + " mb-4");
    const tools = box("d-flex flex-wrap gap-2");
    tools.append(button("reload", "light", () => refresh(), "arrows-circle"));
    const { clients, limit, canManage, endpoint } = data;
    if (canManage && endpoint && data.tools.length && clients.length < limit)
      tools.append(button("new", "light-primary", registration, "plus"));
    header.append(el("h3", t("clients") + " (" + clients.length + "/" + limit + ")", "fs-4 fw-bold mb-0"), tools);
    list.replaceChildren(header);
    if (!canManage || !data.tools.length || !endpoint || clients.length >= limit) closeForm();
    if (clients.length) {
      const grid = box("row gy-4 mx-0");
      for (const client of clients) grid.append(clientCard(client));
      list.append(grid);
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
    if (clients.length >= limit) list.append(note("limit"));
    list.hidden = false;
  }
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
      if (busy) {
        queued = true;
        return;
      }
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
      if (!data.enabled || !data.canManage) expireReview();
    } catch {
      if (!live()) return;
      closeForm();
      closeInspector();
      list.hidden = summary.hidden = true;
      list.replaceChildren();
      summary.replaceChildren();
      expireReview();
      const retry = note("failed", "danger");
      retry.append(button("reload", "light", () => refresh()));
      feedback(retry);
    } finally {
      reading = false;
      if (live() && queued && !busy) changed();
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
      if (sending) card.append(note("notifyvn_sendHint"));
      const decide = accept =>
        act({
          secure: accept,
          confirm: accept ? (sending ? "confirmSend" : "confirmApprove") : null,
          perform: async () => {
            const { redirect } = await request("/consent/decide", "POST", { request: handle, accept });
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
        button(sending ? "approveSend" : "approve", "primary", () => decide(true))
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
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  }
  root.addEventListener("hidden.bs.dropdown", () => {
    if (queued) changed();
  });
  const permissionsChanged = () => {
    closeInspector();
    closeForm();
    expireReview();
    changed();
  };
  const socket = App.socket;
  socket?.on("permissions:changed", permissionsChanged);
  for (const event of ["mcp:changed", "connect"]) socket?.on(event, changed);
  loading();
  refresh().then(inspect);
  return () => {
    controller.abort();
    closeInspector();
    socket?.off("permissions:changed", permissionsChanged);
    clearTimeout(timer);
    clearTimeout(expires);
    for (const event of ["mcp:changed", "connect"]) socket?.off(event, changed);
    App.ui.unmount(root);
    root.remove();
  };
};
