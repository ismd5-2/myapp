"use strict";
window.mcpFacebook = ({
  t,
  el,
  box,
  row,
  button,
  copy,
  line,
  note,
  date,
  act,
  request,
  snapshot,
  register,
  connected
}) => {
  const area = box("card card-flush border p-4 p-md-6 mb-5 gap-4");
  area.id = "mcp-facebook-accounts";
  let opened = false,
    editing,
    revision,
    toggle;
  function clear() {
    area.querySelector("form")?.reset();
    area.replaceChildren();
    editing = null;
  }
  function close() {
    opened = false;
    toggle?.setAttribute("aria-expanded", "false");
    clear();
    area.hidden = true;
  }
  function edit(slot) {
    const { channel } = slot;
    clear();
    editing = channel;
    const form = el("form", "", "d-flex flex-column gap-4");
    form.autocomplete = "off";
    const page = channel === "page";
    form.append(
      el("h4", t("facebook_" + channel), "fs-5 mb-0 text-break"),
      note(page ? "fbPageHelp" : "fbBridgeHelp", "info")
    );
    if (slot.configured) form.append(note("fbReplaceHelp"));
    const inputs = box("row g-4");
    function field(parent, name, title, type = "password") {
      const wrap = box("col-12 col-xl-6 min-w-0");
      const label = el("label", t(title), "form-label required text-break");
      const input = el("input", "", "form-control form-control-solid");
      input.type = type;
      input.id = label.htmlFor = "fb-" + name;
      input.name = name;
      input.autocomplete = type === "password" ? "new-password" : "off";
      input.required = true;
      input.spellcheck = false;
      input.maxLength = type === "url" ? 1024 : type === "text" ? 25 : 4096;
      if (type === "password") input.minLength = 32;
      if (type === "text") {
        input.inputMode = "numeric";
        input.pattern = "[1-9][0-9]{0,24}";
      }
      wrap.append(label, input);
      parent.append(wrap);
      return input;
    }
    const account = field(inputs, "account", page ? "fbPageId" : "fbPersonalId", "text");
    if (page) {
      field(inputs, "token", "fbPageToken");
      field(inputs, "appSecret", "fbAppSecret");
      field(inputs, "verify", "fbVerify");
    } else field(inputs, "bridgeSecret", "fbBridgeKey");
    const notifyLabel = el("label", "", "form-check form-check-custom gap-3");
    const notify = el("input", "", "form-check-input flex-shrink-0");
    notify.type = "checkbox";
    notify.id = "fb-notifications";
    notifyLabel.append(notify, el("span", t("fbEvents"), "form-check-label text-break"));
    const events = el("fieldset", "", "row g-4");
    const url = field(events, "url", "fbEventUrl", "url");
    const key = field(events, "key", "fbEventKey");
    notify.checked = !!slot.notify;
    const sync = () => {
      events.hidden = events.disabled = !notify.checked;
      events.classList.toggle("d-none", !notify.checked);
      if (!notify.checked) url.value = key.value = "";
    };
    notify.addEventListener("change", sync);
    sync();
    const actions = box("d-flex flex-wrap justify-content-end gap-3");
    const submit = button("fbSave", "primary");
    submit.type = "submit";
    actions.append(button("cancel", "light", render), submit);
    form.append(inputs, el("div", t("fbSecrets"), "fs-7 text-gray-600 text-break"), notifyLabel, events, actions);
    const expected = revision;
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      act({
        success: "fbSaved",
        perform: async () => {
          if (!form.isConnected || expected !== snapshot()?.facebookSetup?.revision) throw new Error(t("stale"));
          const values = Object.fromEntries(new FormData(form));
          if (notify.checked) values.notify = { url: values.url, key: values.key };
          delete values.url;
          delete values.key;
          await request("/facebook/accounts", "POST", { channel, action: "save", revision: expected, values });
          clear();
        }
      });
    });
    area.append(form);
    account.focus();
  }
  function card(slot, data) {
    const { external, revision } = data.facebookSetup;
    const { channel, configured, invalid } = slot;
    const page = channel === "page";
    const client = data.clients.find(c => c.facebookChannel === channel);
    const col = box("col-12 col-xl-6 min-w-0");
    const body = box("d-flex flex-column border rounded p-4 gap-4 h-100");
    const head = box(row);
    const title = el("h4", t("facebook_" + channel), "fs-5 mb-0 text-break");
    const status = invalid
      ? "fbError"
      : !configured
        ? "fbEmpty"
        : client && connected(client)
          ? "fbConnected"
          : "fbSavedState";
    head.append(
      title,
      el(
        "span",
        t(status),
        "badge text-wrap badge-light-" +
          (invalid ? "danger" : status === "fbConnected" ? "success" : configured ? "primary" : "secondary")
      )
    );
    body.append(head);
    if (configured) body.append(line(page ? "fbPageId" : "fbPersonalId", slot.account, true));
    if (data.endpoint) {
      const origin = new URL(data.endpoint).origin;
      const address = page ? origin + "/api/integrations/facebook/webhook" : origin;
      const path = box("bg-light rounded p-3 d-flex flex-wrap align-items-center gap-2");
      path.append(
        line(page ? "fbWebhook" : "fbOrigin", address, true),
        button("fbCopy", "light-primary", () => copy(address), "copy")
      );
      body.append(path);
    }
    if (configured && !external) {
      if (page) body.append(line("fbVerified", date(slot.verifiedAt)));
      body.append(line(page ? "fbSeen" : "fbBridgeSeen", date(slot.lastSeenAt)));
    }
    if (client) {
      body.append(line("fbBound", client.name), el("div", t("fbPermissions"), "text-gray-600 fs-7 text-break"));
    } else if (!configured)
      body.append(el("p", t(page ? "fbPageHelp" : "fbBridgeHelp"), "fs-7 text-gray-600 mb-0 text-break"));
    const actions = box("d-flex flex-wrap gap-2 mt-auto");
    if (!external && !client)
      actions.append(button(configured ? "fbReplace" : "fbConfigure", "light-primary", () => edit(slot), "setting-2"));
    if (configured && !client && data.enabled && data.operations && data.endpoint && data.clients.length < data.limit)
      actions.append(button("fbRegister", "primary", () => register(channel), "plus"));
    if (!external && (configured || invalid))
      actions.append(
        button("fbRemove", "light-danger", () =>
          act({
            confirm: "fbConfirmRemove",
            success: "fbRemoved",
            perform: () => request("/facebook/accounts", "POST", { channel, revision, action: "remove" })
          })
        )
      );
    for (const action of actions.children) action.dataset.fbChannel = channel;
    if (actions.childElementCount) body.append(actions);
    col.append(body);
    return col;
  }
  function render() {
    clear();
    const data = snapshot();
    if (!data?.facebookSetup) return close();
    revision = data.facebookSetup.revision;
    const heading = box(row);
    heading.append(el("h3", t("fbAccounts"), "fs-4 mb-0"), button("fbClose", "light", close));
    area.append(heading, el("div", t("fbIntro"), "fs-7 text-gray-600 text-break"));
    if (data.facebookSetup.external) area.append(note("fbExternal", "info"));
    if (!data.operations || !data.enabled) area.append(note("fbInactive"));
    const grid = box("row g-4");
    for (const slot of data.facebookSetup.channels) grid.append(card(slot, data));
    area.append(grid);
    area.hidden = false;
    toggle?.setAttribute("aria-expanded", "true");
  }
  function mount(list, tools) {
    if (!snapshot()?.facebookSetup) return close();
    const trigger = button(
      "fbAccounts",
      "light-primary",
      () => {
        if (opened) close();
        else {
          opened = true;
          render();
        }
      },
      "message-text"
    );
    trigger.setAttribute("aria-controls", area.id);
    toggle = trigger;
    trigger.setAttribute("aria-expanded", String(opened));
    tools.append(trigger);
    list.append(area);
    if (!opened) close();
    else if (!editing || revision !== snapshot().facebookSetup.revision) render();
  }
  close();
  return { mount, close };
};
