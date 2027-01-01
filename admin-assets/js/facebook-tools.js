"use strict";
window.renderFacebookTools = ({
  area,
  item,
  catalog,
  revision,
  initial,
  close,
  signal,
  live,
  t,
  el,
  box,
  button,
  note
}) => {
  const title = item.label + " · " + item.account;
  const form = el("form", "", "card card-flush channel-card channel-editor");
  form.autocomplete = "off";
  const active = () => live() && form.isConnected;
  const head = box("d-flex flex-wrap align-items-center justify-content-between gap-3");
  const profile = box("min-w-0 text-break");
  profile.append(el("h4", t("fbTools"), "mb-2"), el("div", title, "fw-semibold text-gray-700"));
  const back = button("fbBack", "light", close, "arrow-left");
  head.append(profile, back);
  const label = el("label", t("fbOperation"), "form-label");
  const list = el("select", "", "form-select form-select-solid");
  list.id = label.htmlFor = "fb-operation";
  list.dataset.control = "select2";
  const groups = new Map();
  const visible = catalog.filter(op => item.e2ee || op.group !== "bridge");
  for (const op of visible) {
    if (!groups.has(op.group)) {
      const group = el("optgroup");
      group.label = t("fbGroup_" + op.group);
      groups.set(op.group, group);
      list.append(group);
    }
    groups.get(op.group).append(new Option(t("fbOp_" + op.name), op.name));
  }
  list.value = initial || "health";
  const picker = box("min-w-0");
  picker.append(label, list);
  const fields = el("fieldset", "", "channel-fields");
  const footer = box("channel-footer d-flex flex-wrap align-items-center justify-content-between gap-3");
  const submit = button("fbRun", "primary");
  submit.type = "submit";
  const status = el("span", "", "text-gray-700 fw-semibold fs-7");
  status.setAttribute("role", "status");
  footer.append(status, submit);
  const info = box("min-w-0");
  const output = box("min-w-0");
  output.dataset.fbResult = "";
  form.append(head, note("fbToolsHint", "info"), picker, info, fields, footer, output);
  area.append(form);
  let operation,
    busy = false;
  function addField(spec) {
    const { name, type, optional } = spec;
    const container = box("min-w-0");
    const check = type === "checkbox";
    const label = el("label", t("fbField_" + name), "form-label text-break" + (!check && !optional ? " required" : ""));
    const input = el(type === "select" ? "select" : type === "textarea" ? "textarea" : "input");
    input.id = label.htmlFor = "fb-arg-" + name;
    input.name = name;
    input.className = "form-control form-control-solid";
    input.required = !optional && !check;
    if (check) {
      input.type = "checkbox";
      input.className = "form-check-input";
      container.classList.add("form-check", "form-check-custom", "form-switch", "gap-3");
    } else if (type === "select") {
      input.dataset.control = "select2";
      input.className = "form-select form-select-solid";
      for (const option of spec.options) input.append(new Option(option, option));
    } else if (type === "file") {
      input.type = "file";
      const photo = ["goImage", "secureImage"].includes(operation.name);
      if (photo || operation.name === "upload") {
        if (photo) input.accept = ".jpg,.jpeg,.png,.webp";
        const preview = box("mt-2 text-break fs-7");
        preview.setAttribute("aria-live", "polite");
        container.append(preview);
        input.onchange = async () => {
          preview.replaceChildren();
          input.setCustomValidity("");
          const file = input.files[0];
          if (!file) return;
          try {
            const value = await picture(file, spec.max, photo);
            if (!value || !input.isConnected || file !== input.files[0]) return;
            const image = el("img", "", "rounded mw-100 mh-200px");
            image.alt = App.t("zalo.photoPreview");
            image.src = value.src;
            preview.append(image);
          } catch (err) {
            if (!input.isConnected || file !== input.files[0]) return;
            input.setCustomValidity(err.message);
            preview.textContent = err.message;
          }
        };
      }
    } else if (type === "number") {
      input.type = "number";
      input.min = spec.min;
      input.max = spec.max;
      input.step = name === "timestamp" ? "1" : "any";
    } else {
      if (type === "textarea") input.dataset.uiAutosize = "";
      if (type === "id") {
        input.pattern = "[1-9][0-9]{0,24}";
        input.inputMode = "numeric";
      }
      if (spec.max) {
        input.maxLength = spec.max;
        input.dataset.uiMaxlength = "";
      }
    }
    container.append(label, input);
    if (optional) container.append(el("div", t("fbOptional"), "form-text"));
    fields.append(container);
  }
  function build() {
    if (busy) return;
    operation = visible.find(op => op.name === list.value);
    App.ui.unmount(fields);
    fields.replaceChildren();
    info.replaceChildren();
    output.replaceChildren();
    if (operation.name === "conversations") info.append(note("fbChatsHint", "info"));
    else if (operation.group === "inbox") info.append(note("fbWatchHint", "info"));
    if (operation.group === "bridge") info.append(note("fbGoHint", "info"));
    if (operation.write) info.append(note("fbWriteHint"));
    for (const field of operation.fields) addField(field);
    status.textContent = t(operation.write ? "fbWrite" : "fbView");
    submit.className = "btn btn-sm btn-" + (operation.write ? "danger" : "primary");
    submit.textContent = t(operation.write ? "fbReview" : "fbRun");
    App.ui.mount(fields);
  }
  const photos = new WeakMap();
  async function picture(file, limit, required) {
    if (!photos.has(file)) photos.set(file, window.ZaloPhoto.prepare(file));
    const value = await photos.get(file).catch(err => {
      throw Error(App.t(["zalo", err.message].join(".")));
    });
    if (value?.bytes > limit) throw Error(t("fbFileLimit"));
    if (!value && required) throw Error(App.t("zalo.photoFormat"));
    return value;
  }
  async function fileValue(file, limit, name) {
    if (file && ["goImage", "secureImage", "upload"].includes(name)) {
      const photo = await picture(file, limit, name !== "upload");
      if (photo)
        return {
          name: "photo." + photo.media.format,
          mime: photo.src.slice(5, photo.src.indexOf(";")),
          data: photo.media.base64
        };
    }
    if (!file?.size || file.size > limit) throw Error(t("fbFileLimit"));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error(t("fbBadOperation")));
      reader.onload = () =>
        resolve({ name: file.name, mime: file.type || "application/octet-stream", data: reader.result.split(",")[1] });
      reader.readAsDataURL(file);
    });
  }
  async function valuesFor(op) {
    const values = {};
    for (const spec of op.fields) {
      const input = form.elements.namedItem(spec.name);
      const value = input.value.trim();
      if (spec.optional && !value) continue;
      switch (spec.type) {
        case "checkbox":
          values[spec.name] = input.checked;
          break;
        case "file":
          values[spec.name] = await fileValue(input.files[0], spec.max, op.name);
          break;
        case "number":
          values[spec.name] = input.valueAsNumber;
          break;
        case "list":
          values[spec.name] = value
            .split(",")
            .map(v => v.trim())
            .filter(Boolean);
          break;
        default:
          values[spec.name] = value;
      }
    }
    return values;
  }
  function showChats(rows) {
    if (!rows.length) return output.append(note("fbNoChats", "info"));
    const chats = el("ul", "", "list-unstyled d-flex flex-column gap-3");
    for (const chat of rows) {
      const card = el("li", "", "border rounded p-4 d-flex align-items-center justify-content-between flex-wrap gap-3");
      const identity = box("min-w-0 text-break");
      const kind = t(chat.isGroup ? "fbGroupChat" : "fbDirectChat");
      identity.append(
        el("div", chat.name || kind, "fw-bold text-gray-900"),
        el("div", kind + " · " + chat.thread, "fs-7 text-gray-600")
      );
      card.append(identity);
      if (chat.allowed) {
        const choose = name => {
          if (busy || !active()) return;
          list.value = name;
          window.jQuery?.(list).trigger("change.select2");
          build();
          const watch = name === "watch";
          const target = form.elements.namedItem(chat.isGroup || watch ? "thread" : "peer");
          target.value = chat.thread;
          if (watch) form.elements.namedItem("isGroup").checked = chat.isGroup;
          info.prepend(el("div", (chat.name || kind) + " · " + chat.thread, "fw-semibold text-break mb-3"));
          (form.elements.namedItem("text") || target).focus();
        };
        const buttons = box("d-flex flex-wrap gap-2");
        const compose = chat.isGroup ? "sendGroup" : "send";
        buttons.append(button("fbCompose", "light-primary", () => choose(compose), "message-text"));
        if (item.e2ee && !chat.isGroup)
          buttons.append(
            App.actionMenu(
              [
                { label: t("fbOp_secureSend"), action: () => choose("secureSend") },
                { label: t("fbOp_watch"), action: () => choose("watch") }
              ],
              { label: t("actions") }
            )
          );
        else buttons.append(button("fbOp_watch", "light", () => choose("watch")));
        card.append(buttons);
      } else card.append(el("span", t("fbRestricted"), "badge badge-light-warning text-wrap"));
      chats.append(card);
    }
    output.append(chats);
  }
  function showResult(name, raw) {
    output.replaceChildren(el("h5", t("fbOp_" + name), "mt-4 mb-3 text-break"));
    if (name === "download") {
      const blob = new Blob([Uint8Array.from(atob(raw), c => c.charCodeAt(0))], { type: "application/octet-stream" });
      output.append(
        button(
          "fbDownload",
          "light-primary",
          () => {
            const link = el("a");
            link.href = URL.createObjectURL(blob);
            link.download = "messenger.bin";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
          },
          "file-down"
        )
      );
      return;
    }
    const value = JSON.parse(raw);
    if (name === "conversations") return showChats(value);
    const result = el(
      "pre",
      JSON.stringify(value, null, 2),
      "bg-light text-gray-900 p-4 rounded fs-7 text-break overflow-auto"
    );
    result.style.whiteSpace = "pre-wrap";
    result.style.maxHeight = "28rem";
    output.append(result);
  }
  list.onchange = build;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!active() || busy || !form.reportValidity()) return;
    busy = true;
    const op = operation;
    fields.disabled = submit.disabled = list.disabled = back.disabled = true;
    output.replaceChildren();
    try {
      const values = await valuesFor(op);
      if (!active()) return;
      if (op.write) {
        const details = op.fields
          .filter(f => Object.hasOwn(values, f.name))
          .map(f => {
            const value = values[f.name];
            const text =
              f.type === "file" ? value.name : f.type === "checkbox" ? t(value ? "fbYes" : "fbNo") : String(value);
            return t("fbField_" + f.name) + " — " + text.slice(0, 120) + (text.length > 120 ? "…" : "");
          });
        if (
          !(await App.confirm([title, t("fbOp_" + op.name), ...details, t("fbConfirmWrite")].join("\n"))) ||
          !active()
        )
          return;
      }
      if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !active()) return;
      status.textContent = t("fbProcessing");
      const body = { slot: item.slot, revision, name: op.name, confirmed: op.write, values };
      const response = await App.request("/api/admin/core/mcp/facebook/operations", { method: "POST", signal, body });
      if (!active()) return;
      showResult(op.name, response.data.output);
      if (op.write) App.toast(t("fbOperationResult"));
    } catch (error) {
      if (active()) App.toast(error.message || t("fbUncertain"), true);
    } finally {
      busy = false;
      fields.disabled = submit.disabled = list.disabled = back.disabled = false;
      status.textContent = t(op.write ? "fbWrite" : "fbView");
    }
  });
  App.ui.mount(form);
  build();
  form.scrollIntoView({ block: "start" });
  if (initial === "conversations") form.requestSubmit();
};

window.renderFacebookAgent = ({ area, item, revision, close, signal, live, t, el, box, button, note, date }) => {
  const root = box("channel-card d-flex flex-column gap-5 p-5"),
    title = box("d-flex flex-wrap gap-3 justify-content-between align-items-center");
  root.dataset.fbAgent = item.slot;
  const body = box("d-flex flex-column gap-4"),
    status = el("span", "", "text-muted fs-7");
  status.setAttribute("role", "status");
  title.append(
    el("h4", [t("fbAgent"), item.label, item.account].filter(Boolean).join(" · ")),
    button("reload", "light-primary", () => run("view")),
    button("cancel", "light", close)
  );
  root.append(title, status, body);
  area.append(root);
  const active = () => live() && root.isConnected;
  let busy = false;
  async function run(action, values, ref, warning) {
    if (!active() || busy) return;
    busy = true;
    status.textContent = t("loading");
    try {
      if (warning && !(await App.confirm(warning))) return;
      if (!active() || !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !active()) return;
      const result = (
        await App.request("/api/admin/core/mcp/facebook/agent", {
          method: "POST",
          signal,
          body: { action, slot: item.slot, revision, values, ref }
        })
      ).data;
      if (!active()) return;
      if (action.startsWith("page")) return result;
      if (action === "rules") App.toast(result.intent + " · " + result.language);
      else {
        render(result);
        if (action !== "view") App.toast(t("fbAgentSaved"));
      }
    } catch (e) {
      if (active()) App.toast(e.message || t("failed"), true);
    } finally {
      busy = false;
      status.textContent = "";
    }
  }
  const row = () => box("d-flex flex-wrap align-items-center gap-3 border-bottom pb-3");
  function render({ policy: p, connection, summary, wait, features, drafts, chats, assets }) {
    App.ui.unmount(body);
    body.replaceChildren();
    const head = el("div", summary.date + " · " + connection.state, "fw-bold fs-5");
    body.append(
      head,
      note("facebookNotice", "info"),
      el("div", features.map(key => t("fbGrant_" + key)).join(" · "), "fs-7 text-gray-600")
    );
    const stats = row();
    for (const key of [
      "received",
      "sent",
      "failed",
      "unknown",
      "handoffs",
      "drafts",
      "auto",
      "waitingOver15Minutes",
      "meanFirstReplySeconds",
      "meanResponseSeconds",
      "queued",
      "uncertain",
      "dropped",
      "reconnectAttempt",
      "waitingNotification"
    ]) {
      const value = summary[key] ?? connection[key];
      if (value != null)
        stats.append(el("span", t("fbStat_" + key) + " " + value, "badge badge-light-primary fs-7 text-wrap"));
    }
    body.append(stats);
    if (connection.uncertain || connection.dropped || ["failed", "stale", "stopped"].includes(connection.state))
      body.append(note("fbAgentAlert", "warning"));
    const section = key => body.append(el("h5", t(key), "mt-4 mb-1"));
    section("fbReviewQueue");
    if (!drafts.length) body.append(el("span", t("fbNoDrafts"), "text-muted"));
    for (const d of drafts) {
      const line = row();
      const asset = assets.find(a => a.assetRef === d.assetRef);
      const preview = [
        t("fbKind_" + d.kind),
        d.stage,
        d.conversationRef,
        date(d.at),
        d.source,
        d.sourceTitle,
        d.sourceRef,
        d.previous,
        d.text,
        asset?.name || d.assetRef
      ]
        .filter(Boolean)
        .join("\n");
      line.append(el("pre", preview, "min-w-0 text-wrap text-break mb-0 flex-grow-1"));
      if (d.stage === "pending") {
        let proof;
        const approve = button("fbApprove", "primary", () =>
          run(
            "approve",
            proof ? { proof } : undefined,
            d.ref,
            [t("fbApproveWarning"), item.label, item.account, preview].join("\n")
          )
        );
        if (item.channel === "page" && d.assetRef) {
          approve.disabled = true;
          const image = el("img", "", "img-fluid rounded mh-250px");
          image.alt = t("fbPagePhoto");
          image.hidden = true;
          line.prepend(image);
          line.append(
            button("fbPagePhoto", "light-primary", async () => {
              const result = await run("pagePhoto", undefined, d.ref);
              if (!result || !line.isConnected) return;
              approve.disabled = true;
              image.onload = () => {
                image.hidden = false;
                proof = result.proof;
                approve.disabled = false;
              };
              image.onerror = () => App.toast(t("failed"), true);
              image.src = "data:image/png;base64," + result.image;
            })
          );
        }
        line.append(approve);
      }
      if (d.stage !== "executing")
        line.append(button("fbDiscard", "light-danger", () => run("reject", undefined, d.ref, t("fbDiscardWarning"))));
      body.append(line);
    }
    section("fbAgentChats");
    const list = box("vstack gap-3 mh-250px overflow-auto");
    if (features.includes("pageInbox")) {
      const controls = row(),
        filter = el("select", "", "form-select form-select-solid w-auto"),
        count = el("input", "", "form-control form-control-solid w-100px"),
        filters = ["all", "unanswered", "unread", "metaUnknown", "human", "uncertain"];
      filter.dataset.control = "select2";
      filter.setAttribute("aria-label", t("fbPageFilter"));
      for (const key of filters) filter.append(new Option(t("fbInbox_" + key), key));
      count.type = "number";
      count.min = 1;
      count.step = 1;
      count.placeholder = "10";
      count.setAttribute("aria-label", t("fbPageCount"));
      const report = el("span", "", "text-muted fs-7");
      async function load(cursor, selected = filter.value) {
        const data = await run("pageList", { filter: selected, cursor });
        if (!data || !list.isConnected || selected !== filter.value) return;
        list.replaceChildren();
        if (!data.conversations.length) list.append(el("span", t("fbPageEmpty"), "text-muted"));
        for (const c of data.conversations) {
          const line = row();
          const labels = [
            c.conversationRef,
            date(c.updatedAt),
            t("fbInbox_" + (c.metaRead === "read" ? "metaRead" : "metaUnknown"))
          ];
          for (const key of [
            ...filters.slice(1, 3),
            "human",
            "uncertain",
            "unverifiedOutbound",
            "recovered",
            "partial",
            "delivered",
            "readByCustomer"
          ])
            if (c[key]) labels.push(t("fbInbox_" + key));
          labels.push(t("fbPageSynced") + " " + date(c.lastSyncedAt));
          line.append(el("span", labels.join(" · "), "text-break flex-grow-1 fs-7"));
          if (c.unread)
            line.append(
              button("fbPageSeen", "light-primary", async () => {
                if (await run("pageSeen", { messageRef: c.latestMessageRef }, c.conversationRef)) await load();
              })
            );
          if (features.includes("handoff")) line.append(handoff(c, c.conversationRef));
          list.append(line);
        }
        if (data.nextCursor) list.append(button("fbPageMore", "light-primary", () => load(data.nextCursor, selected)));
      }
      let next;
      const more = button("fbPageSyncMore", "light-primary", () => sync(next));
      more.hidden = true;
      async function sync(cursor) {
        if (!count.reportValidity()) return;
        const data = await run("pageSync", { cursor, ...(count.value && { limit: count.valueAsNumber }) });
        if (!data || !report.isConnected) return;
        report.textContent = ["scanned", "recovered", "skipped", "incomplete", "effectiveLimit"]
          .map(k => t("fbInbox_" + k) + " " + data[k])
          .join(" · ");
        next = data.nextCursor;
        more.hidden = !next;
        await load();
      }
      const label = el("label", t("fbPageCount"), "form-label");
      label.htmlFor = count.id = "fb-page-count";
      controls.append(
        filter,
        button("fbPageLoad", "light-primary", () => load()),
        label,
        count,
        button("fbPageSync", "light-primary", () => sync()),
        more
      );
      body.append(note("fbInboxHelp", "info"), controls, report);
    }
    function handoff(c, ref) {
      return button(c.human ? "fbResume" : "fbTake", c.human ? "light-success" : "light-warning", () =>
        run(c.human ? "resume" : "take", undefined, ref, t(c.human ? "fbResumeWarning" : "fbTakeWarning"))
      );
    }
    for (const c of features.includes("pageInbox") ? [] : chats) {
      const line = row();
      line.append(el("span", c.ref + " · " + date(c.at), "text-break flex-grow-1 fs-7"), handoff(c, c.ref));
      list.append(line);
    }
    body.append(list);
    section("fbAgentSettings");
    body.append(note("fbAgentHelp", "info"));
    const fields = el("form", "", "channel-fields"),
      inputs = {};
    function field(name, value, options, container = fields) {
      const label = el("label", t("fbSet_" + name), "form-label d-block text-break");
      const select = Array.isArray(options) && typeof options[0] === "string";
      const input = el(select ? "select" : options === "long" ? "textarea" : "input");
      inputs[name] = input;
      input.id = label.htmlFor = "fb-agent-" + name;
      input.className = select ? "form-select form-select-solid" : "form-control form-control-solid";
      if (select) {
        for (const v of options) input.append(new Option(t("fbOpt_" + v), v));
        input.dataset.control = "select2";
      } else if (Array.isArray(options)) {
        input.type = "number";
        input.min = options[0];
        input.max = options[1];
        input.required = true;
      } else if (typeof value === "boolean") {
        input.type = "checkbox";
        input.className = "form-check-input";
        input.checked = value;
      } else if (options === "long") input.rows = 5;
      else if (options === "file") input.type = "file";
      if (input.type !== "checkbox") input.value = value;
      const block = box("min-w-0");
      block.append(label, input);
      container.append(block);
      return input;
    }
    field(
      "mode",
      p.mode,
      features.includes("pageHistory") && !features.includes("pageFaq")
        ? ["read", "review"]
        : ["read", "review", "auto"]
    );
    if (features.includes("pageFaq")) field("pilotConfirmed", false);
    field("language", p.language, ["auto", "vi", "en"]);
    for (const [name, min, max] of [
      ["delay", 0, 15],
      ["limit", 1, 30],
      ["daily", 1, 10000],
      ["start", 0, 23],
      ["end", 1, 24],
      ["reviewMinutes", 1, 120]
    ])
      field(name, p[name], [min, max]);
    field("wait", wait, [2, 300]);
    field("retain", p.retain);
    if (item.managed) for (const k of ["groupIds", "products"]) field(k, p[k].join(", "));
    field("sources", p.sources.map(s => [s.until, s.title, s.text].join(" | ")).join("\n"), "long");
    const save = button("fbSavePolicy", "primary");
    save.type = "submit";
    fields.append(save);
    body.append(fields);
    fields.addEventListener("submit", e => {
      e.preventDefault();
      try {
        const { revision: previous, ...settings } = p;
        for (const key of Object.keys(settings)) {
          const input = inputs[key];
          if (!input) continue;
          if (key === "sources")
            settings.sources = input.value
              .split(/\r?\n/)
              .filter(s => s.trim())
              .map(s => {
                const [until, title, ...text] = s.split("|").map(x => x.trim());
                if (!title || !text.length) throw Error();
                return { title, text: text.join("|"), until: new Date(until).toISOString() };
              });
          else if (Array.isArray(settings[key])) settings[key] = input.value.split(/[\s,]+/).filter(Boolean);
          else
            settings[key] =
              input.type === "checkbox" ? input.checked : input.type === "number" ? input.valueAsNumber : input.value;
        }
        const pilot = settings.mode === "auto" && !!inputs.pilotConfirmed;
        if (pilot && !inputs.pilotConfirmed.checked) return App.toast(t("fbSet_pilotConfirmed"), true);
        run(
          "save",
          { settings, previous, wait: inputs.wait.valueAsNumber, ...(pilot && { pilotConfirmed: true }) },
          undefined,
          t(settings.mode === "auto" ? "fbAutoWarning" : "fbSaveWarning")
        );
      } catch {
        App.toast(t("fbBadOperation"), true);
      }
    });
    const demo = row(),
      sample = field("sample", "", null, demo);
    demo.append(button("fbTestRules", "light-primary", () => run("rules", sample.value)));
    body.append(demo);
    if (item.managed) {
      section("fbAssets");
      for (const a of assets) {
        const line = row();
        line.append(
          el("span", a.name + " · " + date(a.expiresAt), "text-break"),
          button("fbDiscard", "light-danger", () => run("removeAsset", undefined, a.assetRef, t("fbDiscardWarning")))
        );
        body.append(line);
      }
      const tools = row(),
        kind = field("kind", "Image", ["Image", "Video", "Audio", "Sticker", "Document"], tools),
        file = field("asset", "", "file", tools);
      tools.append(
        button("fbAddAsset", "light-primary", () => {
          const selected = file.files[0];
          if (!selected || !selected.size || selected.size > 10485760) return App.toast(t("fbBadOperation"), true);
          const reader = new FileReader();
          reader.onload = () =>
            run(
              "upload",
              { kind: kind.value, name: selected.name, data: reader.result.split(",")[1] },
              undefined,
              t("fbAssetWarning")
            );
          reader.onerror = () => App.toast(t("failed"), true);
          reader.readAsDataURL(selected);
        })
      );
      body.append(tools);
    }
    App.ui.mount(body);
  }
  run("view");
};
