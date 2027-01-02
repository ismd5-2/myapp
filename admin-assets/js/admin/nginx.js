"use strict";
window.AdminModuleRegistry.define("nginx", ctx => {
  const { panel, node, button, request, hasGrant } = ctx;
  const t = (key, vars) => App.t(["nginx_manager", key].join("."), vars);
  const base = "/api/admin/nginx";
  let disposed = false,
    generation = 0,
    host = "",
    selected = "",
    current = "overview",
    snapshot,
    source = "",
    cursor = null,
    olderCursor = null,
    query = "",
    filters = {},
    watching = false,
    logBox,
    statusBox,
    lineCount,
    autoScroll,
    viewerLines = [],
    drafts = [],
    historyHandle = null,
    reconnect,
    changed,
    onLogs,
    selectorsCleanup,
    logReadSequence = 0;
  let prettyLogs = true,
    wrapLogs = true,
    followLogs = true;
  const pending = new Set();
  const url = suffix => base + "/hosts/" + encodeURIComponent(host) + suffix;
  const action = async fn => {
    try {
      return await fn();
    } catch (error) {
      if (!disposed && error?.name !== "AbortError") App.toast(error.message, true);
    }
  };
  const post = (path, body, method = "POST") => request(path, { method, body });
  const item = () => snapshot?.instances?.find(x => x.id === selected);
  const field = (form, label, value = "", type = "text") => {
    const wrap = node("label", "", "d-block mb-4"),
      control = node("input", "", "form-control");
    control.type = type;
    control.value = value;
    wrap.append(node("span", label, "form-label"), control);
    form.append(wrap);
    return control;
  };
  const select = (rows, value, onChange) => {
    const control = node("select", "", "form-select");
    control.dataset.control = "select2";
    for (const row of rows) {
      const opt = node("option", row.label);
      opt.value = row.id;
      control.append(opt);
    }
    control.value = value;
    control.addEventListener("change", () => action(() => onChange(control.value)));
    return control;
  };
  function stopLive() {
    watching = false;
    App.socket?.emit("nginx:unsubscribe");
  }
  function clearView() {
    stopLive();
    logReadSequence++;
    historyHandle?.destroy();
    historyHandle = null;
    logBox = null;
    statusBox = lineCount = autoScroll = null;
  }
  function paintLines(lines, prepend = false) {
    viewerLines = prepend ? [...lines, ...viewerLines] : [...viewerLines, ...lines];
    viewerLines = viewerLines.slice(prepend ? 0 : -2000, prepend ? 2000 : undefined);
    let text = viewerLines.join("\n");
    if (text.length > 1048576) {
      text = text.slice(-1048576);
      viewerLines = text.split("\n");
    }
    if (logBox) {
      const formatted = window.QuangNginxText.formatLogs(viewerLines, prettyLogs);
      logBox.textContent = formatted.text;
      logBox.style.whiteSpace = wrapLogs ? "pre-wrap" : "pre";
      logBox.style.overflowWrap = wrapLogs ? "anywhere" : "normal";
      lineCount.textContent = t("line_count") + " · " + viewerLines.length;
      if (!prepend && autoScroll.checked) logBox.scrollTop = logBox.scrollHeight;
    }
  }
  async function operation(actionName, params = {}) {
    if (pending.size) return;
    pending.add(actionName);
    const originHost = host,
      originInstance = selected,
      originGeneration = generation;
    try {
      if ((await App.ensureRecentAuth()) === false) return;
      if (disposed || host !== originHost || selected !== originInstance || generation !== originGeneration) return;
      let maintenanceConfirmed = false;
      if (["stop", "restart", "install", "upgrade"].includes(actionName)) {
        maintenanceConfirmed = await App.confirm(t("maintenance_confirm") + "\n" + host + " / " + selected);
        if (!maintenanceConfirmed) return;
      }
      if (disposed || host !== originHost || selected !== originInstance || generation !== originGeneration) return;
      const approvedHost = host,
        approvedInstance = selected;
      const plan = await post(url("/preview"), {
        instance: selected,
        action: actionName,
        params,
        maintenanceConfirmed
      });
      if (disposed || host !== originHost || selected !== originInstance || generation !== originGeneration) return;
      const content = node(
        "pre",
        JSON.stringify(plan.receipt, App.siteTime.jsonReplacer, 2),
        "bg-light p-4 text-wrap text-break"
      );
      const preview = node("div", "", "card card-body mb-5");
      preview.append(node("h3", t("preview"), "fs-4"), content);
      panel.querySelector("[data-nginx-preview]")?.remove();
      preview.dataset.nginxPreview = "1";
      panel.append(preview);
      if (
        !(await App.confirm(
          t("confirm_apply") +
            "\n" +
            approvedHost +
            " / " +
            approvedInstance +
            " / " +
            t(actionName) +
            (actionName.startsWith("https-") ? "\n" + plan.receipt.preview.domain : "")
        ))
      )
        return;
      if (disposed || host !== approvedHost || selected !== approvedInstance) return;
      const saved = await post(base + "/operations/" + plan.id + "/execute", { confirmed: true });
      sessionStorage.setItem("nginx-manager-operation", saved.id);
      App.toast(t("queued"));
      if (!disposed && host === approvedHost && selected === approvedInstance) await render("history");
    } finally {
      pending.delete(actionName);
    }
  }
  async function overview(box) {
    const row = item();
    const header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
    header.append(
      node("h3", t("overview"), "fs-3 mb-0"),
      button(t("refresh"), () => action(load))
    );
    box.append(header);
    if (!row) {
      box.append(node("p", t("empty")));
      return;
    }
    const metrics = node("div", "", "row g-3 mb-6");
    metrics.dataset.nginxMetrics = "1";
    const valid = row.test?.valid;
    for (const [label, value, tone] of [
      ["state", row.state, row.state === "active" ? "success" : row.state === "failed" ? "danger" : "secondary"],
      [
        "test",
        valid === true ? t("valid") : valid === false ? t("check_failed") : null,
        valid === true ? "success" : valid === false ? "danger" : "secondary"
      ],
      ["workers", row.workers, "primary"],
      ["main_pid", row.mainPid, "primary"]
    ]) {
      const column = node("div", "", "col-12 col-sm-6 col-xl-3");
      const tile = node("div", "", "h-100 rounded border border-" + tone + " p-4");
      tile.append(
        node("div", t(label), "text-gray-600 fw-semibold mb-2"),
        node(
          "div",
          value == null || value === "" ? t("unavailable") : String(value),
          "fs-3 fw-bold text-break text-" + (tone === "secondary" ? "gray-800" : tone)
        )
      );
      column.append(tile);
      metrics.append(column);
    }
    box.append(metrics);
    const dl = node("dl", "", "row gy-2 mb-5");
    for (const [label, value] of [
      ["kind", row.kind],
      ["os", snapshot.os],
      ["binary", row.binary],
      ["active_since", row.serviceDetails?.ActiveEnterTimestamp],
      ["sub_state", row.serviceDetails?.SubState],
      ["memory", row.serviceDetails?.MemoryCurrent],
      ["tasks", row.serviceDetails?.TasksCurrent],
      ["unit_file", row.serviceDetails?.FragmentPath],
      ["checked_at", App.formatDateTime(new Date(snapshot.checkedAt * 1000))],
      ["version", row.version],
      ["startup", row.enabled],
      ["config", row.config]
    ]) {
      dl.append(
        node("dt", t(label), "col-sm-4"),
        node(
          "dd",
          value === undefined || value === null || value === "" ? t("unavailable") : String(value),
          "col-sm-8 text-break"
        )
      );
    }
    box.append(dl);
    if (row.test?.output) box.append(node("pre", row.test.output, "bg-light p-3 text-wrap text-break"));
    services(box);
    if (row.reason) box.append(node("p", t("controller_owned"), "text-muted"));
  }
  function services(box) {
    if (!hasGrant("nginx.service.write") || !item()?.capabilities?.service) {
      box.append(node("p", t("read_only")));
      return;
    }
    box.append(node("p", t("service_help"), "text-muted"));
    const actions = ["start", "reload", "enable", "disable", "restart", "stop"].map(name => ({
      label: t(name),
      danger: name === "stop",
      action: () => action(() => operation(name))
    }));
    const menu = App.actionMenu(actions);
    box.append(menu);
  }
  async function configuration(box, gen) {
    if (!hasGrant("nginx.config.read")) {
      box.append(node("p", t("read_only")));
      return;
    }
    const data = await request(url("/config?instance=" + encodeURIComponent(selected)));
    if (disposed || gen !== generation) return;
    const canWrite = hasGrant("nginx.config.write") && item()?.capabilities?.write;
    drafts = canWrite ? (await request(url("/drafts?instance=" + encodeURIComponent(selected)))).items : [];
    if (disposed || gen !== generation) return;
    for (const file of data.items) {
      const detail = node("details", "", "mb-4 border rounded p-3");
      detail.append(
        node(
          "summary",
          file.path +
            " — " +
            t(
              file.writable && canWrite
                ? "editable"
                : file.reason === "redacted_configuration"
                  ? "redacted_config"
                  : "read_only"
            ),
          "text-break"
        )
      );
      if (file.writable && canWrite) {
        const draftKey = "file-" + file.id;
        const draft = drafts.find(d => d.key === draftKey);
        const editor = node("textarea", "", "form-control font-monospace mt-4");
        editor.rows = 16;
        editor.dataset.uiAutosize = "1";
        editor.spellcheck = false;
        editor.setAttribute("aria-label", file.path);
        editor.dataset.nginxFile = file.id;
        editor.value = draft?.value.content ?? file.content;
        editor.style.maxWidth = "100%";
        let baseRevision = draft?.value.revision || file.revision;
        detail.append(editor);
        if (draft && baseRevision !== file.revision) detail.append(node("p", t("stale"), "text-warning mt-3"));
        const params = () => ({ file: file.id, revision: baseRevision, content: editor.value });
        const syntax = node("div", t("syntax_unchecked"), "badge badge-light-secondary mt-3");
        syntax.dataset.nginxSyntax = file.id;
        syntax.setAttribute("role", "status");
        const diagnostic = node("pre", "", "mt-3 p-3 bg-light text-wrap text-break");
        diagnostic.hidden = true;
        const lines = node("span", "", "text-muted fs-8");
        let formattedBefore = null,
          formattedAfter = null,
          checking = false;
        const invalidate = () => {
          syntax.textContent = t("syntax_unchecked");
          syntax.className = "badge badge-light-secondary mt-3";
          diagnostic.hidden = true;
          lines.textContent = t("line_count", { count: editor.value.split("\n").length });
        };
        editor.addEventListener("input", invalidate);
        invalidate();
        const controls = node("div", "", "d-flex flex-wrap align-items-center gap-3 mt-4");
        const wrap = select(
          [
            { id: "on", label: t("wrap_on") },
            { id: "off", label: t("wrap_off") }
          ],
          "on",
          value => {
            editor.wrap = value === "on" ? "soft" : "off";
            editor.style.whiteSpace = value === "on" ? "pre-wrap" : "pre";
            editor.style.overflowWrap = value === "on" ? "anywhere" : "normal";
          }
        );
        wrap.classList.add("w-auto", "form-select-sm");
        wrap.setAttribute("aria-label", t("word_wrap"));
        const format = () => {
          try {
            const result = window.QuangNginxText.formatConfig(editor.value);
            formattedBefore = editor.value;
            formattedAfter = result;
            editor.value = result;
            window.autosize?.update(editor);
            invalidate();
          } catch {
            App.toast(t("format_invalid"), true);
          }
        };
        const validate = async () => {
          if (checking) return;
          checking = true;
          try {
            if ((await App.ensureRecentAuth()) === false || disposed || gen !== generation) return;
            const value = params();
            syntax.textContent = t("syntax_checking");
            const result = await post(url("/validate"), { instance: selected, params: value });
            if (disposed || gen !== generation || editor.value !== value.content || baseRevision !== value.revision)
              return;
            const kind = result.valid === true ? "success" : result.valid === false ? "danger" : "warning";
            syntax.className = "badge badge-light-" + kind + " mt-3";
            syntax.textContent = t(
              result.valid === true ? "syntax_valid" : result.valid === false ? "syntax_invalid" : "syntax_unavailable"
            );
            diagnostic.textContent = result.valid === null ? t("syntax_unavailable") : result.output;
            diagnostic.hidden = false;
          } catch (error) {
            if (!disposed && gen === generation) {
              syntax.textContent = t("syntax_unavailable");
              App.toast(error.message, true);
            }
          } finally {
            checking = false;
          }
        };
        const fileActions = [
          {
            label: t("save_file_draft"),
            action: () =>
              action(async () => {
                if ((await App.ensureRecentAuth()) === false || disposed || gen !== generation) return;
                const current = drafts.find(d => d.key === draftKey);
                const saved = await post(
                  url("/draft"),
                  { instance: selected, value: params(), revision: current?.revision || 0 },
                  "PUT"
                );
                if (disposed || gen !== generation) return;
                drafts = [...drafts.filter(d => d.key !== saved.key), saved];
                App.toast(t("saved"));
              })
          },
          { label: t("preview_file"), action: () => action(() => operation("config", params())) },
          {
            label: t("reset_file"),
            action: () =>
              action(async () => {
                if (!(await App.confirm(t("reset_file_confirm"))) || disposed || gen !== generation) return;
                const latest = await request(url("/config?instance=" + encodeURIComponent(selected)));
                if (disposed || gen !== generation) return;
                const fresh = latest.items.find(entry => entry.id === file.id);
                if (!fresh?.writable) throw new Error(t("read_only"));
                editor.value = fresh.content;
                baseRevision = fresh.revision;
                invalidate();
                window.autosize?.update(editor);
              })
          },
          {
            label: t("undo_format"),
            action: () => {
              if (formattedBefore === null || editor.value !== formattedAfter)
                return App.toast(t("format_changed"), true);
              editor.value = formattedBefore;
              formattedBefore = formattedAfter = null;
              invalidate();
              window.autosize?.update(editor);
            }
          }
        ];
        controls.append(
          button(t("format_config"), format),
          button(t("check_syntax"), () => action(validate)),
          wrap,
          App.actionMenu(fileActions),
          lines
        );
        detail.append(syntax, diagnostic);
        detail.append(node("p", t("file_help"), "text-muted mt-3"), controls);
      } else detail.append(node("pre", file.content, "mt-4 bg-light p-3 text-wrap text-break"));
      box.append(detail);
    }
    basicConfiguration(box, data, gen, canWrite);
    if (!canWrite) return;
    const form = node("div", "", "card card-body mt-5");
    const key = field(form, t("site_key"), "website"),
      domain = field(form, t("domain"), ""),
      upstream = select(
        data.upstreams.map(id => ({ id, label: id })),
        data.upstreams[0] || "",
        async () => {}
      ),
      port = field(form, t("port"), data.ports[0] || 80, "number"),
      timeout = field(form, t("timeout"), 60, "number"),
      size = field(form, t("max_body"), 16, "number");
    form.dataset.nginxSite = "1";
    form.prepend(node("h3", t("site_form"), "fs-4"));
    form.append(node("label", t("upstream"), "form-label"), upstream);
    if (drafts.length)
      form.append(
        select(
          [
            { id: "", label: t("new_draft") },
            ...drafts.filter(d => !d.value.file).map(d => ({ id: d.key, label: d.key }))
          ],
          "",
          async value => {
            const draft = drafts.find(d => d.key === value);
            if (!draft) return;
            const v = draft.value;
            key.value = v.key;
            domain.value = v.domain;
            upstream.value = v.upstream;
            port.value = v.port;
            timeout.value = v.timeout;
            size.value = v.maxBodyMiB;
          }
        )
      );
    const value = () => ({
      key: key.value.trim(),
      domain: domain.value.trim(),
      upstream: upstream.value,
      port: Number(port.value),
      timeout: Number(timeout.value),
      maxBodyMiB: Number(size.value)
    });
    form.append(
      button(t("save_draft"), () =>
        action(async () => {
          if ((await App.ensureRecentAuth()) === false) return;
          const draft = drafts.find(d => d.key === key.value);
          const saved = await post(
            url("/draft"),
            { instance: selected, value: value(), revision: draft?.revision || 0 },
            "PUT"
          );
          drafts = [...drafts.filter(d => d.key !== saved.key), saved];
          App.toast(t("saved"));
        })
      ),
      button(t("preview"), () => action(() => operation("config", value())))
    );
    box.append(form);
  }
  function basicConfiguration(box, data, gen, canWrite) {
    const file = data.items.find(x => x.path === item()?.config);
    if (!file) return;
    const draft = drafts.find(x => x.key === "file-" + file.id);
    const original = draft?.value.content ?? file.content;
    const form = node("div", "", "border rounded p-4 mb-6");
    form.dataset.nginxBasic = "1";
    form.append(node("h3", t("basic_settings"), "fs-4"), node("p", t("basic_help"), "text-muted"));
    box.prepend(form);
    let fields;
    try {
      fields = window.QuangNginxText.basicConfig(original).fields;
    } catch {
      form.append(node("p", t("basic_unavailable"), "text-muted"));
      return;
    }
    const controls = new Map();
    for (const entry of fields) {
      const wrap = node("label", "", "row align-items-center g-3 mb-4"),
        label = node("span", entry.name, "col-12 col-md-4 font-monospace text-break"),
        column = node("div", "", "col-12 col-md-8");
      const input =
        entry.name === "gzip"
          ? select(
              [
                { id: "", label: t("not_set") },
                { id: "on", label: t("gzip_on") },
                { id: "off", label: t("gzip_off") }
              ],
              entry.value,
              async () => {}
            )
          : node("input", "", "form-control");
      input.value = entry.value;
      input.placeholder = entry.fallback;
      input.dataset.nginxBasicField = entry.name;
      input.setAttribute("aria-label", entry.name);
      input.disabled = !canWrite || !file.writable || !entry.editable;
      column.append(input, node("small", t("basic_hint_" + entry.name), "d-block text-muted mt-2"));
      if (!entry.editable) column.append(node("small", t("basic_unavailable"), "text-warning"));
      wrap.append(label, column);
      form.append(wrap);
      controls.set(entry.name, input);
    }
    if (!canWrite || !file.writable) return;
    const params = () => {
      const editor = box.querySelector('textarea[data-nginx-file="' + file.id + '"]');
      if (editor && editor.value !== original) throw new Error(t("basic_raw_changed"));
      const changes = {};
      for (const entry of fields)
        if (controls.get(entry.name).value !== entry.value) changes[entry.name] = controls.get(entry.name).value;
      let content;
      try {
        content = window.QuangNginxText.basicConfig(original, changes).content;
      } catch {
        throw new Error(t("basic_invalid"));
      }
      return { file: file.id, revision: draft?.value.revision || file.revision, content };
    };
    const result = node("pre", "", "bg-light p-3 mt-3 text-wrap text-break");
    result.hidden = true;
    form.addEventListener("input", () => {
      result.hidden = true;
    });
    form.addEventListener("change", () => {
      result.hidden = true;
    });
    const buttons = node("div", "", "d-flex flex-wrap gap-3");
    buttons.append(
      button(t("basic_check"), () =>
        action(async () => {
          if ((await App.ensureRecentAuth()) === false || disposed || gen !== generation) return;
          const value = params(),
            response = await post(url("/validate"), { instance: selected, params: value });
          if (disposed || gen !== generation || params().content !== value.content) return;
          result.textContent =
            t(
              response.valid === true
                ? "syntax_valid"
                : response.valid === false
                  ? "syntax_invalid"
                  : "syntax_unavailable"
            ) +
            "\n" +
            (response.output || "");
          result.hidden = false;
        })
      ),
      button(t("basic_preview"), () => action(() => operation("config", params())))
    );
    form.append(buttons, result);
  }
  async function readLogs(older = false) {
    if (!source) return;
    const gen = generation,
      sequence = ++logReadSequence,
      chosenSource = source;
    const stale = () => disposed || gen !== generation || sequence !== logReadSequence || chosenSource !== source;
    const data = await post(url("/logs"), {
      instance: selected,
      source,
      cursor: older ? olderCursor : cursor,
      direction: older ? "older" : "newer",
      ...filters,
      query
    }).catch(error => {
      if (stale()) return;
      statusBox.textContent = t("unavailable");
      throw error;
    });
    if (stale()) return;
    if (!older) cursor = data.cursor;
    olderCursor = data.olderCursor;
    paintLines(data.lines, older);
    statusBox.textContent = data.gap
      ? t("gap")
      : data.truncated || data.dropped || (data.unparsed && Object.keys(filters).length)
        ? t("limited")
        : viewerLines.length
          ? t("ready")
          : t("log_empty");
  }
  function startLive() {
    if (!source || disposed) return;
    watching = true;
    App.socket?.emit("nginx:subscribe", { host, instance: selected, source, ...filters, query }, result => {
      if (!result?.ok && !disposed) {
        watching = false;
        App.toast(t("unavailable"), true);
      }
    });
  }
  async function logView(box, gen) {
    if (!hasGrant("nginx.logs.read") || !item()?.capabilities?.logs) {
      box.append(node("p", t("read_only")));
      return;
    }
    const data = await request(url("/sources?instance=" + encodeURIComponent(selected)));
    if (disposed || gen !== generation) return;
    source = data.items.some(x => x.id === source) ? source : data.items[0]?.id || "";
    if (!source) {
      box.append(node("p", t("no_sources")));
      return;
    }
    const controls = node("div", "", "d-flex flex-wrap gap-3 mb-4");
    const picker = select(
      data.items.map(x => ({ id: x.id, label: x.kind + " / " + x.label })),
      source,
      async value => {
        stopLive();
        source = value;
        cursor = olderCursor = null;
        viewerLines = [];
        if (logBox) logBox.textContent = "";
        await render("logs");
      }
    );
    const search = node("input", "", "form-control");
    picker.setAttribute("aria-label", t("log_source"));
    search.type = "search";
    search.setAttribute("aria-label", t("search"));
    search.placeholder = t("search");
    search.maxLength = 200;
    search.value = query;
    const statusFilter = select(
      [
        { id: "", label: t("all_status") },
        ...["2xx", "3xx", "4xx", "5xx", "404", "500", "502", "503"].map(id => ({ id, label: id }))
      ],
      filters.status || "",
      async () => {}
    );
    const ipFilter = node("input", "", "form-control"),
      from = node("input", "", "form-control"),
      until = node("input", "", "form-control");
    ipFilter.placeholder = t("ip_filter");
    ipFilter.value = filters.ip || "";
    from.type = until.type = "datetime-local";
    from.setAttribute("aria-label", t("from_time"));
    until.setAttribute("aria-label", t("to_time"));
    const fillTime = value => {
      if (!value) return "";
      return App.siteTime.localInput(value * 1000);
    };
    from.value = fillTime(filters.since);
    until.value = fillTime(filters.until);
    const sourceKind = data.items.find(x => x.id === source)?.kind,
      serviceSource = sourceKind === "service";
    statusFilter.disabled = serviceSource || sourceKind === "error_log";
    ipFilter.disabled = serviceSource;
    if (statusFilter.disabled) {
      statusFilter.value = "";
      delete filters.status;
    }
    if (serviceSource) {
      statusFilter.value = "";
      ipFilter.value = "";
      delete filters.status;
      delete filters.ip;
    }
    const filterWrap = node("div", "", "row g-3 mb-4");
    for (const [label, control] of [
      [t("status_filter"), statusFilter],
      [t("ip_filter"), ipFilter],
      [t("from_time"), from],
      [t("to_time"), until]
    ]) {
      const column = node("label", "", "col-12 col-sm-6 col-xl-3");
      column.append(node("span", label, "form-label"), control);
      filterWrap.append(column);
    }
    const applyFilters = () =>
      action(async () => {
        if (
          [from.value, until.value].some(value => value && !Number.isFinite(App.siteTime.parseInput(value))) ||
          (from.value && until.value && from.value > until.value)
        ) {
          App.toast(t("invalid_range"), true);
          until.focus();
          return;
        }
        stopLive();
        query = search.value;
        filters = {
          ...(statusFilter.value ? { status: statusFilter.value } : {}),
          ...(ipFilter.value.trim() ? { ip: ipFilter.value.trim() } : {}),
          ...(from.value ? { since: App.siteTime.parseInput(from.value) / 1000 } : {}),
          ...(until.value ? { until: App.siteTime.parseInput(until.value) / 1000 } : {})
        };
        cursor = olderCursor = null;
        viewerLines = [];
        paintLines([]);
        statusBox.textContent = t("loading");
        await readLogs();
      });
    for (const input of [search, ipFilter])
      input.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) applyFilters();
      });
    controls.append(
      button(t("search"), applyFilters),
      button(t("reset_filters"), () => {
        filters = {};
        query = "";
        return action(() => render("logs"));
      }),
      button(t("live"), () => startLive()),
      button(t("pause"), stopLive),
      button(t("older"), () => action(() => readLogs(true)))
    );
    if (hasGrant("nginx.logs.export"))
      controls.append(
        button(t("export"), () =>
          action(async () => {
            const result = await post(url("/export"), { instance: selected, source, ...filters, query });
            const blob = new Blob([result.lines.join("\n") + "\n"], { type: "text/plain" }),
              link = document.createElement("a"),
              download = URL.createObjectURL(blob);
            link.href = download;
            link.download = "nginx-redacted.log";
            link.click();
            URL.revokeObjectURL(download);
          })
        )
      );
    const presentation = select(
      [
        { id: "pretty", label: t("pretty_logs") },
        { id: "raw", label: t("raw_logs") }
      ],
      prettyLogs ? "pretty" : "raw",
      value => {
        prettyLogs = value === "pretty";
        paintLines([]);
      }
    );
    presentation.setAttribute("aria-label", t("log_presentation"));
    presentation.dataset.nginxLogFormat = "1";
    const wrapping = select(
      [
        { id: "on", label: t("wrap_on") },
        { id: "off", label: t("wrap_off") }
      ],
      wrapLogs ? "on" : "off",
      value => {
        wrapLogs = value === "on";
        paintLines([]);
      }
    );
    wrapping.setAttribute("aria-label", t("word_wrap"));
    wrapping.dataset.nginxLogWrap = "1";
    const fields = node("div", "", "row g-3 mb-4");
    for (const [label, control] of [
      ["log_source", picker],
      ["search", search],
      ["log_presentation", presentation],
      ["word_wrap", wrapping]
    ]) {
      const column = node("label", "", "col-12 col-sm-6 col-xl-3");
      column.append(node("span", t(label), "form-label"), control);
      fields.append(column);
    }
    const toolbar = node("div", "", "d-flex flex-wrap align-items-center gap-4 mb-3");
    statusBox = node("span", t("loading"), "badge badge-light-primary text-wrap");
    statusBox.setAttribute("role", "status");
    lineCount = node("span", "", "text-gray-600 fs-7");
    const follow = node("label", "", "form-check form-switch d-flex align-items-center gap-2 ms-auto mb-0");
    autoScroll = node("input", "", "form-check-input");
    autoScroll.type = "checkbox";
    autoScroll.checked = followLogs;
    autoScroll.onchange = () => {
      followLogs = autoScroll.checked;
      if (followLogs) logBox.scrollTop = logBox.scrollHeight;
    };
    follow.append(autoScroll, node("span", t("auto_scroll"), "form-check-label"));
    toolbar.append(statusBox, lineCount, follow);
    logBox = node("pre", "", "bg-dark text-light rounded p-4 text-break");
    logBox.style.cssText = "height:50vh;max-width:100%;overflow:auto;white-space:pre-wrap;";
    box.append(fields, filterWrap, controls, toolbar, logBox);
    viewerLines = [];
    cursor = olderCursor = null;
    await readLogs();
  }
  async function installation(box, gen) {
    const row = item();
    box.append(node("h3", t("installation"), "fs-4"));
    const dl = node("dl", "", "row");
    dl.append(
      node("dt", t("current_version"), "col-sm-4"),
      node("dd", row?.version || t("unavailable"), "col-sm-8 text-break")
    );
    box.append(dl);
    try {
      const info = await request(url("/packages?instance=" + encodeURIComponent(selected)));
      if (disposed || gen !== generation) return;
      for (const [key, value] of [
        ["installed_package", info.installed],
        ["candidate_version", info.candidate],
        ["package_manager", info.manager],
        ["checked_at", App.formatDateTime(new Date(info.checkedAt * 1000))]
      ])
        dl.append(node("dt", t(key), "col-sm-4"), node("dd", value || t("unavailable"), "col-sm-8 text-break"));
      box.append(
        node(
          "p",
          info.updateAvailable === true
            ? t("update_available")
            : info.updateAvailable === false
              ? t("up_to_date")
              : t("package_unknown"),
          "fw-semibold"
        )
      );
      box.append(node("p", t("package_cache_help"), "text-muted"));
    } catch (error) {
      if (disposed || gen !== generation) return;
      box.append(
        node("p", error.message, "text-muted"),
        button(t("retry"), () => action(() => render("installation")))
      );
    }
    box.append(node("p", t("install_help"), "text-muted"));
    if (!hasGrant("nginx.install") || !item()?.capabilities?.install) {
      box.append(node("p", t("read_only")));
      return;
    }
    const name = item().state === "not_installed" ? "install" : "upgrade";
    box.append(button(t(name), () => action(() => operation(name)), "btn btn-primary"));
  }
  async function certificates(box, gen) {
    box.append(node("h3", t("https_title"), "fs-3"));
    if (!selected) return;
    const data = await request(url("/https?" + new URLSearchParams({ instance: selected })));
    if (disposed || gen !== generation) return;
    if (!data.available && !data.items.length) {
      box.append(node("p", t("https_unavailable"), "text-muted"));
      return;
    }
    const canManage = hasGrant("nginx.config.write");
    const toolbar = node("div", "", "d-flex align-items-center flex-wrap gap-3 mb-4");
    if (data.items.some(row => row.expiresAt))
      toolbar.append(
        node(
          "span",
          t(data.renewalActive ? "https_auto_active" : "https_auto_inactive"),
          data.renewalActive ? "badge badge-light-success" : "badge badge-light-warning"
        )
      );
    toolbar.append(button(t("refresh"), () => action(() => render("https"))));
    box.append(toolbar);
    if (data.available && !data.ready) box.append(node("p", t("https_certbot_required"), "text-muted"));
    let domain, upstream;
    if (data.ready && canManage && data.upstreams.length) {
      const form = node("form", "", "mb-6");
      form.append(node("p", t("https_help"), "text-muted"));
      domain = field(form, t("domain"));
      domain.required = true;
      domain.maxLength = 253;
      domain.autocapitalize = "none";
      domain.spellcheck = false;
      domain.placeholder = "example.com";
      upstream = select(
        data.upstreams.map(id => ({ id, label: id })),
        data.upstreams[0],
        () => {}
      );
      const label = node("label", "", "d-block mb-4");
      label.append(node("span", t("upstream"), "form-label"), upstream);
      const submit = node("button", t("https-issue"), "btn btn-primary");
      submit.type = "submit";
      form.append(label, submit);
      form.onsubmit = event => {
        event.preventDefault();
        action(() => operation("https-issue", { domain: domain.value, upstream: upstream.value }));
      };
      box.append(form);
    }
    if (!data.items.length) {
      box.append(node("p", t("https_empty"), "text-muted"));
      return;
    }
    const wrap = node("div", "", "table-responsive"),
      table = node("table", "", "table table-row-bordered align-middle"),
      head = node("thead"),
      heading = node("tr"),
      body = node("tbody");
    for (const label of ["domain", "upstream", "https_expires", "https_last_check", "state", "action"])
      heading.append(node("th", t(label)));
    head.append(heading);
    table.append(head, body);
    wrap.append(table);
    box.append(wrap);
    for (const row of data.items) {
      const tr = node("tr");
      const expires = row.expiresAt ? App.formatDateTime(new Date(row.expiresAt * 1000)) : "—";
      const lastCheck = row.lastCheckedAt ? App.formatDateTime(new Date(row.lastCheckedAt * 1000)) : "—";
      for (const value of [row.domain, row.upstream, expires, lastCheck]) tr.append(node("td", value, "text-break"));
      const status = node("td", t(row.result || "unavailable"));
      if (row.expiresAt && row.expiresAt * 1000 <= Date.now())
        status.append(node("div", t("https_expired"), "text-danger"));
      if (row.failure) status.append(node("div", t(row.failure), "text-muted"));
      const controls = node("td");
      if (data.ready && canManage && row.expiresAt)
        controls.append(button(t("https-renew"), () => action(() => operation("https-renew", { domain: row.domain }))));
      if (domain && !row.expiresAt)
        controls.append(
          button(t("retry"), () =>
            action(() => operation("https-issue", { domain: row.domain, upstream: row.upstream }))
          )
        );
      tr.append(status, controls);
      body.append(tr);
    }
  }
  async function history(box) {
    const pendingId = sessionStorage.getItem("nginx-manager-operation");
    if (pendingId)
      box.append(
        button(t("resync"), () =>
          action(async () => {
            const result = await request(base + "/operations/" + pendingId);
            const detail = node(
              "pre",
              JSON.stringify(result, App.siteTime.jsonReplacer, 2),
              "bg-light p-4 text-wrap text-break"
            );
            box.append(detail);
          })
        )
      );
    const table = node("table", "", "table table-row-bordered align-middle"),
      head = node("thead"),
      tr = node("tr"),
      body = node("tbody"),
      wrap = node("div", "", "table-responsive");
    for (const key of ["time", "host", "instance", "action", "state", "details"]) tr.append(node("th", t(key)));
    head.append(tr);
    table.append(head, body);
    wrap.append(table);
    box.append(wrap);
    historyHandle = App.ui.dataTable({
      tableId: "admin.nginx-history",
      mode: "cursor",
      search: true,
      target: body,
      isActive: () => !disposed && current === "history",
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          base +
            "/history?" +
            new URLSearchParams({
              host,
              limit,
              q: query.q || "",
              ...(numbered ? { page } : cursor ? { cursor } : {})
            }),
          { signal }
        ),
      append: (rows, { target }) =>
        rows.forEach(row => {
          const tr = node("tr");
          for (const value of [App.formatDateTime(row.createdAt), row.host, row.instance, t(row.action), t(row.status)])
            tr.append(node("td", value, "text-break"));
          const td = node("td");
          td.append(
            button(t("details"), () =>
              action(async () => {
                const result = await request(base + "/operations/" + row.id);
                sessionStorage.setItem("nginx-manager-operation", row.id);
                const detail = node(
                  "pre",
                  JSON.stringify(result, App.siteTime.jsonReplacer, 2),
                  "bg-light p-4 text-wrap text-break"
                );
                box.append(detail);
                if (result.action.startsWith("https-") && result.receipt?.operationError) {
                  const reason = result.receipt.operationError;
                  box.append(node("p", t(reason.startsWith("https_") ? reason : result.status), "text-muted"));
                }
                if (result.receipt?.backupAvailable && hasGrant("nginx.config.write"))
                  box.append(
                    button(t("restore"), () => action(() => operation("restore", { backup: result.hostOperation })))
                  );
              })
            )
          );
          tr.append(td);
          target.append(tr);
        }),
      onError: error => App.toast(error.message, true)
    });
    await historyHandle.ready;
  }
  async function render(next = current) {
    current = next;
    panel.querySelector("[data-nginx-preview]")?.remove();
    const gen = ++generation;
    clearView();
    const old = panel.querySelector("[data-nginx-content]");
    if (old) {
      App.ui?.unmount(old);
      old.remove();
    }
    const box = node("section", "", "card card-body mt-5");
    box.dataset.nginxContent = "1";
    panel.append(box);
    panel.querySelectorAll("[data-nginx-tab]").forEach(x => {
      const active = x.dataset.nginxTab === current;
      x.classList.toggle("active", active);
      x.setAttribute("aria-selected", String(active));
    });
    box.append(node("p", t("loading"), "text-muted"));
    try {
      box.replaceChildren();
      if (current === "overview") await overview(box);
      else if (current === "configuration") await configuration(box, gen);
      else if (current === "logs") await logView(box, gen);
      else if (current === "https") await certificates(box, gen);
      else if (current === "installation") await installation(box, gen);
      else if (current === "history") await history(box);
      App.ui?.mount(box);
    } catch (error) {
      if (gen === generation && !disposed) {
        box.replaceChildren(
          node("p", error.message, "text-muted"),
          button(t("retry"), () => action(() => render()))
        );
      }
    }
  }
  async function load() {
    stopLive();
    const gen = ++generation;
    let value;
    try {
      value = await request(url("/snapshot"));
    } catch (error) {
      if (disposed || gen !== generation || error?.name === "AbortError") return;
      snapshot = null;
      selected = "";
      clearView();
      const picker = panel.querySelector("[data-nginx-instance]");
      App.ui?.unmount(picker);
      picker.replaceChildren();
      const old = panel.querySelector("[data-nginx-content]");
      if (old) {
        App.ui?.unmount(old);
        old.remove();
      }
      const box = node("section", "", "card card-body mt-5");
      box.dataset.nginxContent = "1";
      box.dataset.nginxUnavailable = "1";
      box.append(
        node("p", t("unavailable"), "text-muted"),
        button(t("retry"), () => action(load))
      );
      panel.append(box);
      return;
    }
    if (disposed || gen !== generation) return;
    snapshot = value;
    selected = snapshot.instances.some(x => x.id === selected) ? selected : snapshot.instances[0]?.id || "";
    const container = panel.querySelector("[data-nginx-instance]");
    App.ui?.unmount(container);
    container.replaceChildren(
      select(
        snapshot.instances.map(x => ({ id: x.id, label: x.label || x.id + " / " + x.kind })),
        selected,
        async value => {
          selected = value;
          await render();
        }
      )
    );
    container.querySelector("select").setAttribute("aria-label", t("instance"));
    App.ui?.mount(container);
    await render();
  }
  async function nginx() {
    await ctx.loadScript("/api/admin/assets/js/nginx-text.js");
    if (disposed) return;

    disposed = false;
    panel.replaceChildren();
    const top = node("div", "", "card card-body");
    if (!ctx.coreEmbed) top.append(node("h2", t("title"), "fs-2"));
    const hosts = (await request(base + "/hosts")).items;
    if (!hosts.length) {
      top.append(node("p", t("no_hosts")));
      panel.append(top);
      return;
    }
    host = hosts.some(x => x.id === host) ? host : hosts[0].id;
    const hostPicker = select(
      hosts.map(x => ({ id: x.id, label: x.label })),
      host,
      async value => {
        generation++;
        host = value;
        selected = "";
        await load();
      }
    );
    hostPicker.setAttribute("aria-label", t("host"));
    const instancePicker = node("div");
    instancePicker.dataset.nginxInstance = "1";
    const selectors = node("div", "", "row g-4");
    for (const [label, picker] of [
      ["host", hostPicker],
      ["instance", instancePicker]
    ]) {
      const column = node("div", "", "col-12 col-md-6");
      column.append(node("div", t(label), "form-label"), picker);
      selectors.append(column);
    }
    top.append(selectors);
    const tabs = node("ul", "", "nav nav-tabs nav-line-tabs mt-5 flex-wrap");
    tabs.setAttribute("role", "tablist");
    for (const key of ["overview", "configuration", "https", "logs", "installation", "history"]) {
      const li = node("li", "", "nav-item"),
        tab = node("a", t(key), "nav-link");
      tab.href = "#";
      tab.dataset.nginxTab = key;
      tab.setAttribute("role", "tab");
      tab.onclick = event => {
        event.preventDefault();
        action(() => render(key));
      };
      li.append(tab);
      tabs.append(li);
    }
    top.append(tabs);
    panel.append(top);
    onLogs = packet => {
      if (
        !watching ||
        disposed ||
        current !== "logs" ||
        packet.host !== host ||
        packet.instance !== selected ||
        packet.source !== source
      )
        return;
      if (packet.unavailable) {
        if (statusBox) statusBox.textContent = t("unavailable");
        return;
      }
      if (cursor?.file === packet.cursor?.file && cursor.offset >= packet.cursor.offset) return;
      if (packet.gap) {
        viewerLines = [];
        if (statusBox) statusBox.textContent = t("gap");
      }
      cursor = packet.cursor;
      paintLines(packet.lines);
      if (statusBox && viewerLines.length && !packet.gap) statusBox.textContent = t("ready");
    };
    reconnect = () => {
      if (watching)
        action(async () => {
          await readLogs();
          startLive();
        });
    };
    changed = () => {
      if (!disposed && current === "history") action(() => render("history"));
    };
    App.socket?.on("nginx:logs", onLogs);
    App.socket?.on("connect", reconnect);
    App.socket?.on("nginx:changed", changed);
    await load();
  }
  return {
    views: { nginx },
    cleanup() {
      disposed = true;
      generation++;
      clearView();
      selectorsCleanup?.();
      App.socket?.off("nginx:logs", onLogs);
      App.socket?.off("connect", reconnect);
      App.socket?.off("nginx:changed", changed);
    }
  };
});
