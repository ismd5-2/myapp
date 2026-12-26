"use strict";
(() => {
  window.AdminModuleRegistry.define("analytics", ctx => {
    const App = ctx.App;
    const vi = ctx.vi;
    const words = ctx.words;
    const root = ctx.root;
    const panel = ctx.panel;
    const node = ctx.node;
    const button = ctx.button;
    const input = ctx.input;
    const select = ctx.select;
    const cell = ctx.cell;
    const table = ctx.table;
    const field = ctx.field;
    let generation = 0,
      detailGeneration = 0,
      detailInfinite = null;
    const reads = new Set();
    const request = async (path, options = {}) => {
      if (options.method && options.method !== "GET") return ctx.request(path, options);
      const controller = new AbortController(),
        current = generation;
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      reads.add(controller);
      try {
        const value = await ctx.request(path, { ...options, signal: controller.signal });
        if (current !== generation) throw new DOMException("View disposed", "AbortError");
        return value;
      } finally {
        reads.delete(controller);
        options.signal?.removeEventListener("abort", abort);
      }
    };
    const cancelReads = () => {
      generation++;
      detailGeneration++;
      detailInfinite?.destroy();
      detailInfinite = null;
      for (const c of reads) c.abort();
      reads.clear();
    };
    const note = ctx.note;
    const perform = ctx.perform;
    const heading = ctx.heading;
    const empty = ctx.empty;
    const formatted = ctx.formatted;
    const valueText = ctx.valueText;
    const parseValue = ctx.parseValue;
    const durationText = ctx.durationText;
    const hasGrant = ctx.hasGrant;
    const show = ctx.show;
    const loadScript = ctx.loadScript;
    const loadScripts = ctx.loadScripts;
    const TABLE_PAGE_SIZE = ctx.TABLE_PAGE_SIZE;
    const at = (key, vars) => App.t(["analytics_v2", key].join("."), vars);
    const accountName = u => (u ? u.name || u.username || u.email || String(u._id || "") : at("guest"));
    const deviceField = (item, key) => item.deviceInfo?.[key] || (item[key] === "Other" ? "" : item[key]);
    const deviceName = item => {
      if (item.deviceInfo?.model) return item.deviceInfo.model;
      if (item.device === "Mobile") return App.t("frontend.layout_editor.mobile");
      if (item.device === "Tablet") return App.t("frontend.layout_editor.tablet");
      if (item.device === "Desktop") return App.t("frontend.layout_editor.desktop");
      return App.t("frontend.analytics.other");
    };
    const networkText = network => {
      const kind = network?.kind || "unknown";
      return [
        at("ip_" + kind),
        kind !== "warp" && kind !== "edge" && network?.provider,
        network?.asn && "AS" + network.asn
      ]
        .filter(Boolean)
        .join(" · ");
    };
    function networkBadge(network) {
      const color =
        { edge: "danger", warp: "info", vpn: "warning", proxy: "warning", client: "primary" }[network?.kind] ||
        "secondary";
      const badge = node("span", networkText(network), "badge text-wrap text-start badge-light-" + color);
      badge.title = at("network_hint");
      badge.dataset.networkKind = network?.kind || "unknown";
      return badge;
    }
    const sourceText = source => {
      const kinds = ["affiliate", "google", "facebook", "zalo", "direct", "other", "unknown"];
      const kind = kinds.includes(source?.kind) ? source.kind : "unknown";
      const extra =
        kind === "affiliate"
          ? source.affiliateName || source.affiliateUserId
          : kind === "other"
            ? source.host || source.campaignSource
            : "";
      return at(kind) + (extra ? " · " + extra : "");
    };
    // Keep the existing IP history and its permissions separate from period reports.
    function mountReports({ header, legacy, online, days, refreshLegacy, owner }) {
      const zone = App.siteTime.settings().timeZone;
      const tr = k => App.t(["analytics_v3", k].join("."), { zone });
      const locale = document.documentElement.lang === "en" ? "en" : "vi";

      const pref = "qit-report-v3-" + owner + "-" + zone;
      const api = "/api/admin/analytics/";
      const root = node("section", "", "mb-6");
      root.dataset.analyticsReports = "1";
      header.after(root);
      const nav = node("div", "", "d-flex flex-wrap gap-2 mb-4");
      const toolbar = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-4");
      const filter = node("details", "", "card card-body p-4 mb-4");
      const fields = node("div", "", "row g-3 mt-1");
      filter.append(node("summary", tr("filters"), "fw-bold text-primary cursor-pointer"), fields);
      const state = node("div", "", "text-muted fs-7 mb-3 text-break");
      state.setAttribute("role", "status");
      const body = node("div");
      root.append(nav, toolbar, filter, state, body);
      const defaults = {
        period: String(days),
        compare: "previous",
        unit: "",
        host: "",
        campaign: "",
        source: "",
        device: "",
        identity: "",
        landing: "",
        path: "",
        from: "",
        to: ""
      };
      let options = { ...defaults };
      try {
        const stored = owner && JSON.parse(sessionStorage.getItem(pref) || "null");
        if (stored) for (const k of Object.keys(defaults)) if (typeof stored[k] === "string") options[k] = stored[k];
      } catch {}
      let view = "overview",
        metric = "views",
        paused = false,
        disposed = false,
        seq = 0,
        pending = null,
        page = 1,
        search = "",
        stack = [],
        timer = 0,
        dirty = false;
      const active = () => !disposed && root.isConnected && ctx.isActive("analytics");
      const fmt = value => App.formatDateTime(value);
      const iso = value => App.siteTime.localInput(value, zone);
      const action = fn => async () => {
        try {
          await fn();
        } catch (e) {
          if (active() && e.name !== "AbortError") note(e.message, true);
        }
      };
      const btn = (key, fn, style = "light") => button(tr(key), action(fn), "btn btn-sm btn-" + style);
      const box = () => node("div", "", "card card-body border border-gray-200 p-4 p-md-6 mb-4 min-w-0");
      const label = (key, control) => {
        const wrap = node("label", "", "d-flex flex-column gap-1 fw-semibold fs-7 min-w-0");
        wrap.append(node("span", tr(key)), control);
        return wrap;
      };
      const control = (key, values, value, type = "text") => {
        const el = node(
          values ? "select" : "input",
          "",
          values ? "form-select form-select-sm" : "form-control form-control-sm"
        );
        el.name = key;
        if (values)
          for (const v of values) {
            const caption = !v
              ? tr(key === "unit" ? "auto" : "all")
              : key === "source"
                ? at(v)
                : tr(v === "week" && key === "compare" ? "weekAgo" : v);
            el.add(new Option(caption, v));
          }
        else el.type = type;
        el.value = value ?? "";
        return el;
      };
      const inputs = {};
      for (const [key, values, type] of [
        ["period", ["1", "yesterday", "7", "15", "30", "90", "custom"]],
        ["unit", ["", "hour", "day", "week"]],
        ["compare", ["previous", "week"]],
        ["from", null, "datetime-local"],
        ["to", null, "datetime-local"],
        ["host"],
        ["source", ["", "google", "facebook", "zalo", "affiliate", "direct", "other", "unknown"]],
        ["campaign"],
        ["landing"],
        ["path"],
        ["device", ["", "Mobile", "Desktop", "Tablet", "Other"]],
        ["identity", ["", "guest", "member"]]
      ]) {
        const el = (inputs[key] = control(key, values, options[key], type));
        if (["period", "unit", "compare"].includes(key)) toolbar.append(label(key, el));
        else {
          const col = node("div", "", "col-12 col-md-6 col-xl-3");
          col.append(label(key, el));
          fields.append(col);
        }
      }
      const sync = () => {
        for (const k of Object.keys(inputs)) inputs[k].value = options[k];
        for (const k of ["from", "to"]) inputs[k].closest(".col-12").hidden = options.period !== "custom";
      };
      const remember = () => {
        if (!owner) return;
        try {
          sessionStorage.setItem(pref, JSON.stringify(options));
        } catch {}
      };
      const apply = () => {
        options = Object.fromEntries(Object.entries(inputs).map(([key, el]) => [key, el.value.trim()]));
        page = 1;
        search = "";
        stack = [];
        remember();
        sync();
        if (options.period !== "custom" || (options.from && options.to)) load();
      };
      inputs.period.onchange = () => {
        if (inputs.period.value === "custom") {
          filter.open = true;
          for (const k of ["from", "to"]) inputs[k].closest(".col-12").hidden = false;
          inputs.from.value ||= iso(Date.now() - 86400000);
          inputs.to.value ||= iso(Date.now());
        } else apply();
      };
      inputs.unit.onchange = inputs.compare.onchange = apply;
      const pauseButton = btn("pause", () => {
        paused = !paused;
        pauseButton.textContent = tr(paused ? "resume" : "pause");
        if (!paused) {
          load();
          if (!legacy.hidden) refreshLegacy();
        } else {
          seq++;
          pending?.abort();
          pending = null;
          state.textContent = tr("pause");
        }
      });
      const back = btn("back", async () => {
        const saved = stack.pop();
        if (!saved) return;
        ({ options, view, page, search, metric } = saved);
        sync();
        await load();
        if (active()) window.scrollTo(0, saved.y);
      });
      const reset = () => {
        options = { ...defaults };
        sync();
        apply();
      };
      toolbar.append(btn("apply", apply, "primary"), btn("reset", reset), back, pauseButton);
      const submit = node("div", "", "d-flex gap-2 mt-3");
      submit.append(btn("apply", apply, "primary"), btn("reset", reset));
      filter.append(submit);
      const tabs = new Map();
      for (const key of ["overview", "live", "pages", "channels", "journeys", "heat", "reports", "classic"]) {
        const el = btn(key, () => {
          view = key;
          page = 1;
          search = "";
          stack = [];
          load();
        });
        el.dataset.analyticsView = key;
        nav.append(el);
        tabs.set(key, el);
      }
      function drill(changes, next) {
        stack.push({ options, view, page, search, metric, y: window.scrollY });
        options = { ...options, ...changes };
        sync();
        page = 1;
        search = "";
        view = next;
        load();
      }
      const show = (k, v) =>
        v == null
          ? "—"
          : k === "averageMs" || k === "visibleMs" || k === "oldestMs"
            ? durationText(v)
            : k === "rate"
              ? v.toFixed(1) + "%"
              : k === "source" || k === "kind"
                ? at(v)
                : k === "evidence"
                  ? tr(v)
                  : typeof v === "number"
                    ? v.toLocaleString(locale)
                    : String(v);
      function lines(target, pairs) {
        const row = node("div", "", "d-flex flex-wrap gap-3 mb-3");
        for (const [k, value] of pairs) {
          const line = node("span", "", "text-muted fs-7 text-break");
          line.append(document.createTextNode(tr(k) + " "), node("strong", show(k, value), "text-gray-900"));
          row.append(line);
        }
        target.append(row);
      }
      function health(target, quality) {
        if (!quality) return;
        const card = box();
        const lost = quality.nodes.some(n => n.lastLoss > Date.now() - 1800000 || n.oldestMs > 60000);
        if (lost) card.append(node("p", tr("loss"), "text-danger fw-bold"));
        const details = node("details");
        details.open = lost;
        details.append(node("summary", tr("health"), "fw-bold"));
        for (const n of quality.nodes) {
          details.append(node("div", n.node + " · " + fmt(n.at), "fw-semibold my-2"));
          lines(
            details,
            ["received", "written", "failed", "dropped", "cancelled", "active", "pending", "oldestMs"].map(k => [
              k,
              n[k]
            ])
          );
        }
        if (hasGrant("tasks.read") || hasGrant("system.read")) {
          const link = node("a", tr("tasks"), "link-primary fw-bold");
          link.href = "/admin?tab=tasks";
          details.append(link);
        }
        card.append(details);
        target.append(card);
      }
      function summary(d) {
        const grid = node("div", "", "row g-3 mb-4");
        for (const key of ["visitors", "sessions", "views", "averageMs"]) {
          const wrap = node("div", "", "col-6 col-lg-3");
          const tile = node(
            "button",
            "",
            "btn text-start border w-100 h-100 p-4 " +
              (key === metric ? "btn-light-primary border-primary" : "bg-body border-gray-200")
          );
          tile.type = "button";
          tile.setAttribute("aria-pressed", String(key === metric));
          const change = d.change[key];
          const value = d.stats[key];
          const prefix = change?.absolute > 0 ? "+" : "";
          const detail = change
            ? prefix +
              change.absolute.toLocaleString(locale) +
              (key === "averageMs" ? " ms" : "") +
              " · " +
              (change.percent == null ? tr("zero") : prefix + change.percent.toFixed(1) + "%")
            : "—";
          tile.append(
            node("div", tr(key), "fs-7 fw-semibold"),
            node(
              "div",
              !d.measured && key === "views" ? tr("missing") : show(key, value),
              "fs-2 fw-bold my-2 text-break"
            ),
            node("div", detail, "fs-8 " + (change?.absolute < 0 ? "text-danger" : "text-muted"))
          );
          tile.onclick = () => {
            metric = key;
            render(d);
          };
          wrap.append(tile);
          grid.append(wrap);
        }
        body.append(grid);
        const chart = box();
        chart.append(node("h3", tr(metric), "fs-4"), node("p", tr("drill"), "text-muted fs-7"));
        const bars = node("div", "", "d-flex align-items-end gap-1 overflow-auto pb-2");
        const max = Math.max(1, ...d.series.map(b => b[metric] || 0));
        const detail = node("span", "", "text-muted fs-7 mt-2");
        for (const b of d.series) {
          const bar = node("button", "", "d-flex flex-grow-1 align-items-end p-0 bg-transparent border-0 rounded");
          bar.type = "button";
          bar.style.height = "150px";
          bar.style.minWidth = "12px";
          const value = b.missing ? null : b[metric];
          const amount = node(
            "span",
            "",
            "d-block w-100 rounded-top " + (value == null ? "bg-gray-300" : b.complete ? "bg-primary" : "bg-info")
          );
          amount.style.height = (value == null ? 3 : Math.max(1, Math.round((100 * value) / max))) + "%";
          bar.append(amount);
          const title = fmt(b.start) + " · " + (b.missing ? tr("missing") : show(metric, value));
          bar.title = title;
          bar.setAttribute("aria-label", title);
          bar.onfocus = bar.onmouseenter = () => {
            detail.textContent = title;
          };
          bar.onclick = () => {
            const fromAt = String(Math.floor(b.start / 60000) * 60000);
            const toAt = String(Math.ceil(b.end / 60000) * 60000);
            drill({ period: "custom", from: iso(+fromAt), to: iso(+toAt), fromAt, toAt }, "pages");
          };
          bars.append(bar);
        }
        const axis = node("div", "", "d-flex flex-wrap justify-content-between text-muted fs-8");
        axis.append(node("span", fmt(d.window.start)), node("span", fmt(d.window.end)));
        chart.append(
          bars,
          axis,
          detail,
          node("p", tr("prior") + " · " + fmt(d.prior.start) + " – " + fmt(d.prior.end), "text-muted fs-8")
        );
        lines(
          chart,
          [
            "newVisitors",
            "returning",
            "unknownVisitors",
            "redirects",
            "errors4",
            "errors5",
            "legacy",
            "visibleMs",
            "measured"
          ].map(k => [
            k === "measured" ? "durationSamples" : k,
            k === "measured" ? d.stats.measured + " / " + d.stats.views : d.stats[k]
          ])
        );
        body.append(chart);
      }
      function conversion(d) {
        const card = box();
        card.append(node("h3", tr("funnel"), "fs-4"));
        if (!d.measured) card.append(node("div", tr("missing")));
        else {
          const { entered, opened, completed, rate } = d.stats;
          const ratio = (n, m) => (m ? " · " + ((n * 100) / m).toFixed(1) + "%" : "");
          lines(card, [
            ["entered", entered],
            ["opened", opened + ratio(opened, entered)],
            ["completed", completed + ratio(completed, opened)],
            ["rate", rate]
          ]);
        }
        card.append(node("div", tr("sourceByHit"), "fs-7 text-muted mb-2"));
        const list = node("div", "", "d-flex flex-wrap gap-3");
        for (const [source, count] of Object.entries(d.byHit))
          list.append(node("span", at(source) + " · " + count, "badge badge-light-primary"));
        card.append(list);
        body.append(card);
      }
      function heat(d) {
        const card = box(),
          wrap = node("div", "", "table-responsive");
        const t = node("table", "", "table table-sm text-center align-middle");
        const head = node("tr");
        head.append(node("th"));
        for (let h = 0; h < 24; h++) head.append(node("th", String(h), "px-2"));
        t.append(head);
        const max = Math.max(1, ...d.heat.flat());
        const names = tr("weekdays").split(",");
        d.heat.forEach((hours, i) => {
          const row = node("tr");
          row.append(node("th", names[i]));
          hours.forEach(n => {
            const cell = node("td", d.measured ? String(n) : "—", "px-2");
            cell.style.backgroundColor = "rgba(62,151,255," + (0.03 + (0.65 * n) / max) + ")";
            row.append(cell);
          });
          t.append(row);
        });
        wrap.append(t);
        card.append(node("h3", tr("heatHint"), "fs-5"), wrap);
        body.append(card);
      }
      function rows(d) {
        const card = box(),
          controls = node("form", "", "d-flex flex-wrap gap-2 mb-4");
        const term = control("search", null, search, "search");
        term.placeholder = tr("search");
        term.setAttribute("aria-label", tr("search"));
        controls.onsubmit = e => {
          e.preventDefault();
          page = 1;
          search = term.value.trim();
          load();
        };
        controls.append(
          term,
          btn("apply", () => controls.requestSubmit())
        );
        card.append(controls);
        if (!d.total) card.append(node("div", tr("none"), "text-muted py-4"));
        for (const row of d.items) {
          const item = node("div", "", "py-3 border-bottom border-gray-200 text-break");
          if (view === "journeys") {
            const details = node("details");
            details.append(
              node(
                "summary",
                fmt(row.at) + " · " + at(row.kind) + " · " + (row.landing || "—") + " → " + row.last,
                "fw-semibold text-primary cursor-pointer"
              )
            );
            lines(details, [
              ["host", row.host],
              ["device", row.device],
              ["visibleMs", row.visibleMs],
              ["campaign", row.campaign]
            ]);
            const list = node("ol");
            for (const step of row.steps)
              list.append(
                node(
                  "li",
                  [fmt(step.at), step.path, at(step.source), tr(step.type), show("averageMs", step.ms)].join(" · "),
                  "mb-1"
                )
              );
            details.append(list);
            if (row.truncated) details.append(node("p", tr("truncated")));
            item.append(details);
          } else {
            const source = view === "channels";
            const caption = source
              ? [at(row.source), row.campaign, show("evidence", row.evidence)].filter(Boolean).join(" · ")
              : row.path;
            const pick = button(
              caption,
              () => drill(source ? { source: row.source, campaign: row.campaign } : { path: row.path }, "journeys"),
              "btn btn-link text-start py-1 text-break"
            );
            item.append(pick);
            lines(
              item,
              (source
                ? ["sessions", "visitors", "views", "completed", "rate"]
                : ["views", "visitors", "sessions", "entries", "exits", "errors4", "errors5", "redirects"]
              ).map(k => [k, k === "rate" ? row[k] : (row[k] ?? 0)])
            );
          }
          card.append(item);
        }
        const pager = node("div", "", "d-flex flex-wrap align-items-center gap-2 mt-4");
        const pages = Math.max(1, Math.ceil(d.total / d.limit));
        const go = n => {
          page = n;
          load();
        };
        const prev = btn("prev", () => go(page - 1)),
          next = btn("next", () => go(page + 1));
        prev.disabled = page <= 1;
        next.disabled = page >= pages;
        const atPage = control("page", null, page, "number");
        atPage.min = 1;
        atPage.max = pages;
        atPage.style.width = "85px";
        atPage.setAttribute("aria-label", tr("page"));
        atPage.onchange = () => {
          if (atPage.checkValidity() && atPage.value) go(Number(atPage.value));
        };
        pager.append(prev, atPage, node("span", "/ " + pages + " · " + d.total), next);
        card.append(pager);
        body.append(card);
      }
      function reports(d) {
        const { settings: s, available } = d;
        const card = box(),
          form = node("div", "", "row g-3"),
          fields = {};
        const preview = node("p", "", "my-4 text-break");
        const add = (k, el, key = k) => {
          fields[k] = el;
          const col = node("div", "", "col-12 col-md-6 col-xl-3");
          col.append(label(key, el));
          form.append(col);
        };
        add("frequency", control("frequency", ["off", "daily", "weekly"], s.frequency));
        for (const k of ["alerts", "email", "notify"]) {
          const el = control(k, null, "", "checkbox");
          el.className = "form-check-input";
          el.checked = s[k];
          el.disabled = available[k] === false;
          add(k, el);
        }
        for (const k of ["drop", "minimum", "cooldown"])
          add(k, control(k, null, s[k], "number"), k === "drop" ? "threshold" : k);
        const actions = node("div", "", "d-flex flex-wrap gap-2 mt-4");
        actions.append(
          btn(
            "save",
            async () => {
              const settings = { lang: locale };
              for (const [k, el] of Object.entries(fields))
                settings[k] =
                  el.type === "checkbox"
                    ? el.checked && !el.disabled
                    : el.type === "number"
                      ? Number(el.value)
                      : el.value;
              await request(api + "reports", { method: "PUT", body: settings });
              if (active()) note(tr("saved"));
            },
            "primary"
          ),
          btn("preview", async () => {
            const sample = await request(api + "digest?frequency=" + fields.frequency.value + "&lang=" + locale);
            preview.textContent = sample.title + " · " + sample.message;
          })
        );
        const job = async kind => {
          const result = await request(api + kind, { method: "POST", body: kind === "export" ? options : {} });
          if (active()) note(tr("queued") + " · " + result.taskId);
        };
        actions.append(btn("export", () => job("export")));
        if (d.backfill) actions.append(btn("backfill", () => job("backfill")));
        card.append(
          node("h3", tr("reports"), "fs-4"),
          node("p", tr("scheduleHint"), "text-muted"),
          form,
          actions,
          preview,
          node("p", tr("expiry"), "text-muted fs-7")
        );
        const files = node("div");
        files.dataset.analyticsFiles = "1";
        card.append(files);
        for (const event of d.events)
          card.append(
            node("p", [fmt(event.at), event.title, event.message, tr(event.state)].join(" · "), "text-break")
          );
        body.append(card);
        listFiles(d);
        health(body, d.quality);
        const provider = box(),
          field = control("host", null, options.host),
          result = node("div", "", "mt-4");
        provider.append(
          node("h3", tr("providers"), "fs-4"),
          node("p", tr("providerHint"), "text-muted"),
          label("host", field),
          btn("check", async () => {
            const v = await request(api + "compare?host=" + encodeURIComponent(field.value.trim()));
            result.replaceChildren(node("h4", v.host, "fs-5"));
            lines(result, [
              ["sessions", v.sessions],
              ["from", fmt(v.from)],
              ["ready", fmt(v.asOf)]
            ]);
            for (const [k, name] of [
              ["google", "Search Console"],
              ["nginx", "Nginx"],
              ["cloudflare", "Cloudflare"]
            ]) {
              const r = v[k];
              result.append(node("strong", name));
              if (!r || !Number.isFinite(r.count ?? r.clicks))
                result.append(node("p", tr(r?.state === "differentScope" ? "differentScope" : "unavailable")));
              else {
                const description = [
                  r.estimated ? tr("estimated") : "",
                  ["stale", "partial"].includes(r.state) ? tr("partial") : "",
                  r.from && fmt(r.from),
                  r.to && fmt(r.to),
                  r.timezone,
                  r.asOf ? fmt(r.asOf) : ""
                ]
                  .filter(Boolean)
                  .join(" · ");
                result.append(node("p", description, "text-muted"));
                lines(result, [[k === "google" ? "clicks" : "blocks", r.count ?? r.clicks]]);
              }
            }
          }),
          result
        );
        body.append(provider);
      }
      function listFiles(d) {
        const list = body.querySelector("[data-analytics-files]");
        if (!list) return;
        list.replaceChildren();
        for (const item of d.files) {
          const link = node("a", tr("download") + " · " + fmt(item.at), "d-block link-primary mb-2");
          link.href = api + "files/" + encodeURIComponent(item._id.slice(4));
          link.download = "";
          list.append(link);
        }
      }
      function render(d) {
        body.replaceChildren();
        const quality = d.quality;
        state.textContent = [
          paused
            ? tr("pause")
            : !App.socket?.connected
              ? tr("offline")
              : tr("ready") + " " + fmt(d.window?.asOf || Date.now()),
          !quality.enabled ? tr("disabled") : "",
          quality.local ? tr("local") : "",
          d.complete === false || d.prior?.complete === false ? tr("partial") : "",
          d.measuredAt ? tr("coverage") + " " + fmt(d.measuredAt) : ""
        ]
          .filter(Boolean)
          .join(" · ");
        if (view === "reports") return reports(d);
        if (view === "overview") {
          summary(d);
          conversion(d);
          health(body, quality);
        }
        if (view === "heat") heat(d);
        if (view === "channels") conversion(d);
        if (["pages", "journeys", "channels"].includes(view)) rows(d);
      }
      async function load(background = false) {
        if (!active()) return;
        if (background && (paused || document.hidden || view === "live" || view === "classic" || view === "reports"))
          return;
        const own = ++seq;
        pending?.abort();
        pending = new AbortController();
        const live = view === "live",
          classic = view === "classic";
        const basic = view === "overview" && Object.keys(defaults).every(k => options[k] === defaults[k]);
        legacy.hidden = !(classic || basic);
        online.hidden = !(live || classic || basic);
        if (live || classic) nav.append(pauseButton);
        else toolbar.append(pauseButton);
        if (live) root.after(online);
        else legacy.before(online);
        back.hidden = !stack.length;
        toolbar.hidden = filter.hidden = live || classic;
        toolbar.classList.toggle("d-none", live || classic);
        filter.classList.toggle("d-none", live || classic);
        for (const [key, b] of tabs) {
          b.classList.toggle("btn-primary", key === view);
          b.classList.toggle("btn-light", key !== view);
          b.setAttribute("aria-pressed", String(key === view));
        }
        if (!background) body.replaceChildren();
        if (live || classic) {
          pending = null;
          state.textContent = classic ? tr("classicHint") : tr("live");
          refreshLegacy();
          return;
        }
        if (!background) state.textContent = tr("waiting");
        try {
          const query = new URLSearchParams({
            ...options,
            view: view === "reports" ? "overview" : view,
            page: String(page),
            limit: "50",
            search
          });
          const data = await request(api + (view === "reports" ? "reports" : "report?" + query), {
            signal: pending.signal
          });
          if (own === seq && active()) render(data);
        } catch (e) {
          if (own === seq && active() && e.name !== "AbortError") {
            state.textContent = e.message;
            note(e.message, true);
          }
        } finally {
          if (own === seq) {
            pending = null;
            if (dirty) schedule();
          }
        }
      }
      function schedule() {
        if (!active() || paused || document.hidden) return;
        dirty = true;
        if (timer || pending) return;
        timer = setTimeout(() => {
          timer = 0;
          dirty = false;
          load(true);
        }, 1000);
      }
      const jobs = action(async () => {
        if (!active() || paused || view !== "reports") return;
        const data = await request(api + "reports");
        if (active() && view === "reports") listFiles(data);
      });
      const wake = () => {
        if (!document.hidden && !paused) {
          schedule();
          jobs();
        }
      };
      const lost = () => {
        state.textContent = tr("offline");
      };
      sync();
      App.socket?.on("analytics:changed", schedule);
      App.socket?.on("analytics:jobs", jobs);
      App.socket?.on("connect", wake);
      App.socket?.on("disconnect", lost);
      document.addEventListener("visibilitychange", wake);
      load();
      return {
        paused: () => paused,
        legacy: () => !legacy.hidden,
        close() {
          disposed = true;
          seq++;
          pending?.abort();
          clearTimeout(timer);
          App.socket?.off("analytics:changed", schedule);
          App.socket?.off("analytics:jobs", jobs);
          App.socket?.off("connect", wake);
          App.socket?.off("disconnect", lost);
          document.removeEventListener("visibilitychange", wake);
        }
      };
    }
    let analyticsDataCleanup = null;
    let analyticsOnlineHandler = null;
    let analyticsConnectHandler = null;
    let analyticsDisconnectHandler = null;
    let analyticsChart = null;
    let chartThemeObserver = null;
    const destroyAnalyticsChart = () => {
      chartThemeObserver?.disconnect();
      chartThemeObserver = null;
      if (analyticsChart) {
        try {
          analyticsChart.destroy();
        } catch (_) {}
      }
      analyticsChart = null;
    };
    let auditCleanup = null;
    let healthCleanup = null;
    let tasksCleanup = null;
    let updatesCleanup = null;
    let sshCleanup = null;
    const stopSystemLogsLive = () => {};
    async function analyticsDashboard(days = 7) {
      cancelReads();
      analyticsDataCleanup?.();
      analyticsDataCleanup = null;
      stopSystemLogsLive();
      window.__layoutEditorCleanup?.();
      auditCleanup?.();
      auditCleanup = null;
      window.__adminOperationsCleanup?.();
      window.__adminOperationsCleanup = null;
      healthCleanup?.();
      healthCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (analyticsOnlineHandler) {
        window.removeEventListener("analytics:online", analyticsOnlineHandler);
        analyticsOnlineHandler = null;
      }
      if (analyticsConnectHandler) {
        window.App?.socket?.off("connect", analyticsConnectHandler);
        analyticsConnectHandler = null;
      }
      if (analyticsDisconnectHandler) {
        window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        analyticsDisconnectHandler = null;
      }
      destroyAnalyticsChart();

      const focusedPeriod = panel.querySelector("[data-analytics-period]:focus")?.dataset.analyticsPeriod;
      let header = panel.querySelector("[data-analytics-header]");
      if (header && !header.querySelector("[role=group]")) header = null;
      if (!header) panel.replaceChildren();
      panel.setAttribute("aria-busy", "true");
      const current = generation;
      const [data, tracking] = await Promise.all([
        request("/api/admin/analytics/dashboard?days=" + days),
        request("/api/admin/analytics/tracking")
      ]).finally(() => {
        if (current === generation) panel.removeAttribute("aria-busy");
      });
      if (!ctx.isActive("analytics") || current !== generation) return;

      if (!header) {
        header = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
        header.dataset.analyticsHeader = "1";
        const title = node("h2", App.t("frontend.analytics.traffic_analytics"), "fs-2 fw-bold mb-0");
        const ranges = node("div", "", "d-flex flex-wrap gap-1 bg-light rounded p-1");
        ranges.setAttribute("role", "group");
        ranges.setAttribute("aria-label", App.t("frontend.analytics.date_range"));
        for (const [period, label] of [
          [1, App.t("frontend.analytics.today")],
          [7, "7 " + App.t("frontend.core_platform.days")],
          [15, "15 " + App.t("frontend.core_platform.days")],
          [30, "30 " + App.t("frontend.core_platform.days")]
        ]) {
          const range = button(
            label,
            () => {
              analyticsDashboard(period).catch(error => {
                if (error.name !== "AbortError") note(error.message, true);
              });
            },
            "btn btn-sm px-4"
          );
          range.dataset.analyticsPeriod = period;
          ranges.append(range);
        }
        header.append(title, ranges);
        panel.append(header);
      }
      for (const child of [...panel.children]) if (child !== header) child.remove();
      for (const range of header.querySelectorAll("[data-analytics-period]")) {
        const selected = Number(range.dataset.analyticsPeriod) === days;
        range.classList.toggle("btn-primary", selected);
        range.classList.toggle("btn-light", !selected);
        range.setAttribute("aria-pressed", String(selected));
      }
      const controls = node("div", "", "d-flex flex-wrap align-items-center gap-3");
      controls.dataset.analyticsTracking = "1";
      const analyticsConnection = node(
        "span",
        "",
        "bullet bullet-dot h-10px w-10px " + (window.App?.socket?.connected ? "bg-success" : "bg-danger")
      );
      analyticsConnection.setAttribute(
        "aria-label",
        window.App?.socket?.connected ? App.t("activity.realtime") : App.t("activity.offline")
      );
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const trackingSwitch = input(tracking.enabled, "checkbox");
      trackingSwitch.className = "form-check-input";
      trackingSwitch.setAttribute("role", "switch");
      trackingSwitch.setAttribute("aria-label", App.t("frontend.analytics.enable_traffic_analytics"));
      const switchLabel = node("span", App.t("frontend.analytics.collect_analytics"), "form-check-label fw-semibold");
      switchWrap.append(trackingSwitch, switchLabel);
      trackingSwitch.addEventListener("change", async () => {
        if (!ctx.isActive("analytics")) return;
        trackingSwitch.disabled = true;
        try {
          await request("/api/admin/analytics/tracking", { method: "PUT", body: { enabled: trackingSwitch.checked } });
          note(
            trackingSwitch.checked
              ? App.t("frontend.analytics.analytics_enabled")
              : App.t("frontend.analytics.analytics_disabled")
          );
          if (ctx.isActive("analytics")) await analyticsDashboard(days);
        } catch (error) {
          trackingSwitch.checked = !trackingSwitch.checked;
          note(error.message || words.failed, true);
        } finally {
          trackingSwitch.disabled = false;
        }
      });
      controls.append(analyticsConnection, switchWrap);
      header.querySelector("[data-analytics-tracking]")?.remove();
      header.append(controls);
      header.querySelector("[data-network-warning]")?.remove();
      const warning = node("div", at("edge_warning"), "alert alert-warning w-100 mb-0");
      warning.dataset.networkWarning = "1";
      warning.setAttribute("role", "alert");
      header.append(warning);
      const hasEdge = rows => Boolean(rows?.some(row => row.network?.kind === "edge"));
      let recentEdge = hasEdge(data.recentVisits);
      warning.hidden = !recentEdge;

      let reportsView = null;
      const statValues = [];
      const stats = node("div", "", "row g-4 mb-6");
      const cards = [
        [App.t("frontend.analytics.online_now"), data.online?.visitors || 0, "success", "ki-people"],
        [App.t("frontend.analytics.visitors"), data.stats?.visitors || 0, "primary", "ki-user"],
        [App.t("frontend.analytics.sessions"), data.stats?.sessions || 0, "info", "ki-category"],
        [App.t("frontend.analytics.page_views"), data.stats?.pageViews || 0, "warning", "ki-eye"],
        [App.t("frontend.analytics.avg_time"), durationText(data.stats?.averageDurationMs), "dark", "ki-time"]
      ];
      for (const [label, value, colorName, iconName] of cards) {
        const col = node("div", "", "col-6 col-xl");
        const card = node("div", "", "card card-flush border border-gray-200 h-100 shadow-sm");
        const body = node("div", "", "card-body p-5");
        const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-4");
        const symbol = node("span", "", "symbol symbol-40px");
        const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
        const icon = node("i", "", "ki-solid " + iconName + " fs-2 text-" + colorName);
        icon.setAttribute("aria-hidden", "true");
        symbolLabel.append(icon);
        symbol.append(symbolLabel);
        top.append(node("div", label, "text-muted fw-semibold fs-7"), symbol);
        const number = node("div", value, "fs-2x fw-bold text-gray-900");
        statValues.push(number);
        body.append(top, number);
        card.append(body);
        col.append(card);
        stats.append(col);
      }
      panel.append(stats);

      const chartCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const chartHead = node("div", "", "card-header border-0 pt-5");
      const chartTitle = node("div", "", "card-title flex-column align-items-start");
      chartTitle.append(
        node("h3", App.t("frontend.analytics.daily_traffic"), "fw-bold mb-1"),
        node(
          "span",
          App.t("frontend.analytics.cards_above_are_range_totals_the_chart_shows_each_day_and_is_not_"),
          "text-muted fs-8"
        )
      );
      chartHead.append(chartTitle);
      const chartBody = node("div", "", "card-body pt-2");
      const chartHost = node("div", "", "min-h-250px admin-analytics-chart");
      chartBody.append(chartHost);
      chartCard.append(chartHead, chartBody);
      panel.append(chartCard);

      if (window.ApexCharts && Array.isArray(data.daily) && data.daily.length) {
        analyticsChart = new window.ApexCharts(chartHost, {
          chart: {
            type: "area",
            height: 280,
            toolbar: { show: false },
            animations: { enabled: !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches }
          },
          theme: { mode: document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light" },
          dataLabels: { enabled: false },
          stroke: { curve: "smooth", width: 2 },
          series: [
            { name: App.t("frontend.analytics.page_views_2"), data: data.daily.map(item => item.pageViews) },
            { name: App.t("frontend.analytics.visitors"), data: data.daily.map(item => item.visitors) }
          ],
          xaxis: { categories: data.daily.map(item => App.siteTime.formatDate(item.date)) },
          legend: { position: "top" }
        });
        analyticsChart.render();
        const chart = analyticsChart;
        let mode = document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light";
        chartThemeObserver = new MutationObserver(() => {
          const next = document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light";
          if (next === mode || analyticsChart !== chart || !chartHost.isConnected) return;
          mode = next;
          Promise.resolve(chart.updateOptions({ theme: { mode } }, false, false, false)).catch(() => {});
        });
        chartThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
      } else {
        const fallback = node("div", "", "d-flex flex-wrap gap-2");
        for (const item of data.daily || []) {
          fallback.append(
            node(
              "span",
              App.siteTime.formatDate(item.date) + ": " + item.pageViews + " / " + item.visitors,
              "badge badge-light-primary"
            )
          );
        }
        chartHost.append(fallback);
      }

      const row = node("div", "", "row g-6 mb-6");
      const pagesCol = node("div", "", "col-xl-8");
      const pagesCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const pagesHead = node("div", "", "card-header border-0 pt-5");
      pagesHead.append(node("h3", App.t("frontend.analytics.top_pages"), "card-title fw-bold"));
      const pagesBody = node("div", "", "card-body pt-2 p-0");
      const pagesWrap = node("div", "", "table-responsive");
      const pagesTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const ph = node("thead"),
        phr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        "#",
        App.t("frontend.analytics.url"),
        App.t("frontend.analytics.views"),
        App.t("frontend.analytics.visitors_2"),
        App.t("frontend.analytics.avg_time_2")
      ].forEach(x => phr.append(node("th", x)));
      ph.append(phr);
      pagesTable.append(ph);
      const pb = node("tbody");
      pagesTable.append(pb);
      pagesWrap.append(pagesTable);
      pagesBody.append(pagesWrap);
      pagesCard.append(pagesHead, pagesBody);
      pagesCol.append(pagesCard);
      row.append(pagesCol);

      const breakdownCol = node("div", "", "col-xl-4");
      const breakdownCard = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
      const breakdownBody = node("div", "", "card-body p-5");
      breakdownBody.append(node("h3", App.t("frontend.analytics.devices_browsers"), "fw-bold mb-5"));
      const addBreakdown = (caption, items) => {
        const values = (items || []).slice(0, 6);
        const total = values.reduce((sum, item) => sum + Number(item.count || 0), 0) || 1;
        breakdownBody.append(node("div", caption, "text-muted fw-semibold fs-7 text-uppercase mb-3"));
        const wrap = node("div", "", "d-flex flex-column gap-3 mb-5");
        for (const item of values) {
          const line = node("div");
          const top = node("div", "", "d-flex justify-content-between gap-3 fs-7 mb-1");
          top.append(
            node(
              "span",
              item._id === "Other" || !item._id ? App.t("frontend.analytics.other") : item._id,
              "fw-semibold text-gray-800 text-break"
            ),
            node("span", item.count, "text-muted")
          );
          const progress = node("div", "", "progress h-5px");
          const bar = node("div", "", "progress-bar bg-primary");
          bar.style.width = Math.max(4, Math.round((Number(item.count || 0) / total) * 100)) + "%";
          progress.append(bar);
          line.append(top, progress);
          wrap.append(line);
        }
        breakdownBody.append(wrap);
      };
      addBreakdown(App.t("frontend.analytics.browsers"), data.browsers);
      addBreakdown(
        App.t("frontend.analytics.devices"),
        (data.devices || []).map(item => ({ ...item, _id: deviceName({ device: item._id }) }))
      );
      addBreakdown(App.t("frontend.analytics.operating_systems"), data.operatingSystems);
      breakdownCard.append(breakdownBody);
      breakdownCol.append(breakdownCard);
      row.append(breakdownCol);
      panel.append(row);
      const ranked = items => (items || []).map((item, index) => ({ ...item, rank: index + 1 }));
      const onlineOnView = () => ctx.isActive("analytics");
      const pagesPager = App.ui.snapshotTable({
        tableId: "admin.analytics-top-pages",
        target: pb,
        items: ranked(data.topPages),
        isActive: onlineOnView,
        searchText: item => item.path || "/",
        append: (items, { target }) => {
          for (const item of items) {
            const tr = node("tr");
            cell(tr, node("span", item.rank, "badge badge-light-secondary"));
            cell(tr, node("span", item.path || "/", "fw-semibold text-gray-900 text-break"));
            cell(tr, item.pageViews);
            cell(tr, item.uniqueVisitors);
            cell(tr, durationText(item.averageDurationMs));
            target.append(tr);
          }
        }
      });

      const sourceCard = node("div", "", "card card-body mb-6");
      sourceCard.dataset.analyticsSources = "1";
      sourceCard.append(node("h3", at("source_title"), "fs-4"), node("p", at("source_hint"), "text-muted fs-7"));
      const sourceBody = node("div", "", "row g-3");
      sourceCard.append(sourceBody);
      panel.append(sourceCard);
      async function refreshSources() {
        const result = await request("/api/admin/analytics/sources?days=" + days);
        if (!ctx.isActive("analytics")) return;
        sourceBody.replaceChildren();
        for (const [kind, count] of Object.entries(result.sources)) {
          const cell = node("div", "", "col-6 col-md-3");
          cell.append(node("div", at(kind), "text-muted fs-7"), node("strong", count, "fs-4"));
          sourceBody.append(cell);
        }
        const refs = (result.details || []).filter(x => x.source.kind === "affiliate");
        for (const item of refs)
          sourceBody.append(node("p", sourceText(item.source) + " · " + item.count, "text-break fs-7 mb-0"));
      }
      await refreshSources();
      if (!ctx.isActive("analytics") || current !== generation) return;

      let pendingLookup;
      function ipInfoButton({ ip, network }) {
        const label = at("ip_info");
        const action = button(label, lookup, "btn btn-sm btn-light-info px-3 py-2 text-nowrap");
        action.dataset.analyticsIpInfo = "1";
        action.disabled = !ip || network?.kind === "local" || network?.kind === "unknown";
        action.title = action.disabled ? at("ip_public_only") : at("ip_lookup", { ip });
        action.setAttribute("aria-label", action.title);
        action.setAttribute("aria-haspopup", "dialog");
        async function lookup() {
          if (action.disabled || pendingLookup?.ip === ip || !ctx.isActive("analytics")) return;
          pendingLookup?.controller.abort();
          const controller = new AbortController();
          pendingLookup = { ip, controller };
          reads.add(controller);
          action.disabled = true;
          action.textContent = App.t("common.loading");
          try {
            const data = await request("/api/admin/analytics/ip-info", {
              method: "POST",
              body: { ip },
              signal: controller.signal
            });
            if (controller.signal.aborted || !ctx.isActive("analytics")) return;
            const location = [data.city, data.region, data.country, data.postal].filter(Boolean).join(", ");
            const lines = [
              ["ip_location", location],
              ["ip_coordinates", data.loc],
              ["ip_org", data.org],
              ["ip_hostname", data.hostname],
              ["ip_timezone", data.timezone]
            ];
            const message = [data.ip + " · ipinfo.io"];
            for (const [key, value] of lines) if (value) message.push(at(key) + ": " + value);
            await App.alert(message.join("\n"));
          } catch (error) {
            if (!controller.signal.aborted && ctx.isActive("analytics"))
              note(error.message || at("ip_unavailable"), true);
          } finally {
            reads.delete(controller);
            if (pendingLookup?.controller === controller) pendingLookup = null;
            action.textContent = label;
            action.disabled = false;
          }
        }
        return action;
      }

      const onlineCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const onlineHead = node("div", "", "card-header border-0 pt-5");
      const onlineTitle = node("h3", "", "card-title fw-bold");
      const onlineCount = node("span", "", "badge badge-light-success ms-3");
      onlineTitle.append(document.createTextNode(App.t("frontend.analytics.currently_online")), onlineCount);
      onlineHead.append(onlineTitle);
      const onlineBodyWrap = node("div", "", "card-body pt-0 p-0");
      const onlineTableWrap = node("div", "", "table-responsive");
      const onlineTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const oh = node("thead"),
        ohr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        App.t("frontend.analytics.visitor_ip"),
        "URL",
        at("source"),
        App.t("frontend.analytics.device"),
        App.t("pages.activity")
      ].forEach(x => ohr.append(node("th", x)));
      oh.append(ohr);
      onlineTable.append(oh);
      const onlineBody = node("tbody");
      onlineTable.append(onlineBody);
      onlineTableWrap.append(onlineTable);
      onlineBodyWrap.append(onlineTableWrap);
      onlineCard.append(onlineHead, onlineBodyWrap);
      panel.append(onlineCard);

      const onlinePager = App.ui.snapshotTable({
        tableId: "admin.analytics-online",
        target: onlineBody,
        isActive: onlineOnView,
        searchText: item =>
          [
            accountName(item.user),
            item.visitorId,
            item.ip,
            networkText(item.network),
            item.path,
            item.deviceInfo?.label,
            sourceText(item.source)
          ].join(" "),
        append: (items, { target }) => {
          for (const item of items) {
            const tr = node("tr");
            const who = node("div");
            const badges = node("div", "", "d-flex flex-wrap align-items-center gap-2 mt-1");
            badges.append(networkBadge(item.network), ipInfoButton(item));
            who.append(
              node("div", accountName(item.user), "fw-semibold fs-7 text-gray-900"),
              node("div", item.visitorId || "—", "text-muted fs-8 text-break"),
              node("div", item.ip || "—", "text-muted fs-8 text-break"),
              badges
            );
            cell(tr, who);
            cell(tr, item.path || "/");
            cell(tr, sourceText(item.source));
            const device = node("div");
            device.append(
              node("div", item.deviceInfo?.label || item.client?.platform || "—", "fw-semibold text-break"),
              node(
                "div",
                [item.client?.viewportWidth, item.client?.viewportHeight].every(Boolean)
                  ? item.client.viewportWidth + "×" + item.client.viewportHeight
                  : "",
                "text-muted fs-8"
              )
            );
            cell(tr, device);
            cell(tr, formatted(item.lastActivity));
            target.append(tr);
          }
        }
      });
      const renderOnline = snapshot => {
        warning.hidden = !recentEdge && !hasEdge(snapshot?.items);
        onlineCount.textContent = String(snapshot?.visitors || 0);
        if (statValues[0]) statValues[0].textContent = String(snapshot?.visitors || 0);
        void onlinePager.setItems(snapshot?.items || []);
      };
      renderOnline(data.online);
      const setAnalyticsConnection = connected => {
        analyticsConnection.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
        analyticsConnection.setAttribute(
          "aria-label",
          connected ? App.t("activity.realtime") : App.t("activity.offline")
        );
      };
      analyticsOnlineHandler = event => {
        if (!ctx.isActive("analytics")) return;
        if (reportsView?.paused()) return;
        setAnalyticsConnection(true);
        renderOnline(event.detail);
      };
      analyticsConnectHandler = () => setAnalyticsConnection(true);
      analyticsDisconnectHandler = () => setAnalyticsConnection(false);
      window.addEventListener("analytics:online", analyticsOnlineHandler);
      window.App?.socket?.on("connect", analyticsConnectHandler);
      window.App?.socket?.on("disconnect", analyticsDisconnectHandler);

      const visitorCard = node("div", "", "card card-flush border border-gray-200 shadow-sm mb-6");
      const visitorHead = node("div", "", "card-header border-0 pt-5");
      const visitorTitle = node("div", "", "card-title");
      visitorTitle.append(node("h3", App.t("frontend.analytics.visitors_3"), "fw-bold mb-0"));
      const visitorSearchWrap = node("div", "", "card-toolbar w-100 w-md-300px");
      const visitorSearch = input("", "search");
      visitorSearch.className = "form-control form-control-sm form-control-solid";
      visitorSearch.dataset.analyticsSearch = "1";
      visitorSearch.placeholder = App.t("frontend.analytics.search_ip_visitor_id_browser");
      visitorSearchWrap.append(visitorSearch);
      visitorHead.append(visitorTitle, visitorSearchWrap);
      const visitorBodyWrap = node("div", "", "card-body pt-0 p-0");
      const visitorTableWrap = node("div", "", "table-responsive");
      const visitorTable = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
      const vh = node("thead"),
        vhr = node("tr", "", "text-muted fs-7 text-uppercase");
      [
        App.t("frontend.analytics.ip_visitor"),
        at("accounts"),
        at("source"),
        App.t("frontend.analytics.browser"),
        App.t("frontend.analytics.device"),
        App.t("frontend.core_platform.last_seen"),
        words.actions
      ].forEach(x => vhr.append(node("th", x)));
      vh.append(vhr);
      visitorTable.append(vh);
      const visitorBody = node("tbody");
      visitorBody.dataset.analyticsVisitors = "1";
      visitorTable.append(visitorBody);
      visitorTableWrap.append(visitorTable);
      visitorBodyWrap.append(visitorTableWrap);
      visitorCard.append(visitorHead, visitorBodyWrap);
      panel.append(visitorCard);

      const detailHost = node("div", "", "mb-6");
      panel.append(detailHost);

      let visitorInfinite = null;
      async function showVisitorDetail(visitor) {
        const current = ++detailGeneration;
        detailInfinite?.destroy();
        detailInfinite = null;
        detailHost.replaceChildren();

        const historyUrl = visitor.ip
          ? "/api/admin/analytics/ips/" + encodeURIComponent(visitor.ip) + "/visits"
          : "/api/admin/analytics/visitors/" + encodeURIComponent(visitor.visitorId) + "/visits";
        const visits = [];
        if (!ctx.isActive("analytics") || current !== detailGeneration) return;

        const detail = node("div", "", "card border border-primary border-dashed");
        const dh = node("div", "", "card-header align-items-start gap-2 border-0 pt-5");
        const dt = node("div", "", "card-title flex-column align-items-start mw-100");
        dt.append(
          node("h3", App.t("frontend.analytics.ip_visitor_details"), "fw-bold mb-1"),
          node("span", visitor.ip || "—", "text-muted font-monospace fs-7 text-break mb-2"),
          ipInfoButton(visitor)
        );
        dh.append(
          dt,
          button(
            words.cancel,
            () => {
              detailGeneration++;
              detailInfinite?.destroy();
              detailInfinite = null;
              detailHost.replaceChildren();
            },
            "btn btn-sm btn-light"
          )
        );
        const db = node("div", "", "card-body pt-2");

        const accounts = [
          ...(visitor.users || []).map(accountName),
          ...new Set(
            (visits || [])
              .flatMap(item => {
                const user = item.userId;
                if (!user) return [];
                return [user.email || user.username || user.name || String(user._id || "")];
              })
              .filter(Boolean)
          )
        ];

        const visitorIds =
          Array.isArray(visitor.visitorIds) && visitor.visitorIds.length
            ? visitor.visitorIds
            : [visitor.visitorId].filter(Boolean);

        const meta = node("div", "", "row g-4 mb-6");
        const pairs = [
          ["IP", visitor.ip],
          [at("network"), networkText(visitor.network)],
          [at("current_account"), accountName(visitor.currentUser)],
          [at("source"), sourceText(visitor.lastSource)],
          [at("sources_seen"), [...new Set((visitor.sources || []).map(sourceText))].join(", ") || at("unknown")],
          [App.t("frontend.analytics.visitor_ids"), visitor.visitorCount || visitorIds.length || 1],
          [
            App.t("frontend.analytics.known_accounts"),
            accounts.length ? [...new Set(accounts)].join(", ") : at("guest")
          ],
          [App.t("frontend.analytics.latest_browser"), deviceField(visitor, "browser")],
          [App.t("frontend.analytics.operating_systems"), deviceField(visitor, "os")],
          [App.t("frontend.analytics.latest_device"), deviceName(visitor)],
          [App.t("language"), visitor.language],
          [App.t("frontend.analytics.last_url"), visitor.lastPath],
          [App.t("frontend.analytics.first_seen"), formatted(visitor.firstSeen)],
          [App.t("frontend.core_platform.last_seen"), formatted(visitor.lastSeen)]
        ];
        for (const [key, value] of pairs) {
          const col = node("div", "", "col-md-6 col-xl-4");
          col.append(
            node("div", key, "text-muted fs-8 text-uppercase"),
            node("div", value || "—", "fw-semibold text-break")
          );
          meta.append(col);
        }
        db.append(meta);

        const idsLabel = node(
          "div",
          App.t("frontend.analytics.visitor_ids_on_this_ip"),
          "text-muted fs-8 text-uppercase mb-2"
        );
        const idsWrap = node("div", "", "d-flex flex-wrap gap-2 mb-5");
        for (const id of visitorIds) {
          const badge = node("span", id, "badge badge-light-primary font-monospace");
          badge.title = id;
          idsWrap.append(badge);
        }
        db.append(idsLabel, idsWrap);

        db.append(
          node("div", App.t("frontend.analytics.latest_client_information"), "text-muted fs-8 text-uppercase mb-1")
        );
        const clientPre = node(
          "pre",
          JSON.stringify(visitor.client || {}, App.siteTime.jsonReplacer, 2),
          "bg-light p-4 rounded fs-8 mb-6"
        );
        clientPre.style.whiteSpace = "pre-wrap";
        db.append(clientPre);

        db.append(node("p", at("network_hint"), "text-muted fs-7"));
        db.append(node("h4", App.t("frontend.analytics.ip_visit_history"), "fw-bold mb-4"));
        const vw = node("div", "", "table-responsive");
        const vt = node("table", "", "table table-sm table-row-dashed align-middle");
        const vth = node("thead"),
          vthr = node("tr", "", "text-muted fs-7 text-uppercase");
        [
          words.time,
          App.t("frontend.analytics.visitor_id"),
          "URL",
          App.t("frontend.analytics.duration"),
          "HTTP",
          at("account"),
          at("source"),
          words.actions
        ].forEach(x => vthr.append(node("th", x)));
        vth.append(vthr);
        vt.append(vth);
        const vtb = node("tbody");

        const appendVisits = (visits, { target }) => {
          for (const visit of visits) {
            const tr = node("tr");
            cell(tr, formatted(visit.createdAt));
            const visitId = node("span", String(visit.visitorId || "—"), "badge badge-light-secondary font-monospace");
            visitId.title = String(visit.visitorId || "");
            const identity = node("div", "", "d-flex flex-column align-items-start gap-1");
            identity.append(visitId, networkBadge(visit.network));
            if (visit.deviceInfo?.label)
              identity.append(node("div", visit.deviceInfo.label, "text-muted fs-8 text-break"));
            cell(tr, identity);
            cell(tr, visit.path || "/");
            cell(tr, durationText(visit.durationMs));
            cell(tr, visit.statusCode || "—");
            cell(tr, accountName(visit.userId));
            cell(tr, sourceText(visit.source));
            cell(
              tr,
              button(
                App.t("frontend.core_platform.view"),
                event => {
                  const tr = event.currentTarget.closest("tr");
                  const existing = tr.nextElementSibling?.dataset?.visitDetail === String(visit._id);
                  if (existing) {
                    tr.nextElementSibling.remove();
                    return;
                  }
                  const detailRow = node("tr");
                  detailRow.dataset.visitDetail = String(visit._id);
                  const detailCell = node("td");
                  detailCell.colSpan = 8;
                  const payload = {
                    visitorId: visit.visitorId,
                    sessionId: visit.sessionId,
                    user: visit.userId || null,
                    ip: visit.ip,
                    network: visit.network,
                    host: visit.host,
                    protocol: visit.protocol,
                    path: visit.path,
                    pageTitle: visit.pageTitle,
                    referer: visit.referer,
                    source: visit.source,
                    statusCode: visit.statusCode,
                    device: deviceName(visit),
                    os: deviceField(visit, "os"),
                    browser: deviceField(visit, "browser"),
                    language: visit.language,
                    isBot: visit.isBot,
                    dnt: visit.headers?.dnt,
                    saveData: visit.headers?.saveData,
                    client: visit.client,
                    createdAt: visit.createdAt,
                    lastActivityAt: visit.lastActivityAt,
                    endedAt: visit.endedAt,
                    durationMs: visit.durationMs
                  };
                  const pre = node(
                    "pre",
                    JSON.stringify(payload, App.siteTime.jsonReplacer, 2),
                    "bg-light p-4 rounded fs-8 mb-0"
                  );
                  pre.style.whiteSpace = "pre-wrap";
                  detailCell.append(pre);
                  detailRow.append(detailCell);
                  tr.after(detailRow);
                },
                "btn btn-sm btn-light-info"
              )
            );
            target.append(tr);
          }
        };
        vt.dataset.analyticsVisits = "1";
        vt.append(vtb);
        vw.append(vt);
        db.append(vw);
        detail.append(dh, db);
        detailHost.append(detail);
        detailInfinite = App.ui.dataTable({
          tableId: "admin.analytics-visits",
          search: true,
          target: vtb,
          mode: "page",
          isActive: () => ctx.isActive("analytics") && current === detailGeneration && detail.isConnected,
          fetchPage: ({ page, limit, query, signal }) =>
            request(historyUrl + "?" + new URLSearchParams({ page, limit, q: query.q || "" }), { signal }),
          beforeRender: () => vtb.querySelectorAll("[data-visit-detail]").forEach(row => row.remove()),
          append: appendVisits
        });
        await detailInfinite.ready;
        if (current !== detailGeneration || !detail.isConnected) return;
        detail.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      function renderVisitors(items, { target }) {
        for (const visitor of items || []) {
          const tr = node("tr");
          const identity = node("div", "", "d-flex flex-column gap-1");
          identity.append(node("div", visitor.ip || "—", "fw-bold text-gray-900 font-monospace text-nowrap"));
          const badges = node("div", "", "d-flex flex-wrap align-items-center gap-2");
          badges.append(
            node(
              "span",
              (visitor.visitorCount || visitor.visitorIds?.length || 1) +
                " " +
                App.t("frontend.analytics.visitor_ids_2"),
              "badge badge-light-primary"
            )
          );
          badges.append(networkBadge(visitor.network));
          if (visitor.isBot) badges.append(node("span", App.t("frontend.analytics.bot"), "badge badge-light-warning"));
          badges.append(ipInfoButton(visitor));
          identity.append(badges);
          cell(tr, identity);
          const accounts = node("div");
          accounts.append(node("div", accountName(visitor.currentUser), "fw-semibold"));
          for (const user of visitor.users || [])
            accounts.append(node("div", accountName(user), "text-muted fs-8 text-break"));
          cell(tr, accounts);
          cell(tr, sourceText(visitor.lastSource));
          cell(tr, deviceField(visitor, "browser") || "—");
          cell(tr, [deviceName(visitor), deviceField(visitor, "os")].filter(Boolean).join(" · "));
          cell(tr, formatted(visitor.lastSeen));
          cell(
            tr,
            button(
              App.t("login_security.details"),
              () => showVisitorDetail(visitor).catch(error => note(error.message, true)),
              "btn btn-sm btn-light-primary"
            )
          );
          target.append(tr);
        }
      }

      visitorInfinite = App.ui.dataTable({
        tableId: "admin.analytics-visitors",
        target: visitorBody,
        mode: "page",
        isActive: () => ctx.isActive("analytics") && visitorCard.isConnected,
        fetchPage: ({ page, limit, query, signal }) =>
          request(
            "/api/admin/analytics/visitors?days=" +
              days +
              "&page=" +
              page +
              "&limit=" +
              limit +
              "&q=" +
              encodeURIComponent(query.search || ""),
            { signal }
          ),
        append: renderVisitors,
        onError: error => {
          if (ctx.isActive("analytics") && error?.name !== "AbortError") note(error.message, true);
        }
      });
      let searchTimer = null;
      visitorSearch.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(
          () =>
            visitorInfinite?.reload({ search: visitorSearch.value.trim() }).catch(error => note(error.message, true)),
          300
        );
      });
      let liveTimer = null,
        loading = false,
        dirty = false,
        disposed = false;
      const refreshLive = async () => {
        if (disposed || !ctx.isActive("analytics")) return;
        dirty = true;
        if (loading) return;
        loading = true;
        try {
          do {
            dirty = false;
            await visitorInfinite?.reload({ search: visitorSearch.value.trim() });
            await refreshSources();
            const fresh = await request("/api/admin/analytics/dashboard?days=" + days);
            if (disposed || !ctx.isActive("analytics")) return;
            const values = [
              fresh.online?.visitors || 0,
              fresh.stats.visitors,
              fresh.stats.sessions,
              fresh.stats.pageViews,
              durationText(fresh.stats.averageDurationMs)
            ];
            values.forEach((v, i) => {
              if (statValues[i]) statValues[i].textContent = String(v);
            });
            recentEdge = hasEdge(fresh.recentVisits);
            renderOnline(fresh.online);
            await pagesPager.setItems(ranked(fresh.topPages));
            breakdownBody.replaceChildren(node("h3", App.t("frontend.analytics.devices_browsers"), "fw-bold mb-5"));
            addBreakdown(App.t("frontend.analytics.browsers"), fresh.browsers);
            addBreakdown(App.t("frontend.analytics.devices"), fresh.devices);
            addBreakdown(App.t("frontend.analytics.operating_systems"), fresh.operatingSystems);
            if (analyticsChart)
              analyticsChart.updateOptions(
                {
                  xaxis: { categories: fresh.daily.map(item => App.siteTime.formatDate(item.date)) },
                  series: [
                    { name: App.t("frontend.analytics.page_views_2"), data: fresh.daily.map(x => x.pageViews) },
                    { name: App.t("frontend.analytics.visitors"), data: fresh.daily.map(x => x.visitors) }
                  ]
                },
                false,
                false,
                false
              );
          } while (dirty && !disposed);
        } catch (e) {
          if (!disposed) note(e.message, true);
        } finally {
          loading = false;
        }
      };
      const changed = event => {
        if (!disposed && event?.proxyWarning === true) {
          recentEdge = true;
          warning.hidden = false;
        }
        if (liveTimer || reportsView?.paused() || (reportsView && !reportsView.legacy()) || document.hidden) return;
        liveTimer = setTimeout(() => {
          liveTimer = null;
          refreshLive();
        }, 1500);
      };
      window.App?.socket?.on("analytics:changed", changed);
      const stopFeed = App.watchAdminFeed?.("analytics", changed);
      window.App?.socket?.on("connect", changed);
      const legacy = node("section");
      legacy.append(
        node("h3", App.t("analytics_v3.classic"), "fs-4 mt-6"),
        node("p", App.t("analytics_v3.classicHint"), "text-muted")
      );
      for (const el of [...panel.children]) if (el !== header && el !== onlineCard) legacy.append(el);
      legacy.prepend(header.querySelector("[role=group]"));
      panel.append(legacy);
      if (tracking.reports !== false)
        reportsView = mountReports({
          header,
          owner: tracking.owner,
          legacy,
          online: onlineCard,
          days,
          refreshLegacy: () => {
            if (ctx.isActive("analytics")) refreshLive();
          }
        });
      // Refreshing the visitor tables replaces the period buttons in the classic view.
      if (focusedPeriod === String(days) && document.activeElement === document.body)
        legacy.querySelector('[data-analytics-period][aria-pressed="true"]')?.focus({ preventScroll: true });
      analyticsDataCleanup = () => {
        reportsView?.close();
        disposed = true;
        onlinePager.destroy();
        pagesPager.destroy();
        visitorInfinite?.destroy();
        visitorInfinite = null;
        clearTimeout(liveTimer);
        clearTimeout(searchTimer);
        stopFeed?.();
        window.App?.socket?.off("analytics:changed", changed);
        window.App?.socket?.off("connect", changed);
      };
      await visitorInfinite.ready;
    }

    return {
      views: { analytics: analyticsDashboard },
      cleanup() {
        cancelReads();
        panel.removeAttribute("aria-busy");
        analyticsDataCleanup?.();
        analyticsDataCleanup = null;
        if (analyticsOnlineHandler) window.removeEventListener("analytics:online", analyticsOnlineHandler);
        if (analyticsConnectHandler) window.App?.socket?.off("connect", analyticsConnectHandler);
        if (analyticsDisconnectHandler) window.App?.socket?.off("disconnect", analyticsDisconnectHandler);
        destroyAnalyticsChart();
        analyticsOnlineHandler = null;
        analyticsConnectHandler = null;
        analyticsDisconnectHandler = null;
      }
    };
  });
})();
