"use strict";
window.renderZalo = (panel, active, channel = "zalo") => {
  const t = key => (channel === "telegram" ? App.t(["telegram", key].join(".")) : App.t(["zalo", key].join(".")));
  const controller = new AbortController(),
    { signal } = controller;
  const el = (tag, txt = "", cls = "") => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = txt;
    return n;
  };
  const box = cls => el("div", "", cls);
  const root = box("d-flex flex-column gap-5 min-w-0 text-break");
  root.dataset[channel] = "console";
  panel.replaceChildren(root);
  const alive = () => !signal.aborted && active() && root.isConnected;
  const row = () => box("d-flex align-items-center gap-3 flex-wrap");
  const note = (key, tone = "info") => el("div", t(key), "alert alert-light-" + tone + " m-0 text-break");
  const stamp = d => (d ? App.formatDateTime(d) : "–");
  const page = box("d-flex flex-column gap-4 min-w-0");
  const notice = box("text-break");
  notice.setAttribute("role", "status");
  const tabs = ["overview", "config", "recipients", "alerts", "commands", "history"];
  let data,
    tab = tabs[0],
    selected = "",
    busy = false,
    dirty = false,
    timer,
    version = 0,
    pinTimer;
  const request = async (action = "", body) =>
    (
      await App.request("/api/admin/core/" + channel + (action ? "/" + action : ""), {
        method: action ? "POST" : "GET",
        body,
        signal
      })
    ).data;
  const button = (key, fn, tone = "light-primary") => {
    const b = el("button", t(key), "btn btn-sm text-wrap btn-" + tone);
    b.type = "button";
    b.dataset[channel + "Action"] = key;
    b.addEventListener("click", async () => {
      if (!alive() || busy) return;
      try {
        await fn();
      } catch (e) {
        if (alive()) App.toast(e.message || t("unavailable"), true);
      }
    });
    return b;
  };
  function card(title) {
    const node = box("d-flex flex-column gap-4 rounded border border-gray-300 p-4 p-md-6 min-w-0");
    node.append(el("h3", title, "fs-5 text-gray-900 mb-0 text-break"));
    page.append(node);
    return node;
  }
  function field(container, key, type = "text", value = "") {
    const label = el(
      "label",
      "",
      "min-w-0 flex-grow-1 d-flex gap-2 " + (type === "checkbox" ? "align-items-center" : "flex-column")
    );
    const input = el(
      type === "select" ? "select" : type === "textarea" ? "textarea" : "input",
      "",
      "min-w-0 " +
        (type === "checkbox"
          ? "form-check-input flex-shrink-0"
          : type === "select"
            ? "form-select form-select-sm"
            : "form-control form-control-sm w-100")
    );
    if (input.tagName === "INPUT") input.type = type;
    input.autocomplete = type === "password" ? "new-password" : "off";
    if (type === "checkbox") input.checked = !!value;
    else input.value = value ?? "";
    const caption = el("span", t(key), "fw-semibold text-gray-700 fs-7");
    if (type === "checkbox") label.append(input, caption);
    else label.append(caption, input);
    container.append(label);
    return input;
  }
  function options(parent, key, values, current) {
    const n = field(parent, key, "select");
    for (const [v, label] of values) {
      const opt = el("option", label);
      opt.value = v;
      opt.selected = v === current;
      n.append(opt);
    }
    return n;
  }
  const can = s => data.allowed[s];
  const enter = k => {
    dirty = false;
    tab = k;
    notice.replaceChildren();
    draw();
  };
  const raw = (n, value) => {
    const body = el("div", value, "text-break bg-light rounded p-3 text-gray-900");
    body.style.whiteSpace = "pre-wrap";
    body.dir = "auto";
    n.append(body);
  };
  async function submit(action, body, warning) {
    if (!alive() || busy) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      if (warning && !(await App.confirm(t(warning)))) return;
      if (!alive() || !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !alive()) return;
      if (channel === "zalo" && body.media?.base64.length > 700000) {
        const { base64, ...meta } = body.media;
        const upload = crypto.randomUUID().replaceAll("-", "").slice(0, 24),
          size = 2 * 1024 * 1024,
          count = Math.ceil(base64.length / size);
        for (let position = 0; position < count; position++) {
          if (!alive()) return;
          notice.textContent = t("uploading") + " " + (position + 1) + " / " + count;
          await request("stagePart", {
            upload,
            position,
            base64: base64.slice(position * size, (position + 1) * size)
          });
        }
        delete body.media;
        body.staged = { upload, count, ...meta };
        notice.replaceChildren();
      }
      const res = await request(action, body);
      if (!alive()) return;
      dirty = false;
      notice.replaceChildren();
      clearTimeout(pinTimer);
      if (res.sample)
        notice.append(el("strong", t("sample") + " · " + (res.sample === "empty" ? t("noData") : res.sample)));
      else if (res.command) {
        if (res.username) notice.append(note("verifyHelp"), el("strong", "@" + res.username));
        else notice.append(note("pinHelp"));
        raw(notice, res.command);
        notice.append(
          button("copy", () => App.copyText(res.command, { isActive: alive })),
          el("small", " · " + stamp(res.expires))
        );
        pinTimer = setTimeout(() => notice.replaceChildren(), Math.max(0, Date.parse(res.expires) - Date.now()));
      } else if (res.verified === false) notice.append(note("webhookFailed", "danger"), el("code", res.diagnostic));
      else App.toast(t(res.state || "saved"));
      if (action === "save") selected = "";
      await refresh();
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }
  const operational = bot => can("bots.manage") && bot;
  function aiPanel() {
    const current = data.aiControls;
    const { revision, stopped } = current;
    const panel = card(t("aiTitle"));
    panel.append(note(stopped ? "aiHalted" : "aiScope", stopped ? "danger" : "info"));
    const keys = ["auto", "links", "media"];
    const inputs = keys.map(k => field(panel, "ai_" + k, "checkbox", current[k]));
    const actions = row();
    const save = button(
      "aiSettings",
      () => {
        const next = Object.fromEntries(keys.map((k, i) => [k, inputs[i].checked]));
        if (keys.every(k => next[k] === current[k])) return App.toast(t("noChanges"));
        return submit("aiSettings", { revision, ...next }, "aiSaveAsk");
      },
      "primary"
    );
    const action = stopped ? "aiResume" : "aiStop";
    actions.append(
      save,
      button(action, () => submit(action, { revision }, action + "Ask"), stopped ? "light-primary" : "danger")
    );
    panel.append(actions, note("aiHelp"));
    if (current.history?.length) {
      const log = el("details");
      log.append(el("summary", t("aiLog"), "fw-semibold cursor-pointer"));
      for (const entry of current.history) {
        const line = el("div", stamp(entry.at) + " · " + entry.actor, "border-top mt-3 pt-3 fs-7");
        for (const key of [...keys, "stopped"]) {
          const flag = state => t(state[key] ? "yes" : "no");
          if (entry.before[key] !== entry.after[key])
            line.append(el("div", t("ai_" + key) + " · " + flag(entry.before) + " → " + flag(entry.after)));
        }
        log.append(line);
      }
      panel.append(log);
    }
  }
  function configuration(bot) {
    if (can("aiControls") && data.aiControls) aiPanel();
    if (!can("bots.manage")) {
      page.append(note("readOnly"));
      return;
    }
    if (can("keys")) {
      const create = card(t("add"));
      const name = field(create, "name"),
        token = field(create, "token", "password");
      if (channel === "telegram" && can("roles"))
        import("/api/admin/assets/js/telegram-roles.js")
          .then(() => window.watchTelegramRole(token, "core"))
          .catch(() => {});
      create.append(note("secretHelp"));
      const storeMode = channel === "telegram" && field(create, "shopMode", "checkbox", false);
      const actions = row();
      actions.append(
        button(
          "add",
          () =>
            submit("save", {
              name: name.value,
              token: token.value,
              ...(storeMode && { storefront: storeMode.checked })
            }),
          "primary"
        )
      );
      if (bot)
        actions.append(
          button(
            "replace",
            () => submit("save", { name: name.value || bot.name, token: token.value, replace: bot._id }, "replaceAsk"),
            "light-danger"
          )
        );
      create.append(actions);
    }
    if (!bot) return;
    const status = card(bot.name);
    status.append(note("hookHelp"));
    const buttons = row();
    buttons.append(
      button("activate", () => submit("activate", { bot: bot._id }, "enableAsk"), "primary"),
      button("test", () => submit("test", { bot: bot._id }))
    );
    status.append(buttons);
    const move = row();
    move.append(
      ...(channel === "zalo"
        ? [
            button(
              "takeover",
              () => submit("activate", { bot: bot._id, takeover: true }, "takeoverAsk"),
              "light-danger"
            )
          ]
        : []),
      button("pause", () => submit("pause", { bot: bot._id }, "pauseAsk"), "light-danger")
    );
    if (channel === "zalo" && can("keys")) {
      const detach = key =>
        button(
          key,
          () => submit(key, { bot: bot._id, confirm: true }, key + "Ask"),
          key === "deleteWebhook" ? "light-danger" : "light-primary"
        );
      move.append(detach("deleteWebhook"));
      if (!bot.active && data.allowed.poll) move.append(detach("getUpdates"));
    }
    status.append(move);
    settings(bot, false);
  }
  function settings(bot, commandTab) {
    const area = card(t(commandTab ? "commands" : "limits"));
    const nodes = {};
    const numbers = ["limit", "daily", "groupRate", "quietStart", "quietEnd", "cpu", "ram", "disk"];
    let checks;
    if (commandTab) {
      area.append(note("commandsHelp"));
      const items = row();
      area.append(items);
      checks = ["status", "vps", "ci", "tasks", "deploy", "backup", "security", "stats", "errors", "help"].map(s => {
        const n = field(items, "cmd_" + s, "checkbox", bot.actions.includes(s));
        return [s, n];
      });
      nodes.ask = field(area, "ask", "checkbox", bot.ask);
    } else {
      const num = box("row row-cols-1 row-cols-sm-2 row-cols-lg-3 gy-4");
      area.append(num);
      for (const k of numbers) {
        const col = box("col");
        num.append(col);
        nodes[k] = field(col, k, "number", bot[k]);
      }
      const labels = row();
      area.append(labels);
      nodes.language = options(
        labels,
        "language",
        [
          ["vi", t("langVi")],
          ["en", t("langEn")]
        ],
        bot.language
      );
      nodes.fallback = options(
        labels,
        "fallback",
        (channel === "telegram" ? ["none", "email", "push"] : ["none", "email", "push", "telegram"]).map(k => [
          k,
          t(k)
        ]),
        bot.fallback
      );
      area.append(note("quietHelp"));
      nodes.privateLink = field(area, "privateLink", "checkbox", bot.privateLink);
      nodes.mcp = field(area, "mcp", "checkbox", bot.mcp);
      nodes.mcp.disabled = !bot.active;
      area.append(note("mcpHelp", "warning"));
    }
    area.append(
      button(
        "apply",
        () => {
          const form = {
            bot: bot._id,
            actions: checks ? checks.filter(([, n]) => n.checked).map(([k]) => k) : bot.actions
          };
          for (const k of [...numbers, "language", "fallback", "ask", "privateLink", "mcp"]) {
            const n = nodes[k];
            form[k] = !n
              ? (bot[k] ?? false)
              : n.type === "checkbox"
                ? n.checked
                : n.type === "number"
                  ? n.valueAsNumber
                  : n.value;
          }
          return submit("configure", form, "configAsk");
        },
        "primary"
      )
    );
  }
  let countdown;
  function remaining(parent, until) {
    const timer = el("strong", "", "badge badge-light-warning");
    timer.dataset.expires = String(Date.parse(until));
    parent.append(timer);
  }
  function updateTimers() {
    for (const el of root.querySelectorAll("[data-expires]")) {
      const seconds = Math.max(0, Math.ceil((Number(el.dataset.expires) - Date.now()) / 1000));
      el.textContent = seconds ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : t("expired");
      if (!seconds) for (const b of el.parentElement.querySelectorAll("button")) b.disabled = true;
    }
  }
  function overview(bot, targets) {
    const pending = data.pending.filter(item => item.bot === bot._id);
    if (pending.length) {
      const review = card(t("pending_approval") + " · " + pending.length);
      const next = row();
      next.append(el("span", pending[0].application + " · " + t("until") + " " + stamp(pending[0].until)));
      remaining(next, pending[0].until);
      review.append(
        next,
        button("history", () => enter("history"), "primary")
      );
    }
    const a = card(bot.name);
    const info = row();
    a.append(info);
    for (const [key, value] of [
      ["state", t(bot.active ? "active" : "disabled")],
      ["groups", t(bot.groups ? "yes" : "no")],
      ["linked", targets.filter(x => x.state === "active").length],
      ["budget", bot.used + " / " + bot.limit]
    ]) {
      const n = box("flex-grow-1 rounded bg-light p-4");
      n.append(el("div", t(key), "fs-7 text-gray-600"), el("strong", String(value), "fs-4 text-gray-900"));
      info.append(n);
    }
    const bar = el("progress", "", "w-100");
    bar.max = bot.limit;
    bar.value = bot.used;
    bar.setAttribute("aria-label", t("budget"));
    a.append(bar);
    a.append(
      el("div", t("checked") + " · " + stamp(bot.tested) + " · " + (bot.diagnostic || "–"), "text-gray-600 fs-7")
    );
    if (channel === "zalo" && data.diagnostics) {
      const d = data.diagnostics;
      a.append(
        el(
          "div",
          [bot.accountName, bot.accountType, bot.hookUpdated && t("hookUpdated") + " · " + stamp(bot.hookUpdated)]
            .filter(Boolean)
            .join(" · "),
          "fs-7 text-gray-700"
        )
      );
      if (bot.hookHint) a.append(el("div", bot.hookHint, "alert alert-light-warning"));
      const status = row();
      a.append(status);
      for (const [label, on] of [
        ["scanner", d.scannerConfigured],
        ["speech", d.transcriptionConfigured]
      ]) {
        status.append(
          el(
            "span",
            t(label) + " · " + t(on ? "configured" : "notConfigured"),
            "badge text-wrap badge-light-" + (on ? "success" : "warning")
          )
        );
      }
      if (d.scannerConfigured && !d.scannerOnline) a.append(note("scannerOffline", "danger"));
      if (!d.scannerConfigured) a.append(note("scanHelp", "warning"));
      if (bot.week) {
        const stats = row();
        stats.append(el("strong", t("week")));
        for (const state of ["accepted", "failed", "unknown", "cancelled"])
          stats.append(el("span", t(state) + " · " + (bot.week[state] || 0), "badge badge-light-primary text-wrap"));
        a.append(stats);
      }
    }
    if (!bot.groups) a.append(note("noGroups", "warning"));
    for (const c of data.connections.filter(c => c.bot === bot._id)) {
      const group = card(c.name + " · MCP");
      const metrics = box("row g-3 mx-0");
      for (const [key, value] of [
        ["OAuth", c.until ? stamp(c.until) : t("disabled")],
        [t("events"), t(!c.enabled ? "disabled" : c.lastEvent || "noData")],
        [t("lastRead"), stamp(c.lastRead)],
        [t("lastAck"), stamp(c.lastAck)],
        [t("unacked"), c.unread]
      ]) {
        const col = box("col-12 col-sm-6 col-xl-4 min-w-0");
        const tile = box("bg-light rounded p-3 h-100");
        tile.append(el("div", key, "fs-7 text-gray-600"), el("strong", value, "text-gray-900"));
        col.append(tile);
        metrics.append(col);
      }
      group.append(metrics);
    }
    const entries = data.history.filter(h => h.bot === bot._id);
    if (entries.length) {
      const metrics = card(t("recent"));
      const finished = entries.filter(r => r.startedAt && r.finishedAt);
      const wait = finished.reduce((n, r) => n + Math.max(0, Date.parse(r.startedAt) - Date.parse(r.createdAt)), 0);
      metrics.append(
        el(
          "strong",
          entries.length +
            " · " +
            t("failed") +
            " " +
            Math.round((100 * entries.filter(x => x.state === "failed").length) / entries.length) +
            "% · " +
            t("wait") +
            " " +
            (wait / Math.max(1, finished.length) / 1000).toFixed(1) +
            " s"
        )
      );
      const by = new Map();
      for (const h of entries) {
        const name = (targets.find(x => x._id === h.target)?.alias || "–") + " · " + (h.application || t(h.source));
        by.set(name, (by.get(name) || 0) + 1);
      }
      for (const [key, count] of by) metrics.append(el("div", key + " · " + count, "text-break fs-7"));
    }
    const mcp = card(t("mcpLink"));
    mcp.append(
      note("mcpHelp"),
      button("mcpLink", () => App.navigate("/admin?tab=core&coreTab=mcp"))
    );
  }
  const acceptFiles = () =>
    channel === "zalo" && data.diagnostics
      ? ["jpeg", ...data.diagnostics.formats].map(f => "." + f).join(",")
      : ".png,.jpg,.jpeg,.pdf,.xlsx,.aac";
  async function attach(input, file, sticker) {
    if (sticker.value) input.sticker = sticker.value;
    const attachment = file.files[0];
    if (attachment) {
      const format = attachment.name
        .split(".")
        .pop()
        .toLowerCase()
        .replace(/^jpeg$/, "jpg");
      const pictures = ["png", "jpg", "webp"];
      const limit =
        channel === "telegram" ? 524288 : (pictures.includes(format) ? 10 : format === "aac" ? 16 : 50) * 1024 * 1024;
      if (
        !attachment.size ||
        attachment.size > limit ||
        !acceptFiles()
          .split(",")
          .includes("." + format) ||
        input.sticker
      )
        throw new Error(t("invalid"));
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result.split(",")[1]);
        r.onerror = () => reject(new Error(t("invalid")));
        r.readAsDataURL(attachment);
      });
      input.media = { format, base64 };
      if (channel === "zalo" && !pictures.includes(format) && format !== "aac")
        input.media.fileName =
          (attachment.name
            .slice(0, -format.length - 1)
            .normalize("NFC")
            .replace(/[^\p{L}\p{N} _()-]/gu, "_")
            .slice(0, 100) || "file") +
          "." +
          format;
    }
  }
  function library(parent, target) {
    const list = data.applications.filter(c => c.groups.includes(target._id));
    if (!list.length) return;
    const fold = el("details", "", "border-top pt-4");
    fold.append(el("summary", t("library"), "fw-bold text-primary cursor-pointer"));
    const area = box("d-flex flex-column gap-3 pt-3 min-w-0");
    fold.append(area);
    parent.append(fold);
    area.append(note("libraryHelp"));
    const client = options(
      area,
      "chooseApp",
      list.map(c => [c._id, c.name]),
      list[0]._id
    );
    const alias = field(area, "assetAlias");
    const file = field(area, "media", "file");
    file.accept = acceptFiles();
    const sticker = field(area, "sticker");
    const days = options(
      area,
      "retention",
      [
        ["1", t("historyDays1")],
        ["7", t("historyDays7")]
      ],
      "1"
    );
    const automatic = field(area, "allowAsset", "checkbox");
    area.append(
      button("addAsset", async () => {
        const input = {
          client: client.value,
          groupRef: target._id,
          bot: target.bot,
          days: Number(days.value),
          automatic: automatic.checked,
          alias: alias.value.trim()
        };
        await attach(input, file, sticker);
        await submit("addAsset", input, "addAssetAsk");
      })
    );
    for (const item of data.assets.filter(a => a.groupRef === target._id)) {
      const who = list.find(c => c._id === item.client);
      const line = box("border-top pt-3 d-flex flex-column gap-2");
      line.append(
        el("strong", [who?.name, item.alias, item.format, stamp(item.expires)].join(" · ")),
        el("code", item._id),
        button("copy", () => App.copyText(item._id, { isActive: alive })),
        button(
          "removeAsset",
          () => submit("removeAsset", { assetRef: item._id, bot: target.bot }, "removeAssetAsk"),
          "light-danger"
        )
      );
      area.append(line);
    }
  }
  function recipients(bot, targets) {
    if (can("groups.manage") && bot.active) {
      const add = card(t("link"));
      add.append(note("linkHelp"));
      const alias = field(add, "alias");
      const actions = row();
      add.append(actions);
      for (const kind of ["PRIVATE", "GROUP"]) {
        const b = button(kind, () => submit("pin", { alias: alias.value, bot: bot._id, kind }));
        if (kind === "GROUP")
          b.disabled = !bot.groups || !targets.some(t => t.kind === "PRIVATE" && t.state === "active");
        actions.append(b);
      }
    }
    let kind;
    for (const target of [...targets].sort((a, b) => a.kind.localeCompare(b.kind))) {
      if (kind !== target.kind) {
        kind = target.kind;
        page.append(el("h3", t(kind === "PRIVATE" ? "privateChat" : "groupChat"), "mt-4 fs-4 mb-0"));
      }
      const a = card(target.alias + " · " + t(target.kind) + " · " + t(target.state));
      const targetId = target._id;
      if (can("groups.manage") && target.state === "paired") {
        a.append(button("proof", () => submit("proof", { target: targetId }, "proofAsk")));
        const code = field(a, "code");
        code.inputMode = "numeric";
        code.maxLength = 6;
        a.append(button("confirm", () => submit("confirm", { target: targetId, code: code.value }), "primary"));
      }
      if (can("groups.send") && target.state === "active" && bot.active) {
        const fold = el("details", "", "min-w-0");
        const form = box("d-flex flex-column gap-3 pt-4 min-w-0");
        fold.append(el("summary", t("send"), "text-primary fw-bold cursor-pointer"), form);
        a.append(fold);
        const text = field(form, "text", "textarea");
        text.maxLength = 2000;
        const mode =
          channel === "zalo" &&
          options(
            form,
            "formatting",
            [
              ["", t("plainText")],
              ["markdown", "Markdown"],
              ["html", "HTML"],
              ["b", t("bold")],
              ["i", t("italic")],
              ["u", t("underline")]
            ],
            ""
          );
        const file = field(form, "media", "file");
        file.accept = acceptFiles();
        const sticker = field(form, "sticker");
        const eventId = crypto.randomUUID().replaceAll("-", "").slice(0, 24);
        form.append(
          button(
            "send",
            async () => {
              const input = { target: targetId, eventId };
              if (text.value) input.text = text.value;
              if (mode?.value) {
                if (!text.value || file.files[0] || sticker.value) throw new Error(t("invalid"));
                if (mode.value.length === 1)
                  input.text_styles = [{ start: 0, len: text.value.length, st: [mode.value] }];
                else input.parse_mode = mode.value;
              }
              await attach(input, file, sticker);
              await submit("send", input, "sendAsk");
            },
            "primary"
          )
        );
      }
      if (can("media") && target.kind === "GROUP" && target.state === "active") library(a, target);
      if (can("groups.manage"))
        a.append(button("unlink", () => submit("unlink", { target: targetId }, "unlinkAsk"), "light-danger"));
    }
  }
  function alerts(targets) {
    page.append(note("alertsHelp"));
    for (const target of targets.filter(r => r.state === "active" && r.kind === "GROUP")) {
      const a = card(target.alias);
      const list = row();
      a.append(list);
      const inputs = ["ci", "deploy", "backup", "cron", "security", "capacity", "incident", "desk", "addon"].map(k => [
        k,
        field(list, "topic_" + k, "checkbox", target.topics.includes(k))
      ]);
      const addon = options(a, "chooseAddon", [["", "–"], ...data.addons.map(s => [s, s])], target.addon);
      const agent = options(a, "chooseAgent", [["", "–"], ...data.agents.map(s => [s, s])], target.agent);
      if (can("groups.manage"))
        a.append(
          button(
            "apply",
            () =>
              submit(
                "subscribe",
                {
                  target: target._id,
                  topics: inputs.filter(([, n]) => n.checked).map(([k]) => k),
                  addon: addon.value,
                  agent: agent.value || undefined
                },
                "configAsk"
              ),
            "primary"
          )
        );
    }
  }
  function history(bot, targets) {
    const alias = h =>
      h.privateReply
        ? t("privateChat") + " · " + h.target.slice(0, 6)
        : targets.find(x => x._id === h.target)?.alias || "–";
    page.append(note("statusHelp", "warning"));
    for (const p of data.pending.filter(x => x.bot === bot._id)) {
      const a = card(p.application + " → " + alias(p));
      a.append(el("small", t("until") + " " + stamp(p.until)));
      remaining(a, p.until);
      if (p.decisionReason) a.append(note("reason_" + p.decisionReason, "warning"));
      if (p.replyToMessageRef) {
        a.append(el("small", t("inReplyTo") + " · " + p.replyToMessageRef.slice(0, 8)));
        if (p.excerpt) raw(a, p.excerpt);
      }
      if (p.assetAlias) a.append(el("strong", t("assetAlias") + " · " + p.assetAlias));
      if (p.formatting) raw(a, JSON.stringify(p.formatting));
      if (p.assetFormat)
        a.append(
          el("span", [p.assetFormat, p.fileSize && Math.ceil(p.fileSize / 1024) + " KiB"].filter(Boolean).join(" · "))
        );
      if (p.thumbnail) {
        const img = el("img", "", "rounded mw-100 align-self-start");
        img.alt = p.assetAlias;
        img.src = "data:image/jpeg;base64," + p.thumbnail;
        a.append(img);
      }
      if (p.text) raw(a, p.text);
      const actions = row();
      a.append(actions);
      for (const k of ["approve", "reject"])
        actions.append(
          button(
            k,
            () => submit(k, { requestId: p._id, digest: p.hash }, k + "Ask"),
            k === "approve" ? "primary" : "light-danger"
          )
        );
    }
    const log = card(t("recent"));
    const filter = field(log, "filter", "search");
    const body = box("d-flex flex-column gap-3");
    log.append(body);
    for (const r of data.history.filter(h => h.bot === bot._id)) {
      const line = box("border-top pt-3 text-break");
      line.append(
        el("strong", alias(r) + " · " + (r.application || t(r.source)) + " · " + t(r.state)),
        el("div", stamp(r.createdAt) + " · " + r.topic + " · " + (r.reason || "–"), "text-gray-600 fs-7"),
        el("code", r._id, "fs-8 text-break")
      );
      if (channel === "zalo" && ["424", "429", "413", "415", "unknown"].includes(r.reason))
        line.append(note("api_" + r.reason, "warning"));
      if (r.decisionReason)
        line.append(el("div", t(r.mode) + " · " + t("reason_" + r.decisionReason), "fs-7 text-gray-700"));
      if (r.assetAlias) line.append(el("div", r.assetAlias));
      if (r.state === "accepted" && r.historyDays && Date.parse(r.finishedAt) + 86400000 * r.historyDays > Date.now())
        line.append(
          button("viewArchive", async () => {
            if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !alive()) return;
            const result = await request("archive", { requestId: r._id });
            if (alive()) await App.alert(result.text);
          })
        );
      body.append(line);
    }
    filter.addEventListener("input", () => {
      for (const n of body.children) n.hidden = !n.textContent.toLowerCase().includes(filter.value.toLowerCase());
    });
  }
  function draw() {
    clearInterval(countdown);
    const header = row();
    header.append(
      el("h2", t("title"), "fs-3 me-auto mb-0"),
      button("refresh", () => {
        dirty = false;
        return refresh();
      })
    );
    const bot = data.bots.find(b => b._id === selected) || data.bots[0];
    selected = bot?._id || "";
    const targets = data.targets.filter(t => t.bot === selected);
    if (bot) {
      const select = options(
        header,
        "bot",
        data.bots.map(b => [b._id, b.name]),
        selected
      );
      select.addEventListener("change", () => {
        selected = select.value;
        enter(tab);
      });
    }
    const nav = box("nav nav-tabs nav-line-tabs nav-line-tabs-2x gap-3 flex-wrap align-items-center");
    nav.setAttribute("aria-label", t("title"));
    const more = el("details", "", "d-md-none");
    more.append(el("summary", t("more"), "text-primary fw-semibold cursor-pointer"));
    const moreLinks = row();
    more.append(moreLinks);
    function link(k) {
      const n = el("button", t(k), "nav-link mx-0 text-wrap " + (tab === k ? "active" : ""));
      n.type = "button";
      n.dataset[channel + "Action"] = k;
      n.onclick = () => enter(k);
      const count = data.pending.filter(h => h.bot === selected).length;
      if (k === "history" && count) n.append(el("span", String(count), "ms-1 badge badge-warning"));
      n.setAttribute("aria-pressed", String(k === tab));
      return n;
    }
    for (const k of ["overview", "history", ...tabs.slice(1, -1)]) {
      const n = link(k);
      if (k !== "overview" && k !== "history") {
        n.classList.add("d-none", "d-md-block");
        moreLinks.append(link(k));
      }
      nav.append(n);
    }
    if (channel === "telegram" && bot?.purpose === "storefront") nav.append(link("storefront"));
    if (channel === "telegram" && can("roles")) {
      if (bot) nav.append(link("apiCenter"));
      nav.append(link("roleTitle"));
    }
    nav.append(more);
    root.replaceChildren(header, nav, notice, page);
    page.replaceChildren();
    if (tab === "roleTitle" && channel === "telegram" && can("roles")) {
      const slot = box("d-flex flex-column gap-4 min-w-0");
      page.append(slot);
      import("/api/admin/assets/js/telegram-roles.js")
        .then(() => {
          if (alive() && slot.isConnected) return window.renderTelegramRoles(slot, signal, refresh);
        })
        .catch(() => {
          if (slot.isConnected) slot.append(note("unavailable", "danger"));
        });
      return;
    }
    if (!bot && tab !== "config") {
      page.append(note("empty"));
      if (can("bots.manage")) page.append(button("add", () => enter("config"), "primary"));
      return;
    }
    if (tab === "apiCenter" && channel === "telegram" && can("roles")) {
      const slot = box("min-w-0");
      page.append(slot);
      Promise.all([import("/api/admin/assets/js/telegram-fields.js"), import("/api/admin/assets/js/telegram-api.js")])
        .then(() => {
          if (alive() && slot.isConnected) return window.renderTelegramApi(slot, bot, targets, signal);
        })
        .catch(error => {
          if (alive() && slot.isConnected) App.toast(error.message || t("unavailable"), true);
        });
      return;
    }
    if (tab === "storefront" && bot?.purpose !== "storefront") return enter("overview");
    if (tab === "storefront") {
      const slot = box("min-w-0");
      page.append(slot);
      import("/api/admin/assets/js/telegram-store.js")
        .then(() => {
          if (alive() && slot.isConnected)
            window.renderTelegramStore(slot, bot._id, signal, () => {
              dirty = true;
            });
        })
        .catch(() => {
          if (slot.isConnected) slot.append(note("unavailable", "danger"));
        });
    }
    if (tab === "config") configuration(bot);
    if (tab === "overview") overview(bot, targets);
    if (tab === "recipients") recipients(bot, targets);
    if (tab === "alerts") alerts(targets);
    if (tab === "commands") {
      if (operational(bot)) settings(bot, true);
      else page.append(note("readOnly"));
    }
    if (tab === "history") history(bot, targets);
    if (root.querySelector("[data-expires]")) {
      updateTimers();
      countdown = setInterval(updateTimers, 1000);
    }
  }
  async function refresh() {
    const ticket = ++version;
    try {
      const next = await request();
      if (!alive() || ticket !== version || dirty) return;
      data = next;
      draw();
    } catch (e) {
      if (alive()) App.toast(e.message || t("unavailable"), true);
    }
  }
  page.addEventListener("input", () => {
    dirty = true;
  });
  const socket = App.socket;
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (alive() && !busy && !dirty && tab !== "storefront" && tab !== "roleTitle" && tab !== "apiCenter") refresh();
    }, 300);
  }
  function permissions() {
    dirty = false;
    data = null;
    root.replaceChildren();
    notice.replaceChildren();
    page.replaceChildren();
    refresh();
  }
  socket?.on(channel + ":changed", changed);
  socket?.on("connect", changed);
  socket?.on("mcp:changed", changed);
  socket?.on("permissions:changed", permissions);
  root.append(note("loading"));
  refresh();
  return () => {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(pinTimer);
    socket?.off(channel + ":changed", changed);
    clearInterval(countdown);
    socket?.off("connect", changed);
    socket?.off("mcp:changed", changed);
    socket?.off("permissions:changed", permissions);
    App.ui.unmount(root);
    root.remove();
  };
};
