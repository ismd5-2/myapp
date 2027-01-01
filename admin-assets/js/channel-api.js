"use strict";
window.renderChannelApi = (host, { channel, account, label, targets = [], signal }) => {
  const facebook = channel === "facebook";
  const base = "/api/admin/core/" + (facebook ? "mcp/facebook" : "zalo") + "/api/" + encodeURIComponent(account) + "/";
  const t = key => App.t(["zalo", key].join("."));
  const alive = () => host.isConnected && !signal.aborted;
  const fieldset = (parent, cls = "d-flex flex-column gap-3 min-w-0") => node(parent, "div", "", cls);
  const row = parent => fieldset(parent, "d-flex flex-wrap gap-2 align-items-center min-w-0");
  const note = (parent, key) => node(parent, "p", t(key), "fs-7 text-gray-700 m-0 text-break");
  let busy = false,
    selectedMessage = "",
    currentRequest = "",
    available = [],
    cursor;
  function node(parent, tag, text, cls = "") {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    parent.append(el);
    return el;
  }
  const output = (parent, result) => {
    const el = node(
      parent,
      "pre",
      JSON.stringify(result, null, 2),
      "bg-light rounded p-3 fs-7 mh-350px overflow-auto text-break text-gray-800"
    );
    el.style.whiteSpace = "pre-wrap";
    el.style.overflowWrap = "anywhere";
  };
  function input(parent, key, type = "text") {
    const group = node(parent, "label", "", "d-flex flex-column gap-2 min-w-0");
    node(group, "span", t(key), "fw-semibold fs-7");
    const select = type === "select";
    const n = node(
      group,
      select || type === "textarea" ? type : "input",
      "",
      select ? "form-select form-select-sm" : "form-control form-control-sm"
    );
    if (n.tagName === "INPUT") n.type = type;
    if (select) n.dataset.control = "select2";
    if (type === "textarea") {
      n.dataset.uiAutosize = "";
      n.dataset.uiMaxlength = "";
    }
    n.autocomplete = "off";
    n.dataset.apiInput = key;
    return n;
  }
  async function perform(fn) {
    if (busy || !alive()) return;
    busy = true;
    host.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (error) {
      if (alive()) App.toast(error.message || t("unavailable"), true);
    } finally {
      host.removeAttribute("aria-busy");
      busy = false;
    }
  }
  function button(parent, key, fn, tone = "light-primary") {
    const el = node(parent, "button", t(key), "btn btn-sm text-wrap btn-" + tone);
    el.type = "button";
    el.dataset.apiAction = key;
    el.onclick = () => perform(fn);
    return el;
  }
  async function call(action, body = {}) {
    if (!alive()) throw Error(t("stale"));
    const res = await App.request(base + action, { method: "POST", body, signal });
    if (!alive()) throw Error(t("stale"));
    return res.data;
  }
  const auth = async () =>
    alive() && (await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) && alive();
  const shell = fieldset(host, "card card-flush channel-card text-break");
  const header = row(shell);
  node(header, "h4", [t("apiCenter"), label].join(" · "), "fs-5 mb-0");
  button(header, "refresh", load, "light");
  const content = fieldset(shell);
  const records = fieldset(shell, "d-flex flex-column gap-3 border-top pt-3 min-w-0");
  let selector,
    form,
    version = 0;
  async function load() {
    if (!(await auth())) return;
    const { methods } = await call("catalog");
    App.ui.unmount(content);
    content.replaceChildren();
    records.replaceChildren();
    selectedMessage = currentRequest = "";
    available = [];
    cursor = null;
    selector = input(content, "apiMethod", "select");
    for (const method of methods) selector.add(new Option(t("apiMethod_" + method) + " · " + method, method));
    selector.onchange = render;
    if (facebook) note(content, methods.includes("messages") ? "apiRepliesHelp" : "apiDisabledHelp");
    else note(content, "apiZaloHelp");
    form = fieldset(content);
    button(row(records), "apiCalls", () => history("log"));
    App.ui.mount(content);
    render();
  }
  async function history(kind, after, area) {
    if (!(await auth()) || area?.isConnected === false) return;
    const page = await call("list", { kind, after });
    area ??= fieldset(records);
    if (!area.isConnected) return;
    for (const n of Array.from(records.children).slice(1)) if (n !== area) n.remove();
    area.replaceChildren();
    if (!page.rows.length) note(area, "noData");
    for (const item of page.rows) {
      const line = row(area);
      node(
        line,
        "span",
        [App.formatDateTime(item.at), item.name, item.status].filter(Boolean).join(" · "),
        "fs-7 text-break"
      );
      if (kind === "template") {
        button(line, "apiUse", async () => {
          if (!(await auth())) return;
          const data = await call("open", { key: item.ref });
          const text = form.querySelector("textarea");
          if (!text) return;
          text.value = data.text;
          text.dispatchEvent(new Event("input", { bubbles: true }));
          text.focus();
        });
        button(
          line,
          "apiDelete",
          async () => {
            if (!(await App.confirm(t("apiRemoveAsk"))) || !(await auth())) return;
            await call("remove", { key: item.ref });
            line.remove();
            App.toast(t("saved"));
          },
          "light-danger"
        );
      }
    }
    if (page.next) button(area, "apiNext", () => history(kind, page.next, area));
    if (after) button(area, "apiFirst", () => history(kind, undefined, area));
  }
  function choose(method) {
    selector.value = method;
    selector.dispatchEvent(new Event("change", { bubbles: true }));
  }
  async function attachment(file, photo) {
    if (!file) throw Error(t("fileEmpty"));
    if (photo) {
      let prepared;
      try {
        prepared = await window.ZaloPhoto.prepare(file);
      } catch (err) {
        throw Error(t(err.message));
      }
      if (!prepared) throw Error(t("photoFormat"));
      if (prepared.bytes > 2 * 1024 * 1024) throw Error(t("apiFileLimit"));
      return prepared;
    }
    if (!file.size || file.size > 2 * 1024 * 1024) throw Error(t("apiFileLimit"));
    const format = file.name.split(".").pop().toLowerCase();
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reader.onabort = () => reject(new Error(t("fileRead")));
      reader.readAsDataURL(file);
    });
    return { media: { format, base64 } };
  }
  function render() {
    ++version;
    App.ui.unmount(form);
    form.replaceChildren();
    const method = selector.value;
    const send = method.startsWith("send");
    const reply = method === "replyPhoto" || method === "replyText";
    const photo = method === "sendPhoto" || method === "replyPhoto";
    const file = photo || ["sendFile", "sendVoice"].includes(method);
    const typing = method === "sendChatAction";
    const destructive = method === "deleteWebhook";
    const fields = fieldset(form);
    let target, text, sticker, upload, requestId, conversation, limit;
    if (method === "pageConversationMessages") {
      note(fields, "apiHistoryHelp");
      if (!available.length) {
        button(fields, "apiMethod_messages", () => choose("messages"));
        return;
      }
      conversation = input(fields, "apiConversation", "select");
      for (const ref of new Set(available.map(m => m.conversationRef))) conversation.add(new Option(ref, ref));
      limit = input(fields, "apiHistoryLimit", "number");
      limit.min = "1";
      limit.step = "1";
      limit.max = String(Number.MAX_SAFE_INTEGER);
    }
    if (destructive) note(fields, "deleteWebhookAsk");
    if (method === "getUpdates") note(fields, "getUpdatesAsk");
    if (method === "setWebhook") note(fields, "apiHookHelp");
    if (method === "deliveryStatus") {
      requestId = input(fields, "apiRequestId");
      requestId.value = currentRequest;
    }
    if (send || reply) {
      const choices = reply
        ? available.filter(m => !m.replied && !m.replyReserved)
        : targets.filter(m => m.state === "active");
      if (!choices.length) {
        note(fields, reply ? "apiLoadMessages" : "emptyRecipients");
        if (reply) button(fields, "apiMethod_messages", () => choose("messages"));
        return;
      }
      target = input(fields, reply ? "apiReplyTo" : "apiDestination", "select");
      for (const item of choices) {
        const title = reply
          ? [App.formatDateTime(item.sentAt), item.conversationRef, item.text?.slice(0, 60)].filter(Boolean).join(" · ")
          : item.alias;
        target.add(new Option(title, reply ? item.messageRef : item._id));
      }
      if (reply && choices.some(v => v.messageRef === selectedMessage)) target.value = selectedMessage;
      if (reply)
        target.onchange = () => {
          selectedMessage = target.value;
        };
    }
    if (file) {
      upload = input(fields, "apiFile", "file");
      if (photo) upload.accept = ".jpg,.jpeg,.png,.webp";
      if (method === "sendVoice") upload.accept = ".aac";
      note(fields, "apiFileLimit");
    }
    if (["sendMessage", "replyText", "sendPhoto", "sendFile"].includes(method)) {
      text = input(fields, file ? "apiCaption" : "text", "textarea");
      text.maxLength = 2000;
      text.rows = 3;
      const tpl = row(fields);
      button(tpl, "apiTemplates", () => history("template"));
      button(tpl, "apiSaveTemplate", async () => {
        if (!text.value.trim()) throw Error(t("emptyText"));
        const name = await App.prompt(t("apiTemplateName"), "");
        if (!name || !(await auth()) || !text.isConnected) return;
        await call("template", { name, text: text.value });
        App.toast(t("saved"));
      });
    }
    if (method === "sendSticker") sticker = input(fields, "sticker");
    const actions = row(form);
    const view = fieldset(form);
    view.setAttribute("aria-live", "polite");
    const invalidate = () => {
      ++version;
      view.replaceChildren();
    };
    fields.oninput = fields.onchange = invalidate;
    const preview = async after => {
      // Commit a focused numeric input before issuing the ticket. Opening the
      // confirmation dialog otherwise fires change and invalidates the preview.
      limit?.blur();
      invalidate();
      const snapshot = version;
      const valid = () => alive() && snapshot === version && view.isConnected;
      if (!(await auth()) || !valid()) return;
      const params = {};
      if (after) params.cursor = after;
      if (conversation) {
        if (!limit.reportValidity()) return;
        params.conversationRef = conversation.value;
        if (limit.value !== "") params.limit = limit.valueAsNumber;
      }
      if (target) params[reply ? "replyToMessageRef" : "target"] = target.value;
      if (requestId) params.requestId = requestId.value.trim();
      if (text?.value) params.text = text.value.normalize("NFC");
      if (sticker) params.sticker = sticker.value.trim();
      let prepared;
      if (upload) {
        prepared = await attachment(upload.files[0], photo);
        if (!valid()) return;
        if (facebook) params.photo = { base64: prepared.media.base64 };
        else params.media = prepared.media;
      }
      const payload = { method, params };
      const result = await call("preview", payload);
      if (!valid()) return;
      if (prepared?.src) {
        const img = node(view, "img", "", "img-fluid mh-250px rounded align-self-start");
        img.src = prepared.src;
        img.alt = t("apiPreview");
      }
      output(view, result.preview);
      const controls = row(view);
      button(
        controls,
        "apiExecute",
        async () => {
          if (
            !valid() ||
            !(await App.confirm(t("apiConfirm") + " · " + method)) ||
            !valid() ||
            !(await auth()) ||
            !valid()
          )
            return;
          view.replaceChildren();
          const done = await call("execute", {
            ...payload,
            confirm: true,
            confirmMethod: method,
            ticket: result.ticket
          });
          if (!valid()) return;
          if (done.requestId) currentRequest = done.requestId;
          if (reply) available = available.filter(m => m.messageRef !== params.replyToMessageRef);
          if (method === "messages") {
            available = done.messages;
            cursor = done.nextCursor;
            selectedMessage = "";
            if (!available.length) note(view, "noData");
            for (const m of available) {
              const item = fieldset(view, "d-flex flex-column gap-1 border-top pt-3 min-w-0");
              node(
                item,
                "span",
                [App.formatDateTime(m.sentAt), m.conversationRef].join(" · "),
                "fs-7 text-break text-gray-600"
              );
              node(item, "span", [m.text, ...(m.attachments || []).map(a => a.type)].join(" · "), "text-break");
              if (!m.replied && Array.from(selector.options).some(opt => opt.value === "replyText")) {
                button(row(item), "apiMethod_replyText", () => {
                  selectedMessage = m.messageRef;
                  choose("replyText");
                });
              }
            }
            if (cursor) button(view, "apiNext", () => preview(cursor));
          } else if (method === "pageConversationMessages") {
            const { nextCursor, ...page } = done;
            output(view, page);
            if (page.partial) note(view, "apiHistoryPartial");
            if (nextCursor) button(view, "apiNext", () => preview(nextCursor));
          } else if (method === "getPageInbox") {
            output(view, { unread: done.unread ?? t("apiCountUnknown"), unseen: done.unseen ?? t("apiCountUnknown") });
          } else output(view, done);
          if (done.partial) App.toast(t("apiHistoryPartial"), true);
          else if (done.verified === false || ["unknown", "failed"].includes(done.state)) App.toast(t("failed"), true);
          else App.toast(t(done.state === "queued" ? "queued" : "apiComplete"));
        },
        destructive ? "danger" : "primary"
      );
      button(controls, "apiCancel", invalidate, "light");
    };
    button(actions, "apiPreview", () => preview(), send || reply || typing ? "primary" : "light-primary");
    App.ui.mount(form);
  }
  perform(load);
};
