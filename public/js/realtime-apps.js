"use strict";
(() => {
  const t = (key, vars) => App.t(["rt", key].join("."), vars);
  function el(tag, text, cls = "") {
    const e = document.createElement(tag);
    e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function button(label, run) {
    const b = el("button", label, "btn btn-sm btn-light-primary");
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }
  const locale = document.documentElement.lang === "vi" ? "vi-VN" : "en-US";
  const number = n => n.toLocaleString(locale);
  function bytes(n) {
    const scale = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10));
    return (
      (n / 1024 ** scale).toLocaleString(locale, { maximumFractionDigits: 1 }) +
      " " +
      ["B", "KiB", "MiB", "GiB", "TiB"][scale]
    );
  }

  function analytics(get, request, live) {
    const picker = get("selector"),
      panel = get("analytics"),
      notice = get("notice");
    let hours = 24,
      pending,
      last = 0,
      fingerprint,
      current = "";
    const charts = [];
    function clear() {
      for (const chart of charts.splice(0)) chart.destroy();
      get("summary").replaceChildren();
      get("plots").replaceChildren();
      get("records").hidden = true;
      get("values").replaceChildren();
      fingerprint = null;
    }
    function draw(data, title, fields, colors, format, type) {
      const block = el("section"),
        plot = el("div");
      const labels = { events: "eventCount", deliveries: "deliveryCount" };
      const names = fields.map(key => t(labels[key] || key));
      const caption = el("div", null, "d-flex gap-3 align-items-center justify-content-between flex-wrap mb-2");
      caption.append(el("h4", t(title), "fs-5 mb-0"));
      const key = el("div", null, "d-flex gap-3 flex-wrap fs-8 text-gray-700");
      names.forEach((name, i) => {
        const item = el("span", name);
        const dot = el("span", null, "bullet bullet-dot me-1");
        dot.style.backgroundColor = colors[i];
        item.prepend(dot);
        key.append(item);
      });
      caption.append(key);
      plot.setAttribute("role", "img");
      plot.setAttribute("aria-label", t(title) + " · " + names.join(", "));
      block.append(caption, plot);
      get("plots").append(block);
      const chart = new window.ApexCharts(plot, {
        chart: {
          type,
          height: 210,
          fontFamily: "inherit",
          foreColor: "var(--bs-gray-600)",
          toolbar: { show: false },
          zoom: { enabled: false },
          animations: { enabled: false }
        },
        colors,
        series: fields.map((k, i) => ({ name: names[i], data: data.map(v => [Date.parse(v._id), v[k]]) })),
        grid: { borderColor: "var(--bs-gray-200)", strokeDashArray: 4, padding: { left: 4, right: 12 } },
        stroke: { curve: "straight", width: type === "area" ? 2 : 0 },
        fill: { opacity: type === "area" ? 0.14 : 0.9, type: "solid" },
        plotOptions: { bar: { columnWidth: "65%", borderRadius: 2 } },
        markers: { size: data.length === 1 && type === "area" ? 4 : 0 },
        dataLabels: { enabled: false },
        legend: { show: false },
        xaxis: {
          type: "datetime",
          labels: {
            datetimeUTC: false,
            hideOverlappingLabels: true,
            datetimeFormatter: { day: "dd/MM", hour: "HH:mm", minute: "HH:mm" }
          },
          axisTicks: { show: false },
          axisBorder: { show: false }
        },
        yaxis: { min: 0, tickAmount: 3, forceNiceScale: true, labels: { formatter: n => format(Math.round(n)) } },
        tooltip: {
          shared: true,
          intersect: false,
          theme: document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light",
          x: { formatter: n => new Date(n).toLocaleString(locale) },
          y: { formatter: format }
        }
      });
      charts.push(chart);
      return chart.render();
    }
    async function display(data) {
      clear();
      notice.textContent = data.length ? t("samples") : t("missing");
      if (!data.length) return;
      const sum = k => data.reduce((a, v) => a + v[k], 0);
      const metrics = [
        ["eventCount", sum("events"), "primary", "pulse"],
        ["deliveryCount", sum("deliveries"), "success", "send"],
        ["peak", Math.max(...data.map(v => v.peak)), "info", "people"],
        ["rejections", sum("rejections"), "danger", "shield-cross"]
      ];
      for (const [name, value, color, icon] of metrics) {
        const card = el("div", null, "rounded bg-light-" + color + " p-4");
        const label = el("div", t(name), "fs-7 fw-semibold text-gray-700");
        const symbol = el("i", null, "ki-outline ki-" + icon + " text-" + color + " fs-4 me-2");
        symbol.setAttribute("aria-hidden", "true");
        label.prepend(symbol);
        card.append(label, el("div", number(value), "fs-2 fw-bold mt-2 text-gray-900 text-break"));
        get("summary").append(card);
      }
      get("records").hidden = false;
      for (const v of [...data].reverse()) {
        const row = el("div", null, "border-bottom py-3 fs-7");
        row.append(
          el("strong", new Date(v._id).toLocaleString(locale)),
          el(
            "div",
            [
              number(v.events) + " " + t("events"),
              number(v.deliveries) + " " + t("deliveries"),
              t("peak") + " " + number(v.peak),
              "↓ " + bytes(v.inBytes),
              "↑ " + bytes(v.outBytes),
              t("rejections") + " " + number(v.rejections),
              ...["signature", "quota", "invalid", "unavailable"].filter(k => v[k]).map(k => t(k) + " " + number(v[k]))
            ].join(" · "),
            "text-gray-700"
          )
        );
        get("values").append(row);
      }
      if (!window.ApexCharts) return;
      await Promise.all([
        draw(data, "activity", ["events", "deliveries"], ["#3e80fb", "#16af91"], number, "area"),
        draw(data, "traffic", ["inBytes", "outBytes"], ["#7557dc", "#19a9c3"], bytes, "bar")
      ]);
    }
    async function load(force = false) {
      const id = picker.value;
      panel.hidden = !id;
      const next = id + "/" + hours;
      if (!force && next === current && (pending || Date.now() - last < 60000)) return;
      pending?.abort();
      if (current !== next || !id) clear();
      current = next;
      if (!id) return;
      const controller = new AbortController();
      pending = controller;
      for (const b of get("ranges").children) {
        const selected = Number(b.dataset.hours) === hours;
        b.classList.toggle("active", selected);
        b.setAttribute("aria-pressed", String(selected));
      }
      if (!fingerprint) notice.textContent = t("loading");
      panel.setAttribute("aria-busy", "true");
      try {
        const data = await request("/apps/" + id + "/history?hours=" + hours, null, controller.signal);
        if (!live() || controller.signal.aborted) return;
        const hash = JSON.stringify(data);
        if (fingerprint !== hash) await display(data);
        else notice.textContent = data.length ? t("samples") : t("missing");
        if (live() && !controller.signal.aborted) {
          fingerprint = hash;
          last = Date.now();
        }
      } catch (e) {
        if (!live() || controller.signal.aborted) return;
        notice.replaceChildren(
          el("span", e.message, "text-danger me-3"),
          button(t("refresh"), () => load(true))
        );
      } finally {
        if (pending === controller) {
          pending = null;
          panel.setAttribute("aria-busy", "false");
        }
      }
    }
    picker.onchange = () => load(true);
    for (const b of get("ranges").children)
      b.onclick = () => {
        hours = Number(b.dataset.hours);
        load(true);
      };
    return {
      sync(rows) {
        const id = picker.value;
        const options = rows.map(row => new Option(row.name + " · " + row.appId, row.appId));
        if (options.length !== picker.length || options.some((o, i) => o.text !== picker.options[i].text)) {
          picker.replaceChildren(...options);
          if (rows.some(row => row.appId === id)) picker.value = id;
        }
        load();
      },
      select(row) {
        picker.value = row.appId;
        load(true);
        panel.focus({ preventScroll: true });
        panel.scrollIntoView({ block: "center" });
      },
      refresh: () => load(true),
      destroy() {
        pending?.abort();
        clear();
      }
    };
  }
  function mount(root) {
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const staff = root.dataset.staff === "true",
      write = root.dataset.write === "true";
    const api = staff ? "/api/admin/realtime" : "/api/realtime";
    const get = name => root.querySelector("[data-rt-" + name + "]");
    const lifetime = new AbortController();
    const live = () => root.isConnected && !lifetime.signal.aborted;
    let state,
      pager,
      busy = false,
      trial,
      lastCheck = null;
    const cells = new Map();
    const fail = e => {
      if (live() && e.name !== "AbortError") App.toast(e.message, true);
    };
    async function request(path, body, signal = lifetime.signal) {
      return (await App.request(api + path, { signal, ...(body ? { method: "POST", body } : {}) })).data;
    }
    async function act(work) {
      if (busy || !live()) return;
      busy = true;
      try {
        await work();
      } catch (e) {
        fail(e);
      } finally {
        busy = false;
      }
    }
    function reset() {
      trial?.();
      trial = null;
      get("content").replaceChildren();
      get("detail").hidden = true;
    }
    function show(title, ...items) {
      const host = get("content");
      const top = el("div", null, "d-flex flex-wrap gap-3 align-items-center justify-content-between mb-5");
      top.append(el("h3", title, "text-break"), button(t("close"), reset));
      host.replaceChildren(top, ...items);
      get("detail").hidden = false;
      host.focus();
    }
    function connect(row) {
      const node = el("div");
      const values = [
        ["App ID", row.appId],
        ["App Key", row.key],
        ["Host", state.host],
        ["WSS / HTTPS", 443]
      ];
      if (row.secret) values.push(["App Secret", row.secret]);
      if (row.secret) node.append(el("p", t("once"), "text-danger fw-bold"));
      for (const [label, value] of values) {
        const group = el("div", null, "d-flex flex-wrap gap-2 align-items-center mb-3");
        group.append(
          el("strong", label),
          el("code", value, "text-break"),
          button(t("copy"), () => {
            navigator.clipboard
              .writeText(String(value))
              .then(() => App.toast(t("copied")))
              .catch(fail);
          })
        );
        node.append(group);
      }
      const settings = JSON.stringify(
        { host: state.host, port: 443, useTLS: true, appId: row.appId, key: row.key },
        null,
        2
      );
      for (const [title, code] of [
        [
          "JavaScript",
          "const chat = new Pusher(" +
            JSON.stringify(row.key) +
            ", " +
            JSON.stringify(
              {
                cluster: "ap1",
                wsHost: state.host,
                wssPort: 443,
                forceTLS: true,
                enabledTransports: ["ws"],
                disableStats: true
              },
              null,
              2
            ) +
            ");\nchat.subscribe('demo').bind('hello', console.log);"
        ],
        [
          "Node.js",
          "import Pusher from 'pusher';\nconst app = new Pusher({ ..." +
            settings +
            ", secret: process.env.APP_SECRET });\nawait app.trigger('demo', 'hello', {ok: true});"
        ],
        [
          "PHP · Laravel",
          "$app = new \\Pusher\\Pusher('" +
            row.key +
            "', getenv('APP_SECRET'), '" +
            row.appId +
            "', ['host'=>'" +
            state.host +
            "','port'=>443,'scheme'=>'https']);\n$app->trigger('demo','hello',['ok'=>true]);"
        ]
      ]) {
        const d = el("details", null, "my-4");
        d.append(
          el("summary", title, "cursor-pointer fw-bold"),
          el("pre", code, "p-4 mt-3 bg-light text-body rounded overflow-auto")
        );
        node.append(d);
      }
      node.append(el("p", t("secure"), "text-muted"));
      show(row.name, node);
    }
    async function edit(row, action) {
      const data = { revision: row?.revision, action };
      if (action === "create" || action === "edit") {
        data.name = await App.prompt(t("name"), row?.name || "");
        if (!data.name) return;
        const origins = await App.prompt(t("origins"), row?.origins.join(", ") || "*");
        if (!origins) return;
        data.origins = origins.trim() === "*" ? [] : origins.split(",").map(x => x.trim());
      } else if (staff) {
        if (action === "limits") {
          for (const key of ["connections", "rate", "reads", "channels", "payload"]) {
            const value = await App.prompt(t(key), String(row[key]));
            if (!value) return;
            data[key] = Number(value);
          }
        }
        data.reason = await App.prompt(t("reason"), "");
        if (!data.reason) return;
      }
      if (
        ["pause", "delete", "rotate", "block"].includes(action) &&
        !(await App.confirm(t("impact") + " " + t(action) + " — " + row.name + "?"))
      )
        return;
      if (!(await App.ensureRecentAuth({ sensitive: staff, signal: lifetime.signal })) || !live()) return;
      const result = await request("/apps" + (row ? "/" + row.appId : ""), data);
      if (!live()) return;
      reset();
      if (result.secret) connect(result);
      App.toast(t("saved"));
      await pager.refresh();
    }
    async function operate(action) {
      if (action !== "status" && !(await App.confirm(t(action) + " · Soketi? " + t("opsImpact")))) return;
      if (!(await App.ensureRecentAuth({ sensitive: true, signal: lifetime.signal })) || !live()) return;
      const info = await request("/service", { action });
      if (!live()) return;
      if (info?.expires)
        App.toast("TLS · " + new Date(info.expires).toLocaleDateString() + " · " + info.latency + " ms");
      else App.toast(t("saved"));
      await pager.refresh();
    }
    async function policy() {
      const p = state.policy;
      const count = await App.prompt(t("maxApps"), String(p.apps));
      if (!count) return;
      const flag = await App.prompt(t("mode"), p.enabled ? "1" : "0");
      if (!["0", "1"].includes(flag) || !(await App.confirm(t("policyConfirm")))) return;
      if (!(await App.ensureRecentAuth({ sensitive: true, signal: lifetime.signal })) || !live()) return;
      await request("/policy", { apps: Number(count), enabled: flag === "1", revision: p.revision });
      App.toast(t("saved"));
      await pager.refresh();
    }
    function probe(row) {
      reset();
      const steps = el("ol", null, "mb-0");
      const mark = key => steps.append(el("li", t(key), "mb-2"));
      show(row.name, steps);
      mark("connecting");
      const nonce = crypto.randomUUID();
      const ws = new WebSocket("wss://" + state.host + "/app/" + row.key + "?protocol=7&client=js&version=8.0.0");
      let done = false,
        accepted = false,
        received = false,
        channel,
        socketId;
      const controller = new AbortController();
      const timer = setTimeout(() => end("failed"), 12000);
      function end(key) {
        if (done) return;
        done = true;
        controller.abort();
        clearTimeout(timer);
        ws.close();
        trial = null;
        if (key && live()) {
          mark(key);
          App.toast(t(key), key !== "received");
        }
      }
      trial = () => end();
      ws.onclose = ws.onerror = () => end("failed");
      ws.onmessage = async e => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.event === "pusher:connection_established") {
            mark("connected");
            socketId = JSON.parse(msg.data).socket_id;
            const signed = await request("/apps/" + row.appId + "/probe", { nonce, socketId }, controller.signal);
            if (done) return;
            channel = signed.channel;
            ws.send(JSON.stringify({ event: "pusher:subscribe", data: signed }));
          } else if (msg.event === "pusher_internal:subscription_succeeded" && msg.channel === channel) {
            mark("subscribed");
            await request("/apps/" + row.appId + "/probe", { nonce, socketId, send: true }, controller.signal);
            if (done) return;
            mark("accepted");
            accepted = true;
          } else if (msg.event === "qrt-test" && msg.channel === channel && JSON.parse(msg.data).nonce === nonce)
            received = true;
          else if (msg.event.includes("error")) end("failed");
          if (accepted && received) end("received");
        } catch {
          end("failed");
        }
      };
    }
    const dashboard = analytics(get, request, live);
    function renderUsage(cell, row, m) {
      cell.replaceChildren();
      if (!m) {
        cell.textContent = t("missing");
        return;
      }
      cell.append(
        el("div", m.connected + " / " + row.connections + " " + t("sockets"), "fw-semibold"),
        el("div", number(m.events) + " " + t("events"), "fs-7 text-muted"),
        el("div", "↓ " + bytes(m.inBytes) + " · ↑ " + bytes(m.outBytes), "fs-8 text-muted")
      );
      if (m.revoking) cell.append(el("span", t("revoking"), "badge badge-light-warning"));
      if (m.connected >= row.connections * 0.8) cell.append(el("span", t("near"), "badge badge-light-warning"));
    }
    function append(items, { target }) {
      for (const row of items) {
        const tr = el("tr"),
          label = el("td", null, "text-break"),
          cell = el("div"),
          wrapper = el("td"),
          actions = el("td", null, "text-end");
        label.append(
          el("div", row.name, "fw-bold"),
          el("div", row.appId, "fs-8 text-muted"),
          el(
            "span",
            t(row.blocked ? "blocked" : row.paused ? "paused" : "active"),
            "badge badge-light-" + (row.blocked ? "danger" : row.paused ? "warning" : "success")
          )
        );
        if (staff) label.append(el("div", row.ownerId, "fs-8 text-muted"), el("div", row.reason, "fs-8"));
        renderUsage(cell, row, row.metrics);
        const menu = [];
        const add = (key, run, danger = false) => menu.push({ label: t(key), action: () => act(run), danger });
        if (!staff)
          add("settings", () => {
            reset();
            connect(row);
          });
        add("history", () => dashboard.select(row));
        if (staff && write) {
          add("limits", () => edit(row, "limits"));
          add(row.blocked ? "unblock" : "block", () => edit(row, row.blocked ? "unblock" : "block"), !row.blocked);
        } else if (!staff && !row.blocked) {
          if (!row.paused) add("try", () => probe(row));
          for (const k of ["edit", row.paused ? "resume" : "pause", "rotate", "delete"])
            add(k, () => edit(row, k), k === "delete");
        }
        if (menu.at(-1)?.danger) menu.splice(-1, 0, { divider: true });
        actions.append(App.actionMenu(menu, { label: t("actions") }));
        wrapper.append(cell);
        tr.append(label, wrapper, actions);
        target.append(tr);
        cells.set(row.appId, { cell, row });
      }
    }
    const loaded = data => {
      state = data;
      if (staff) {
        const engine = data.engine;
        get("info").textContent = engine
          ? "Soketi " +
            engine.version +
            " · CPU " +
            engine.cpu +
            "% · RAM " +
            (engine.rss / 1048576).toFixed(1) +
            " MiB"
          : "";
        const ops = get("ops");
        if (ops && ops.dataset.operator !== String(data.operator)) {
          ops.dataset.operator = String(data.operator);
          ops.replaceChildren(
            ...(data.operator ? ["status", "start", "stop", "upgrade", "rollback"] : ["status"]).map(key =>
              button(t(key), () => act(() => operate(key)))
            )
          );
        }
      }
      get("host").textContent = data.host;
      const health = get("health");
      const active = data.online && data.policy.enabled;
      health.className = "badge badge-light-" + (active ? "success" : "warning");
      health.textContent = t(!data.online ? "offline" : active ? "online" : "disabled");
      health.title = data.last ? new Date(data.last).toLocaleString() : "";
      get("quota").textContent = (staff ? data.total : data.used + " / " + data.policy.apps) + " " + t("apps");
      if (get("new")) get("new").disabled = !staff && (!active || data.used >= data.policy.apps);
      clearTimeout(lastCheck);
      lastCheck = setTimeout(refresh, 15000);
    };
    pager = App.ui.dataTable({
      tableId: staff ? "admin.realtime-apps" : "account.realtime-apps",
      preferencesUrl: api + "/table-presentation",
      translate: (key, vars) => App.t(["table_controls", key].join("."), vars),
      mode: "page",
      target: get("body"),
      isActive: live,
      search: true,
      fetchPage: async ({ page, limit, query, signal }) => {
        const data = await request(
          "/apps?" + new URLSearchParams({ page: page || 1, limit, q: query.q || "" }),
          null,
          signal
        );
        if (!signal?.aborted && live()) loaded(data);
        return data;
      },
      afterRender: () => {
        if (!live()) return;
        const rows = [];
        for (const [id, entry] of cells) {
          if (entry.cell.isConnected) rows.push(entry.row);
          else cells.delete(id);
        }
        dashboard.sync(rows);
      },
      beforeRender: () => {
        for (const [id, entry] of cells) if (!entry.cell.isConnected) cells.delete(id);
      },
      append,
      onError: fail
    });
    function refresh() {
      if (!live()) return;
      if (root.querySelector(".dropdown-menu.show")) {
        clearTimeout(lastCheck);
        lastCheck = setTimeout(refresh, 3000);
        return;
      }
      pager.refresh().catch(fail);
    }
    get("refresh").onclick = () => {
      dashboard.refresh();
      refresh();
    };
    if (get("new")) get("new").onclick = () => act(() => (staff ? policy() : edit(null, "create")));
    const topic = staff ? "admin:realtime-usage" : "realtime:usage";
    function update(message) {
      const item = cells.get(message.appId);
      if (item?.cell.isConnected) renderUsage(item.cell, item.row, message.metrics);
    }
    App.socket?.on(topic, update);
    App.socket?.on("connect", refresh);
    const unregister = App.onPageCleanup(dispose);
    function dispose() {
      if (lifetime.signal.aborted) return;
      unregister();
      dashboard.destroy();
      reset();
      lifetime.abort();
      clearTimeout(lastCheck);
      cells.clear();
      pager.destroy();
      App.socket?.off(topic, update);
      App.socket?.off("connect", refresh);
    }
    refresh();
    return dispose;
  }
  window.mountPusherApps = mount;
  const init = () => mount(document.querySelector('[data-rt-apps][data-staff="false"]'));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__rtInit) window.removeEventListener("app:page-loaded", window.__rtInit);
  window.__rtInit = init;
  window.addEventListener("app:page-loaded", init);
})();
