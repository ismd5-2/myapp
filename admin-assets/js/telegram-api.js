"use strict";
window.renderTelegramApi = async (host, bot, targets, signal) => {
  const t = k => App.t(["telegram", k].join("."));
  const base = "/api/admin/core/telegram/api/" + bot._id;
  const alive = () => !signal.aborted && host.isConnected;
  let busy = false,
    epoch = 0,
    data;
  const el = (parent, tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    parent.append(n);
    return n;
  };
  const box = (p, style = "d-flex flex-column gap-3 min-w-0") => el(p, "div", "", style);
  const row = p => box(p, "d-flex gap-2 flex-wrap align-items-center min-w-0");
  const note = (p, s) => el(p, "p", s, "text-gray-700 fs-7 m-0 text-break");
  const title = (p, s) => el(p, "h4", s, "fs-5 fw-bold text-break mb-1");
  const output = (p, v) => {
    const n = el(
      p,
      "pre",
      JSON.stringify(v, null, 2),
      "bg-light rounded p-3 fs-7 mh-350px overflow-auto text-break text-gray-800"
    );
    n.style.whiteSpace = "pre-wrap";
    return n;
  };
  function button(p, label, fn, tone = "light-primary") {
    const n = el(p, "button", label, "btn btn-sm text-wrap btn-" + tone);
    n.type = "button";
    n.onclick = async () => {
      if (busy || !alive()) return;
      busy = true;
      n.disabled = true;
      host.setAttribute("aria-busy", "true");
      try {
        await fn();
      } catch (e) {
        if (alive()) App.toast(e.message || t("unavailable"), true);
      } finally {
        busy = false;
        n.disabled = false;
        host.removeAttribute("aria-busy");
      }
    };
    return n;
  }
  function field(p, label, value = "", type = "text") {
    const wrap = el(p, "label", "", "d-flex flex-column gap-1 min-w-0 flex-grow-1");
    if (label) el(wrap, "span", label, "fw-semibold fs-7");
    const n = el(wrap, type === "textarea" ? "textarea" : "input", "", "form-control form-control-sm w-100");
    if (type !== "textarea") n.type = type;
    else n.rows = 3;
    n.autocomplete = "off";
    n.value = value ?? "";
    return n;
  }
  function select(p, items, value) {
    const n = el(p, "select", "", "form-select form-select-sm w-100 min-w-0");
    for (const [key, label] of items) n.add(new Option(label, String(key)));
    if (value !== undefined) n.value = String(value);
    return n;
  }
  function tick(p, text, value) {
    const label = el(p, "label", "", "d-flex gap-2 align-items-center min-w-0 text-break");
    const n = el(label, "input", "", "form-check-input flex-shrink-0");
    n.type = "checkbox";
    n.checked = value;
    el(label, "span", text, "fs-7 text-gray-800");
    return n;
  }
  const clean = s =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\u0111/g, "d");
  const caption = k => {
    const msg = t("apiField_" + k);
    return msg && !msg.includes("apiField_") ? msg : k;
  };
  const helpers = { t, el, box, button, field, select, caption };
  const call = async (op = "", body = {}) => {
    if (!alive()) throw new Error(t("stale"));
    const r = await App.request(base + (op ? "/" + op : ""), {
      method: op ? "POST" : "GET",
      body: op ? body : undefined,
      signal
    });
    if (!alive()) throw new Error(t("stale"));
    return r.data;
  };
  const auth = async () =>
    alive() && (await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) && alive();
  const active = targets.filter(v => v.state === "active");
  const shell = box(host, "d-flex flex-column gap-4 min-w-0");
  const top = box(shell, "card card-body border p-4 p-md-6 gap-3 min-w-0");
  const menu = row(top),
    panel = box(shell, "card card-body border p-4 p-md-6 gap-4 min-w-0");
  const show = (k, fn) => {
    epoch++;
    panel.replaceChildren();
    for (const n of menu.children) {
      n.classList.toggle("btn-primary", n.dataset.page === k);
      n.classList.toggle("btn-light-primary", n.dataset.page !== k);
    }
    return fn();
  };
  const info = box(top);
  async function load() {
    data = await call();
    info.replaceChildren();
    const line = row(info);
    title(line, "@" + (bot.username || bot.name));
    el(line, "span", "Bot API " + data.schema.version, "badge badge-light-primary");
    el(line, "span", Object.keys(data.schema.methods).length + " " + t("apiMethods"), "badge badge-light-info");
    el(
      line,
      "span",
      data.updates.length + "/" + data.schema.updates.length + " " + t("apiEvents"),
      "badge badge-light-success"
    );
    if (!data.active) note(info, t("apiInactive"));
    if (data.pending) note(info, t("apiPending"));
  }
  note(info, t("apiLoading"));
  await load();
  top.prepend(info);
  const { schema } = data;
  const eventLabel = k => t("apiEvent_" + k);
  const label = m => t("apiMethod_" + m);
  const areaName = i => t("apiGroup" + i);
  const groupOf = m => schema.groups.findIndex(g => g.includes(m));
  const launch = (m, params, reference) => show("apiExplore", () => explorer(m, params, reference));
  const noFilter = [["", t("apiAll")]];
  async function stage(files, area) {
    const refs = {};
    for (const [i, f] of files.entries()) {
      const status = note(area, f.name);
      let ref;
      const chunk = 1024 * 1024;
      const ext =
        f.name
          .split(".")
          .pop()
          .replace(/[^A-Za-z0-9]/g, "")
          .slice(-12) || "bin";
      for (let offset = 0; offset < f.size; offset += chunk) {
        const blob = f.slice(offset, offset + chunk);
        const body = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onerror = () => reject(r.error);
          r.onload = () => resolve(r.result.split(",")[1]);
          r.readAsDataURL(blob);
        });
        const r = await call("upload", { part: offset / chunk, ref, body, name: "upload_" + i + "." + ext });
        ref = r.ref;
        status.textContent = f.name + " · " + Math.min(100, Math.round(((offset + chunk) * 100) / f.size)) + "%";
      }
      refs["f" + i] = ref;
    }
    return refs;
  }
  function preview(parent, method, read, reference) {
    const controls = row(parent),
      area = box(parent);
    let revision = 0;
    const invalidate = () => {
      revision++;
      area.replaceChildren();
    };
    parent.addEventListener("input", invalidate);
    parent.addEventListener("click", e => {
      if (e.target.closest("button") && !controls.contains(e.target) && !area.contains(e.target)) invalidate();
    });
    parent.addEventListener("change", invalidate);
    button(
      controls,
      t("apiPreview"),
      async () => {
        invalidate();
        const generation = revision;
        const form = read();
        if (!(await auth())) return;
        const files = await stage(form.files || [], area);
        const body = { ...form, method, files };
        if (revision !== generation || !area.isConnected) return;
        const p = await call("preview", body);
        if (revision !== generation || !area.isConnected) return;
        const card = box(area, "d-flex flex-column gap-3 border border-primary rounded p-4 min-w-0");
        title(card, t("apiPreview") + " · " + p.method);
        note(card, t("apiRisk_" + p.risk));
        if (reference) {
          note(card, t("apiBefore"));
          output(card, reference);
          note(card, t("apiAfter"));
        }
        output(card, p.files.length ? { params: p.params, files: p.files } : p.params);
        const bar = row(card);
        button(
          bar,
          t("apiExecute"),
          async () => {
            if (!card.isConnected) return;
            const typed = ["admin", "access", "money"].includes(p.risk);
            const question = "@" + (bot.username || bot.name) + " · " + method + "\n" + t("apiRisk_" + p.risk);
            if (typed) {
              if ((await App.prompt(question + "\n" + t("apiType") + " " + method, "")) !== method) return;
            } else if (!(await App.confirm(question))) return;
            if (!card.isConnected || !(await auth()) || !card.isConnected) return;
            invalidate();
            const result = await call("execute", { ...body, ticket: p.ticket, confirm: true, confirmMethod: method });
            if (result.error) {
              const msg = [
                result.error,
                result.reason || t("apiFailure"),
                result.retryAfter ? t("apiRetry") + " " + result.retryAfter : ""
              ]
                .filter(Boolean)
                .join(" · ");
              App.toast(msg, true);
              output(area, { method, error: result.error, retry_after: result.retryAfter });
              return;
            }
            App.toast(t("apiDone"));
            title(area, t("apiResult") + " · " + method);
            if (result.credential) {
              const secret = field(area, t("apiCredential"), result.credential, "password");
              secret.readOnly = true;
              button(area, t("apiReveal"), () => (secret.type = secret.type === "password" ? "text" : "password"));
              setTimeout(() => secret.remove(), 60000);
            } else output(area, result.result);
            if (method === "getFile" && result.result?.file_id) {
              button(area, t("apiDownload"), async () => {
                if (!(await auth())) return;
                const res = await call("download", { file_id: result.result.file_id });
                const url = URL.createObjectURL(
                  new Blob([Uint8Array.from(atob(res.content), c => c.charCodeAt(0))], {
                    type: "application/octet-stream"
                  })
                );
                const link = el(area, "a");
                link.href = url;
                link.download = "telegram-file.bin";
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 30000);
              });
            }
            if (["setWebhook", "deleteWebhook", "configureInbox"].includes(method)) await load();
            if (method.startsWith("getMy") || method === "getChatMenuButton" || method === "getMe") {
              const next = method === "getMe" ? "setMySettings" : "set" + method.slice(3);
              if (Object.hasOwn(schema.methods, next)) {
                const v = result.result;
                const draft = {
                  ...form.params,
                  ...(Array.isArray(v)
                    ? { commands: v }
                    : method === "getChatMenuButton"
                      ? { menu_button: v }
                      : method === "getMyDefaultAdministratorRights"
                        ? { rights: v }
                        : v)
                };
                const previous = Object.fromEntries(
                  Object.entries(draft).filter(([k]) => Object.hasOwn(schema.methods[next], k))
                );
                button(area, t("apiEdit"), () => launch(next, previous, previous));
                if (method === "getMyCommands") {
                  button(
                    area,
                    t("apiDeleteCommands"),
                    () => launch("deleteMyCommands", form.params, previous),
                    "light-danger"
                  );
                  if (bot.actions?.length) {
                    const commands = [...bot.actions, ...(bot.ask ? ["ask"] : [])].map(command => ({
                      command,
                      description: t("apiCmd_" + command)
                    }));
                    button(area, t("apiSyncCommands"), () =>
                      launch("setMyCommands", { ...form.params, commands }, previous)
                    );
                  }
                }
              }
            }
          },
          p.risk === "read" ? "primary" : "danger"
        );
        button(bar, t("apiCancel"), invalidate, "light");
      },
      "primary"
    );
    return controls;
  }

  const targetsList = () => active.map(v => [v._id, v.alias + " · " + t(v.kind)]);
  function hookForm(host, preset) {
    note(host, t("apiHookHint"));
    const max = field(host, caption("max_connections"), preset?.max_connections ?? data.max, "number");
    max.min = "1";
    max.max = "100";
    const tools = row(host),
      checks = new Map();
    const grid = box(host, "row g-3");
    for (const name of schema.updates) {
      const fixed = data.fixed.includes(name);
      const cell = box(grid, "col-12 col-sm-6 col-xl-4");
      const n = tick(
        cell,
        eventLabel(name) + (fixed ? " *" : ""),
        fixed || (preset?.allowed_updates || data.updates).includes(name)
      );
      n.disabled = fixed;
      el(cell, "small", name, "text-muted text-break");
      checks.set(name, n);
    }
    for (const [key, v] of [
      ["apiAll", true],
      ["apiMinimum", false]
    ]) {
      button(tools, t(key), () => {
        for (const n of checks.values()) if (!n.disabled) n.checked = v;
        max.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    return () => ({
      params: {
        max_connections: Number(max.value),
        allowed_updates: [...checks].filter(([, n]) => n.checked).map(([name]) => name)
      }
    });
  }
  function explorer(initial = "getMe", preset = {}, reference) {
    const filters = box(panel, "row g-3");
    const search = field(box(filters, "col-12 col-md-6"), t("apiSearch"), "", "search");
    const side = box(filters, "col-12 col-md-6 d-flex flex-column gap-1");
    el(side, "span", t("apiGroups"), "fw-semibold fs-7");
    const group = select(side, noFilter.concat(schema.groups.map((g, i) => [i, areaName(i) + " (" + g.length + ")"])));
    const choose = select(panel, []);
    choose.setAttribute("aria-label", t("apiMethods"));
    const root = box(panel);
    function render(params = {}) {
      root.replaceChildren();
      const m = choose.value;
      if (!m) {
        note(root, t("apiEmpty"));
        return;
      }
      const h = row(root);
      title(h, m);
      el(h, "span", areaName(groupOf(m)), "badge badge-light-info text-wrap");
      const doc = el(h, "a", t("apiDocs"), "link-primary fs-7");
      doc.href = "https://core.telegram.org/bots/api#" + m.toLowerCase();
      doc.target = "_blank";
      doc.rel = "noopener noreferrer";
      note(root, label(m));
      if (["deleteWebhook", "getUpdates", "logOut", "close"].includes(m)) note(root, t("apiPause"));
      if (
        data.store &&
        ["answerPreCheckoutQuery", "sendInvoice", "createInvoiceLink", "refundStarPayment"].includes(m)
      ) {
        note(root, t("apiUseStore"));
        return;
      }
      if (data.store && m === "setMySettings") note(root, t("apiStoreGuard"));
      const fields = box(root);
      let dest;
      if (active.length && schema.methods[m].chat_id) {
        note(fields, t("apiDestination"));
        dest = select(fields, [["", t("apiManual")], ...targetsList()]);
      }
      const form = box(fields);
      const read =
        m === "setWebhook" ? hookForm(form, params) : window.telegramApiFields(helpers, schema, form, m, params);
      if (dest) {
        dest.onchange = () => {
          const input = form.querySelector('[name="chat_id"]');
          if (input) input.disabled = !!dest.value;
        };
      }
      const controls = preview(
        root,
        m,
        () => {
          const v = read();
          if (dest?.value) {
            delete v.params.chat_id;
            v.destination = dest.value;
          }
          return v;
        },
        params === preset ? reference : undefined
      );
      if (
        ![
          "setWebhook",
          "deleteWebhook",
          "logOut",
          "close",
          "getUpdates",
          "getManagedBotToken",
          "replaceManagedBotToken"
        ].includes(m)
      ) {
        button(controls, t("apiSave"), async () => {
          const v = read();
          if (dest?.value || v.files.length) throw new Error(t("apiTemplateGuard"));
          const name = await App.prompt(t("apiName"), m);
          if (!name || !(await auth())) return;
          await call("template", { method: m, params: v.params, name });
          App.toast(t("apiDone"));
        });
      }
    }
    function fill(value, params) {
      const q = clean(search.value.trim());
      const list = (group.value === "" ? schema.groups.flat() : schema.groups[Number(group.value)]).filter(m =>
        clean(m + " " + label(m)).includes(q)
      );
      choose.replaceChildren(...list.map(m => new Option(m + " · " + label(m), m)));
      if (list.includes(value)) choose.value = value;
      render(params);
    }
    search.oninput = group.onchange = () => fill(choose.value);
    choose.onchange = () => render();
    fill(initial, preset);
  }
  function shortcuts() {
    note(panel, t("apiQuickHint"));
    const modes = el(panel, "details", "", "border rounded p-4");
    el(modes, "summary", t("apiModes"), "text-primary fw-semibold cursor-pointer");
    note(modes, t("apiModesHint"));
    for (const [key, settings, updates] of [
      ["ops", { can_join_groups: true, callback_query_mode: "default" }, []],
      [
        "shop",
        { callback_query_mode: "default", has_topics_enabled: false },
        ["callback_query", "pre_checkout_query", "shipping_query"]
      ],
      [
        "group",
        { can_join_groups: true, supports_join_request_queries: true },
        ["chat_member", "chat_join_request", "message_reaction", "edited_message"]
      ],
      [
        "support",
        { can_connect_to_business: true, callback_query_mode: "default" },
        [
          "business_connection",
          "business_message",
          "edited_business_message",
          "deleted_business_messages",
          "callback_query"
        ]
      ]
    ]) {
      const line = row(modes);
      title(line, t("apiMode_" + key));
      button(line, "setMySettings", () => launch("setMySettings", settings));
      button(line, "setWebhook", () =>
        launch("setWebhook", { allowed_updates: [...new Set([...data.fixed, ...updates])] })
      );
    }
    const cards = box(panel, "row g-4");
    for (const [i, items] of [
      [
        0,
        [
          "getMe",
          "setMySettings",
          "getMyName",
          "getMyDescription",
          "getMyShortDescription",
          "setMyProfilePhoto",
          "getMyCommands",
          "getChatMenuButton",
          "getMyDefaultAdministratorRights"
        ]
      ],
      [1, ["getWebhookInfo", "setWebhook"]],
      [
        2,
        [
          "sendMessage",
          "sendRichMessage",
          "sendPhoto",
          "sendMediaGroup",
          "sendDocument",
          "sendPoll",
          "editMessageText",
          "getFile"
        ]
      ],
      [
        5,
        [
          "getChat",
          "getChatMember",
          "getChatAdministrators",
          "setChatPermissions",
          "createChatInviteLink",
          "createForumTopic"
        ]
      ],
      [
        8,
        [
          "answerInlineQuery",
          "savePreparedInlineMessage",
          "answerWebAppQuery",
          "setChatMenuButton",
          "answerGuestQuery",
          "sendWidget"
        ]
      ],
      [9, ["getMyStarBalance", "getStarTransactions", "createInvoiceLink"]],
      [10, ["getBusinessConnection", "sendChecklist", "postStory", "getBusinessAccountGifts"]]
    ]) {
      const card = box(box(cards, "col-12 col-xl-6"), "border rounded h-100 p-4 d-flex flex-column gap-2");
      title(card, areaName(i));
      for (const m of items.filter(k => Object.hasOwn(schema.methods, k))) {
        const n = button(card, label(m), () => launch(m), "light text-start");
        el(n, "small", m, "d-block text-primary mt-1");
      }
    }
  }
  async function rules() {
    if (!(await auth())) return;
    const config = await call("rules");
    title(panel, t("apiRules"));
    note(panel, t("apiRuleHint"));
    const enabled = tick(panel, t("apiCapture"), config.enabled);
    const list = box(panel),
      entries = new Map();
    function add(rule = {}) {
      if (entries.size >= 20) throw new Error(t("apiRuleHint"));
      const card = box(list, "d-flex flex-column gap-2 p-4 rounded border");
      const event = select(
        card,
        schema.updates.map(k => [k, eventLabel(k) + (data.updates.includes(k) ? "" : " · " + t("apiOff"))]),
        rule.event || "message"
      );
      const match = field(card, t("apiMatch"), rule.match);
      const action = select(
        card,
        ["mark", "notify", "reply"].map(k => [k, t("apiAction_" + k)]),
        rule.action || "mark"
      );
      const details = box(card);
      note(details, t("apiDestination"));
      const target = select(details, [["", t("apiSelect")], ...targetsList()], rule.target || "");
      const text = field(details, t("apiText"), rule.text, "textarea");
      action.onchange = () => details.classList.toggle("d-none", action.value === "mark");
      action.onchange();
      button(
        row(card),
        t("apiRemove"),
        () => {
          entries.delete(card);
          card.remove();
        },
        "light-danger"
      );
      entries.set(card, () => ({
        event: event.value,
        match: match.value,
        action: action.value,
        ...(action.value === "mark" ? { text: "" } : { target: target.value, text: text.value })
      }));
    }
    config.rules.forEach(add);
    button(row(panel), t("apiAdd"), () => add());
    preview(panel, "configureInbox", () => ({
      params: { enabled: enabled.checked, rules: [...entries.values()].map(fn => fn()) }
    }));
  }
  function actions(target, event) {
    const {
      chat_id,
      message_id,
      message_thread_id,
      business_connection_id,
      file_id,
      from_id,
      query_id,
      guest_query_id
    } = event;
    const bar = row(target);
    const shortcut = (m, p) => {
      if (Object.hasOwn(schema.methods, m)) button(bar, label(m), () => launch(m, p));
    };
    if (chat_id && message_id) {
      shortcut("sendMessage", { chat_id, message_thread_id, business_connection_id, reply_parameters: { message_id } });
      shortcut("setMessageReaction", { chat_id, message_id, reaction: [{ type: "emoji", emoji: "👍" }] });
      shortcut("forwardMessage", { from_chat_id: chat_id, message_id });
    }
    if (chat_id) shortcut("getChat", { chat_id });
    if (chat_id && from_id) shortcut("getChatMember", { chat_id, user_id: from_id });
    if (event.chat_join_request_query_id)
      shortcut("answerChatJoinRequestQuery", { chat_join_request_query_id: event.chat_join_request_query_id });
    if (event.event === "chat_join_request" && from_id && chat_id) {
      for (const m of ["approveChatJoinRequest", "declineChatJoinRequest"]) shortcut(m, { chat_id, user_id: from_id });
    }
    if (file_id) shortcut("getFile", { file_id });
    if (business_connection_id) shortcut("getBusinessConnection", { business_connection_id });
    if (guest_query_id) shortcut("answerGuestQuery", { guest_query_id });
    if (query_id) {
      const m = {
        inline_query: "answerInlineQuery",
        callback_query: "answerCallbackQuery",
        widget_query: "answerWidgetQuery",
        shipping_query: "answerShippingQuery",
        pre_checkout_query: "answerPreCheckoutQuery"
      }[event.event];
      if (m) shortcut(m, { [event.event + "_id"]: query_id });
    }
  }
  async function history(kind, key) {
    if (!(await auth())) return;
    title(panel, t(key));
    note(panel, t(key + "Hint"));
    let filter;
    if (kind === "inbox") {
      if (!data.capture) note(panel, t("apiOff"));
      filter = select(panel, noFilter.concat(schema.updates.map(k => [k, eventLabel(k)])));
    }
    const list = box(panel),
      nav = row(panel);
    let previous = [];
    async function page(after) {
      const version = epoch;
      const result = await call("list", { kind, after, event: filter?.value || undefined });
      if (version !== epoch) return;
      list.replaceChildren();
      nav.replaceChildren();
      if (!result.rows.length) note(list, t("apiEmpty"));
      for (const r of result.rows) {
        const card = box(list, "border rounded p-3 d-flex flex-column gap-2 min-w-0");
        const line = row(card);
        title(line, kind === "inbox" ? eventLabel(r.name) : r.name);
        if (r.status) el(line, "span", r.status, "badge badge-light-info");
        note(line, App.formatDateTime(r.at));
        if (kind === "log") continue;
        const bar = row(card),
          detail = box(card);
        button(bar, kind === "inbox" ? t("apiOpen") : t("apiReuse"), async () => {
          if (!(await auth())) return;
          const v = await call("open", { kind, key: r.ref });
          if (kind !== "inbox") return launch(v.method, v.params);
          detail.replaceChildren();
          output(detail, v);
          actions(detail, v);
        });
        button(
          bar,
          t("apiRemove"),
          async () => {
            if (!(await App.confirm(t("apiRemove") + " · " + r.name)) || !(await auth())) return;
            await call("remove", { kind, key: r.ref });
            card.remove();
          },
          "light-danger"
        );
      }
      if (previous.length) button(nav, t("apiPrev"), () => page(previous.pop()));
      if (result.next)
        button(nav, t("apiNext"), () => {
          previous.push(after);
          return page(result.next);
        });
    }
    if (filter)
      button(row(panel), t("apiFilter"), () => {
        previous = [];
        return page();
      });
    await page();
  }
  for (const [key, fn] of [
    ["apiQuick", shortcuts],
    ["apiExplore", () => explorer()],
    ["apiHook", () => explorer("setWebhook")],
    ["apiInbox", () => history("inbox", "apiInbox")],
    ["apiRules", rules],
    ["apiTemplate", () => history("template", "apiTemplate")],
    ["apiBackup", () => history("backup", "apiBackup")],
    ["apiLog", () => history("log", "apiLog")]
  ]) {
    button(menu, t(key), () => show(key, fn)).dataset.page = key;
  }
  show("apiQuick", shortcuts);
};
