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
  function init() {
    const root = document.querySelector("[data-rt-apps]");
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
      selection = 0,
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
      selection++;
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
    async function history(row, hours = 24) {
      reset();
      const generation = selection;
      const data = await request("/apps/" + row.appId + "/history?hours=" + hours);
      if (!live() || selection !== generation) return;
      const controls = el("div", null, "d-flex gap-2 mb-4");
      for (const n of [1, 24, 168]) controls.append(button(n + " h", () => act(() => history(row, n))));
      const plot = el("div");
      const max = Math.max(1, ...data.map(v => v.events));
      if (!data.length) plot.append(el("p", t("missing")));
      for (const v of data.slice().reverse()) {
        const bar = el("progress", null, "w-100");
        bar.max = max;
        bar.value = v.events;
        plot.append(
          el(
            "div",
            new Date(v._id).toLocaleString() +
              " · " +
              v.events +
              " " +
              t("events") +
              " · " +
              t("peak") +
              " " +
              v.peak +
              " · ↓ " +
              v.inBytes +
              " B · ↑ " +
              v.outBytes +
              " B · " +
              t("rejections") +
              " " +
              v.rejections +
              " · " +
              v.deliveries +
              " " +
              t("deliveries") +
              ["signature", "quota", "invalid", "unavailable"]
                .filter(k => v[k])
                .map(k => " · " + t(k) + " " + v[k])
                .join(""),
            "fs-7"
          ),
          bar
        );
      }
      show(row.name, controls, el("p", t("samples"), "text-muted"), plot);
    }
    function renderUsage(cell, row, m) {
      cell.replaceChildren();
      if (!m) {
        cell.textContent = t("missing");
        return;
      }
      cell.append(
        el("div", m.connected + " / " + row.connections + " " + t("sockets"), "fw-semibold"),
        el("div", m.events + " " + t("events"), "fs-7 text-muted"),
        el("div", "↓ " + m.inBytes + " B · ↑ " + m.outBytes + " B", "fs-8 text-muted")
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
        add("history", () => history(row));
        if (staff && write) {
          add("limits", () => edit(row, "limits"));
          add(row.blocked ? "unblock" : "block", () => edit(row, row.blocked ? "unblock" : "block"), !row.blocked);
        } else if (!staff && !row.blocked) {
          if (!row.paused) add("try", () => probe(row));
          for (const k of ["edit", row.paused ? "resume" : "pause", "rotate", "delete"])
            add(k, () => edit(row, k), k === "delete");
        }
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
      beforeRender: () => {
        for (const [id, entry] of cells) if (!entry.cell.isConnected) cells.delete(id);
      },
      append,
      onError: fail
    });
    function refresh() {
      if (live()) pager.refresh().catch(fail);
    }
    get("refresh").onclick = refresh;
    if (get("new")) get("new").onclick = () => act(() => (staff ? policy() : edit(null, "create")));
    const topic = staff ? "admin:realtime-usage" : "realtime:usage";
    function update(message) {
      const item = cells.get(message.appId);
      if (item?.cell.isConnected) renderUsage(item.cell, item.row, message.metrics);
    }
    App.socket?.on(topic, update);
    App.socket?.on("connect", refresh);
    App.onPageCleanup(() => {
      reset();
      lifetime.abort();
      clearTimeout(lastCheck);
      cells.clear();
      pager.destroy();
      App.socket?.off(topic, update);
      App.socket?.off("connect", refresh);
    });
    refresh();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__rtInit) window.removeEventListener("app:page-loaded", window.__rtInit);
  window.__rtInit = init;
  window.addEventListener("app:page-loaded", init);
})();
