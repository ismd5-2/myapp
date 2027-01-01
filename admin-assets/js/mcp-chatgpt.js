"use strict";
window.renderMcpChatgpt = async (ctx, host, current, open) => {
  const { act, t, el, box, button, metrics, request, date, note, row, wrap, snapshot, signal } = ctx;
  const stack = "d-flex flex-column gap-4 min-w-0",
    muted = "text-gray-600 fs-7 " + wrap;
  const labels = k => t("cg_" + k);
  const get = () => request("/chatgpt/view", "POST", {});
  if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !current()) return;
  const s = await get();
  if (!current()) return;
  const clients = snapshot().clients,
    account = s.accounts.find(a => a.id === s.active);
  const title = text => el("h4", text, "fs-5 mb-0 " + wrap);
  const text = value => el("div", value, "text-gray-800 text-break text-pre-wrap");
  function group(key, expanded = false) {
    const area = el("details", "", "border rounded px-4 py-4");
    const body = box(stack + " mt-4");
    area.dataset.cgPanel = key;
    area.open = expanded;
    area.append(el("summary", labels(key), "fw-bold text-primary cursor-pointer " + wrap), body);
    host.append(area);
    return body;
  }
  function field(body, key, value, options, type = "text", max) {
    const label = el("label", labels(key), "form-label w-100 mb-0 " + wrap);
    const tag = options ? "select" : type === "textarea" ? "textarea" : "input";
    const item = el(tag, "", "mt-2 form-" + (options ? "select" : "control"));
    item.name = "cg_" + key;
    item.autocomplete = "off";
    if (options) for (const [k, v] of options) item.append(new Option(v, k));
    else if (tag === "textarea") {
      item.rows = 3;
      item.dataset.ktAutosize = "true";
    } else item.type = type;
    if (max) item.maxLength = max;
    if (value != null) item.value = value;
    label.append(item);
    body.append(label);
    return item;
  }
  function toggle(body, name, checked, label = labels(name)) {
    const entry = el("label", "", "form-check form-check-custom form-check-solid gap-3");
    const value = el("input", "", "form-check-input flex-shrink-0");
    value.type = "checkbox";
    value.name = "cg_" + name;
    value.checked = checked;
    entry.append(value, el("span", label, "form-check-label ms-0 " + wrap));
    body.append(entry);
    return value;
  }
  const action = (key, op, body, confirm, onResult, danger = false) => ({
    label: labels(key),
    danger,
    action: () => run(op, body, confirm, onResult)
  });
  const btn = (key, op, body = {}, confirm, onResult, style = "light-primary") =>
    button("cg_" + key, style, () => run(op, body, confirm, onResult));
  const menu = items => App.actionMenu(items, { label: t("actions") });
  const run = (op, body = {}, confirm, onResult) =>
    act({
      confirm: confirm ? "cg_" + confirm : null,
      perform: async () => {
        if (!current()) return;
        const args = typeof body === "function" ? body() : body;
        const result = await request("/chatgpt/" + op, "POST", {
          ...(op === "pause" ? {} : { revision: s.revision }),
          ...args
        });
        if (!current()) return;
        if (result.error) App.toast(labels(result.error), true);
        else if (result.url) {
          const url = new URL(result.url);
          if (url.origin !== "https://auth.openai.com" || url.pathname !== "/api/accounts/authorize")
            throw Error(t("invalid"));
          location.assign(url.href);
          return;
        } else if (result.revoked === false) App.toast(labels("unconfirmed"), true);
        else if (op === "scan") App.toast(labels(result.found ? "found" : "scanned"));
        else if (!onResult) App.toast(labels("saved"));
        if (onResult && !result.error) {
          const latest = await get();
          if (!current()) return;
          if (latest.revision !== s.revision + 1) return open();
          s.revision = latest.revision;
          onResult(result);
          return;
        }
        const expanded = [...host.querySelectorAll("details[data-cg-panel][open]")].map(n => n.dataset.cgPanel);
        await open();
        for (const n of document.querySelectorAll("#mcp-work-chatgpt details[data-cg-panel]"))
          if (expanded.includes(n.dataset.cgPanel)) n.open = true;
      }
    });
  host.classList.add(...stack.split(" "));
  const header = box(row);
  header.append(
    title(account?.label || labels("idle")),
    el("span", labels(s.state), "badge badge-light-" + (s.enabled ? "success" : "primary") + " " + wrap)
  );
  if (s.enabled) header.append(btn("stop", "pause", {}, null, null, "light-danger"));
  host.append(
    header,
    metrics([
      ["cg_today", s.usage.today + " / " + s.settings.day, "primary"],
      ["cg_month", s.usage.calls + " / " + s.settings.month, "info"],
      ["cg_tokens", s.usage.tokens.toLocaleString() + (s.usage.unknown ? " + ?" : ""), "success"],
      ["cg_waiting", s.tasks.filter(t => ["draft", "handoff"].includes(t.state)).length, "warning"]
    ])
  );
  if (!s.available) host.append(note("cg_stopped"));
  if (s.report) host.append(title(labels("report") + " · " + date(s.report.at)), text(s.report.answer));
  const sign = group("accounts", !account);
  sign.append(el("p", labels("plan"), muted), el("p", labels("instructions"), muted));
  const links = box(row);
  const relay = el("a", labels("download"), "btn btn-sm btn-light-primary text-wrap");
  relay.href = "/api/admin/core/mcp/chatgpt/relay";
  relay.download = "chatgpt-login.cjs";
  const usage = el("a", labels("usage"), "link-primary fw-bold");
  usage.href = "https://chatgpt.com/#settings/Usage";
  usage.rel = "noopener noreferrer";
  usage.target = "_blank";
  links.append(relay, usage);
  if (s.available) links.append(btn("login", "begin", { selfHosted: true }, "confirmLogin", null, "dark"));
  sign.append(links, el("code", "node chatgpt-login.cjs", wrap));
  for (const a of s.accounts) {
    const entry = box(row + " pt-3 border-top");
    const items = [];
    if (a.connected && a !== account) items.push(action("select", "select", { account: a.id }, "confirmSelect"));
    if (s.available) items.push(action("reauth", "begin", { selfHosted: true, account: a.id }, "confirmLogin"));
    if (a.connected || a.disabled)
      items.push(action("logout", "logout", { account: a.id }, "confirmLogout", null, true));
    entry.append(
      text((a === account ? "✓ " : "") + a.label + " · " + (a.connected ? date(a.expires) : labels("signin")))
    );
    if (items.length) entry.append(menu(items));
    sign.append(entry);
  }
  if (!account && !s.links.length && !s.noteCount) return;
  const q = group("conversation", !!s.settings.model);
  const question = field(q, "question", null, null, "textarea", 1200);
  question.placeholder = labels("example");
  const commands = box(row),
    output = box(stack);
  output.setAttribute("aria-live", "polite");
  function result(value) {
    output.replaceChildren();
    if (value.answer) output.append(text(value.answer));
    if (!value.report) return;
    output.append(el("span", date(value.report.observedAt), muted));
    for (const [key, observation] of Object.entries(value.report.observations)) {
      const part = el("details", "", "bg-light rounded p-4");
      part.append(el("summary", t(key), "fw-semibold text-gray-900 cursor-pointer " + wrap));
      const code = el("pre", JSON.stringify(observation, null, 2), "fs-8 mt-3 mb-0 overflow-auto");
      part.append(code);
      output.append(part);
    }
  }
  const prompt = () => ({ question: question.value });
  commands.append(
    btn("preview", "preview", prompt, null, result),
    btn("ask", "ask", prompt, "confirmAsk", result, "primary")
  );
  q.append(commands, output);
  const config = group("setup", !!account && !s.settings.model);
  const model = field(config, "model", s.settings.model, [
    ["", labels("choose")],
    ...s.models.map(m => [m.id, m.label])
  ]);
  config.append(btn("refresh", "models"));
  const mode = field(
    config,
    "mode",
    s.settings.mode,
    ["read", "draft", "conditional"].map(n => [n, labels(n)])
  );
  config.append(el("div", labels("modes"), muted));
  const budgets = box("row g-3");
  const number = (key, value, max) => {
    const col = box("col-12 col-md-4"),
      n = field(col, key, value, null, "number");
    n.min = key === "hour" ? 0 : 1;
    n.max = max;
    budgets.append(col);
    return n;
  };
  const day = number("dayCap", s.settings.day, 5000),
    month = number("monthCap", s.settings.month, 100000),
    hour = number("hour", s.settings.hour, 23);
  config.append(budgets, title(labels("background")));
  const flags = {};
  for (const key of ["daily", "watch", "inbox", "notify", "media", "handoff"])
    flags[key] = toggle(config, key, s.settings[key]);
  config.append(title(labels("tools")));
  const tools = box("row g-3");
  const checkboxes = s.tools.map(n => {
    const col = box("col-12 col-lg-6");
    tools.append(col);
    return [n, toggle(col, n, s.settings.tools.includes(n), t(n))];
  });
  config.append(tools);
  const settings = () => ({
    settings: {
      model: model.value,
      mode: mode.value,
      day: day.valueAsNumber,
      month: month.valueAsNumber,
      hour: hour.valueAsNumber,
      tools: checkboxes.filter(([, c]) => c.checked).map(([n]) => n),
      ...Object.fromEntries(Object.entries(flags).map(([n, c]) => [n, c.checked])),
      consent: true
    }
  });
  const buttons = box(row);
  buttons.append(btn("save", "configure", settings, "confirmSave", null, "primary"));
  if ((!s.enabled || s.state === "limit") && s.settings.consent)
    buttons.append(btn("start", "resume", { background: true }, "confirmRun"));
  config.append(buttons, el("div", s.enabled ? labels("next") + " " + date(s.nextAt) : labels("paused"), muted));
  const grants = group("grants");
  grants.append(text(labels("bindingHelp")), el("code", s.redirect, wrap));
  for (const client of clients.filter(
    c =>
      c.redirectUri === s.redirect &&
      !s.links.some(l => l.id === c.id) &&
      (/^(?:facebook_messages_list|zalo_group_send|telegram_group_send|notifyvn_send)$/.test(c.tool) ||
        c.tool.endsWith("_request"))
  )) {
    const entry = box(stack + " border-top pt-3");
    entry.append(
      title(client.name),
      el("div", client.tools.map(t).join(" · "), muted),
      text(t("duration" + client.durationHours))
    );
    if (!client.paused && !client.authorizedUntil)
      entry.append(
        btn(
          "grant",
          "connect",
          { id: client.id, version: client.durationRevision, consent: true, background: client.durationHours !== 8 },
          "confirmGrant"
        )
      );
    else entry.append(text(labels("binding")));
    grants.append(entry);
  }
  for (const l of s.links) {
    const entry = box(row + " border-top pt-3");
    entry.append(text(l.name + " · " + t(l.tool)));
    if (l.error) entry.append(text(labels(l.error)));
    if (l.tool.endsWith("_request")) {
      const eventId = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => String.fromCharCode(b)).join("");
      const client = clients.find(c => c.id === l.id);
      entry.append(
        el("code", JSON.stringify(client?.parameters || client?.taskId), wrap),
        btn(
          "propose",
          "proposal",
          { id: l.id, eventId: btoa(eventId).replaceAll("+", "-").replaceAll("/", "_").slice(0, 43) },
          "confirmProposal"
        )
      );
    }
    entry.append(btn("unlink", "unlink", { id: l.id }, "confirmUnlink", null, "light-danger"));
    grants.append(entry);
  }
  const team = group("team");
  team.append(text(labels("peerHelp")));
  for (const peer of clients.filter(c => c.tool === "chatgpt_exchange" && c.authorizedUntil)) {
    const entry = box(row);
    entry.append(title(peer.name), btn("pick", "peer", { id: peer.id, version: peer.durationRevision }, "confirmPeer"));
    team.append(entry);
  }
  if (s.peer)
    team.append(
      text(clients.find(c => c.id === s.peer)?.name || labels("binding")),
      btn("clearPeer", "peer", { id: null }, "confirmPeer")
    );
  const inbox = group("mailbox");
  inbox.append(el("p", labels("mailHelp"), muted), btn("scan", "scan", {}, "confirmScan"));
  for (const item of s.tasks) {
    const card = box(stack + " rounded border p-4");
    const head = box(row);
    head.append(
      title((s.links.find(l => l.id === item.link)?.name || item.channel) + " · " + (item.conversation || "—")),
      el("span", labels(item.state) + " · " + labels(item.assigned), "badge badge-light-primary " + wrap)
    );
    card.append(
      head,
      el("span", date(item.questionAt || item.at) + " · " + labels("files") + " " + item.files, muted),
      text(item.received || "—")
    );
    if (item.answer) card.append(el("div", item.answer, "p-4 rounded bg-light-primary " + wrap));
    if (item.reason) card.append(text(labels(item.reason)));
    const actions = [];
    if (["draft", "handoff", "read"].includes(item.state)) {
      if (item.state === "draft") {
        actions.push(action("send", "send", { key: item.key }, "confirmSend"));
        actions.push(
          action("assets", "assets", { key: item.key }, null, r => {
            const target = box(row);
            const select = field(target, "asset", "", [
              ["", labels("choose")],
              ...r.assets.map(a => [a.id, a.label + " · " + a.format])
            ]);
            target.append(btn("sendAsset", "send", () => ({ key: item.key, asset: select.value }), "confirmAsset"));
            card.append(target);
            App.ui.mount(target);
          })
        );
      }
      for (const to of ["human", "chatgpt", "muse"])
        if (to !== "muse" || s.settings.handoff)
          actions.push(action("to_" + to, "assign", { key: item.key, to }, "confirmAssign"));
    }
    if (!["queued", "pending", "sending", "unknown"].includes(item.state))
      actions.push(action("dismiss", "dismiss", { key: item.key }, "confirmDismiss", null, true));
    if (actions.length) head.append(menu(actions));
    inbox.append(card);
  }
  if (!s.tasks.length) inbox.append(text(labels("empty")));
  const memory = group("memory");
  memory.append(el("div", labels("scopeHelp"), muted));
  const editor = box(stack);
  const name = field(editor, "title", "", null, "text", 120),
    body = field(editor, "body", "", null, "textarea", 900);
  const scope = field(editor, "scope", "private", [
    ["private", labels("private")],
    ["team", labels("shared")],
    ...s.links.filter(l => l.names.some(n => n.endsWith("_messages_list"))).map(l => [l.id, l.name])
  ]);
  const days = field(editor, "days", 30, null, "number");
  days.min = 1;
  days.max = 365;
  const faq = toggle(editor, "faq", false);
  let editing;
  editor.append(
    btn(
      "saveMemory",
      "memory",
      () => ({
        id: editing,
        title: name.value,
        body: body.value,
        days: days.valueAsNumber,
        scope: scope.value,
        faq: faq.checked
      }),
      "confirmMemory"
    )
  );
  memory.append(editor);
  const find = field(memory, "find", "", null, "text", 350),
    matches = box(stack);
  memory.append(
    btn(
      "search",
      "search",
      () => ({ question: find.value }),
      "confirmAsk",
      r => matches.replaceChildren(text(r.answer))
    ),
    matches
  );
  for (const note of s.notes) {
    const card = box(stack + " border-top pt-4");
    const edit = () => {
      name.value = note.title;
      body.value = note.body;
      days.value = Math.max(1, Math.ceil((note.expires - Date.now()) / 86400000));
      scope.value = note.scope;
      window.jQuery?.(scope).trigger("change");
      faq.checked = note.faq;
      editing = note.id;
      name.focus();
    };
    const heading = box(row);
    heading.append(
      title(note.title),
      menu([
        { label: labels("edit"), action: edit },
        action("forget", "forget", { id: note.id }, "confirmForget", null, true)
      ])
    );
    card.append(
      heading,
      text(note.body),
      el(
        "span",
        (s.links.find(l => l.id === note.scope)?.name || labels(note.scope)) + " · " + date(note.expires),
        muted
      )
    );
    memory.append(card);
  }
  const history = group("history");
  history.append(el("p", labels("meter"), muted));
  for (const record of s.history) {
    const entry = box(row + " border-top py-2");
    entry.append(
      text(labels(record.role) + " · " + labels(record.state)),
      el(
        "span",
        [
          date(record.at),
          record.ms != null ? record.ms + " ms" : "",
          record.tokens != null ? record.tokens + " " + labels("tokens") : ""
        ]
          .filter(Boolean)
          .join(" · "),
        muted
      )
    );
    history.append(entry);
  }
};
