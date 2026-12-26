"use strict";
window.renderBackupLibrary = async ({ ctx, host, read, active, signal, refresh }) => {
  const { App, node, button, input, field, hasGrant } = ctx;
  const t = (key, vars) => App.t(["backup_library", key].join("."), vars);
  const base = "/api/admin/backups/library";
  const bytes = n =>
    Number.isFinite(n)
      ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n / 1048576) + " MiB"
      : "—";
  const date = n => (n ? App.siteTime.formatDate(n) : "—");
  const space = () => node("div", "", "d-flex flex-wrap gap-3 align-items-center my-3");
  const line = (text, cls = "") => node("div", text, "text-break " + cls);
  const post = (route, body) => read(route, { method: "POST", body });
  const authenticate = () => App.ensureRecentAuth({ signal });
  const confirm = async text => (await App.confirm(text, { signal })) && active() && (await authenticate()) && active();
  const canEdit = hasGrant("backups.write");
  const canView = hasGrant("backups.download") && hasGrant("backups.restore");
  const canDelete = hasGrant("backups.delete") && hasGrant("trash.write");
  let chart,
    summary,
    busy = false;
  function action(key, fn, cls = "btn btn-sm btn-light-primary") {
    return button(
      t(key),
      async event => {
        if (busy || !active()) return;
        const el = event.currentTarget;
        busy = el.disabled = true;
        try {
          await fn();
        } catch (error) {
          if (active()) App.toast(error.message, true);
        } finally {
          busy = el.disabled = false;
        }
      },
      cls
    );
  }
  function options(values) {
    const select = node("select", "", "form-select form-select-sm w-auto mw-100");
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
  history.onchange = plot;
  async function dashboard() {
    summary = await read(base + "/dashboard");
    const { local, r2, disk, verified, verifiedRemote, daysLeft, drill } = summary;
    const grid = node("div", "", "row g-3");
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
    card("local", bytes(local.bytes) + " · " + local.count, t("unmeasured", { n: local.unknown }));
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
    if (!summary.stores.r2) {
      stores.value = "local";
      stores.options[1].disabled = true;
    }
    plot();
    policy();
  }
  function policy() {
    retention.replaceChildren();
    if (!canDelete) return;
    const kind = stores.value,
      store = summary.stores[kind],
      rules = summary.policies[kind];
    if (!rules) return;
    const box = node("details", "", "border p-3 rounded my-3");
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
      fields[key] = field(controls, t(key), el);
    }
    const enabled = input(rules.enabled, "checkbox");
    enabled.className = "form-check-input ms-3";
    field(controls, t("enable"), enabled);
    const preview = node("div", "", "text-break");
    controls.append(
      action("review", async () => {
        if (!(await authenticate()) || !active()) return;
        const chosen = {
          enabled: enabled.checked,
          ...Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, Number(x.value)]))
        };
        const body = { kind, store, rules: chosen };
        const plan = await post(base + "/retention", { ...body, preview: true });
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
            await dashboard();
          })
        );
      })
    );
    controls.oninput = () => preview.replaceChildren();
    box.append(controls, preview);
    retention.append(box);
  }
  const controls = space(),
    list = node("div"),
    actions = space(),
    count = line("", "fw-bold");
  const q = input("", "search"),
    since = input("", "date"),
    until = input("", "date"),
    min = input("", "number"),
    max = input("", "number");
  const status = options(["all", "verified", "unverified", "pinned", "duplicate"]);
  for (const [key, control] of Object.entries({ store: stores, search: q, status, since, until, min, max })) {
    control.classList.add("mw-100");
    field(controls, t(key), control);
  }
  const chosen = new Map(),
    more = action("more", () => load(false)),
    selectedTotal = () => {
      const items = [...chosen.values()];
      return items.every(row => Number.isSafeInteger(row.bytes))
        ? bytes(items.reduce((n, x) => n + x.bytes, 0))
        : t("unknown");
    };
  let cursor, store, kind, query;
  const upload = action("upload", () => bulk("upload"));
  const archive = action("archive", () => bulk("archive"), "btn btn-sm btn-light-danger");
  function update() {
    count.textContent = t("selected", { n: chosen.size }) + " · " + selectedTotal();
    upload.hidden = kind !== "local" || !summary.stores.r2;
    upload.disabled = archive.disabled = !chosen.size;
  }
  async function bulk(operation) {
    const items = [...chosen.keys()].map(id => ({ id }));
    if (
      !items.length ||
      !(await confirm(t(operation) + " · " + selectedTotal() + "\n" + items.map(x => x.id).join("\n")))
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
    App.toast(t("result", { done, total: items.length }), done !== items.length);
    await load(true);
    detail.replaceChildren(
      ...result.items.map(x =>
        line(x.id + " · " + (x.ok ? t("done") : App.t(x.reason)), x.ok ? "text-success" : "text-danger")
      )
    );
    await refresh();
  }
  function edit(item) {
    const form = node("div", "", "rounded border p-4 mt-3");
    const name = field(form, t("name"), input(item.name)),
      note = field(form, t("note"), input(item.note)),
      tags = field(form, t("tags"), input(item.tags.join(",")));
    name.maxLength = 100;
    note.maxLength = 500;
    const pinned = input(item.pinned, "checkbox");
    pinned.className = "form-check-input ms-3";
    field(form, t("pinned"), pinned);
    const buttons = space();
    buttons.append(
      action("save", async () => {
        if (!(await authenticate()) || !active()) return;
        await post(base + "/annotation", {
          kind,
          store,
          id: item.id,
          name: name.value,
          note: note.value,
          tags: tags.value
            .split(",")
            .map(x => x.trim())
            .filter(Boolean),
          pinned: pinned.checked
        });
        App.toast(t("saved"));
        await load(true);
        await refresh();
      }),
      action("close", () => form.remove())
    );
    form.prepend(line(item.id, "fw-bold"));
    form.append(buttons);
    detail.replaceChildren(form);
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
    async function show(offset = 0) {
      const data = await post(base + "/contents", { id, other, q: search.value, offset });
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
    await show();
  }
  async function load(reset) {
    if (reset) {
      kind = stores.value;
      store = summary.stores[kind];
      cursor = null;
      chosen.clear();
      update();
      query = new URLSearchParams({
        kind,
        q: q.value,
        status: status.value === "all" ? "" : status.value,
        since: since.value,
        until: until.value,
        min: min.value ? String(Math.round(Number(min.value) * 1048576)) : "",
        max: max.value ? String(Math.round(Number(max.value) * 1048576)) : ""
      });
      detail.replaceChildren();
      list.replaceChildren();
      policy();
    }
    if (cursor) query.set("cursor", cursor);
    const page = await read(base + "?" + query);
    if (page.store !== store) throw new Error(t("changed"));
    cursor = page.nextCursor;
    for (const item of page.items) {
      const row = space();
      row.classList.add("border-bottom", "pb-2");
      const check = input(false, "checkbox");
      check.className = "form-check-input flex-shrink-0";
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
      const info = line("", "flex-grow-1");
      info.append(
        line([item.pinned ? t("pinned") : "", item.name, item.id].filter(Boolean).join(" · "), "fw-semibold"),
        line(
          [
            bytes(item.bytes),
            item.verifiedAt ? t("verified") : t("unverified"),
            item.duplicate ? t("duplicate") : "",
            item.tags.join(" · "),
            item.note
          ]
            .filter(Boolean)
            .join(" · "),
          "text-muted"
        )
      );
      row.append(check, info);
      if (canEdit) row.append(action("edit", () => edit(item)));
      if (kind === "local" && canView) row.append(action("view", () => contents([item.id])));
      list.append(row);
    }
    more.hidden = !cursor;
    if (!list.children.length && !cursor) list.append(line(t("empty"), "text-muted"));
  }
  async function loadPoints() {
    const data = await read(base + "/points");
    const box = node("details", "", "border rounded p-3 mt-4");
    box.open = points.firstChild?.open || false;
    box.append(
      node("summary", t("points") + " · " + data.length, "fw-bold cursor-pointer"),
      line(t("pointHelp"), "my-3 text-muted")
    );
    async function run(operation, id) {
      const confirmation = operation === "retire" ? "RETIRE " + id : undefined;
      if (!(await confirm([t(operation), id, confirmation].filter(Boolean).join("\n")))) return;
      const done = await post(base + "/points", { action: operation, id, confirm: confirmation });
      App.toast(t("done") + " · " + done.id);
      await loadPoints();
      if (operation === "expand") {
        await load(true);
        await refresh();
      }
    }
    if (hasGrant("backups.create")) box.append(action("capture", () => run("capture")));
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
        .filter(([, grant]) => hasGrant(grant))
        .map(([key]) => ({
          label: t(key),
          action: async () => {
            if (busy) return;
            busy = true;
            try {
              await run(key, item.id);
            } catch (error) {
              if (active()) App.toast(error.message, true);
            } finally {
              busy = false;
            }
          }
        }));
      if (menu.length) row.append(App.actionMenu(menu, { label: t("actions") }));
      box.append(row);
    }
    points.replaceChildren(box);
  }
  head.append(
    line(t("capacity"), "fs-5 fw-bold me-auto"),
    history,
    action("refresh", async () => {
      await dashboard();
      await load(true);
      await loadPoints();
    })
  );
  controls.append(action("search", () => load(true), "btn btn-sm btn-primary"));
  stores.onchange = () => {
    if (busy) {
      stores.value = kind || "local";
      return;
    }
    status.options[4].disabled = stores.value === "r2";
    status.value = "all";
    controls.querySelector("button").click();
  };
  actions.append(count);
  if (canView)
    actions.append(
      action("compare", () => {
        if (kind !== "local" || chosen.size !== 2) return App.toast(t("chooseTwo"), true);
        return contents([...chosen.keys()]);
      })
    );
  if (canEdit) actions.append(upload);
  if (canDelete) actions.append(archive);
  library.append(line(t("manage"), "fw-bold fs-5 mt-5"), controls, actions, detail, list, more);
  host.replaceChildren(head, overview, graph, retention, library, points);
  busy = true;
  try {
    await dashboard();
    await load(true);
    await loadPoints();
  } finally {
    busy = false;
  }
};
