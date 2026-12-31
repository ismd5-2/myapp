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
  // Only parse an explicit paste into the masked field. Never read browser storage.
  function bindSession(input, account, label, encrypted) {
    const hint = el("div", t("fbJsonHint"), "form-text text-break");
    input.parentElement.append(hint);
    let autoId = "",
      autoLabel = "",
      imported;
    const clearId = () => {
      if (autoId && account.value === autoId) account.value = "";
      if (autoLabel && label.value === autoLabel) label.value = "";
      autoId = autoLabel = "";
      imported = null;
    };
    const fill = () => {
      if (!imported) return;
      const required = encrypted.checked && !encrypted.disabled ? ["c_user", "xs", "datr", "fr"] : ["c_user", "xs"];
      const valid = required.every(key => imported.has(key));
      const session = valid ? required.map(key => key + "=" + imported.get(key)).join("; ") : "";
      input.value = session.length <= 8192 ? session : "";
      hint.textContent = t(input.value ? "fbJsonReady" : valid ? "fbJsonInvalid" : "fbE2eeCookies");
      if (!input.value) App.toast(hint.textContent, true);
    };
    encrypted.addEventListener("change", fill);
    const importSession = value => {
      clearId();
      input.value = "";
      hint.textContent = t("fbJsonHint");
      try {
        if (value.length > 131072) throw Error();
        const data = JSON.parse(value);
        const entries = Array.isArray(data) ? data : data?.cookies;
        if (!Array.isArray(entries) || entries.length > 256) throw Error();
        if (data.url != null) {
          // Some exports pass through a Markdown editor.
          const link = typeof data.url === "string" && /^\[(https:\/\/[^\]]+)\]\(\1\)$/.exec(data.url);
          const url = new URL(link ? link[1] : data.url);
          if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.port ||
            !/^(?:www\.|m\.|web\.)?facebook\.com$/.test(url.hostname)
          )
            throw Error();
        }
        const pair = new Map();
        for (const item of entries) {
          if (!["c_user", "xs"].includes(item?.name) && (encrypted.disabled || !["datr", "fr"].includes(item?.name)))
            continue;
          if (
            typeof item.domain !== "string" ||
            !/^\.?(?:(?:www|web|m)\.)?facebook\.com$/i.test(item.domain) ||
            (item.path != null && item.path !== "/") ||
            pair.has(item.name) ||
            typeof item.value !== "string" ||
            !/^[!-~]+$/.test(item.value) ||
            /[;,"\\]/.test(item.value) ||
            (item.expirationDate != null &&
              (!Number.isFinite(item.expirationDate) || item.expirationDate * 1000 <= Date.now()))
          )
            throw Error();
          pair.set(item.name, item.value);
        }
        const uid = pair.get("c_user");
        if (!uid || !/^[1-9]\d{0,24}$/.test(uid) || !pair.has("xs")) throw Error();
        if (account.value && account.value !== uid) return App.toast(t("fbIdMismatch"), true);
        imported = pair;
        if (!account.value) autoId = account.value = uid;
        if (!label.value) autoLabel = label.value = "Facebook " + uid.slice(-4);
        fill();
      } catch {
        App.toast(t("fbJsonInvalid"), true);
      }
    };
    input.addEventListener("paste", event => {
      const value = event.clipboardData?.getData("text/plain") || "";
      if (!/^\s*[\[{]/.test(value)) return;
      event.preventDefault();
      importSession(value);
    });
    input.addEventListener("input", () => {
      if (/^\s*[\[{]/.test(input.value)) return importSession(input.value);
      clearId();
      hint.textContent = t("fbJsonHint");
    });
    return () => {
      clearId();
      input.value = "";
      hint.textContent = t("fbJsonHint");
    };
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
      peers.required = false;
      peers.parentElement.querySelector("label").classList.remove("required");
      peers.parentElement.append(el("div", t("fbPeersHint"), "form-text"));
      const everyone = el("input", "", "form-check-input flex-shrink-0");
      everyone.type = "checkbox";
      everyone.id = "fb-allPeers";
      everyone.name = "allPeers";
      everyone.checked = !slot.configured || !!slot.allPeers;
      const audience = el("label", "", "channel-switch form-check form-check-custom form-switch");
      audience.append(everyone, el("span", t("fbAllPeers"), "form-check-label text-break"));
      const audienceHint = el("div", t("fbAudienceHint"), "form-text text-break");
      const manual = field(inputs, "bridgeSecret", "fbBridgeKey");
      const external = el("input", "", "form-check-input flex-shrink-0");
      external.type = "checkbox";
      external.id = "fb-external";
      external.checked = slot.configured && !slot.managed;
      const choice = el("label", "", "channel-switch form-check form-check-custom form-switch");
      choice.append(external, el("span", t("fbManual"), "form-check-label text-break"));
      const encrypted = el("input", "", "form-check-input flex-shrink-0");
      encrypted.id = "fb-e2ee";
      encrypted.type = "checkbox";
      encrypted.name = "e2ee";
      encrypted.checked = !!slot.e2ee;
      const resetSession = bindSession(cookie, account, label, encrypted);
      const mode = el("label", "", "channel-switch form-check form-check-custom form-switch");
      mode.append(encrypted, el("span", t("fbE2ee"), "form-check-label text-break"));
      form.append(choice, mode, audience, audienceHint);
      mode.append(el("span", t(data.e2eeAvailable ? "fbE2eeReady" : "fbE2eeMissing"), "form-text"));
      const toggle = () => {
        if (external.checked) resetSession();
        encrypted.disabled = external.checked || !data.e2eeAvailable;
        mode.classList.toggle("d-none", external.checked);
        everyone.disabled = external.checked;
        audience.classList.toggle("d-none", external.checked);
        audienceHint.hidden = external.checked;
        peers.disabled = peers.parentElement.hidden = external.checked || everyone.checked;
        if (external.checked) peers.value = "";
        for (const n of [manual, cookie]) {
          n.disabled = n === manual ? !external.checked : external.checked;
          n.parentElement.hidden = n.disabled;
          if (n.disabled) n.value = "";
        }
      };
      everyone.addEventListener("change", toggle);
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
          if (values.allPeers) values.allPeers = true;
          if (values.e2ee) values.e2ee = true;
          if (values.peers !== undefined)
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
    (page || slot.managed === false ? account : form.elements.session).focus({ preventScroll: true });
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
        if (managed) {
          detail("fbCheckedAt", date(item.checkedAt));
          detail("fbAudience", t(item.allPeers ? "fbAllPeers" : "fbSelectedPeers"));
          detail("fbMode", t(item.e2ee ? "fbEncrypted" : "fbStandard"));
        }
        detail(page ? "fbSeen" : "fbBridgeSeen", date(item.lastSeenAt));
      }
      body.append(details);
      if (!page && !managed) body.append(note("fbRemote", "info"));
      if (managed && item.e2ee && (state === "starting" || state === "checking")) body.append(note("fbGoWait", "info"));
      if (state === "failed")
        body.append(note(item.connectionIssue ? "fbIssue_" + item.connectionIssue : "fbRetry", "danger"));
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
      if (!client && !running && state === "failed" && item.connectionIssue === "auth")
        actions.append(button("fbReplace", "light-primary", () => edit(item), "pencil"));
      const openTools = (initial = "health") => {
        clear();
        editing = revision;
        window.renderFacebookTools({
          area,
          item,
          catalog: data.catalog,
          revision,
          initial,
          close: render,
          signal,
          live,
          t,
          el,
          box,
          button,
          note
        });
      };
      const chats = button("fbConversations", "light-primary", () => openTools("conversations"), "messages");
      const tools = button("fbTools", "light-primary", () => openTools(), "setting-2");
      chats.disabled = tools.disabled = state !== "online";
      if (tools.disabled) chats.title = tools.title = t("fbOffline");
      actions.append(chats, tools);
    }
    if (configured) {
      const api = button(
        "fbApiCenter",
        "light-primary",
        async () => {
          if (busy || !live()) return;
          clear();
          editing = revision;
          const slotHost = box("min-w-0");
          area.append(button("cancel", "light", render, "arrow-left"), slotHost);
          try {
            await import("/api/admin/assets/js/channel-api.js");
            if (live() && slotHost.isConnected)
              window.renderChannelApi(slotHost, {
                channel: "facebook",
                account: slot,
                label: [item.label, item.account].filter(Boolean).join(" · "),
                signal
              });
          } catch {
            if (live() && slotHost.isConnected) slotHost.append(note("failed", "danger"));
          }
        },
        "code"
      );
      actions.append(api);
    }
    if (configured && !invalid)
      actions.append(
        button(
          "fbAgent",
          "light-primary",
          () => {
            clear();
            editing = revision;
            window.renderFacebookAgent({
              area,
              item,
              revision,
              close: render,
              signal,
              live,
              t,
              el,
              box,
              button,
              note,
              date
            });
          },
          "technology-4"
        )
      );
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
      if (managed && !client && !running)
        items.push({
          label: t(item.allPeers ? "fbRestorePeers" : "fbAllowAll"),
          action: () =>
            act({
              confirm: item.allPeers ? "fbRestoreConfirm" : "fbAllConfirm",
              success: "fbAudienceSaved",
              perform: () => request("POST", { action: "audience", slot, channel, revision, values: !item.allPeers })
            })
        });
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
