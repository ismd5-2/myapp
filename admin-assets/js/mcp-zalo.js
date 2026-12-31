"use strict";
// The client editor owns its draft until explicit save or dismissal.
window.mcpZalo = ({
  channel = "zalo",
  snapshot,
  editor,
  el,
  box,
  row,
  live,
  request,
  act,
  refresh,
  closeForm,
  closeInspector,
  date
}) => {
  const t = key => (channel === "telegram" ? App.t(["telegram", key].join(".")) : App.t(["zalo", key].join(".")));
  const hint = (key, tone = "gray-600") => el("div", t(key), "fs-7 text-break text-" + tone);
  const cap = text => el("strong", text, "text-gray-900 text-break");
  const stack = () => box("d-flex flex-column gap-4 min-w-0");
  const labelFor = key => t("setting_" + key);
  const btn = (key, run, tone = "light-primary") => {
    const n = el("button", t(key), "btn btn-sm text-wrap btn-" + tone);
    n.type = "button";
    n.dataset[channel + "Action"] = key;
    n.addEventListener("click", run);
    return n;
  };
  const dropdown = (parent, title, values, value) => {
    const label = el("label", title, "d-flex flex-column gap-2 fw-semibold min-w-0");
    const n = el("select", "", "form-select form-select-sm min-w-0");
    for (const [v, name] of values) n.add(new Option(name, v, false, v === value));
    label.append(n);
    parent.append(label);
    return n;
  };
  function registration(parent) {
    const data = snapshot();
    if (!data[channel + "Read"] || !data[channel + "PrivateReply"] || !data[channel + "Bots"]?.length) return;
    parent.append(hint("privateOnlyHelp"));
    return dropdown(
      parent,
      t("privateOnly"),
      [["", t("none")], ...data[channel + "Bots"].map(b => [b.botRef, b.bot])],
      ""
    );
  }
  const grants = ["readIncoming", "rawWebhook", "ackIncoming", "allowReply", "allowInitiate"];
  const extras = ["upload", "library", "richText", "typing", "botInfo", "transcribe"];
  function summary(parent, client) {
    const { groups, privatePolicy } = client[channel];
    for (const g of [
      ...groups,
      ...(privatePolicy?.audience && privatePolicy.audience !== "off"
        ? [{ alias: t("privateChat"), policy: privatePolicy }]
        : [])
    ]) {
      const p = g.policy;
      const item = box("border-start border-3 border-primary ps-3");
      const rights = [p?.stopped ? t("aiStopped") : t(p?.mode || "manual")];
      if (p) {
        if (p.audience !== "off") rights.push(t("audience_" + p.audience));
        if (p.privateNotice) rights.push(t("enableNotice"));
        if (p.incomingTypes?.length)
          rights.push(labelFor("incomingTypes") + " · " + p.incomingTypes.map(v => t("receive_" + v)).join(", "));
        rights.push(...[...grants, ...extras].filter(k => p[k]).map(labelFor));
        rights.push(p.types.join(", "), p.perMinute + " " + t("perMinuteUnit"), p.perDay + " " + t("perDayUnit"));
        if (p.domains.length) rights.push(p.domains.join(", "));
      }
      if (g.automatic) rights.push(t("templates") + " · " + g.templates.join(", "));
      item.append(cap(g.alias), el("div", rights.join(" · "), "text-gray-700 fs-7 text-break"));
      parent.append(item);
    }
  }
  let editing = null,
    secretTimer;
  const clear = () => {
    editing = null;
    clearTimeout(secretTimer);
  };
  function reconcile(clients) {
    if (!editing) return;
    const client = clients.find(c => c.id === editing.client.id);
    if (!client?.[channel] || client.paused || !snapshot().operations) return closeForm();
    if (client[channel].revision !== editing.client[channel].revision) editing.stale.hidden = false;
  }
  function openButton(parent, client) {
    if (client[channel].stale) return parent.append(hint("stale", "warning"));
    if (!client.paused && snapshot().operations) parent.append(btn(channel + "Access", () => open(client), "primary"));
  }
  function open(client) {
    closeForm();
    closeInspector();
    const data = snapshot(),
      flags = data[channel + "Flags"] || {};
    const card = box("card card-flush border p-4 p-md-6 gap-4 text-break min-w-0");
    const stale = hint("stale", "warning");
    stale.hidden = true;
    const view = { client, stale };
    editing = view;
    const current = () => live() && editing === view;
    const path = "/clients/" + encodeURIComponent(client.id);
    const top = box(row);
    top.append(
      el("h3", t(channel + "Access") + " · " + client.name, "fs-4 mb-0 text-break"),
      btn("closeEditor", closeForm, "light")
    );
    card.append(top, cap(client[channel].bot), stale);
    const nav = box("nav nav-tabs nav-line-tabs nav-line-tabs-2x gap-4 flex-wrap");
    nav.setAttribute("role", "tablist");
    card.append(nav);
    editor.hidden = false;
    editor.append(card);
    const tabs = [];
    const tab = (key, init) => {
      const control = el("button", t(key), "nav-link mx-0 text-wrap");
      control.type = "button";
      control.dataset[channel + "Tab"] = key;
      control.id = "mcp-" + channel + "-tab-" + key;
      control.setAttribute("role", "tab");
      control.setAttribute("aria-controls", "mcp-" + channel + "-pane-" + key);
      const pane = box("min-w-0");
      pane.id = "mcp-" + channel + "-pane-" + key;
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", control.id);
      nav.append(control);
      card.append(pane);
      tabs.push({ control, pane });
      control.onclick = () => {
        if (!current()) return;
        for (const item of tabs) {
          const selected = item.pane === pane;
          item.pane.hidden = !selected;
          item.control.classList.toggle("active", selected);
          item.control.setAttribute("aria-selected", String(selected));
          if (!selected) item.pane.querySelector("[data-" + channel + "-secret]")?.remove();
        }
        if (!pane.childElementCount) {
          init(pane);
          App.ui.mount(pane);
        }
      };
    };
    function membership(groupRef, operation) {
      return act({
        perform: async () => {
          const item = data[channel + "Groups"].find(g => g.groupRef === groupRef);
          if (!item || !current()) return;
          const body = { revision: client[channel].revision, groupRef, membership: operation };
          const send = action => request(path + "/" + channel + "-policy", "POST", { ...body, action });
          const preview = await send("preview");
          const ask = [
            client.name + " · " + item.bot + " · " + item.alias,
            t(operation + "GroupHelp"),
            t("cancelCount") + " " + preview.cancelCount,
            t("sendingCount") + " " + preview.sendingCount,
            t("reconnect")
          ].join("\n");
          if (!current() || !(await App.confirm(ask)) || !current()) return;
          await send("save");
          if (current()) {
            closeForm();
            App.toast(t("saved"));
            refresh();
          }
        }
      });
    }
    function target(parent, g) {
      const group = !!g.groupRef,
        p = g.policy;
      const form = el("form", "", "border rounded p-3 p-md-5 mb-4 d-flex flex-column gap-4 min-w-0");
      form.autocomplete = "off";
      form.onsubmit = e => e.preventDefault();
      const targetName = group ? g.alias : t("privateChat");
      const scope = [client.name, client[channel].bot, targetName].join(" · ");
      const title = box(row);
      title.append(cap(targetName));
      if (g.remaining)
        title.append(
          el(
            "span",
            t("remaining") +
              " " +
              g.remaining.minute +
              " " +
              t("perMinuteUnit") +
              " · " +
              g.remaining.day +
              " " +
              t("perDayUnit"),
            "text-gray-600 fs-7 text-wrap"
          )
        );
      form.append(title);
      const fields = {},
        readers = {};
      const input = (host, key, value, type = "text", caption = labelFor(key)) => {
        const check = type === "checkbox";
        const wrap = el(
          "label",
          "",
          "fw-semibold fs-7 text-gray-700 d-flex gap-2 min-w-0 " +
            (check ? "form-check form-switch align-items-center mb-0" : "flex-column flex-grow-1")
        );
        const n = el(
          "input",
          "",
          "min-w-0 " + (check ? "form-check-input flex-shrink-0 m-0" : "form-control form-control-sm")
        );
        n.type = type;
        n.dataset[channel + "Field"] = key;
        if (check) n.checked = value;
        else n.value = value;
        if (check) wrap.append(n, el("span", caption, "text-break"));
        else wrap.append(el("span", caption), n);
        if (type === "number") {
          n.min = "0";
          n.required = true;
        }
        host.append(wrap);
        fields[key] = n;
        readers[key] = () => (check ? n.checked : type === "number" ? n.valueAsNumber : n.value.trim());
        return n;
      };
      if (!group) {
        const audience = dropdown(
          form,
          labelFor("audience"),
          ["off", "linked", "guests"].map(k => [k, t("audience_" + k)]),
          p.audience
        );
        readers.audience = () => audience.value;
        audience.addEventListener("change", () => {
          fields.readIncoming.checked = audience.value !== "off";
          fields.readIncoming.dispatchEvent(new Event("change"));
        });
        form.append(hint("privateHelp"));
      }
      const controls = box("d-flex flex-wrap gap-4 align-items-center");
      for (const k of grants) {
        if (!group && k === "allowInitiate") continue;
        if (k === "rawWebhook" && !data[channel + "Raw"]) continue;
        const field = input(controls, k, p[k], "checkbox");
        if (
          (group && !data[channel + "GroupSend"] && ["allowInitiate", "allowReply"].includes(k)) ||
          (k !== "allowInitiate" && !data[channel + "Read"]) ||
          (!group && k === "allowReply" && !data[channel + "PrivateReply"])
        )
          field.disabled = true;
      }
      fields.readIncoming.addEventListener("change", () => {
        if (!fields.readIncoming.checked) {
          fields.ackIncoming.checked = fields.allowReply.checked = false;
          if (fields.rawWebhook) fields.rawWebhook.checked = false;
        }
      });
      if (fields.rawWebhook) {
        controls.append(hint("rawWarning", "warning"));
        fields.rawWebhook.addEventListener("change", () => {
          if (fields.rawWebhook.checked) fields.readIncoming.checked = true;
        });
      }
      for (const k of ["ackIncoming", "allowReply"])
        fields[k].addEventListener("change", () => {
          if (fields[k].checked) fields.readIncoming.checked = true;
        });
      form.append(controls);
      if (!group && data[channel + "PrivateReply"]) {
        const section = box("d-flex flex-column gap-2");
        const toggle = input(section, "enableNotice", !!p.privateNotice, "checkbox", t("enableNotice"));
        delete readers.enableNotice;
        const label = el("label", labelFor("privateNotice"), "fw-semibold text-break");
        const notice = el("textarea", "", "form-control form-control-sm mt-2");
        notice.dataset[channel + "Field"] = "privateNotice";
        notice.maxLength = 500;
        notice.rows = 3;
        notice.value = p.privateNotice || "";
        notice.placeholder = t("noticeExample");
        label.append(notice);
        section.append(label, hint("noticeHelp"));
        const refreshNotice = () => {
          toggle.disabled = !fields.allowReply.checked;
          label.hidden = notice.disabled = toggle.disabled || !toggle.checked;
          notice.required = !notice.disabled;
        };
        for (const n of [toggle, fields.allowReply, fields.readIncoming]) n.addEventListener("change", refreshNotice);
        refreshNotice();
        readers.privateNotice = () => (notice.disabled ? undefined : notice.value.trim().normalize("NFC"));
        form.append(section);
      }
      form.append(cap(t("sendMode")));
      const modes = box("row g-3 mx-0");
      for (const mode of ["manual", "conditional", "auto"]) {
        const col = box("col-12 col-lg-4 px-1 min-w-0");
        const control = el("input", "", "form-check-input flex-shrink-0");
        control.type = "radio";
        control.name = "mode";
        control.value = mode;
        control.checked = p.mode === mode;
        const label = el("label", "", "border rounded py-3 px-3 h-100 d-flex align-items-start gap-2 cursor-pointer");
        const desc = box("min-w-0 fs-7");
        desc.append(cap(t(mode)), hint(mode + "Help"));
        label.append(control, desc);
        col.append(label);
        modes.append(col);
      }
      const sync = () => {
        for (const control of modes.querySelectorAll("input"))
          for (const cls of ["border-primary", "bg-light-primary"])
            control.parentElement.classList.toggle(cls, control.checked);
      };
      modes.onchange = sync;
      sync();
      readers.mode = () => form.elements.namedItem("mode").value;
      form.append(modes);
      if (flags.stopped) form.append(hint("aiHalted", "danger"));
      else if (!flags.auto) form.append(hint("autoOff", "warning"));
      let automatic;
      if (group) {
        automatic = input(form, "automatic", g.automatic, "checkbox", t("templates"));
        automatic.disabled = !data[channel + "GroupSend"];
        delete readers.automatic;
      }
      const fold = key => {
        const section = el("details", "", "border-top pt-3");
        section.append(el("summary", t(key), "fw-semibold text-primary cursor-pointer"));
        const inner = stack();
        inner.classList.add("mt-3");
        section.append(inner);
        form.append(section);
        return inner;
      };
      const limits = fold("limits");
      const limitsRow = box("row g-3 mx-0");
      limits.append(limitsRow);
      for (const k of ["perMinute", "perDay", "maxPending", "repeatSeconds", "start", "end", "timezone"]) {
        const col = box("col-12 col-sm-6 col-lg-4 px-1 min-w-0");
        limitsRow.append(col);
        input(col, k, p[k], k === "timezone" ? "text" : k === "start" || k === "end" ? "time" : "number");
      }
      const days = box("d-flex flex-wrap gap-3");
      limits.append(cap(labelFor("days")), days, hint("hoursHelp"));
      const choices = (host, key, values, label) => {
        const nodes = values.map(v => {
          const k = key + v;
          const n = input(host, k, !!p[key]?.includes(v), "checkbox", label(v));
          delete readers[k];
          return n;
        });
        readers[key] = () => values.filter((v, i) => nodes[i].checked);
      };
      choices(days, "days", [1, 2, 3, 4, 5, 6, 0], v => t("day" + v));
      const retention = dropdown(
        limits,
        labelFor("historyDays"),
        [0, 1, 7].map(d => [String(d), t("historyDays" + d)]),
        String(p.historyDays)
      );
      readers.historyDays = () => Number(retention.value);
      const rules = fold("conditionalRules");
      for (const k of ["reviewContacts", "reviewPayments", "reviewPersonal"]) input(rules, k, p[k], "checkbox");
      rules.append(hint("ruleHelp"));
      function list(host, k) {
        const n = input(host, k, p[k].join(", "));
        readers[k] = () =>
          n.value
            .split(",")
            .map(v => v.trim())
            .filter(Boolean);
      }
      list(rules, "keywords");
      const content = fold("contentTypes");
      if (!flags.links) content.append(hint("linksOff", "warning"));
      list(content, "domains");
      list(content, "autoDomains");
      {
        const extra = box("d-flex flex-wrap gap-4");
        content.append(cap(labelFor("incomingTypes")), hint("receiveHelp"), extra);
        const inbound = ["image", "sticker", "voice", "file", ...(channel === "zalo" ? ["link"] : [])];
        choices(extra, "incomingTypes", inbound, v => t("receive_" + v));
        for (const v of inbound) {
          const n = fields["incomingTypes" + v];
          n.disabled = !data[channel + "Read"];
          n.addEventListener("change", () => {
            if (n.checked) fields.readIncoming.checked = true;
            else if (v === "voice" && fields.transcribe) fields.transcribe.checked = false;
          });
        }
        fields.readIncoming.addEventListener("change", () => {
          if (!fields.readIncoming.checked) {
            for (const v of inbound) fields["incomingTypes" + v].checked = false;
            if (fields.transcribe) fields.transcribe.checked = false;
          }
        });
        const actions = box("d-flex flex-wrap gap-4");
        content.append(cap(t("extraTools")), actions, hint("assetHelp"));
        for (const key of extras) {
          if (key === "transcribe" && !data[channel + "Raw"]) continue;
          const n = input(actions, key, !!p[key], "checkbox");
          if (key === "transcribe")
            n.addEventListener("change", () => {
              if (n.checked) fields.readIncoming.checked = fields.incomingTypesvoice.checked = true;
            });
        }
        if (fields.transcribe) content.append(hint("speechHelp", "warning"));
        content.append(cap(labelFor("types")));
      }
      {
        if (!flags.media) content.append(hint("incomingOff", "warning"));
        const types = box("d-flex flex-wrap gap-4");
        content.append(types);
        choices(
          types,
          "types",
          [
            "text",
            "png",
            "jpg",
            "pdf",
            "xlsx",
            "aac",
            "sticker",
            ..."webp doc xls ppt docx pptx odt ods odp rtf txt csv zip rar 7z gz mp3 m4a wav mp4 mov gif".split(" "),
            ...(channel === "telegram" ? ["ogg"] : [])
          ],
          v => (v === "text" ? t("plainText") : v.toUpperCase())
        );
      }
      if (p.stopped) input(form, "stopped", true, "checkbox");
      const sample = box("d-flex align-items-end flex-wrap gap-3 bg-light rounded p-3");
      const test = input(sample, "sample", "");
      delete readers.sample;
      const output = el("div", "", "fw-semibold fs-7 text-break");
      output.setAttribute("role", "status");
      form.oninput = form.onchange = e => {
        output.textContent = "";
        e.target.closest("label")?.classList.remove("is-invalid");
      };
      const apply = (action, trial = false) =>
        act({
          perform: async () => {
            if (!current()) return;
            const base = { revision: client[channel].revision, ...(group ? { groupRef: g.groupRef } : {}) };
            const submit = body => request(path + "/" + channel + "-policy", "POST", { ...base, ...body });
            if (action === "stop") {
              if (!(await App.confirm(scope + "\n" + t("stopAIConfirm"))) || !current()) return;
              await submit({ action });
            } else {
              for (const n of form.querySelectorAll("input, textarea"))
                if (!n.checkValidity()) {
                  const parent = n.closest("details");
                  if (parent) parent.open = true;
                  n.reportValidity();
                  return;
                }
              if (readers.privateNotice?.() === "") return App.toast(t("noticeRequired"), true);
              const policy = { ...p };
              for (const [k, get] of Object.entries(readers)) policy[k] = get();
              for (const k of extras) if (!policy[k] && !Object.hasOwn(p, k)) delete policy[k];
              if (!policy.incomingTypes?.length && !p.incomingTypes) delete policy.incomingTypes;
              if (!policy.rawWebhook && !Object.hasOwn(p, "rawWebhook")) delete policy.rawWebhook;
              const spec = { policy, ...(group ? { automatic: automatic.checked } : {}) };
              const preview = await submit({ ...spec, action: "preview", ...(trial ? { text: test.value } : {}) });
              if (!current()) return;
              if (trial) {
                const r = preview.result;
                output.textContent = [
                  t("decision_" + r.decision),
                  t("reason_" + r.reason),
                  r.nextOpenAt && date(r.nextOpenAt)
                ]
                  .filter(Boolean)
                  .join(" · ");
                return;
              }
              const format = (k, v) => {
                if (v === undefined) return "–";
                if (v === true || v === false) return t(v ? "yes" : "no");
                if (k === "mode") return t(v);
                if (k === "audience") return t("audience_" + v);
                if (Array.isArray(v)) return v.join(", ") || "–";
                return String(v);
              };
              const changes = [];
              for (const k of Object.keys(readers)) {
                if (JSON.stringify(p[k]) !== JSON.stringify(policy[k]))
                  changes.push(labelFor(k) + " · " + format(k, p[k]) + " → " + format(k, policy[k]));
              }
              if (group && g.automatic !== automatic.checked)
                changes.push(t("templates") + " · " + format("", g.automatic) + " → " + format("", automatic.checked));
              if (!changes.length) return App.toast(t("noChanges"));
              const ask = [
                scope,
                ...changes,
                t("cancelCount") + " " + preview.cancelCount,
                t("sendingCount") + " " + preview.sendingCount,
                preview.reconnect ? t("reconnect") : t("apply")
              ].join("\n");
              if (!(await App.confirm(ask)) || !current()) return;
              await submit({ ...spec, action: "save" });
            }
            if (!current()) return;
            closeForm();
            App.toast(t("saved"));
            refresh();
          }
        });
      sample.append(btn("tryDraft", () => apply("preview", true), "light-primary"));
      const actions = box(row);
      if (!p.stopped) actions.append(btn("stopAI", () => apply("stop"), "light-danger"));
      if (group && (client[channel].groups.length > 1 || client[channel].privatePolicy?.readIncoming)) {
        actions.append(btn("removeGroup", () => membership(g.groupRef, "remove"), "light-danger"));
      }
      actions.append(btn("reviewChanges", () => apply("save"), "primary"));
      form.append(sample, output, actions);
      parent.append(form);
    }
    const available = data[channel + "Groups"].filter(
      g => g.botRef === client[channel].botRef && !client[channel].groups.some(c => c.groupRef === g.groupRef)
    );
    if (client[channel].groups.length || available.length)
      tab("groupChat", pane => {
        if (available.length && client[channel].groups.length < 20) {
          const add = box(row + " mb-4");
          const group = dropdown(
            add,
            t("groupChat"),
            available.map(g => [g.groupRef, g.alias + " · " + g.groupRef.slice(0, 6)]),
            available[0].groupRef
          );
          add.append(btn("addGroup", () => membership(group.value, "add")));
          pane.append(add);
        }
        for (const g of client[channel].groups) target(pane, g);
      });
    if (client[channel].privatePolicy && data[channel + "Read"])
      tab("privateChat", pane => target(pane, { policy: client[channel].privatePolicy }));
    if (data[channel + "Read"])
      tab("events", pane => eventSettings(pane, path, current, client[channel].groups.length));
    tabs[0]?.control.click();
    card.scrollIntoView({ block: "start" });
    card.style.scrollMarginTop = "8rem";
  }
  async function eventSettings(pane, path, current, groupCount) {
    const endpoint = path + "/" + channel + "-webhook";
    const active = () => current() && pane.isConnected && !pane.hidden;
    const showSecret = value => {
      const block = box("rounded border border-warning p-4 d-flex flex-column gap-3 min-w-0");
      block.dataset[channel + "Secret"] = "";
      block.append(
        hint("keyOnce", "warning"),
        el("code", value, "text-break"),
        btn("hideKey", () => block.remove())
      );
      pane.prepend(block);
      clearTimeout(secretTimer);
      secretTimer = setTimeout(() => block.remove(), 60000);
    };
    function waitSettings(data, id) {
      const settings = box("border rounded p-4 d-flex flex-column gap-3");
      const fields = box("d-flex flex-wrap align-items-end gap-3");
      const label = el("label", t("waitTimeout"), "fw-semibold flex-grow-1 min-w-0");
      const input = el("input", "", "form-control form-control-sm mt-2");
      input.type = "number";
      input.min = "2";
      input.max = "300";
      input.step = "1";
      input.inputMode = "numeric";
      input.placeholder = "25";
      input.value = data.waitTimeoutSeconds ?? "";
      input.dataset[channel + "Field"] = "waitTimeout";
      const help = hint("waitHelp");
      help.id = "mcp-" + channel + "-wait-help";
      input.setAttribute("aria-describedby", help.id);
      const value = () => (input.value ? input.valueAsNumber : null);
      const save = btn("saveWait", () => act({ perform }), "primary");
      const sync = () => {
        save.disabled = value() === data.waitTimeoutSeconds || !input.validity.valid;
      };
      async function perform() {
        if (!active() || id !== generation || !input.reportValidity()) return;
        const result = await request(path + "/" + channel + "-policy", "POST", {
          action: "wait",
          previous: data.waitTimeoutSeconds,
          timeout: value()
        });
        if (!current() || id !== generation) return;
        data.waitTimeoutSeconds = result.waitTimeoutSeconds;
        sync();
        App.toast(t("saved"));
      }
      input.oninput = sync;
      sync();
      label.append(input);
      fields.append(label, save);
      settings.append(fields, help);
      return settings;
    }
    let generation = 0;
    async function load() {
      const id = ++generation;
      const data = await request(endpoint);
      if (!current() || id !== generation) return;
      const content = stack();
      const head = box(row);
      head.append(cap(t("events")), btn("refresh", retry));
      content.append(head, hint("eventHelp"));
      if (groupCount) content.append(waitSettings(data, id));
      for (const [k, v] of [
        ["lastRead", date(data.lastReadAt)],
        ["lastAck", date(data.lastAckAt)],
        ["unacked", data.unacknowledged],
        ["oldest", date(data.oldestAt)]
      ]) {
        const entry = box(row + " border-bottom pb-2");
        entry.append(hint(k), cap(String(v)));
        content.append(entry);
      }
      content.append(cap(t("eventWebhook") + " · " + t(data.enabled ? "active" : "disabled")));
      const url = el("input", "", "form-control form-control-sm min-w-0");
      url.type = "url";
      url.autocomplete = "off";
      url.value = data.url || "";
      url.required = true;
      const urlLabel = el("label", t("webhookUrl"), "fw-semibold text-gray-700 fs-7");
      url.disabled = !data.canManageKey;
      urlLabel.append(url);
      content.append(urlLabel);
      const post = (action, extra = {}) =>
        act({
          secure: action !== "disable",
          perform: async () => {
            if (!active()) return;
            if (
              !(await App.confirm(
                t("eventAction_" + action) +
                  " · " +
                  (action === "save" ? extra.url : data.url) +
                  "\n" +
                  t("eventConfirm_" + action)
              )) ||
              !active()
            )
              return;
            const result = await request(endpoint, "POST", { action, revision: data.revision, ...extra });
            if (!active()) return;
            if (action === "test") App.toast(t(result.verified ? "testSuccess" : "testFailed"), !result.verified);
            else App.toast(t("saved"));
            try {
              await load();
            } finally {
              if (result.secret && active()) showSecret(result.secret);
            }
          }
        });
      const actions = box("d-flex flex-wrap gap-2");
      content.append(actions);
      if (data.canManageKey)
        actions.append(
          btn("saveUrl", () => {
            if (url.reportValidity()) post("save", { url: url.value.trim(), enabled: false });
          })
        );
      const existing = [];
      if (data.url) {
        if (data.canManageKey) existing.push(btn("eventAction_rotate", () => post("rotate"), "light-warning"));
        existing.push(btn("eventAction_test", () => post("test")));
        if (!data.enabled && data.verified && data.canManageKey)
          existing.push(btn("enableHook", () => post("save", { url: data.url, enabled: true }), "primary"));
        actions.append(...existing);
        if (data.enabled) actions.append(btn("eventAction_disable", () => post("disable"), "light-danger"));
        content.append(hint(data.verified ? "verifiedHook" : "verifyHook", data.verified ? "success" : "warning"));
      }
      url.oninput = () => {
        for (const b of existing) b.disabled = url.value.trim() !== data.url;
      };
      content.append(cap(t("deliveryLog")), hint("deliveryHelp"));
      if (!data.history.length) content.append(hint("noData"));
      for (const entry of data.history) {
        const item = box("border-top pt-3 fs-7 text-break");
        item.append(
          cap([t(entry.state), entry.statusCode ? "HTTP " + entry.statusCode : "–", date(entry.updatedAt)].join(" · ")),
          el(
            "div",
            [
              entry.eventType,
              entry.eventId.slice(0, 10) + "…",
              t("attempts") + " " + entry.attempts,
              entry.nextAt && t("nextAttempt") + " " + date(entry.nextAt)
            ]
              .filter(Boolean)
              .join(" · "),
            "text-gray-600 mt-1"
          )
        );
        content.append(item);
      }
      pane.replaceChildren(content);
    }
    async function retry() {
      try {
        await load();
      } catch (e) {
        if (current()) pane.replaceChildren(hint("unavailable"), btn("refresh", retry));
      }
    }
    pane.append(hint("loading"));
    await retry();
  }
  return { registration, summary, clear, active: () => !!editing, reconcile, openButton };
};
