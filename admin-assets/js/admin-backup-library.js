"use strict";
window.renderBackupLibrary = async ({
  ctx,
  host,
  read,
  active,
  signal,
  refresh,
  initialStatus = "all",
  getDashboard = () => read("/api/admin/backups/library/dashboard")
}) => {
  const { App, node, button, input, field, hasGrant } = ctx;
  const t = (key, vars) => App.t(["backup_library", key].join("."), vars);
  const base = "/api/admin/backups/library";
  const bytes = n => {
    if (!Number.isFinite(n)) return "—";
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    let unit = 0;
    while (n >= 1024 && unit < units.length - 1) {
      n /= 1024;
      unit++;
    }
    return (
      n.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 2 }) + " " + units[unit]
    );
  };
  const date = n => (n ? App.siteTime.formatDate(n) : "—");
  const space = () => node("div", "", "d-flex flex-wrap gap-3 align-items-center my-3");
  const line = (text, cls = "") => node("div", text, "text-break " + cls);
  const post = (route, body) => read(route, { method: "POST", body });
  const authenticate = () => App.ensureRecentAuth({ signal });
  const confirm = async text => (await App.confirm(text, { signal })) && active() && (await authenticate()) && active();
  const canEdit = hasGrant("backups.write");
  const canView = hasGrant("backups.download") && (canEdit || hasGrant("backups.restore"));
  const canDelete = hasGrant("trash.write") && (canEdit || hasGrant("backups.delete"));
  let chart,
    summary,
    busy = false;
  let policyDirty = false,
    invalidated = false,
    queuedFilter;
  async function run(fn) {
    if (busy || pending || !active()) return;
    busy = true;
    controls.inert = actions.inert = footer.inert = true;
    host.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (error) {
      if (active()) App.toast(error.message, true);
    } finally {
      busy = false;
      controls.inert = actions.inert = footer.inert = false;
      host.removeAttribute("aria-busy");
      if (queuedFilter) {
        const { value, source } = queuedFilter;
        queuedFilter = null;
        invalidated = false;
        await filter(value, source);
      } else if (invalidated) {
        invalidated = false;
        await load({ resetPolicy: true });
      }
    }
  }
  function action(key, fn, cls = "btn btn-sm btn-light-primary") {
    const control = button(
      t(key),
      () =>
        run(async () => {
          control.disabled = true;
          try {
            await fn();
          } finally {
            control.disabled = false;
          }
        }),
      cls
    );
    return control;
  }
  function options(values) {
    const select = node("select", "", "form-select form-select-sm mw-100");
    for (const key of values) select.add(new Option(t(key), key));
    return select;
  }
  const overview = node("div"),
    library = node("div"),
    retention = node("div"),
    points = node("div"),
    detail = node("div");
  const stores = options(["local", "r2"]);
  const head = space();
  const history = options(["days7", "days30", "days90"]);
  const graph = node("div", "", "w-100 overflow-hidden");
  history.value = "days30";
  function plot() {
    chart?.destroy();
    chart = null;
    graph.replaceChildren();
    const rows = summary.history.filter(row => row.at > Date.now() - Number(history.value.slice(4)) * 86400000);
    if (rows.length < 2) return graph.append(line(t("historyPending"), "text-muted"));
    const series = ["bytes", "remote"].map((key, i) => ({
      name: t(i ? "r2" : "local"),
      data: rows.map(x => [x.at, Number.isFinite(x[key]) ? Number((x[key] / 1048576).toFixed(2)) : null])
    }));
    if (window.ApexCharts) {
      chart = new window.ApexCharts(graph, {
        series,
        chart: {
          type: "line",
          height: 190,
          toolbar: { show: false },
          animations: { enabled: false },
          foreColor: "var(--bs-gray-600)"
        },
        stroke: { width: 2 },
        xaxis: { type: "datetime", labels: { formatter: App.siteTime.chartLabel, hideOverlappingLabels: true } },
        tooltip: { x: { formatter: App.formatDateTime } },
        yaxis: { title: { text: "MiB" } },
        colors: ["#009ef7", "#50cd89"]
      });
      void chart.render();
    } else {
      const max = Math.max(1, ...rows.map(x => x.bytes || 0));
      for (const row of rows) {
        const bar = node("progress", "", "w-100");
        bar.max = max;
        bar.value = row.bytes || 0;
        graph.append(line(date(row.at) + " · " + bytes(row.bytes)), bar);
      }
    }
  }
  signal.addEventListener("abort", () => chart?.destroy(), { once: true });
  history.addEventListener("change", plot);
  function dashboard(data) {
    summary = data;
    const { local, r2, disk, verified, verifiedRemote, daysLeft, drill } = summary;
    const grid = node("div", "", "row g-3 mt-1");
    function card(key, value, hint, warn = false) {
      const column = node("div", "", "col-12 col-md-6 col-xl-4"),
        box = node("div", "", "rounded bg-light p-4 h-100");
      box.append(
        line(t(key), "fw-semibold text-muted"),
        line(value, "fs-5 fw-bold my-2 " + (warn ? "text-danger" : "")),
        line(hint, "small")
      );
      column.append(box);
      grid.append(column);
    }
    card(
      "disk",
      bytes(disk.used) + " / " + bytes(disk.free),
      Math.round(disk.percent) + "% · " + (daysLeft === null ? t("unknown") : t("remaining", { n: daysLeft })),
      !!disk.threshold
    );
    card(
      "local",
      bytes(local.bytes) + " · " + local.count,
      local.unknown ? t("unmeasured", { n: local.unknown }) : local.latest || "—"
    );
    card(
      "r2",
      r2 ? bytes(r2.bytes) + " · " + date(r2.at) : "—",
      r2 ? t("cost", { n: r2.monthlyUsd.toFixed(3) }) : t("pending")
    );
    if (hasGrant("trash.read"))
      card(
        "trash",
        t("local") + " · " + local.trash + " · " + bytes(local.trashBytes) + (local.unknownTrash ? " + ?" : ""),
        r2 ? t("r2") + " · " + r2.trash + " · " + bytes(r2.trashBytes) : t("logical")
      );
    card("ready", verified?.id || "—", verifiedRemote?.id || t("noRemote"), !verified && !verifiedRemote);
    card("drill", drill || "—", t("drillHelp"));
    overview.replaceChildren(grid);
    if (disk.threshold) overview.append(line(t("threshold", { n: disk.threshold }), "text-warning fw-bold mt-2"));
    stores.options[1].disabled = !summary.stores.r2;
    capacity.hidden = false;
    capacityTitle.textContent = t("capacity") + " · " + Math.round(disk.percent) + "%";
    capacityTitle.classList.toggle("text-danger", !!disk.threshold);
    if (capacity.open) plot();
  }
  function policy() {
    policyDirty = false;
    retention.replaceChildren();
    if (!canDelete) return;
    const kind = stores.value,
      store = summary.stores[kind],
      rules = summary.policies[kind];
    if (!rules) return;
    const box = node("details", "", "border p-3 rounded mb-3");
    box.append(
      node(
        "summary",
        t("policy") + " · " + t(kind) + " · " + t(rules.enabled ? "on" : "off"),
        "cursor-pointer fw-bold"
      ),
      line(t("policyHelp"), "text-muted my-3")
    );
    const controls = space();
    const fields = {};
    for (const key of ["daily", "weekly", "monthly"]) {
      const el = input(rules[key], "number");
      el.min = key === "daily" ? 1 : 0;
      el.max = 365;
      el.required = true;
      fields[key] = field(controls, t(key), el);
    }
    const enabled = input(rules.enabled, "checkbox");
    enabled.className = "form-check-input ms-3";
    field(controls, t("enable"), enabled);
    const preview = node("div", "", "text-break");
    controls.append(
      action("review", async () => {
        if (!Object.values(fields).every(el => el.reportValidity())) return;
        if (!(await authenticate()) || !active()) return;
        const chosen = {
          enabled: enabled.checked,
          ...Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, Number(x.value)]))
        };
        const body = { kind, store, rules: chosen };
        const plan = await post(base + "/retention", { ...body, preview: true });
        if (
          chosen.enabled !== enabled.checked ||
          Object.keys(fields).some(key => chosen[key] !== Number(fields[key].value))
        )
          return;
        policyDirty = true;
        preview.replaceChildren(
          line(t("candidates", { n: plan.ids.length })),
          line(plan.ids.join(" · ") || "—", "text-muted overflow-auto mh-150px")
        );
        const review = [
          t("policy"),
          t(kind),
          t(chosen.enabled ? "on" : "off"),
          chosen.daily,
          chosen.weekly,
          chosen.monthly
        ].join(" · ");
        preview.append(
          action("save", async () => {
            if (!(await confirm(review + "\n" + t("candidates", { n: plan.ids.length })))) return;
            await post(base + "/retention", { ...body, token: plan.token, expiresAt: plan.expiresAt });
            App.toast(t("saved"));
            dashboard(await getDashboard({ force: true }));
            policy();
          })
        );
      })
    );
    controls.oninput = () => {
      policyDirty = true;
      preview.replaceChildren();
    };
    box.append(controls, preview);
    retention.append(box);
  }
  const controls = node("form"),
    primary = node("div", "", "backup-library-filters"),
    advanced = node("details", "", "mt-3"),
    range = node("div", "", "backup-library-range mt-3"),
    list = node("div", "", "backup-library-results"),
    actions = node("div", "", "d-flex align-items-center flex-wrap gap-3 bg-light rounded p-3 mt-3"),
    count = line("", "fw-semibold me-auto"),
    footer = space();
  controls.dataset.libraryFilters = "";
  count.setAttribute("role", "status");
  list.setAttribute("role", "region");
  list.setAttribute("aria-label", t("manage"));
  list.tabIndex = 0;
  const q = input("", "search"),
    since = input("", "date"),
    until = input("", "date"),
    min = input("", "number"),
    max = input("", "number");
  q.maxLength = 100;
  q.placeholder = t("term");
  for (const size of [min, max]) {
    size.min = 0;
    // The API accepts byte counts of up to 15 digits.
    size.max = Math.floor((1e15 - 1) / 1048576);
    size.step = "any";
  }
  const status = options(["all", "verified", "unverified", "pinned", "duplicate"]);
  for (const [key, control] of Object.entries({ store: stores, status, search: q, since, until, min, max })) {
    control.name = key;
    field(["store", "status", "search"].includes(key) ? primary : range, t(key), control);
  }
  const submit = node("button", t("search"), "btn btn-sm btn-primary");
  submit.type = "submit";
  const reset = button(t("reset"), () => filter("all", stores.value));
  const submits = node("div", "", "d-flex gap-2 flex-wrap");
  submits.append(submit, reset);
  primary.append(submits);
  advanced.append(node("summary", t("range"), "cursor-pointer fw-semibold text-primary"), range);
  controls.append(primary, advanced);
  const chosen = new Map(),
    loaded = new Map(),
    select = input(false, "checkbox"),
    clear = button(t("clearSelection"), () => {
      chosen.clear();
      update();
    });
  select.className = "form-check-input flex-shrink-0";
  const all = node("label", "", "form-check form-check-sm mb-0");
  const menu = node("div");
  actions.append(all, count, clear, menu);
  all.append(select, node("span", t("selectLoaded"), "form-check-label fw-semibold"));
  select.onchange = () => {
    if (select.checked) {
      for (const [id, { item }] of loaded) {
        if (chosen.size >= 50) break;
        chosen.set(id, item);
      }
    } else chosen.clear();
    update();
  };
  const selectedTotal = () => {
    const items = [...chosen.values()];
    return items.every(row => Number.isSafeInteger(row.bytes))
      ? bytes(items.reduce((n, x) => n + x.bytes, 0))
      : t("unknown");
  };
  let cursor, store, kind, query, pending;
  function update() {
    const size = chosen.size;
    count.textContent =
      t("loaded", { n: loaded.size }) + (size ? " · " + t("selected", { n: size }) + " · " + selectedTotal() : "");
    const options = [];
    if (kind === "local" && canView)
      options.push({
        label: t("compare"),
        action: () => run(() => (size === 2 ? contents([...chosen.keys()]) : App.toast(t("chooseTwo"), true)))
      });
    if (kind === "local" && canEdit && summary?.stores.r2)
      options.push({ label: t("upload"), action: () => run(() => bulk("upload")) });
    if (canDelete) {
      if (options.length) options.push({ divider: true });
      options.push({ label: t("archive"), danger: true, action: () => run(() => bulk("archive")) });
    }
    all.hidden = !options.length;
    select.disabled = !loaded.size;
    select.checked = size > 0 && size === Math.min(50, loaded.size);
    select.indeterminate = size > 0 && !select.checked;
    for (const [id, { check }] of loaded) {
      check.hidden = !options.length;
      check.checked = chosen.has(id);
    }
    clear.hidden = menu.hidden = !size;
    if (size) menu.replaceChildren(App.actionMenu(options, { label: t("actions") }));
    else menu.replaceChildren();
  }
  async function bulk(operation) {
    // A mixed request can move unpinned backups before the server encounters
    // the protected one. Reject the entire known selection before approval.
    if (operation === "archive" && [...chosen.values()].some(item => item.pinned))
      return App.toast(t("pinnedSelection"), true);
    const items = [...chosen.keys()].map(id => ({ id }));
    if (
      !items.length ||
      !(await confirm(
        [t(operation), t(kind), t("selected", { n: items.length }), selectedTotal()].join(" · ") +
          "\n" +
          items.map(x => x.id).join("\n")
      ))
    )
      return;
    const result = await post(base + "/bulk", {
      kind,
      store,
      destination: summary.stores.r2,
      action: operation,
      items
    });
    const done = result.items.filter(x => x.ok).length;
    const title = t("result", { done, total: items.length });
    App.toast(title, done !== items.length);
    await sync();
    if (!active()) return;
    const outcomes = new Map(result.items.map(x => [x.id, x]));
    const review = node("details", "", "mt-3 border rounded p-3");
    review.open = done !== items.length;
    review.append(node("summary", title, "fw-bold cursor-pointer"));
    for (const { id } of items) {
      const item = outcomes.get(id);
      const message = !item ? t("skipped") : item.ok ? t("done") : App.t(item.reason);
      review.append(line(id + " · " + message, !item ? "text-muted" : item.ok ? "text-success" : "text-danger"));
    }
    detail.replaceChildren(review);
  }
  function edit(item) {
    const form = node("div", "", "rounded border p-4 mt-3");
    const name = field(form, t("name"), input(item.name)),
      note = field(form, t("note"), input(item.note)),
      tags = field(form, t("tags"), input(item.tags.join(",")));
    tags.dataset.uiTags = "csv";
    name.maxLength = 100;
    note.maxLength = 500;
    const pinned = input(item.pinned, "checkbox");
    pinned.className = "form-check-input ms-3";
    field(form, t("pinned"), pinned);
    const buttons = space();
    buttons.append(
      action("save", async () => {
        const labels = (tags.__tagify?.getCleanValue().map(tag => tag.value) || tags.value.split(","))
          .map(x => x.trim())
          .filter(Boolean);
        if (labels.length > 10 || labels.some(tag => tag.length > 32)) return App.toast(t("tagLimit"), true);
        if (!(await authenticate()) || !active()) return;
        await post(base + "/annotation", {
          kind,
          store,
          id: item.id,
          name: name.value,
          note: note.value,
          tags: labels,
          pinned: pinned.checked
        });
        App.toast(t("saved"));
        await sync();
      }),
      action("close", () => form.remove())
    );
    form.prepend(line(item.id, "fw-bold"));
    form.append(buttons);
    detail.replaceChildren(form);
    name.focus();
  }
  async function restore(id, row) {
    const selection = { scope: "partial", components: [row.kind, row.target] };
    const prefix = "/api/admin/backups/" + encodeURIComponent(id);
    const plan = await post(prefix + "/plan", selection);
    if (!plan.allowed) return App.toast(t("blocked") + " · " + plan.blockers.join(", "), true);
    const text = [
      t("overwrite"),
      id,
      t(row.kind) + " · " + row.target,
      t("impact", { count: plan.partial.count, live: String(plan.partial.live) }),
      plan.confirmation
    ].join("\n");
    const answer = await App.prompt(text, "");
    if (answer !== plan.confirmation || !active() || !(await authenticate()) || !active()) return;
    const job = await post(prefix + "/recover", {
      ...selection,
      confirmation: answer,
      digest: plan.digest,
      currentSha: plan.current.releaseSha,
      expiresAt: plan.expiresAt,
      requestKey: plan.requestKey,
      previewToken: plan.previewToken
    });
    App.toast(t("queued") + " · " + job.id);
  }
  async function contents(ids) {
    if (!(await authenticate()) || !active()) return;
    const [id, other] = ids;
    const form = node("div", "", "rounded border p-4 my-2"),
      rows = node("div"),
      search = input("", "search");
    search.maxLength = 200;
    let term = "";
    async function show(offset = 0) {
      if (!offset) term = search.value;
      const data = await post(base + "/contents", { id, other, q: term, offset });
      if (!offset) rows.replaceChildren(line(t("matches", { n: data.total }), "text-muted"));
      for (const row of data.items) {
        const box = space();
        box.append(
          line(
            [t(row.kind), row.target, bytes(row.bytes), row.change ? t(row.change) : ""].filter(Boolean).join(" · "),
            "flex-grow-1"
          )
        );
        if (!other) box.append(action("restoreOne", () => restore(id, row), "btn btn-sm btn-light-danger"));
        rows.append(box);
      }
      if (offset + data.items.length < data.total)
        rows.append(
          action("more", async () => {
            const old = rows.lastChild;
            await show(offset + data.items.length);
            old.remove();
          })
        );
    }
    form.append(line(ids.join(" ← "), "fw-bold"));
    field(form, t("search"), search);
    form.append(
      action("search", () => show()),
      action("close", () => form.remove()),
      rows
    );
    detail.replaceChildren(form);
    search.focus();
    await show();
  }
  function append(item) {
    if (loaded.has(item.id)) return;
    const row = node("div", "", "backup-library-row");
    row.dataset.libraryBackup = item.id;
    const check = input(false, "checkbox");
    check.className = "form-check-input flex-shrink-0 mt-1";
    check.setAttribute("aria-label", item.id);
    check.onchange = () => {
      if (check.checked && chosen.size >= 50) {
        check.checked = false;
        return App.toast(t("max50"), true);
      }
      if (check.checked) chosen.set(item.id, item);
      else chosen.delete(item.id);
      update();
    };
    loaded.set(item.id, { item, check });
    const body = node("div", "", "d-flex flex-wrap gap-3 align-items-center flex-grow-1 min-w-0"),
      info = line("", "flex-grow-1 min-w-0"),
      meta = node("div", "", "d-flex gap-2 flex-wrap align-items-center mt-1");
    info.append(line(item.name || item.id, "fw-bold text-gray-900"));
    if (item.name) info.append(line(item.id, "text-muted small font-monospace"));
    meta.append(node("span", bytes(item.bytes), "fw-semibold"));
    const badge = (label, tone) => node("span", label, "badge badge-light-" + tone);
    meta.append(
      item.verifiedAt
        ? badge(t("verified") + " · " + date(item.verifiedAt), "success")
        : badge(t("unverified"), "warning")
    );
    if (item.pinned) meta.append(badge(t("pinned"), "primary"));
    if (item.duplicate) meta.append(badge(t("duplicate"), "info"));
    for (const tag of item.tags) meta.append(badge(tag, "dark"));
    info.append(meta);
    if (item.note) info.append(line(item.note, "text-muted mt-1"));
    body.append(info);
    const tools = node("div", "", "d-flex flex-wrap gap-2");
    if (canEdit) tools.append(action("edit", () => edit(item)));
    if (kind === "local" && canView) tools.append(action("view", () => contents([item.id])));
    if (tools.childElementCount) body.append(tools);
    row.append(check, body);
    list.append(row);
  }
  function filters() {
    const size = el => (el.value ? String(Math.round(Number(el.value) * 1048576)) : "");
    return new URLSearchParams({
      kind: stores.value,
      q: q.value.trim(),
      status: status.value === "all" ? "" : status.value,
      since: since.value,
      until: until.value,
      min: size(min),
      max: size(max)
    });
  }
  async function load({ next = false, force = false, criteria = query, resetPolicy = false } = {}) {
    if (!active() || (next && (pending || !cursor))) return;
    pending?.abort();
    const request = new AbortController();
    pending = request;
    if (!next) {
      updates.hidden = true;
      query = criteria;
      kind = query.get("kind");
      cursor = null;
      loaded.clear();
      chosen.clear();
      list.replaceChildren();
      detail.replaceChildren();
      update();
    }
    submit.disabled = next || filters().toString() === query.toString();
    list.setAttribute("aria-busy", "true");
    footer.replaceChildren(line(t("loading"), "text-muted"));
    try {
      if (!next) {
        const data = await getDashboard({ force });
        if (!active() || request.signal.aborted) return;
        const rebuildPolicy = resetPolicy || store !== data.stores[kind] || (!policyDirty && summary !== data);
        if (summary !== data) dashboard(data);
        store = data.stores[kind];
        if (!store) {
          // The R2 destination disappeared between requests. Never replay an
          // R2 selection or cursor against a different store.
          setFilters("all", "local");
          return load({ criteria: filters() });
        }
        if (rebuildPolicy) policy();
      }
      const params = new URLSearchParams(query);
      if (next) params.set("cursor", cursor);
      const page = await read(base + "?" + params, { signal: AbortSignal.any([signal, request.signal]) });
      if (!active() || request.signal.aborted) return;
      if (page.store !== store) {
        cursor = null;
        loaded.clear();
        chosen.clear();
        list.replaceChildren();
        detail.replaceChildren();
        retention.replaceChildren();
        update();
        throw new Error(t("storeChanged"));
      }
      for (const item of page.items) append(item);
      cursor = page.nextCursor;
      update();
      footer.replaceChildren();
      if (!loaded.size || (!page.items.length && cursor))
        footer.append(line(t(cursor ? "emptyPage" : "empty"), "text-muted"));
      if (cursor) footer.append(button(t("more"), () => load({ next: true }), "btn btn-sm btn-light-primary"));
    } catch (error) {
      if (!active() || request.signal.aborted) return;
      footer.replaceChildren(
        line(error.message, "text-muted"),
        button(t("retry"), () => load({ next: next && !!cursor, force: !cursor }))
      );
    } finally {
      if (pending === request) {
        pending = null;
        submit.disabled = false;
        list.removeAttribute("aria-busy");
      }
    }
  }
  function setFilters(value, source) {
    controls.reset();
    stores.value = source;
    status.querySelector('[value="duplicate"]').disabled = source === "r2";
    status.value = value;
    for (const control of [q, since, until, min, max]) {
      control._flatpickr?.clear(false);
      control.value = "";
    }
    advanced.open = false;
  }
  function filter(value, source = "local") {
    if (!active()) return;
    if (busy) {
      queuedFilter = { value, source };
      return;
    }
    setFilters(value, source);
    return load({ criteria: filters() });
  }
  async function sync() {
    await Promise.all([load({ force: true }), refresh()]);
  }
  async function loadPoints() {
    const data = await read(base + "/points");
    const box = node("details", "", "border rounded p-3 mb-3");
    box.open = points.firstChild?.open || false;
    box.append(
      node("summary", t("points") + " · " + data.length, "fw-bold cursor-pointer"),
      line(t("pointHelp"), "my-3 text-muted")
    );
    async function changePoint(operation, id) {
      const confirmation = operation === "retire" ? "RETIRE " + id : undefined;
      if (!(await confirm([t(operation), id, confirmation].filter(Boolean).join("\n")))) return;
      const done = await post(base + "/points", { action: operation, id, confirm: confirmation });
      App.toast(t("done") + " · " + done.id);
      await pointsPanel();
      if (operation === "expand") await sync();
    }
    if (canEdit || hasGrant("backups.create")) box.append(action("capture", () => changePoint("capture")));
    for (const item of data) {
      const row = space();
      row.append(
        line(
          item.id +
            " · " +
            (item.damaged
              ? t("failed")
              : t(item.full ? "full" : "incremental") +
                " · " +
                t("savings", { bytes: bytes(item.saved), ms: item.deltaMs, elapsed: item.elapsed })),
          "flex-grow-1"
        )
      );
      const menu = [
        ["verify", "backups.verify"],
        ["expand", "backups.create"],
        ["retire", "backups.delete"]
      ]
        .filter(([, grant]) => canEdit || hasGrant(grant))
        .map(([key]) => ({
          label: t(key),
          danger: key === "retire",
          action: () => run(() => changePoint(key, item.id))
        }));
      if (menu.length > 1 && menu.at(-1).danger) menu.splice(-1, 0, { divider: true });
      if (menu.length) row.append(App.actionMenu(menu, { label: t("actions") }));
      box.append(row);
    }
    points.replaceChildren(box);
  }
  async function pointsPanel() {
    try {
      await loadPoints();
    } catch (error) {
      if (!active()) return;
      points.replaceChildren(line(t("pointsError"), "text-muted"), action("retry", pointsPanel));
    }
  }
  const updates = node("span", t("updatesAvailable"), "text-primary fw-semibold");
  updates.dataset.libraryUpdates = "";
  updates.setAttribute("role", "status");
  updates.hidden = true;
  head.append(
    line(t("manage"), "fs-5 fw-bold me-auto"),
    updates,
    action("refresh", async () => {
      await Promise.all([load({ force: true, resetPolicy: true }), pointsPanel()]);
    })
  );
  history.setAttribute("aria-label", t("historyWindow"));
  const capacity = node("details", "", "border rounded p-3 mb-3");
  capacity.dataset.libraryCapacity = "";
  capacity.hidden = true;
  const capacityTitle = node("summary", t("capacity"), "cursor-pointer fw-bold");
  const historyRange = space();
  historyRange.append(line(t("historyWindow"), "fw-semibold me-auto"), history);
  capacity.append(capacityTitle, overview, historyRange, graph);
  capacity.ontoggle = () => {
    if (active() && capacity.open && summary) plot();
  };
  controls.oninput = () => {
    submit.disabled = false;
  };
  controls.onsubmit = event => {
    event.preventDefault();
    if (busy || (pending && filters().toString() === query.toString())) return;
    if (since.value && until.value && since.value > until.value) {
      advanced.open = true;
      until.focus();
      return App.toast(t("badDates"), true);
    }
    if (max.value && Number(min.value) > Number(max.value)) {
      advanced.open = true;
      max.focus();
      return App.toast(t("badSizes"), true);
    }
    void load({ criteria: filters() });
  };
  stores.addEventListener("change", () => {
    if (busy) {
      stores.value = kind;
      return;
    }
    if (stores.value !== kind) void filter("all", stores.value);
  });
  status.addEventListener("change", () => {
    submit.disabled = false;
  });
  library.append(head, controls, actions, detail, list, footer);
  host.replaceChildren(capacity, retention, points, library);
  await Promise.all([filter(initialStatus), pointsPanel()]);
  return {
    filter,
    async changed() {
      if (!active()) return;
      // Socket notifications must not replace an open editor, selection,
      // comparison or the per-item outcome of our own bulk operation.
      if (
        busy ||
        pending ||
        chosen.size ||
        policyDirty ||
        detail.childElementCount ||
        filters().toString() !== query.toString()
      ) {
        updates.hidden = false;
        return;
      }
      await load();
    },
    invalidate: () => {
      if (busy) {
        invalidated = true;
        return;
      }
      return load({ resetPolicy: true });
    }
  };
};
