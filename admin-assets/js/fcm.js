"use strict";

window.renderFcm = (host, active, tableShell) => {
  const t = key => App.t(["fcm", key].join("."));
  const el = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  const box = cls => el("div", "", cls);
  const row = "d-flex flex-wrap align-items-center gap-3";
  const root = box("d-flex flex-column gap-5 min-w-0");
  const control = new AbortController();
  const { signal } = control;
  const live = () => active() && !signal.aborted && root.isConnected;
  const request = async (path = "", opts = {}) =>
    (await App.request("/api/admin/core/fcm" + path, { signal, ...opts })).data;
  const date = v => (v ? App.formatDateTime(v) : "—");
  function button(key, fn, style = "light-primary") {
    const b = el("button", t(key), "btn btn-sm btn-" + style + " text-wrap");
    b.type = "button";
    b.dataset.fcmAction = key;
    b.onclick = fn;
    return b;
  }
  function card(title, desc) {
    const card = box("card card-flush border min-w-0");
    const body = box("card-body p-5 p-md-7");
    const h = el("h3", t(title), "fs-4 fw-bold text-gray-900 text-break mb-2");
    body.append(h, el("p", t(desc), "text-gray-600 fs-7 text-break mb-5"));
    card.append(body);
    root.append(card);
    return body;
  }
  const overview = card("title", "summary");
  const tools = box(row + " justify-content-between");
  const badges = box(row);
  tools.append(
    badges,
    button("reload", () => refresh())
  );
  const details = box("row g-4 mt-1");
  const actions = box(row + " mt-5");
  overview.append(tools, details, actions);
  const form = card("configure", "hint");
  const files = box("row g-4");
  function input(key, caption) {
    const label = el("label", "", "col-12 col-lg-6 d-block");
    const i = el("input", "", "form-control w-100");
    i.type = "file";
    i.accept = ".json,application/json";
    label.append(
      el("span", t(key), "form-label fw-bold"),
      i,
      el("span", caption, "d-block text-gray-600 fs-8 mt-2 text-break")
    );
    files.append(label);
    return i;
  }
  const android = input("android", "google-services.json · com.ismd5.notifyvn");
  const account = input("account", t("private"));
  const save = button(
    "save",
    () =>
      act(
        "/config",
        "PUT",
        async () => {
          const read = async field => {
            const file = field.files[0];
            if (!file || file.size > 65536) throw Error(t("invalid"));
            try {
              return JSON.parse(await file.text());
            } catch {
              throw Error(t("invalid"));
            }
          };
          const data = { android: await read(android), account: await read(account) };
          android.value = account.value = "";
          return data;
        },
        "saved",
        state.configured ? "replace" : null
      ),
    "primary"
  );
  const footer = box(row + " mt-5");
  footer.append(save);
  const consoleLink = el("a", t("console"), "link-primary fw-semibold fs-7");
  consoleLink.href = "https://console.firebase.google.com/";
  consoleLink.target = "_blank";
  consoleLink.rel = "noopener noreferrer";
  footer.append(consoleLink);
  form.append(files, footer);
  form.parentElement.hidden = true;
  const devices = card("devices", "deviceHint");
  const logs = card("logs", "logHint");
  host.replaceChildren(root);
  let state,
    busy = false,
    reading = false,
    again = false,
    timer;
  const pagers = [];
  function line(key, value) {
    const x = box("col-12 col-sm-6 col-xl-4");
    x.append(el("div", t(key), "fs-7 text-gray-600 mb-1"), el("div", value, "fw-bold text-gray-900 text-break"));
    return x;
  }
  function pill(key, style) {
    return el("span", t(key), "badge badge-light-" + style + " text-wrap lh-base");
  }
  function render() {
    badges.replaceChildren(
      pill(!state.configured ? "missing" : state.enabled ? "on" : "off", state.enabled ? "success" : "secondary")
    );
    if (state.checkedAt)
      badges.append(pill(state.checkedOk ? "passed" : "failed", state.checkedOk ? "success" : "danger"));
    details.replaceChildren(
      line("project", state.projectId || "—"),
      line("lastCheck", date(state.checkedAt)),
      line("count", String(state.devices))
    );
    form.parentElement.hidden = !state.canWrite;
    actions.replaceChildren();
    if (!state.canWrite) {
      android.value = account.value = "";
      return;
    }
    if (!state.configured) return;
    const check = button("check", () => act("/check", "POST", () => ({}), "checked"));
    const toggle = button(
      state.enabled ? "disable" : "enable",
      () => {
        const enabled = !state.enabled;
        act(
          "/state",
          "PUT",
          () => ({ enabled }),
          enabled ? "enabled" : "disabled",
          enabled ? "confirmOn" : "confirmOff"
        );
      },
      state.enabled ? "light-danger" : "primary"
    );
    toggle.disabled = !state.enabled && !state.checkedOk;
    actions.append(check, toggle);
    if (toggle.disabled) actions.append(el("span", t("checkFirst"), "text-gray-600 fs-7"));
  }
  function setupTable(panel, key, headers, renderRow) {
    const shell = tableShell(headers.map(t));
    panel.append(shell.wrap);
    pagers.push(
      App.ui.dataTable({
        target: shell.body,
        tableId: "admin.fcm-" + key,
        isActive: live,
        search: true,
        emptyLabel: t(key === "logs" ? "noLogs" : "noDevices"),
        fetchPage: ({ page, cursor, limit, numbered, query, signal }) => {
          const p = new URLSearchParams({ limit: String(limit), q: query.q || "" });
          if (numbered) p.set("page", String(page));
          else if (cursor) p.set("cursor", cursor);
          return request("/" + key + "?" + p, { signal });
        },
        append: (items, { target }) => {
          for (const item of items) {
            const tr = el("tr");
            for (const value of renderRow(item)) {
              const cell = el("td", "", "text-break text-wrap");
              cell.append(value);
              tr.append(cell);
            }
            target.append(tr);
          }
        }
      })
    );
  }
  function deviceRow(d) {
    const menu = box(row);
    const path = "/devices/" + d.id;
    const matches = d.projectId === state.projectId;
    const status = d.blocked ? "paused" : !d.connected ? "offline" : !matches ? "old" : "registered";
    if (state.canWrite) {
      if (state.enabled && matches && d.connected && !d.blocked)
        menu.append(button("test", () => act(path + "/test", "POST", () => ({}), "sent", "confirmTest")));
      menu.append(
        button(
          d.blocked ? "resume" : "pause",
          () =>
            act(path, "PUT", () => ({ blocked: !d.blocked }), "updated", d.blocked ? "confirmResume" : "confirmPause"),
          d.blocked ? "light-success" : "light-danger"
        )
      );
    }
    const label = box("fw-semibold");
    label.append(d.label, el("div", d.projectId, "text-gray-600 fs-8"));
    return [
      label,
      pill(status, status === "registered" ? "success" : "secondary"),
      date(d.registeredAt),
      date(d.lastUsedAt),
      menu
    ];
  }
  function logRow(d) {
    return [
      date(d.at),
      t(d.action),
      d.device || d.projectId,
      pill(d.ok ? "success" : "failed", d.ok ? "success" : "danger"),
      t(d.reason)
    ];
  }
  async function refresh() {
    if (!live()) return;
    if (reading || busy) {
      again = true;
      return;
    }
    reading = true;
    again = false;
    try {
      const next = await request();
      if (!live()) return;
      state = next;
      render();
      if (!pagers.length) {
        setupTable(devices, "devices", ["device", "status", "registeredAt", "lastUsed", "actions"], deviceRow);
        setupTable(logs, "logs", ["time", "operation", "target", "status", "detail"], logRow);
      } else await Promise.all(pagers.map(p => p.refresh()));
    } catch (e) {
      if (live()) {
        badges.replaceChildren(pill("failed", "danger"));
        App.toast(e.message, true);
      }
    } finally {
      reading = false;
      if (again && live()) schedule();
    }
  }
  async function act(path, method, body, success, confirm) {
    if (!state || busy || !live()) return;
    const revision = state.revision;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      if (confirm && (!(await App.confirm(t(confirm))) || !live())) return;
      if (!(await App.ensureRecentAuth({ sensitive: true, signal })) || !live()) return;
      const fields = await body();
      if (!live()) return;
      again = true;
      await request(path, { method, body: { ...fields, revision } });
      if (live()) App.toast(t(success));
    } catch (e) {
      if (live()) App.toast(e.message, true);
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
      if (again && live()) schedule();
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 350);
  }
  const socket = App.socket;
  const events = ["fcm:changed", "connect", "permissions:changed"];
  for (const event of events) socket?.on(event, schedule);
  badges.append(el("span", t("loading"), "text-muted"));
  refresh();
  return () => {
    control.abort();
    clearTimeout(timer);
    for (const event of events) socket?.off(event, schedule);
    for (const p of pagers) p.destroy();
    android.value = account.value = "";
    root.remove();
  };
};
