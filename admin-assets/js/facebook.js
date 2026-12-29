"use strict";
window.renderFacebook = (panel, active) => {
  const t = key => App.t(["mcp", key].join("."));
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
  };
  const box = cls => el("div", "", cls);
  const icon = name => {
    const i = el("i", "", "ki-outline ki-" + name + " fs-3");
    i.setAttribute("aria-hidden", "true");
    return i;
  };
  const row = "d-flex flex-wrap align-items-center justify-content-between gap-3";
  const wrap = "text-break text-wrap";
  const root = box("channel-console");
  root.dataset.facebook = "accounts";
  const controller = new AbortController();
  const { signal } = controller;
  const live = () => !signal.aborted && active() && root.isConnected;
  const request = async (method = "GET", body) =>
    (await App.request("/api/admin/core/mcp/facebook/accounts", { method, body, signal })).data;
  const date = value => (value ? App.formatDateTime(value) : t("never"));
  const copy = value => App.copyText(value, { isActive: live });
  function button(key, style, run, glyph) {
    const node = el("button", t(key), "btn btn-sm btn-" + style + " text-wrap");
    node.type = "button";
    node.style.scrollMarginTop = "7rem";
    node.dataset.fbAction = key;
    if (glyph) node.prepend(icon(glyph));
    if (run) node.addEventListener("click", run);
    return node;
  }
  function line(key, value, code = false) {
    const item = box("min-w-0");
    item.append(
      el("div", t(key), "fs-7 fw-semibold text-gray-600 mb-1"),
      el("div", value, "text-gray-900 " + wrap + (code ? " font-monospace fs-7" : " fw-semibold"))
    );
    return item;
  }
  function note(key, tone = "warning") {
    const n = box("channel-note channel-note-" + tone);
    n.append(icon("information-2"), el("span", t(key)));
    return n;
  }
  function channelTitle(channel) {
    const title = box("channel-profile");
    const labels = box("min-w-0");
    labels.append(
      el("h4", t(channel === "page" ? "fbPages" : "fbAccounts"), "fs-5 mb-1"),
      el("span", t(channel === "page" ? "fbPageType" : "fbPersonalType"), "fs-7 text-gray-600")
    );
    title.append(icon(channel === "page" ? "flag" : "user"), labels);
    return title;
  }

  const area = box("d-flex flex-column gap-5 min-w-0");
  root.append(area);
  panel.replaceChildren(root);
  let data,
    editing,
    busy = false,
    reading = false,
    queued = false;
  function clear() {
    App.ui.unmount(area);
    area.querySelector("form")?.reset();
    area.replaceChildren();
    editing = null;
  }
  async function act({ confirm, success, perform }) {
    if (!live() || busy) return;
    busy = true;
    area.setAttribute("aria-busy", "true");
    try {
      if (confirm && (!(await App.confirm(t(confirm))) || !live())) return;
      if (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !live()) return;
      await perform();
      if (live()) App.toast(t(success));
    } catch (error) {
      if (live()) App.toast(error.message || t("failed"), true);
    } finally {
      busy = false;
      area.removeAttribute("aria-busy");
      if (live()) refresh();
    }
  }
  function edit(slot) {
    const { channel } = slot;
    clear();
    editing = data.setup.revision;
    const form = el("form", "", "card card-flush channel-card channel-editor");
    form.autocomplete = "off";
    const page = channel === "page";
    form.append(channelTitle(channel), note(page ? "fbPageHelp" : "fbBridgeHelp", "info"));
    if (slot.configured) form.append(note("fbReplaceHelp"));
    const identity = box("channel-fields");
    const inputs = box("channel-fields");
    form.append(identity);
    function field(parent, name, title, type = "password") {
      const wrap = box("min-w-0");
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
    const label = field(identity, "label", "fbLabel", "text");
    label.removeAttribute("inputmode");
    label.maxLength = 60;
    label.removeAttribute("pattern");
    label.value = slot.label || "";
    const account = field(identity, "account", page ? "fbPageId" : "fbPersonalId", "text");
    if (page) {
      field(inputs, "token", "fbPageToken");
      field(inputs, "appSecret", "fbAppSecret");
      field(inputs, "verify", "fbVerify");
    } else {
      const cookie = field(inputs, "session", "fbSession");
      cookie.maxLength = 8192;
      cookie.minLength = 8;
      const peers = field(inputs, "peers", "fbPeers", "text");
      peers.removeAttribute("pattern");
      peers.removeAttribute("inputmode");
      peers.maxLength = 2700;
      peers.parentElement.append(el("div", t("fbPeersHint"), "form-text"));
      const manual = field(inputs, "bridgeSecret", "fbBridgeKey");
      const external = el("input", "", "form-check-input flex-shrink-0");
      external.type = "checkbox";
      external.id = "fb-external";
      external.checked = slot.configured && !slot.managed;
      const choice = el("label", "", "channel-switch form-check form-check-custom form-switch");
      choice.append(external, el("span", t("fbManual"), "form-check-label text-break"));
      form.append(choice);
      const toggle = () => {
        for (const n of [manual, cookie, peers]) {
          n.disabled = n === manual ? !external.checked : external.checked;
          n.parentElement.hidden = n.disabled;
          if (n.disabled) n.value = "";
        }
      };
      external.addEventListener("change", toggle);
      toggle();
    }
    const notifyLabel = el("label", "", "channel-switch form-check form-check-custom form-switch");
    const notify = el("input", "", "form-check-input flex-shrink-0");
    notify.type = "checkbox";
    notify.id = "fb-notifications";
    notifyLabel.append(notify, el("span", t("fbEvents"), "form-check-label text-break"));
    const events = el("fieldset", "", "channel-fields");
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
    const actions = box("channel-footer d-flex flex-wrap justify-content-end gap-3");
    const submit = button("fbSave", "primary");
    submit.type = "submit";
    actions.append(button("cancel", "light", render), submit);
    form.append(inputs, el("div", t("fbSecrets"), "fs-7 text-gray-600 text-break"), notifyLabel, events, actions);
    const expected = editing;
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      act({
        success: "fbSaved",
        perform: async () => {
          if (!form.isConnected || expected !== data?.setup?.revision) throw new Error(t("stale"));
          const values = Object.fromEntries(new FormData(form));
          if (notify.checked) values.notify = { url: values.url, key: values.key };
          delete values.url;
          delete values.key;
          if (values.peers)
            values.peers = values.peers
              .trim()
              .split(/[,\s]+/)
              .filter(Boolean);
          await request("POST", {
            channel,
            slot: slot.slot,
            action: slot.slot ? "save" : "add",
            revision: expected,
            values
          });
          clear();
        }
      });
    });
    area.append(form);
    account.focus({ preventScroll: true });
    form.scrollIntoView({ block: "start" });
  }
  function card(item) {
    const { external, revision } = data.setup;
    const { slot, channel, configured, invalid, managed, running, state } = item;
    const page = channel === "page";
    const client = data.clients.find(c => c.facebookChannel === slot);
    const body = el("article", "", "channel-account");
    body.dataset.fbSlot = slot;
    const head = box(row);
    const status = invalid
      ? "fbError"
      : managed
        ? "fbState_" + state
        : page && item.verifiedAt
          ? "fbVerifiedState"
          : "fbSavedState";
    const tone =
      invalid || state === "failed"
        ? "danger"
        : state === "online" || state === "checked" || item.verifiedAt
          ? "success"
          : "secondary";
    const badge = el("span", t(status), "badge text-wrap badge-light-" + tone);
    badge.dataset.fbState = status;
    head.append(el("h5", item.label || t(page ? "fbPageId" : "fbPersonalId"), "fs-5 mb-0 text-break"), badge);
    body.append(head);
    if (configured) {
      const details = box("channel-details");
      const detail = (key, value) => {
        const cell = line(key, value);
        details.append(cell);
      };
      detail(page ? "fbPageId" : "fbPersonalId", item.account);
      detail("fbBound", client?.name || t("fbUnbound"));
      if (!external) {
        if (page) detail("fbVerified", date(item.verifiedAt));
        if (managed) detail("fbCheckedAt", date(item.checkedAt));
        detail(page ? "fbSeen" : "fbBridgeSeen", date(item.lastSeenAt));
      }
      body.append(details);
      if (!page && !managed) body.append(note("fbRemote", "info"));
      if (state === "failed") body.append(note("fbRetry", "danger"));
      if (client) body.append(el("div", t("fbPermissions"), "fs-7 text-gray-600 text-break"));
    }
    const actions = box("channel-footer d-flex flex-wrap align-items-center gap-2 mt-auto");
    const post = (action, success, confirm) =>
      act({ success, confirm, perform: () => request("POST", { action, slot, channel, revision }) });
    if (managed && !external) {
      actions.append(
        running
          ? button("fbStop", "light-danger", () => post("stop", "fbStopped", "fbStopConfirm"), "cross-circle")
          : button("fbStart", "primary", () => post("start", "fbStarting"), "play")
      );
      const check = button("fbCheck", "light-primary", () => post("check", "fbCheckSent"), "verify");
      check.disabled = state === "checking" || state === "starting";
      actions.append(check);
    }
    if (configured && !client && data.enabled && data.origin)
      actions.append(
        button(
          "fbRegister",
          "light-primary",
          () => App.navigate("/admin?tab=core&coreTab=mcp#facebook-register=" + slot),
          "plus"
        )
      );
    if (!external) {
      const items = [];
      if (configured && !client && !running) items.push({ label: t("fbReplace"), action: () => edit(item) });
      if (client) items.push({ label: t("fbOpenMcp"), action: () => App.navigate("/admin?tab=core&coreTab=mcp") });
      if (items.length) items.push({ divider: true });
      items.push({ label: t("fbRemove"), danger: true, action: () => post("remove", "fbRemoved", "fbConfirmRemove") });
      actions.append(App.actionMenu(items, { label: t("actions") }));
    }
    body.append(actions);
    return body;
  }
  function render() {
    clear();
    const heading = box("channel-toolbar");
    const intro = box("channel-profile");
    intro.append(icon("facebook"), el("p", t("fbIntro"), "m-0 text-break"));
    const tools = box("d-flex flex-wrap gap-2");
    tools.append(
      button("reload", "light", refresh, "arrows-circle"),
      button("fbOpenMcp", "light-primary", () => App.navigate("/admin?tab=core&coreTab=mcp"), "arrow-up-right")
    );
    heading.append(intro, tools);
    area.append(heading);
    const { external, channels } = data.setup;
    if (external) area.append(note("fbExternal", "info"));
    if (!data.enabled) area.append(note("fbInactive"));
    const groups = box("channel-groups");
    area.append(groups);
    for (const channel of ["personal", "page"]) {
      const page = channel === "page";
      const entries = channels.filter(c => c.channel === channel && (c.configured || c.invalid));
      const group = el("section", "", "card card-flush channel-card");
      group.dataset.fbChannel = channel;
      const header = box(row);
      const title = channelTitle(channel);
      title.querySelector("h4").append(el("span", String(entries.length), "ms-2 badge badge-light-primary"));
      header.append(title);
      if (!external)
        header.append(button(page ? "fbAddPage" : "fbAddPersonal", "primary", () => edit({ channel }), "plus"));
      group.append(header);
      if (entries.length) {
        const grid = box("channel-accounts");
        for (const item of entries) grid.append(card(item));
        group.append(grid);
      } else {
        const empty = box("channel-empty");
        empty.append(icon(page ? "route" : "messages"), el("p", t(page ? "fbEmptyPage" : "fbEmptyPersonal"), "mb-0"));
        group.append(empty);
      }
      if (data.origin && (page || entries.some(c => !c.managed && c.configured))) {
        const address = data.origin + (page ? "/api/integrations/facebook/webhook" : "");
        const path = box("channel-path");
        path.append(
          line(page ? "fbWebhook" : "fbOrigin", address, true),
          button("fbCopy", "light-primary", () => copy(address), "copy")
        );
        group.append(path);
      }
      groups.append(group);
      if (entries.length > 1) groups.classList.add("has-many");
    }
    App.ui.mount(area);
  }
  async function refresh() {
    if (!live()) return;
    if (busy || reading || area.querySelector(".dropdown-menu.show")) {
      queued = true;
      return;
    }
    reading = true;
    queued = false;
    try {
      const next = await request();
      if (!live()) return;
      if (busy) {
        queued = true;
        return;
      }
      data = next;
      if (!editing || editing !== data.setup.revision) render();
    } catch (err) {
      if (live()) {
        clear();
        area.append(note("failed", "danger"), button("reload", "light", refresh));
        App.toast(err.message || t("failed"), true);
      }
    } finally {
      reading = false;
      if (queued && live() && !busy) refresh();
    }
  }
  area.addEventListener("hidden.bs.dropdown", () => {
    if (queued) refresh();
  });
  const socket = App.socket;
  const permissions = () => {
    clear();
    refresh();
  };
  socket?.on("permissions:changed", permissions);
  for (const event of ["mcp:changed", "connect"]) socket?.on(event, refresh);
  area.append(el("div", t("loading"), "p-5 text-gray-600"));
  refresh();
  return () => {
    controller.abort();
    socket?.off("permissions:changed", permissions);
    for (const event of ["mcp:changed", "connect"]) socket?.off(event, refresh);
    clear();
    root.remove();
  };
};
