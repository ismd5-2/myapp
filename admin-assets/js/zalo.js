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
  const icon = name => {
    const i = el("i", "", "ki-outline ki-" + name);
    i.setAttribute("aria-hidden", "true");
    return i;
  };
  const root = box("channel-console text-break");
  root.dataset[channel] = "console";
  panel.replaceChildren(root);
  const alive = () => !signal.aborted && active() && root.isConnected;
  const row = () => box("d-flex align-items-center gap-3 flex-wrap");
  const note = (key, tone = "info") => {
    const n = el("div", "", "channel-note channel-note-" + tone);
    n.append(icon("information-2"), el("span", t(key)));
    return n;
  };
  const badge = (label, tone) => el("span", label, "badge text-wrap badge-light-" + tone);
  function empty(key, glyph) {
    const n = box("channel-empty");
    n.append(icon(glyph), el("p", t(key), "m-0"));
    page.append(n);
    return n;
  }
  const stamp = d => (d ? App.formatDateTime(d) : "–");
  const page = box("d-flex flex-column gap-4 min-w-0");
  const notice = box("channel-notice text-break");
  notice.setAttribute("role", "status");
  const tabs = {
    overview: "element-11",
    config: "setting-2",
    recipients: "people",
    alerts: "notification",
    commands: "code",
    history: "time",
    storefront: "shop",
    apiCenter: "code",
    roleTitle: "security-user"
  };
  let data,
    tab = "overview",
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
  const button = (key, fn, tone = "light-primary", glyph) => {
    const b = el("button", t(key), "btn btn-sm text-wrap btn-" + tone);
    b.type = "button";
    b.dataset[channel + "Action"] = key;
    if (glyph) b.prepend(icon(glyph));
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
  function card(title, glyph) {
    const node = el("section", "", "card card-flush channel-card");
    const heading = el("h3", "", "channel-heading fs-5 mb-0");
    if (glyph) heading.append(icon(glyph));
    heading.append(el("span", title));
    node.append(heading);
    page.append(node);
    return node;
  }
  function field(container, key, type = "text", value = "") {
    const label = el(
      "label",
      "",
      type === "checkbox"
        ? "channel-switch form-check form-check-custom form-switch"
        : "min-w-0 d-flex gap-2 flex-column"
    );
    const input = el(
      type === "select" ? "select" : type === "textarea" ? "textarea" : "input",
      "",
      "min-w-0 " +
        (type === "checkbox"
          ? "form-check-input flex-shrink-0 m-0"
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
  const sent = new Set();
  const diagnostics = new Set([
    "400",
    "401",
    "403",
    "404",
    "410",
    "413",
    "415",
    "422",
    "423",
    "424",
    "425",
    "428",
    "429",
    "431",
    "432",
    "433",
    "503",
    "limit",
    "network",
    "unknown",
    "revoked",
    "unavailable"
  ]);
  const deliveryReason = r => (diagnostics.has(r.reason) ? t("api_" + r.reason) : r.reason || t(r.state));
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
      if (channel === "zalo" && action === "send" && res.requestId && can("audit.read")) sent.add(res.requestId);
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
    } catch (error) {
      if (channel === "zalo" && body.media) notice.replaceChildren();
      if (channel === "zalo" && error.status === 413) throw new Error(t("uploadLarge"));
      throw error;
    } finally {
      busy = false;
      root.removeAttribute("aria-busy");
    }
  }
  const operational = bot => can("bots.manage") && bot;
  function aiPanel() {
    const current = data.aiControls;
    const { revision, stopped } = current;
    const panel = card(t("aiTitle"), "shield-tick");
    panel.append(note(stopped ? "aiHalted" : "aiScope", stopped ? "danger" : "info"));
    const keys = ["auto", "links", "media"];
    const checks = box("channel-choices");
    panel.append(checks);
    const inputs = keys.map(k => field(checks, "ai_" + k, "checkbox", current[k]));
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
    panel.append(actions, note(channel === "zalo" ? "incomingSettings" : "aiHelp"));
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
    if (!can("bots.manage")) {
      if (can("aiControls") && data.aiControls) aiPanel();
      page.append(note("readOnly"));
      return;
    }
    if (can("keys")) {
      const create = card(t("add"), "key");
      const fields = box("channel-fields");
      create.append(fields);
      const name = field(fields, "name"),
        token = field(fields, "token", "password");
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
    if (can("aiControls") && data.aiControls) aiPanel();
    if (!bot) return;
    const status = card(bot.name, "route");
    page.prepend(status);
    status.append(note("hookHelp"));
    const buttons = row();
    buttons.append(
      button("activate", () => submit("activate", { bot: bot._id }, "enableAsk"), "primary", "route"),
      button("test", () => submit("test", { bot: bot._id }), "light-primary", "verify")
    );
    if (channel === "zalo") {
      const items = [];
      const option = (key, action, body, danger = true) => {
        items.push({
          key,
          label: t(key),
          danger,
          action: () =>
            submit(action, { bot: bot._id, ...body }, key + "Ask").catch(e => {
              if (alive()) App.toast(e.message || t("unavailable"), true);
            })
        });
      };
      if (can("keys") && !bot.active && data.allowed.poll) {
        option("getUpdates", "getUpdates", { confirm: true }, false);
        items.push({ divider: true });
      }
      option("takeover", "activate", { takeover: true });
      option("pause", "pause");
      if (can("keys")) option("deleteWebhook", "deleteWebhook", { confirm: true });
      const menu = App.actionMenu(items, { label: t("more") });
      const commands = items.filter(item => !item.divider);
      menu.querySelectorAll(".dropdown-item").forEach((item, i) => {
        item.dataset.zaloAction = commands[i].key;
      });
      buttons.append(menu);
    } else {
      buttons.append(button("pause", () => submit("pause", { bot: bot._id }, "pauseAsk"), "light-danger"));
    }
    status.append(buttons);
    settings(bot, false);
  }
  function settings(bot, commandTab) {
    const area = card(t(commandTab ? "commands" : "limits"), commandTab ? "code" : "setting-2");
    const nodes = {};
    const numbers = ["limit", "daily", "groupRate", "cpu", "ram", "disk", "quietStart", "quietEnd"];
    let checks;
    if (commandTab) {
      area.append(note("commandsHelp"));
      const items = box("channel-choices channel-commands");
      area.append(items);
      checks = ["status", "vps", "ci", "tasks", "deploy", "backup", "security", "stats", "errors", "help"].map(s => {
        const n = field(items, "cmd_" + s, "checkbox", bot.actions.includes(s));
        return [s, n];
      });
      nodes.ask = field(area, "ask", "checkbox", bot.ask);
    } else {
      const num = box("channel-fields channel-limits");
      area.append(num);
      const hours = box("channel-fields");
      const labels = box("channel-fields");
      for (const k of numbers) nodes[k] = field(k.startsWith("quiet") ? hours : num, k, "number", bot[k]);
      area.append(hours, note("quietHelp"), labels);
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
    const metrics = box("channel-metrics");
    page.append(metrics);
    for (const [key, glyph, value] of [
      ["linked", "people", targets.filter(x => x.state === "active").length],
      ["groups", "messages", t(bot.groups ? "yes" : "no")],
      ["budget", "send", bot.used + " / " + bot.limit]
    ]) {
      const tile = box("channel-metric");
      const label = el("div", "", "channel-heading");
      label.append(icon(glyph), el("span", t(key)));
      tile.append(label, el("strong", String(value)));
      if (key === "budget") {
        const bar = el("progress");
        bar.max = bot.limit;
        bar.value = bot.used;
        bar.setAttribute("aria-label", t(key));
        tile.append(bar);
      }
      metrics.append(tile);
    }
    const a = card(t("checked"), "verify");
    const checked = row();
    checked.append(el("span", bot.tested ? stamp(bot.tested) : t("notChecked"), "text-gray-700"));
    if (bot.diagnostic) checked.append(el("code", bot.diagnostic));
    if (operational(bot)) {
      const test = button("test", () => submit("test", { bot: bot._id }), "light-primary", "verify");
      test.classList.add("ms-auto");
      checked.append(test);
    }
    a.append(checked);
    if (channel === "zalo" && data.diagnostics) {
      const d = data.diagnostics;
      const detail = [
        bot.accountName,
        bot.accountType,
        bot.hookUpdated && t("hookUpdated") + " · " + stamp(bot.hookUpdated)
      ]
        .filter(Boolean)
        .join(" · ");
      if (detail) a.append(el("div", detail, "fs-7 text-gray-700"));
      if (bot.hookHint) a.append(el("div", bot.hookHint, "alert alert-light-warning"));
      a.append(note(d.mediaEnabled ? "incomingHelp" : "incomingOff"));
      const services = el("details", "", "min-w-0");
      const status = row();
      services.append(el("summary", t("mediaServices"), "fw-semibold cursor-pointer text-primary mb-2"), status);
      for (const [label, on] of [
        ["scanner", d.scannerConfigured],
        ["speech", d.transcriptionConfigured]
      ]) {
        status.append(badge(t(label) + " · " + t(on ? "configured" : "notConfigured"), on ? "success" : "secondary"));
      }
      if (!d.scannerConfigured) services.append(el("div", t("scanHelp"), "mt-2 fs-7 text-gray-700"));
      a.append(services);
      if (d.scannerConfigured && !d.scannerOnline) a.append(note("scannerOffline", "danger"));
      if (bot.week) {
        const stats = box("channel-week");
        stats.append(el("strong", t("week")));
        for (const state of ["accepted", "failed", "unknown", "cancelled"]) {
          const count = bot.week[state] || 0;
          const entry = box("channel-stat");
          entry.append(el("span", t(state)), el("strong", String(count), count ? "channel-" + state : ""));
          stats.append(entry);
        }
        a.append(stats);
      }
    }
    if (!bot.groups) a.append(note("noGroups", "warning"));
    for (const c of data.connections.filter(c => c.bot === bot._id)) {
      const group = card(c.name + " · MCP", "data");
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
      const metrics = card(t("recent"), "chart-simple");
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
      const list = box("channel-activity");
      for (const [key, count] of by) {
        const line = box("channel-stat");
        line.append(el("span", key), badge(String(count), "primary"));
        list.append(line);
      }
      metrics.append(list);
    }
    const mcp = box("channel-toolbar");
    mcp.append(
      el("span", t("mcpHelp")),
      button("mcpLink", () => App.navigate("/admin?tab=core&coreTab=mcp"), "light-primary", "arrow-up-right")
    );
    page.append(mcp);
  }
  const acceptFiles = () =>
    channel === "zalo" && data.diagnostics
      ? ["jpeg", ...data.diagnostics.formats].map(f => "." + f).join(",")
      : ".png,.jpg,.jpeg,.pdf,.xlsx,.aac";
  async function attach(input, file, sticker) {
    if (sticker.value) input.sticker = sticker.value;
    const attachment = file.files[0];
    if (attachment) {
      if (channel === "zalo" && input.sticker) throw new Error(t("stickerAlone"));
      if (channel === "zalo" && input.client) {
        let photo;
        try {
          photo = await window.ZaloPhoto.prepare(attachment);
        } catch (error) {
          throw new Error(
            t(
              ["photoLarge", "photoAnimated", "photoFormat", "fileEmpty", "photoDecode"].includes(error.message)
                ? error.message
                : "fileRead"
            )
          );
        }
        if (photo) {
          input.media = photo.media;
          return;
        }
      }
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
        throw new Error(
          t(
            channel === "telegram"
              ? "invalid"
              : !attachment.size
                ? "fileEmpty"
                : attachment.size > limit
                  ? "fileLarge"
                  : "fileType"
          )
        );
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result.split(",")[1]);
        r.onerror = r.onabort = () => reject(new Error(t(channel === "zalo" ? "fileRead" : "invalid")));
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
      const add = card(t("link"), "people");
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
    if (!targets.length && !page.childElementCount) empty("emptyRecipients", "people");
    let kind;
    for (const target of [...targets].sort((a, b) => a.kind.localeCompare(b.kind))) {
      if (kind !== target.kind) {
        kind = target.kind;
        page.append(el("h3", t(kind === "PRIVATE" ? "privateChat" : "groupChat"), "mt-4 fs-4 mb-0"));
      }
      const a = card(target.alias, kind === "GROUP" ? "people" : "user");
      a.firstElementChild.append(badge(t(target.state), target.state === "active" ? "success" : "warning"));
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
        if (channel === "zalo") {
          window.renderZaloComposer(form, {
            t,
            el,
            box,
            button,
            field,
            options,
            submit,
            attach,
            accept: acceptFiles(),
            target: targetId,
            alive,
            markDirty: () => {
              dirty = true;
            }
          });
        } else {
          const text = field(form, "text", "textarea");
          text.maxLength = 2000;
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
                await attach(input, file, sticker);
                await submit("send", input, "sendAsk");
              },
              "primary"
            )
          );
        }
      }
      if (can("media") && target.kind === "GROUP" && target.state === "active") library(a, target);
      if (can("groups.manage"))
        a.append(button("unlink", () => submit("unlink", { target: targetId }, "unlinkAsk"), "light-danger"));
    }
  }
  function alerts(targets) {
    page.append(note("alertsHelp"));
    const groups = targets.filter(r => r.state === "active" && r.kind === "GROUP");
    if (!groups.length) empty("emptyGroups", "notification");
    for (const target of groups) {
      const a = card(target.alias, "people");
      const list = box("channel-choices");
      a.append(list);
      const inputs = ["ci", "deploy", "backup", "cron", "security", "capacity", "incident", "desk", "addon"].map(k => [
        k,
        field(list, "topic_" + k, "checkbox", target.topics.includes(k))
      ]);
      const fields = box("channel-fields");
      a.append(fields);
      const addon = options(fields, "chooseAddon", [["", "–"], ...data.addons.map(s => [s, s])], target.addon);
      const agent = options(fields, "chooseAgent", [["", "–"], ...data.agents.map(s => [s, s])], target.agent);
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
    const log = card(t("recent"), "time");
    const entries = data.history.filter(h => h.bot === bot._id);
    if (!entries.length) {
      log.append(el("div", t("noData"), "channel-empty"));
      return;
    }
    const filter = field(log, "filter", "search");
    const body = box("d-flex flex-column gap-3");
    log.append(body);
    for (const r of entries) {
      const line = box("border-top pt-3 text-break");
      line.append(
        el("strong", alias(r) + " · " + (r.application || t(r.source)), "me-3"),
        badge(t(r.state), r.state === "accepted" ? "success" : r.state === "failed" ? "danger" : "secondary"),
        el(
          "div",
          stamp(r.createdAt) +
            " · " +
            (r.topic === "photoThenText" ? t("photoThenText") : r.topic) +
            " · " +
            (r.reason || "–"),
          "text-gray-600 fs-7"
        ),
        el("code", r._id, "fs-8 text-break")
      );
      if (channel === "zalo" && r.photoAcceptedAt)
        line.append(
          el(
            "div",
            t(r.state === "accepted" ? "pairAccepted" : "photoAccepted") + " · " + stamp(r.photoAcceptedAt),
            "fs-7 fw-semibold"
          )
        );
      if (channel === "zalo" && diagnostics.has(r.reason)) line.append(note("api_" + r.reason, "warning"));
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
    App.ui.unmount(root);
    const header = box("channel-toolbar");
    const identity = box("channel-profile");
    identity.append(icon(channel === "telegram" ? "send" : "message-text"));
    header.append(identity);
    const bot = data.bots.find(b => b._id === selected) || data.bots[0];
    selected = bot?._id || "";
    const targets = data.targets.filter(t => t.bot === selected);
    if (bot) {
      const select = options(
        identity,
        "bot",
        data.bots.map(b => [b._id, b.name]),
        selected
      );
      select.addEventListener("change", () => {
        selected = select.value;
        enter(tab);
      });
      header.append(badge(t(bot.active ? "active" : "disabled"), bot.active ? "success" : "secondary"));
    } else identity.append(el("strong", t("bot")));
    header.append(
      button(
        "refresh",
        () => {
          dirty = false;
          return refresh();
        },
        "light",
        "arrows-circle"
      )
    );
    const nav = el("nav", "", "nav nav-pills channel-tabs");
    nav.setAttribute("aria-label", t("title"));
    const count = data.pending.filter(h => h.bot === selected).length;
    for (const [k, glyph] of Object.entries(tabs)) {
      if (k === "storefront" && (channel !== "telegram" || bot?.purpose !== "storefront")) continue;
      if (k === "apiCenter" && (channel !== "telegram" || !bot || !can("roles"))) continue;
      if (k === "roleTitle" && (channel !== "telegram" || !can("roles"))) continue;
      const n = el("button", "", "nav-link" + (tab === k ? " active" : ""));
      n.append(icon(glyph), el("span", t(k)));
      n.type = "button";
      n.dataset[channel + "Action"] = k;
      n.onclick = () => {
        if (tab === k) return;
        enter(k);
        root.querySelector(".channel-tabs .active")?.focus({ preventScroll: true });
      };
      if (k === "history" && count) n.append(el("span", String(count), "badge badge-warning"));
      n.setAttribute("aria-pressed", String(k === tab));
      nav.append(n);
    }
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
      const start = empty("empty", channel === "telegram" ? "send" : "messages");
      if (can("bots.manage") && can("keys")) start.append(button("add", () => enter("config"), "primary", "plus"));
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
      if (!alive() || ticket !== version) return;
      if (channel === "zalo" && sent.size) {
        for (const r of next.history) {
          if (!sent.has(r._id) || ["queued", "sending"].includes(r.state)) continue;
          sent.delete(r._id);
          if (r.state !== "accepted")
            App.toast((r.photoAcceptedAt ? t("photoAccepted") + " · " : "") + deliveryReason(r), true);
        }
      }
      if (dirty) return;
      data = next;
      draw();
    } catch (e) {
      if (!alive() || ticket !== version) return;
      if (!data)
        root.replaceChildren(note("unavailable", "danger"), button("refresh", refresh, "light", "arrows-circle"));
      App.toast(e.message || t("unavailable"), true);
    }
  }
  page.addEventListener("input", () => {
    dirty = true;
  });
  const socket = App.socket;
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (
        alive() &&
        !busy &&
        (!dirty || sent.size) &&
        tab !== "storefront" &&
        tab !== "roleTitle" &&
        tab !== "apiCenter"
      )
        refresh();
    }, 300);
  }
  function permissions() {
    sent.clear();
    dirty = false;
    data = null;
    App.ui.unmount(root);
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
