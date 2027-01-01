"use strict";

window.renderWebsiteNotifications = async (ctx, { w, wn, countCharacters, labelled }) => {
  const { App, button, hasGrant, heading, input, node, note, panel, request, select, words } = ctx;
  // Both composers use text nodes, so the preview cannot execute pasted HTML.
  function messagePreview() {
    const card = node("aside", "", "card bg-light border border-gray-200 h-100");
    card.dataset.notificationPreview = "1";
    const body = node("div", "", "card-body p-5");
    const badge = node("span", App.t("notice_editor.preview"), "badge badge-light-primary mb-4");
    const sender = node("div", "", "text-muted fs-7 mb-2 text-break");
    const title = node("h3", "", "fw-bold fs-4 text-break");
    const message = node("div", "", "text-gray-700 text-break lh-lg");
    message.style.whiteSpace = "pre-wrap";
    const destination = node("div", "", "text-muted fs-7 mt-4 text-break");
    body.append(
      node("h4", App.t("notice_editor.preview"), "fs-6 fw-semibold text-gray-700 mb-4"),
      badge,
      sender,
      title,
      message,
      destination
    );
    card.append(body);
    return {
      card,
      update(values) {
        sender.textContent = values.sender || "";
        title.textContent = values.title || App.t("site_announcement.default_title");
        message.textContent = values.message || App.t("notice_editor.preview_empty");
        destination.textContent = values.url || "";
        badge.textContent = values.status || App.t("notice_editor.preview");
        badge.className = "badge badge-light-" + (values.type || "primary") + " mb-4";
      }
    };
  }

  panel.replaceChildren();
  heading(App.t("frontend.website.send_notification"));
  panel.append(node("p", App.t("notice_editor.delivery_help"), "text-muted mb-6"));
  const columns = node("div", "", "row g-6");
  const editorCol = node("div", "", "col-12 col-xl-8");
  const previewCol = node("div", "", "col-12 col-xl-4");
  const card = node("div", "", "card border border-gray-200");
  const form = node("form", "", "card-body p-5 p-lg-7");
  form.dataset.notificationComposer = "1";
  const preview = messagePreview();
  const search = input("");
  search.placeholder = App.t("frontend.website.name_username_or_email");
  const searchRow = node("div", "", "d-flex flex-wrap gap-3 align-items-end mb-5");
  const searchField = labelled(words.search, search);
  searchField.className = "flex-grow-1";
  const recipients = node("select", "", "form-select");
  const canSearch = hasGrant("users.read");
  const chosen = node("div", "", "website-review");
  chosen.hidden = true;
  const controlsRow = node("div", "", "d-flex flex-wrap align-items-center gap-2");
  const previous = button(App.t("frontend.language_editor.previous"), () => findUsers(page - 1));
  const next = button(App.t("frontend.language_editor.next"), () => findUsers(page + 1));
  let page = 1,
    query = "",
    total = 0;
  const limit = 50;
  controlsRow.append(previous, next);
  const updateRecipient = () => {
    chosen.hidden = !recipients.value;
    chosen.textContent =
      App.t("frontend.admin_operations.recipient") + " · " + (recipients.selectedOptions[0]?.textContent || "");
  };
  recipients.addEventListener("change", updateRecipient);
  recipients.required = true;
  const searchStatus = node("div", "", "text-muted fs-7 mb-4");
  searchStatus.setAttribute("role", "status");
  let searchVersion = 0;
  let sending = false;
  const category = select(["system", "messages"], "system");
  category.options[0].textContent = App.t("notice_editor.system_sender");
  category.options[1].textContent = App.t("notice_editor.admin_sender");
  const typeLabels = {
    info: App.t("notice_editor.type_info"),
    success: App.t("notice_editor.type_success"),
    warning: App.t("notice_editor.type_warning"),
    danger: App.t("notice_editor.type_danger")
  };
  const type = select(["info", "success", "warning", "danger"], "info");
  for (const option of type.options) option.textContent = typeLabels[option.value];
  const title = input("");
  if (!App.adminEditorUnlimited) title.maxLength = 160;
  title.required = true;
  const messageInput = node("textarea", "", "form-control");
  messageInput.rows = 6;
  if (!App.adminEditorUnlimited) messageInput.maxLength = 2000;
  messageInput.required = true;
  const url = input("/");
  if (!App.adminEditorUnlimited) url.maxLength = 500;
  url.placeholder = "/profile";
  const titleCount = countCharacters(title, 160);
  const messageCount = countCharacters(messageInput, 2000);
  const updatePreview = () => {
    title.setCustomValidity(title.value && !title.value.trim() ? App.t("errors.validation") : "");
    messageInput.setCustomValidity(
      messageInput.value && !messageInput.value.trim() ? App.t("notice_editor.content_required") : ""
    );
    const path = url.value.trim() || "/";
    url.setCustomValidity(
      !path.startsWith("/") || path.startsWith("//") || /[\\\x00-\x20\x7f]/.test(path)
        ? App.t("notice_editor.invalid_path")
        : ""
    );
    preview.update({
      sender: category.selectedOptions[0]?.textContent,
      title: title.value.trim(),
      message: messageInput.value.trim(),
      url: path,
      type: type.value,
      status: typeLabels[type.value]
    });
  };
  for (const control of [category, type, title, messageInput, url]) control.addEventListener("input", updatePreview);
  updatePreview();
  const searchButton = button(words.search, () => findUsers(), "btn btn-light-primary btn-sm");
  searchRow.append(searchField, searchButton);
  let attempted = null;
  const role = select(["single", "user", "moderator", "admin"], "single");
  for (const option of role.options) option.textContent = wn(option.value);
  const scheduled = input("", "datetime-local");
  scheduled.type = "datetime-local";
  scheduled.className = "form-control";
  if (canSearch && hasGrant("users.write")) form.append(labelled(wn("recipient"), role));
  if (canSearch) form.append(labelled(wn("schedule"), scheduled));
  const individual = node("div");
  individual.append(
    searchRow,
    searchStatus,
    controlsRow,
    labelled(App.t("frontend.admin_operations.recipient"), recipients),
    chosen
  );
  form.append(individual);
  const audienceNote = node("p", wn("group"), "text-muted");
  form.append(audienceNote);
  const selectAudience = () => {
    const group = role.value !== "single";
    individual.hidden = group;
    audienceNote.hidden = !group;
    recipients.required = !group;
  };
  role.addEventListener("change", selectAudience);
  selectAudience();
  const options = node("div", "", "row g-4");
  for (const [caption, control] of [
    ["notice_editor.sender", category],
    ["notice_editor.type", type]
  ]) {
    const col = node("div", "", "col-12 col-md-6");
    col.append(labelled(App.t(caption), control));
    options.append(col);
  }
  const titleField = labelled(App.t("addons.public_note_title"), title);
  titleField.append(titleCount.counter);
  const messageField = labelled(App.t("frontend.security_defense.message"), messageInput);
  messageField.append(messageCount.counter);
  form.append(options, titleField, messageField, labelled(App.t("frontend.website.path_within_this_website"), url));
  const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-3 mt-6");
  const send = node("button", App.t("frontend.website.send_notification"), "btn btn-primary btn-sm");
  send.type = "submit";
  let sentPath = url.value;
  App.addNavigationGuard?.(
    () =>
      !form.isConnected ||
      (!title.value && !messageInput.value && !scheduled.value && url.value === sentPath) ||
      App.confirm(App.t("profile.discard_changes"))
  );
  actions.append(send);
  form.append(actions);
  card.append(form);
  editorCol.append(card);
  previewCol.append(preview.card);
  columns.append(editorCol, previewCol);
  panel.append(columns);
  const deliveryHistory = node("details", "", "website-review mt-6");
  const deliveryRows = node("div", "", "d-grid gap-3");
  const reload = button(wn("reload"), async () => {
    reload.disabled = true;
    try {
      const items = await request("/api/admin/notifications/history");
      deliveryRows.replaceChildren();
      if (!items.length) deliveryRows.append(node("p", wn("empty")));
      for (const item of items) {
        const row = node("div", "", "border-top pt-3 text-break");
        row.append(
          node("strong", item.title),
          node(
            "div",
            [
              App.formatDateTime(item.runAt),
              wn(item.role || "single"),
              wn(item.status),
              wn("processed", { done: item.processed, total: item.total }),
              item.skipped ? wn("skipped", { count: item.skipped }) : ""
            ]
              .filter(Boolean)
              .join(" · ")
          )
        );
        if (item.status === "pending")
          row.append(
            button(wn("cancel"), async () => {
              if (!(await App.confirm(wn("cancel") + " · " + item.title)) || !form.isConnected) return;
              try {
                await request("/api/admin/notifications/" + item.id + "/cancel", { method: "POST", body: {} });
                reload.click();
              } catch (e) {
                note(e.message, true);
              }
            })
          );
        deliveryRows.append(row);
      }
    } catch (e) {
      note(e.message, true);
    } finally {
      reload.disabled = false;
    }
  });
  deliveryHistory.append(node("summary", wn("deliveries"), "fw-bold cursor-pointer"), reload, deliveryRows);
  panel.append(deliveryHistory);

  const syncSearch = () => {
    previous.disabled = page <= 1;
    next.disabled = page * limit >= total;
    searchButton.disabled = recipients.disabled = send.disabled = !canSearch;
  };
  async function findUsers(target) {
    if (sending || !canSearch || target < 1) return;
    const term = target ? query : search.value.trim();
    target ||= 1;
    const name = recipients.selectedOptions[0]?.textContent;
    previous.disabled = next.disabled = true;
    const version = ++searchVersion;
    const selected = recipients.value;
    searchButton.disabled = true;
    recipients.disabled = true;
    send.disabled = true;
    searchStatus.textContent = App.t("notice_editor.searching");
    try {
      const result = await request(
        "/api/admin/users?limit=" + limit + "&page=" + target + "&q=" + encodeURIComponent(term)
      );
      if (version !== searchVersion || !panel.contains(form)) return;
      page = target;
      query = term;
      total = result.total;
      recipients.replaceChildren();
      const placeholder = node("option", App.t("frontend.website.choose_recipient"));
      placeholder.value = "";
      recipients.append(placeholder);
      for (const user of result.items) {
        const option = node("option", (user.name || user.username) + " · " + user.email);
        option.value = user._id;
        recipients.append(option);
      }
      if (selected) {
        if (![...recipients.options].some(option => option.value === selected))
          recipients.add(new Option(name, selected));
        recipients.value = selected;
      }
      window.jQuery?.(recipients).trigger("change.select2");
      updateRecipient();
      searchStatus.textContent = total
        ? w("results", { start: (page - 1) * limit + 1, end: (page - 1) * limit + result.items.length, total })
        : App.t("notice_editor.no_users");
    } catch (error) {
      if (version === searchVersion && panel.contains(form)) {
        searchStatus.textContent = App.t("notice_editor.search_failed");
        note(error.message, true);
      }
    } finally {
      if (version === searchVersion) {
        syncSearch();
      }
    }
  }
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!searchButton.disabled) findUsers();
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (sending || send.disabled || !canSearch) return;
    updatePreview();
    if (!form.reportValidity()) return;
    const group = role.value !== "single";
    if (
      scheduled.value &&
      (!Number.isFinite(App.siteTime.parseInput(scheduled.value)) ||
        App.siteTime.parseInput(scheduled.value) <= Date.now())
    )
      return note(wn("invalid"), true);
    const draft = {
      role: group ? role.value : "",
      runAt: scheduled.value ? App.siteTime.inputISO(scheduled.value) : null,
      userId: group ? undefined : recipients.value,
      category: category.value,
      type: type.value,
      title: title.value.trim(),
      message: messageInput.value.trim(),
      url: url.value.trim() || "/"
    };
    let recipient = recipients.selectedOptions[0]?.textContent || "";
    const signature = JSON.stringify(draft);
    if (attempted?.signature !== signature) attempted = { signature, id: crypto.randomUUID() };
    draft.requestId = attempted.id;
    sending = true;
    const controls = [...form.querySelectorAll("input, select, textarea, button")];
    controls.forEach(control => {
      control.disabled = true;
    });
    try {
      if (group) {
        if (!(await App.ensureRecentAuth()) || !form.isConnected) return;
        const info = await request("/api/admin/notifications/audience?role=" + encodeURIComponent(draft.role));
        draft.stamp = info.stamp;
        recipient = wn(draft.role) + " · " + wn("recipients", { count: info.total });
      }
      if (draft.runAt) recipient += " · " + App.formatDateTime(draft.runAt);
      if (!form.isConnected) return;
      if (
        !(await App.confirm(
          App.t("notice_editor.confirm_send", { recipient }) +
            " · " +
            [category.selectedOptions[0].textContent, typeLabels[draft.type], draft.title, draft.url].join(" · ")
        ))
      )
        return;
      if (!panel.contains(form)) return;
      await request("/api/admin/notifications", { method: "POST", body: draft });
      if (!panel.contains(form)) return;
      note(wn("queued"));
      attempted = null;
      scheduled.value = "";
      if (deliveryHistory.open) reload.click();
      sentPath = url.value;
      title.value = "";
      messageInput.value = "";
      titleCount.update();
      messageCount.update();
      updatePreview();
    } catch (error) {
      if (panel.contains(form)) note(error.message, true);
    } finally {
      sending = false;
      controls.forEach(control => (control.disabled = false));
      syncSearch();
    }
  });
  syncSearch();
  if (canSearch) await findUsers();
  else {
    search.disabled = true;
    searchStatus.textContent = w("recipient_access");
    controlsRow.replaceChildren();
  }
};
