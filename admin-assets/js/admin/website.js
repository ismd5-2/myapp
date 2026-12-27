"use strict";
(() => {
  window.AdminModuleRegistry.define("website", ctx => {
    const App = ctx.App;
    const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
    const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
    const vi = ctx.vi;
    const words = ctx.words;
    const root = ctx.root;
    const panel = ctx.panel;
    const node = ctx.node;
    const button = ctx.button;
    const input = ctx.input;
    const select = ctx.select;
    const cell = ctx.cell;
    const table = ctx.table;
    const field = ctx.field;
    const request = ctx.request;
    const note = ctx.note;
    const perform = ctx.perform;
    const heading = ctx.heading;
    const empty = ctx.empty;
    const formatted = ctx.formatted;
    const valueText = ctx.valueText;
    const parseValue = ctx.parseValue;
    const durationText = ctx.durationText;
    const hasGrant = ctx.hasGrant;
    const show = ctx.show;
    const loadScript = ctx.loadScript;
    const loadScripts = ctx.loadScripts;
    const TABLE_PAGE_SIZE = ctx.TABLE_PAGE_SIZE;
    let configsCleanup = null;
    let configsGeneration = 0;
    let layoutCleanup = null;
    let layoutGeneration = 0;
    let errorPagesCleanup = null;
    let disposed = false;
    const formDrafts = [];
    let unregisterTableGuard;
    const imageTasks = new Set();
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

    function countCharacters(control, max) {
      const counter = node("div", "", "form-text text-end");
      if (App.adminEditorUnlimited) {
        control.removeAttribute("maxlength");
        counter.hidden = true;
        return { counter, update: () => control.removeAttribute("maxlength") };
      }
      counter.dataset.characterCount = "1";
      const update = () => {
        counter.textContent = App.t("notice_editor.characters", {
          count: control.value.length,
          max: typeof max === "function" ? max() : max
        });
      };
      control.addEventListener("input", update);
      update();
      return { counter, update };
    }

    function labelled(caption, control) {
      const wrapper = node("div", "", "mb-5");
      const label = node("label", caption, "form-label fw-semibold d-block");
      label.append(control);
      wrapper.append(label);
      return wrapper;
    }

    async function configs() {
      const generation = ++configsGeneration;
      configsCleanup?.();
      configsCleanup = null;
      await loadScript("/api/admin/assets/js/admin/config-center.js");
      if (disposed || !ctx.isActive("configs") || generation !== configsGeneration) return;
      const cleanup = await window.renderConfigCenter(panel, ctx);
      if (disposed || !ctx.isActive("configs") || generation !== configsGeneration) cleanup?.();
      else configsCleanup = cleanup;
      return configsCleanup;
    }

    async function settingsView(render) {
      const host = node("div");
      panel.replaceChildren(host);
      async function load() {
        host.replaceChildren(node("p", App.t("frontend.admin.loading_admin_module"), "text-muted"));
        try {
          await render(host);
          if (!disposed && host.isConnected) App.adminUI?.refresh(host);
        } catch (error) {
          if (!disposed && host.isConnected)
            host.replaceChildren(node("p", error.message || words.failed, "text-danger"), button(w("retry"), load));
        }
      }
      await load();
    }

    function historyPanel(scope, host, fields) {
      const fieldName = key => fields[key].labels?.[0]?.textContent || key;
      const details = node("details", "", "website-review");
      const list = node("div", "", "d-grid gap-3");
      const load = button(wn("reload"), async () => {
        load.disabled = true;
        try {
          const entries = await request("/api/admin/site-settings/history");
          if (disposed) return;
          list.replaceChildren();
          for (const entry of entries.filter(e => e.scope === scope)) {
            const changed = entry.changed.filter(key => Object.hasOwn(fields, key));
            if (!changed.length) continue;
            const row = node("div", "", "border-top pt-3");
            const preview = node("div", "", "text-break");
            const inspect = button(wn("review"), async () => {
              inspect.disabled = true;
              try {
                const snapshot = await request("/api/admin/site-settings/history/" + entry._id);
                const keys = snapshot.changed.filter(key => Object.hasOwn(fields, key));
                preview.replaceChildren(node("strong", wn("previous")));
                for (const key of keys) {
                  const val = snapshot.previous[key];
                  preview.append(
                    node(
                      "p",
                      fieldName(key) +
                        " · " +
                        (typeof val === "boolean"
                          ? App.t(val ? "notice_editor.enabled" : "notice_editor.disabled")
                          : String(val)),
                      "mb-1 text-break"
                    )
                  );
                }
                if (hasGrant("settings.write"))
                  preview.append(
                    button(wn("restore"), async () => {
                      if (!(await App.confirm(wn("restoreHint"))) || disposed) return;
                      for (const key of keys) {
                        let input = fields[key];
                        const value = snapshot.previous[key];
                        if (key === "pageLoader")
                          input = Array.from(host.querySelectorAll('[name="sitePageLoaderMode"]')).find(
                            el => el.value === value
                          );
                        if (!input) continue;
                        if (key === "timeZone" && !Array.from(input.options).some(option => option.value === value))
                          input.add(new Option(value, value));
                        if (input.type === "checkbox") input.checked = value;
                        else if (input.type === "radio") input.checked = true;
                        else input.value = value;
                        for (const event of ["input", "change"])
                          input.dispatchEvent(new Event(event, { bubbles: true }));
                        if (input.tagName === "SELECT") window.jQuery?.(input).trigger("change.select2");
                      }
                      details.open = false;
                      host.scrollIntoView({ block: "start" });
                    })
                  );
              } catch (e) {
                App.toast(e.message, true);
              } finally {
                inspect.disabled = false;
              }
            });
            row.append(
              node("span", App.formatDateTime(entry.at) + " · " + changed.map(fieldName).join(", "), "me-3 text-break"),
              inspect,
              preview
            );
            list.append(row);
          }
          if (!list.childElementCount) list.append(node("p", wn("empty")));
        } catch (e) {
          App.toast(e.message, true);
        } finally {
          load.disabled = false;
        }
      });
      details.append(
        node("summary", wn("history"), "fw-bold cursor-pointer"),
        node("p", wn("recent"), "text-muted mt-3"),
        load,
        list
      );
      host.append(details);
    }

    async function siteTime(host) {
      const data = await request("/api/admin/site-settings");
      if (disposed || !host.isConnected) return;
      let websiteRevision = data.websiteRevisions.general;
      const form = node("form", "", "card border border-gray-200 shadow-sm");
      const body = node("div", "", "card-body p-5 p-lg-8");
      const grid = node("div", "", "row g-5");
      const timeZone = select(
        [...new Set(["UTC", App.siteTime.defaultZone, data.timeZone, ...(Intl.supportedValuesOf?.("timeZone") || [])])],
        data.timeZone
      );
      const dateTimeFormat = select(App.siteTime.formats, data.dateTimeFormat);
      for (const [control, caption, id] of [
        [timeZone, App.t("frontend.website.time_zone"), "site-time-zone"],
        [dateTimeFormat, App.t("frontend.website.date_time_format"), "site-date-time-format"]
      ]) {
        control.id = id;
        control.className = "form-select";
        control.dataset.uiSelect = control === timeZone ? "search" : "";
        const column = node("div", "", "col-12 col-md-6");
        const label = node("label", caption, "form-label fw-semibold");
        label.htmlFor = id;
        column.append(label, control);
        grid.append(column);
      }
      const timePreview = node("div", "", "bg-light-primary text-primary fw-semibold rounded p-4 mt-5 text-break");
      timePreview.setAttribute("aria-live", "polite");

      const showTime = () => {
        timePreview.textContent = App.t("frontend.website.time_preview", {
          time: App.siteTime.formatDateTime(Date.now(), {
            timeZone: timeZone.value,
            dateTimeFormat: dateTimeFormat.value
          })
        });
      };
      timeZone.addEventListener("change", showTime);
      dateTimeFormat.addEventListener("change", showTime);
      showTime();

      const actions = node("div", "", "d-flex justify-content-end mt-6");
      const save = node("button", words.save, "btn btn-primary");
      save.type = "submit";
      save.dataset.siteSettingsSave = "siteTime";
      save.disabled = timeZone.disabled = dateTimeFormat.disabled = !hasGrant("settings.write");
      actions.append(save);
      body.append(node("h2", App.t("admin_navigation.site_time"), "fs-3 mb-6"), grid, timePreview, actions);
      form.append(body);
      host.replaceChildren(form);
      historyPanel("general", host, { timeZone, dateTimeFormat });
      const draft = App.watchFormDraft?.(form);
      if (draft) formDrafts.push(draft);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (save.disabled || !hasGrant("settings.write")) return;
        const checkpoint = draft?.checkpoint();
        save.disabled = true;
        try {
          const response = await request("/api/admin/site-settings", {
            method: "PUT",
            body: { websiteRevision, timeZone: timeZone.value, dateTimeFormat: dateTimeFormat.value }
          });
          websiteRevision = response.websiteRevisions.general;
          config.site.timeZone = response.timeZone;
          config.site.dateTimeFormat = response.dateTimeFormat;
          draft?.markClean(checkpoint);
          App.toast(words.saved);
        } catch (error) {
          App.toast(error.message || words.failed, true);
        } finally {
          save.disabled = false;
        }
      });
    }

    async function smtpSettings(smtpPane) {
      const smtpData = await request("/api/admin/smtp");
      if (disposed || !smtpPane.isConnected) return;
      const smtpForm = document.createElement("form");
      smtpForm.dataset.editModal = "admin.edit";
      const smtpCard = node("div", "", "card border border-gray-200 shadow-sm");
      const smtpHead = node("div", "", "card-header border-0 pt-6");
      const smtpTitle = node("div", "", "card-title flex-column align-items-start");
      smtpTitle.append(
        node("h2", App.t("admin_navigation.smtp"), "fw-bold mb-1"),
        node(
          "span",
          App.t("frontend.website.configure_the_mail_server_used_for_verification_password_recovery"),
          "text-muted fs-7"
        )
      );
      smtpHead.append(smtpTitle);
      const smtpBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const smtpGrid = node("div", "", "row g-5");

      const smtpField = (caption, control, cls = "col-md-6", hint = "") => {
        const col = node("div", "", cls);
        const label = node("label", caption, "form-label fw-semibold");
        control.id = "smtp-field-" + smtpGrid.childElementCount;
        label.htmlFor = control.id;
        col.append(label, control);
        if (hint) col.append(node("div", hint, "form-text"));
        smtpGrid.append(col);
        return control;
      };

      const smtpHost = input(smtpData.host || "");
      smtpHost.className = "form-control";
      smtpHost.required = true;
      smtpHost.maxLength = 255;
      smtpField(App.t("admin_navigation.smtp_host"), smtpHost);

      const smtpPort = input(smtpData.port || 587, "number");
      smtpPort.className = "form-control";
      smtpPort.min = "1";
      smtpPort.max = "65535";
      smtpPort.required = true;
      smtpField(App.t("admin_navigation.smtp_port"), smtpPort);

      const smtpUsername = input(smtpData.username || "");
      smtpUsername.className = "form-control";
      smtpUsername.autocomplete = "username";
      smtpField(App.t("setup.username"), smtpUsername);

      const smtpPassword = input("", "password");
      smtpPassword.placeholder = smtpData.hasPassword
        ? App.t("frontend.website.leave_blank_to_keep_current_password")
        : "";
      smtpPassword.className = "form-control";
      smtpPassword.autocomplete = "new-password";
      smtpField(App.t("setup.password"), smtpPassword);

      const smtpFromName = input(smtpData.fromName || "", "text");
      smtpFromName.className = "form-control";
      smtpFromName.maxLength = 120;
      smtpFromName.placeholder = config.site.name || App.t("admin.site");
      smtpField(
        App.t("frontend.website.sender_name"),
        smtpFromName,
        "col-md-6",
        App.t("frontend.website.display_name_shown_in_the_recipient_inbox_for_example_your_websit")
      );

      const smtpFromEmail = input(smtpData.fromEmail || "", "email");
      smtpFromEmail.className = "form-control";
      smtpFromEmail.required = true;
      smtpFromEmail.maxLength = 320;
      smtpFromEmail.placeholder = "noreply@example.com";
      smtpField(
        App.t("frontend.website.sender_email"),
        smtpFromEmail,
        "col-md-6",
        App.t("frontend.website.this_address_must_be_authorized_by_your_smtp_provider")
      );

      const senderPreviewCol = node("div", "", "col-12");
      const senderPreview = node("div", "", "alert alert-light-primary d-flex align-items-center gap-3 mb-0");
      senderPreview.append(node("i", "", "ki-duotone ki-sms fs-2 text-primary"));
      const senderPreviewText = node("div", "", "fw-semibold text-gray-800 text-break");
      senderPreview.append(senderPreviewText);
      senderPreviewCol.append(senderPreview);
      smtpGrid.append(senderPreviewCol);
      const updateSenderPreview = () => {
        const name = smtpFromName.value.trim() || smtpFromName.placeholder;
        const email = smtpFromEmail.value.trim() || "noreply@example.com";
        senderPreviewText.textContent = App.t("frontend.website.gmail_preview") + name + " • " + email;
      };
      smtpFromName.addEventListener("input", updateSenderPreview);
      smtpFromEmail.addEventListener("input", updateSenderPreview);
      updateSenderPreview();

      const secureCol = node("div", "", "col-md-6 d-flex align-items-end pb-3");
      const smtpSecureWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      const smtpSecure = input(smtpData.secure === true, "checkbox");
      smtpSecure.className = "form-check-input";
      smtpSecureWrap.append(
        smtpSecure,
        node("span", App.t("frontend.website.direct_ssl_tls_usually_port_465"), "form-check-label fw-semibold")
      );
      secureCol.append(smtpSecureWrap);
      smtpGrid.append(secureCol);

      const smtpTestTo = input("", "email");
      smtpTestTo.className = "form-control";
      smtpTestTo.placeholder = "you@example.com";
      smtpField(
        App.t("frontend.website.test_recipient"),
        smtpTestTo,
        "col-md-6",
        App.t("frontend.website.test_will_save_the_current_settings_before_sending")
      );

      const smtpActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const testSmtp = button(App.t("frontend.website.save_send_test"), () => saveMail(true), "btn btn-light-primary");
      const saveSmtp = node("button", words.save, "btn btn-primary");
      saveSmtp.type = "submit";
      saveSmtp.dataset.siteSettingsSave = "smtp";
      smtpActions.append(testSmtp, saveSmtp);
      smtpForm.addEventListener("submit", event => {
        event.preventDefault();
        void saveMail(false);
      });
      async function saveMail(test) {
        if (!hasGrant("email.write") || saveSmtp.disabled || !smtpForm.reportValidity()) return;
        const to = smtpTestTo.value.trim();
        if (test && !to) return App.toast(App.t("frontend.website.enter_a_test_recipient"), true);
        let saved = false;
        smtpForm.inert = saveSmtp.disabled = testSmtp.disabled = true;
        try {
          const response = await request("/api/admin/smtp", {
            method: "PUT",
            body: {
              websiteRevision: smtpData.websiteRevision,
              host: smtpHost.value.trim(),
              port: Number(smtpPort.value),
              username: smtpUsername.value.trim(),
              password: smtpPassword.value || undefined,
              secure: smtpSecure.checked,
              fromName: smtpFromName.value.trim(),
              fromEmail: smtpFromEmail.value.trim()
            }
          });
          smtpData.websiteRevision = response.websiteRevision;
          saved = true;
          if (smtpPassword.value)
            smtpPassword.placeholder = App.t("frontend.website.leave_blank_to_keep_current_password");
          smtpPassword.value = "";
          App.markFormClean?.(smtpForm);
          if (test) await request("/api/admin/smtp/test", { method: "POST", body: { to } });
          App.toast(
            App.t(test ? "frontend.website.smtp_saved_and_test_email_sent" : "frontend.website.smtp_settings_saved")
          );
        } catch (error) {
          App.toast((saved ? w("test_failed") + " " : "") + (error.message || words.failed), true);
        } finally {
          smtpForm.inert = saveSmtp.disabled = testSmtp.disabled = false;
        }
      }

      smtpBody.append(smtpGrid, smtpActions);
      smtpCard.append(smtpHead, smtpBody);
      smtpForm.append(smtpCard);
      smtpPane.replaceChildren(smtpForm);
      if (!hasGrant("email.write"))
        smtpForm.querySelectorAll("input,button,select").forEach(el => (el.disabled = true));
      const mailDraft = App.watchFormDraft?.(smtpForm);
      if (mailDraft) formDrafts.push(mailDraft);
    }

    async function tableSettings(host) {
      const url = "/api/admin/table-presentation";
      const t = (key, params) => App.t(["table_presentation", key].join("."), params);
      const state = await request(url);
      if (disposed || !host.isConnected) return;
      const writable = hasGrant("settings.write");
      let saved = structuredClone(state.value);
      const pendingScopes = () =>
        Object.keys(options).filter(id => {
          const [group, name] = id.split(":");
          const read = source => (name ? source[group][name] || {} : source.global);
          const a = read(saved),
            b = read(state.value);
          return [...new Set([...Object.keys(a), ...Object.keys(b)])].some(key => a[key] !== b[key]);
        });
      const scope = document.createElement("select");
      scope.className = "form-select";
      scope.name = "scope";
      const options = { global: t("global") };
      for (const name of state.sections) options["sections:" + name] = t("section_" + name);
      for (const name of Object.keys(state.tables)) options["tables:" + name] = t(name.replace(/[^a-z]/g, "_"));
      for (const [value, text] of Object.entries(options)) {
        const option = node("option", text);
        option.value = value;
        scope.append(option);
      }
      const form = document.createElement("form");
      form.className = "card card-body gap-4";
      form.dataset.tablePresentationForm = "1";
      const fields = node("div", "", "row g-3");
      const preview = node("p", "", "text-muted mb-0");
      preview.setAttribute("role", "status");
      const status = node("p", "", "mb-0");
      status.setAttribute("role", "status");
      const save = node("button", t("save"), "btn btn-primary");
      save.type = "submit";
      const reset = node("button", t("reset_scope"), "btn btn-light");
      reset.type = "button";
      const buttons = node("div", "", "d-flex gap-2 flex-wrap");
      if (writable) buttons.append(save, reset);
      unregisterTableGuard = App.addNavigationGuard?.(
        () => !host.isConnected || !pendingScopes().length || App.confirm(App.t("profile.discard_changes"))
      );
      form.append(node("h2", t("title"), "fs-4 mb-0"), labelled(t("scope"), scope), fields, preview, status, buttons);

      const selected = () => {
        const [group, name] = scope.value.split(":");
        return { group, name, value: name ? (state.value[group][name] ||= {}) : state.value.global };
      };

      function showPreview() {
        const { group, name, value } = selected();
        const section = group === "tables" ? state.value.sections[state.tables[name]] : {};
        const effective = { ...state.defaults, ...state.value.global, ...section, ...value };
        const variant = group === "tables" ? state.variants?.[name] : null;
        const sizes = variant?.sizes || state.sizes;
        const mode = variant?.modes?.includes(effective.mode) === false ? variant.modes[0] : effective.mode;
        const scoped = group === "tables" ? state.tables[name] : null;
        for (const control of fields.querySelectorAll("select")) {
          const key = control.name;
          let choice = effective[key] ?? false;
          if (key === "mode") choice = mode;
          if (["pageSize", "batchSize"].includes(key)) choice = Math.min(choice, sizes.at(-1));
          const source = Object.hasOwn(value, key)
            ? scope.value
            : Object.hasOwn(section || {}, key)
              ? "sections:" + scoped
              : Object.hasOwn(state.value.global, key)
                ? "global"
                : null;
          const label = typeof choice === "number" ? choice : t(String(choice));
          control.closest("label").parentElement.querySelector("small").textContent =
            label + " · " + (source ? options[source] : w("default"));
        }
        status.textContent = pendingScopes()
          .map(id => options[id])
          .join(" · ");
        if (status.textContent) status.textContent = w("modified") + " · " + status.textContent;
        preview.textContent = t("preview", {
          mode: t(mode),
          count: Math.min(mode === "page" ? effective.pageSize : effective.batchSize, sizes.at(-1)),
          preset: t(effective.preset)
        });
      }

      function renderFields() {
        const { group, name, value } = selected();
        const variant = group === "tables" ? state.variants?.[name] : null;
        fields.replaceChildren();
        for (const [name, choices, label] of [
          ["mode", variant?.modes || state.modes, "mode"],
          ["pageSize", variant?.sizes || state.sizes, "page_size"],
          ["batchSize", variant?.sizes || state.sizes, "batch_size"],
          ["preset", variant?.presets || state.presets, "preset"],
          ["userSize", [true, false], "user_size"],
          ...(variant?.exportPage ? [["exportPage", [true, false], "export_enabled"]] : [])
        ]) {
          const control = node("select", "", "form-select");
          control.disabled = !writable;
          control.name = name;
          const inherit = node("option", t("inherit"));
          inherit.value = "";
          control.append(inherit);
          for (const choice of choices) {
            const option = node("option", typeof choice === "number" ? String(choice) : t(String(choice)));
            option.value = String(choice);
            control.append(option);
          }
          control.value = value[name] === undefined ? "" : String(value[name]);
          control.onchange = () => {
            if (control.value) value[name] = choices.find(choice => String(choice) === control.value);
            else delete value[name];
            showPreview();
          };
          const field = labelled(t(label), control);
          field.append(node("small", "", "form-text d-block"));
          field.classList.add("col-12", "col-md-4");
          fields.append(field);
        }
        showPreview();
      }

      scope.onchange = renderFields;
      reset.onclick = () => {
        const { group, name } = selected();
        if (name) delete state.value[group][name];
        else state.value.global = {};
        renderFields();
      };
      form.onsubmit = async event => {
        event.preventDefault();
        if (!writable || save.disabled) return;
        save.disabled = true;
        form.inert = true;
        try {
          if (!(await App.ensureRecentAuth()) || !host.isConnected || disposed) return;
          const result = await request(url, {
            method: "PUT",
            body: { value: state.value, revision: state.revision }
          });
          saved = structuredClone(result.value);
          state.value = result.value;
          state.revision = result.revision;
          renderFields();
          App.toast(t("saved"));
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          form.inert = false;
          save.disabled = false;
        }
      };
      host.replaceChildren(form);
      renderFields();
    }

    async function site() {
      panel.replaceChildren();

      const [data, availableLanguages] = await Promise.all([
        request("/api/admin/site-settings"),
        request("/api/system/languages")
      ]);
      if (disposed || !ctx.isActive("site")) return;
      const revisions = data.websiteRevisions || {};
      const header = node("div", "", "admin-view-heading mb-5");
      header.append(node("h2", App.t("admin.site_settings"), "me-auto mb-0"));
      panel.append(header);

      const localAlert = () => node("div", "", "alert d-none mb-5");
      const showLocal = (host, value, error = false) => {
        App.toast(value || (error ? words.failed : words.saved), error);
      };
      const clearLocal = host => {
        host.textContent = "";
        host.className = "alert d-none mb-5";
      };

      const nav = node("div", "", "mb-6 overflow-hidden");
      const navTabs = node(
        "div",
        "",
        "nav nav-pills bg-light rounded-3 p-1 flex-nowrap overflow-auto gap-1 admin-settings-tabs"
      );

      navTabs.setAttribute("role", "tablist");
      navTabs.setAttribute("aria-label", App.t("admin.site_settings"));
      nav.append(navTabs);
      panel.append(nav);

      const panes = node("div");
      panel.append(panes);

      const tabs = {};
      const addTab = (key, titleText) => {
        const tabButton = node("a", titleText, "nav-link px-3 py-2 text-nowrap");
        tabButton.href = "#site-pane-" + key;
        tabButton.id = "site-tab-" + key;
        tabButton.setAttribute("role", "tab");
        tabButton.setAttribute("aria-controls", "site-pane-" + key);
        tabButton.addEventListener("click", event => {
          event.preventDefault();
          activateTab(key);
        });
        tabButton.dataset.siteSettingsTab = key;
        navTabs.append(tabButton);

        const pane = node("div", "", "d-none");
        pane.dataset.siteSettingsPane = key;
        pane.dataset.uiInactive = "1";
        pane.id = "site-pane-" + key;
        pane.setAttribute("role", "tabpanel");
        pane.setAttribute("aria-labelledby", tabButton.id);
        panes.append(pane);
        tabs[key] = { button: tabButton, pane };
        return pane;
      };

      const basicPane = addTab("basic", App.t("frontend.website.general"));
      const loginPane = addTab("login", App.t("frontend.login_methods_admin.sign_in_and_captcha"));
      window.renderLoginMethodsSettings(loginPane, data.loginMethods, vi, hasGrant("settings.write"), revisions.login);
      const announcementPane = addTab("announcement", App.t("frontend.website.visitor_announcement"));
      const emailPane = addTab("email", App.t("frontend.website.email_templates"));
      const cssPane = addTab("css", "CSS");
      const jsPane = addTab("js", "JS");

      for (const key of ["email", "css", "js"]) {
        const grant = ["css", "js"].includes(key) ? "layout.read" : "email.read";
        tabs[key].button.hidden = !hasGrant(grant);
      }

      function activateTab(key) {
        if (!Object.hasOwn(tabs, key) || tabs[key].button.hidden) key = "basic";
        const url = new URL(location.href);
        if (key === "basic") url.searchParams.delete("siteTab");
        else url.searchParams.set("siteTab", key);
        if (url.href !== location.href) history.replaceState(history.state, "", url);
        const chosen = tabs[key].button;
        navTabs.scrollLeft +=
          chosen.getBoundingClientRect().left -
          navTabs.getBoundingClientRect().left -
          (navTabs.clientWidth - chosen.offsetWidth) / 2;
        for (const [name, item] of Object.entries(tabs)) {
          const active = name === key;
          item.button.classList.toggle("active", active);
          item.button.setAttribute("aria-selected", String(active));
          item.button.tabIndex = active ? 0 : -1;
          item.pane.classList.toggle("d-none", !active);
          if (active) {
            delete item.pane.dataset.uiInactive;
            App.adminUI?.refresh(item.pane);
          } else {
            item.pane.dataset.uiInactive = "1";
            App.ui.unmount(item.pane);
          }
        }
      }

      navTabs.addEventListener("keydown", event => {
        const links = [...navTabs.querySelectorAll('[role="tab"]')].filter(link => !link.hidden);
        const index = links.indexOf(event.target);
        if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? links.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + links.length) % links.length;
        links[next].click();
        links[next].focus();
      });

      // General settings tab.
      const basicForm = document.createElement("form");
      basicForm.dataset.editModal = "admin.edit";
      const basicCard = node("div", "", "card border border-gray-200 shadow-sm");
      const basicHead = node("div", "", "card-header border-0 pt-6");
      basicHead.append(node("h3", App.t("frontend.website.website_details"), "card-title fw-bold"));
      const basicBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const basicGrid = node("div", "", "row g-6");
      const identity = node("div", "", "row g-5");
      const section = label => node("h4", label, "website-section");
      basicBody.append(section(w("identity")), identity, section(w("display")));
      let region = identity;

      const addBasicControl = (caption, control, cls = "col-md-6", hint = "") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        if (hint) col.append(node("div", hint, "form-text"));
        region.append(col);
        return control;
      };

      const appName = input(data.appName || "");
      appName.className = "form-control";
      if (!App.adminEditorUnlimited) appName.maxLength = 120;
      appName.required = true;
      addBasicControl(App.t("setup.app_name"), appName);
      const contactEmail = input(data.contactEmail || "", "email");
      contactEmail.className = "form-control";
      contactEmail.maxLength = 254;
      contactEmail.id = "site-public-contact";
      addBasicControl(
        App.t("frontend.website.public_contact_email"),
        contactEmail,
        "col-md-6",
        App.t("frontend.website.public_contact_help")
      );
      contactEmail.previousElementSibling.htmlFor = contactEmail.id;

      region = basicGrid;
      const language = select(
        availableLanguages.map(item => item.code),
        data.language || "vi"
      );
      language.className = "form-select";
      for (const option of language.options)
        option.textContent = availableLanguages.find(item => item.code === option.value)?.name || option.value;
      addBasicControl(App.t("admin.default_language"), language);

      const description = document.createElement("textarea");
      description.className = "form-control";
      description.rows = 4;
      if (!App.adminEditorUnlimited) description.maxLength = 500;
      description.value = data.description || "";
      addBasicControl(App.t("admin.site_description"), description, "col-12");

      const theme = select(["system", "light", "dark"], data.theme || "system");
      theme.className = "form-select";
      for (const option of theme.options) {
        option.textContent = {
          system: App.t("frontend.website.system"),
          light: App.t("light"),
          dark: App.t("dark")
        }[option.value];
      }
      addBasicControl(App.t("admin.default_theme"), theme);

      const loaderGroup = node("fieldset", "", "col-12");
      loaderGroup.append(
        node("legend", App.t("frontend.website.page_loader_mode"), "form-label fw-semibold fs-6"),
        node("div", App.t("frontend.website.page_loader_explanation"), "text-muted fs-8 mb-3")
      );
      const loaderChoices = node("div", "", "row g-3");
      const pageLoaderMode = { value: data.pageLoader === "metronic" ? "metronic" : "skeleton" };
      for (const [mode, titleKey, hintKey, icon] of [
        [
          "metronic",
          App.t("frontend.website.page_loader_metronic"),
          App.t("frontend.website.page_loader_metronic_hint"),
          "ki-loading"
        ],
        [
          "skeleton",
          App.t("frontend.website.page_loader_skeleton"),
          App.t("frontend.website.page_loader_skeleton_hint"),
          "ki-category"
        ]
      ]) {
        const col = node("div", "", "col-12 col-md-6");
        const choice = node(
          "label",
          "",
          "d-flex gap-3 align-items-start border border-gray-300 rounded-3 p-4 h-100 cursor-pointer"
        );
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "sitePageLoaderMode";
        radio.value = mode;
        radio.className = "form-check-input flex-shrink-0 mt-1";
        radio.checked = pageLoaderMode.value === mode;
        radio.addEventListener("change", () => {
          pageLoaderMode.value = radio.value;
        });
        const choiceIcon = node("i", "", "ki-solid " + icon + " text-primary fs-2");
        choiceIcon.setAttribute("aria-hidden", "true");
        choice.append(radio, choiceIcon, node("div", "", "d-flex flex-column gap-1"));
        choice.lastChild.append(node("span", titleKey, "fw-semibold"), node("span", hintKey, "fs-8 text-muted"));
        col.append(choice);
        loaderChoices.append(col);
      }
      loaderGroup.append(loaderChoices);
      basicGrid.append(loaderGroup);
      const access = node("div", "", "row g-5");

      const maintenanceCol = node("div", "", "col-md-6");
      maintenanceCol.append(node("label", App.t("admin.maintenance_mode"), "form-label fw-semibold d-block"));
      const maintenanceWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const maintenance = document.createElement("input");
      maintenance.type = "checkbox";
      maintenance.className = "form-check-input";
      maintenance.checked = data.maintenance === true;
      maintenanceWrap.append(
        maintenance,
        node("span", App.t("frontend.website.enable_maintenance"), "form-check-label fw-semibold")
      );
      maintenanceCol.append(
        maintenanceWrap,
        node(
          "div",
          App.t("frontend.website.when_enabled_users_guests_only_see_maintenance_signed_in_admins_c"),
          "form-text"
        )
      );
      access.append(maintenanceCol);

      const registrationCol = node("div", "", "col-md-6");
      registrationCol.append(
        node("label", App.t("frontend.website.registration_title"), "form-label fw-semibold d-block")
      );
      const registrationWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const registrationEnabled = document.createElement("input");
      registrationEnabled.type = "checkbox";
      registrationEnabled.name = "registrationEnabled";
      registrationEnabled.className = "form-check-input";
      registrationEnabled.dataset.registrationEnabled = "1";
      registrationEnabled.checked = data.registrationEnabled !== false;
      registrationWrap.append(
        registrationEnabled,
        node("span", App.t("frontend.website.registration_enabled"), "form-check-label fw-semibold")
      );
      registrationCol.append(registrationWrap, node("div", App.t("frontend.website.registration_hint"), "form-text"));
      access.append(registrationCol);

      const emailVerificationCol = node("div", "", "col-md-6");
      emailVerificationCol.append(
        node("label", App.t("frontend.website.new_account_verification"), "form-label fw-semibold d-block")
      );
      const emailVerificationWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const requireEmailVerification = document.createElement("input");
      requireEmailVerification.type = "checkbox";
      requireEmailVerification.className = "form-check-input";
      requireEmailVerification.checked = data.requireEmailVerification === true;
      emailVerificationWrap.append(
        requireEmailVerification,
        node(
          "span",
          App.t("frontend.website.require_email_verification_for_new_accounts"),
          "form-check-label fw-semibold"
        )
      );
      emailVerificationCol.append(
        emailVerificationWrap,
        node(
          "div",
          App.t("frontend.website.only_applies_to_accounts_created_while_this_option_is_enabled_smt"),
          "form-text"
        )
      );
      access.append(emailVerificationCol);
      const sessionsCol = node("div", "", "col-md-6");
      const sessionsWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const singleLoginSession = document.createElement("input");
      singleLoginSession.type = "checkbox";
      singleLoginSession.className = "form-check-input";
      singleLoginSession.dataset.singleLoginSession = "1";
      singleLoginSession.checked = data.singleLoginSession !== false;
      sessionsWrap.append(
        singleLoginSession,
        node("span", App.t("frontend.website.only_one_active_login_session"), "form-check-label fw-semibold")
      );
      sessionsCol.append(
        sessionsWrap,
        node(
          "div",
          App.t("frontend.website.on_keep_the_latest_valid_session_and_sign_out_older_sessions_off_"),
          "form-text"
        )
      );
      access.append(sessionsCol);

      const imageEditor = (policy, label, src, endpoint, savedKey, finish) => {
        const col = node("div", "", "col-12");
        col.append(node("label", label, "form-label fw-semibold d-block"));
        const box = node("div", "", "image-input image-input-outline d-flex flex-column align-items-start gap-3");
        box.dataset.uiImage = "1";
        box.dataset.uiImagePolicy = policy;
        box.dataset.siteImage = policy;
        const wrapper = node("div", "", "image-input-wrapper symbol symbol-100px rounded");
        const preview = node("img", "", "mw-100 mh-100px object-fit-contain");
        preview.src = src;
        preview.alt = label;
        wrapper.append(preview);
        const file = node("input");
        file.type = "file";
        file.hidden = true;
        file.accept =
          policy === "favicon" ? ".ico,image/x-icon,image/vnd.microsoft.icon" : "image/jpeg,image/png,image/webp";
        const choose = button(
          App.t(policy === "favicon" ? "frontend.website.choose_new_favicon_ico" : "frontend.website.choose_new_logo"),
          () => {
            if (!saving && hasGrant("settings.write")) file.click();
          },
          "btn btn-sm btn-light-primary"
        );
        const actions = node("div", "", "app-image-actions d-flex gap-2");
        const save = node("button", words.save, "btn btn-sm btn-primary");
        save.type = "button";
        save.dataset.siteImageSave = policy;
        const cancel = node("button", words.cancel, "btn btn-sm btn-light");
        cancel.type = "button";
        cancel.dataset.ktImageInputAction = "cancel";
        actions.append(save, cancel);
        box.append(wrapper, file, choose, actions);
        col.append(
          box,
          node(
            "div",
            App.t(
              policy === "favicon" ? "frontend.website.ico_max_512_kb" : "frontend.website.jpeg_png_or_webp_max_2_mb"
            ),
            "form-text"
          )
        );
        let pending = null,
          saving = false;
        const live = () => !disposed && ctx.isActive("site") && box.isConnected;
        const lock = () => {
          choose.disabled = file.disabled = saving || !hasGrant("settings.write");
          save.disabled = cancel.disabled = saving || !pending || !hasGrant("settings.write");
        };
        box.addEventListener("ui:image-ready", event => {
          pending = event.detail;
          lock();
        });
        save.addEventListener("click", async () => {
          if (!live() || saving || !pending || !hasGrant("settings.write")) return;
          const current = pending;
          saving = true;
          lock();
          try {
            const body = { data: current.data };
            if (policy === "favicon") {
              const [icon192, icon512, appleIcon] = await Promise.all([
                pwaPng(current.file, 192),
                pwaPng(current.file, 512),
                pwaPng(current.file, 180)
              ]);
              if (!live()) return;
              body.pwa = { icon192, icon512, appleIcon };
            }
            if (!live()) return;
            const updated = await request(endpoint, { method: "POST", body });
            if (!live()) return;
            App.ui.unmount(box);
            preview.src = finish ? finish(updated) : updated.logo;
            pending = null;
            App.ui.mount(box);
            showLocal(null, App.t(savedKey));
          } catch (error) {
            if (live() && error.name !== "AbortError") showLocal(null, error.message || words.failed, true);
          } finally {
            saving = false;
            if (live()) lock();
          }
        });
        lock();
        identity.append(col);
      };
      imageEditor(
        "logo",
        "Logo",
        data.logo || "/media/logos/favicon.ico",
        "/api/admin/site-settings/logo",
        "admin.site_logo_saved"
      );
      imageEditor(
        "favicon",
        "Favicon",
        data.favicon || "/media/logos/favicon.ico",
        "/api/admin/site-settings/favicon",
        "frontend.website.favicon_and_pwa_icons_updated",
        updated => {
          const version = updated.pwa?.version || Date.now(),
            url = updated.favicon + "?v=" + version;
          for (const icon of document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]')) icon.href = url;
          const apple = document.querySelector('link[rel="apple-touch-icon"]');
          if (apple) apple.href = "/pwa/apple-touch-icon.png?v=" + version;
          const manifest = document.querySelector('link[rel="manifest"]');
          if (manifest) manifest.href = "/manifest.webmanifest?v=" + version;
          navigator.serviceWorker
            ?.getRegistration?.()
            .then(registration => registration?.update())
            .catch(() => {});
          return url;
        }
      );

      const maintenanceNotice = node("div", "", "alert alert-warning d-flex align-items-center mt-6");
      maintenanceNotice.classList.toggle("d-none", !maintenance.checked);
      maintenanceNotice.append(
        node("i", "", "ki-duotone ki-shield-tick fs-2x me-4"),
        node("div", App.t("frontend.website.admin_sign_in_path_during_maintenance_login_admin_1"), "fw-semibold")
      );
      maintenance.addEventListener("change", () => maintenanceNotice.classList.toggle("d-none", !maintenance.checked));

      const basicAlert = localAlert();
      basicAlert.dataset.siteSettingsAlert = "basic";

      const pwaPng = (file, size) =>
        new Promise((resolve, reject) => {
          const objectUrl = URL.createObjectURL(file);
          const image = new Image();
          const cancel = () => {
            release();
            reject(new DOMException("View disposed", "AbortError"));
          };
          const release = () => {
            image.onload = image.onerror = null;
            URL.revokeObjectURL(objectUrl);
            imageTasks.delete(cancel);
          };
          imageTasks.add(cancel);
          image.onload = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = size;
              canvas.height = size;
              const context = canvas.getContext("2d");
              const padding = Math.round(size * 0.125);
              const available = size - padding * 2;
              const scale = Math.min(available / image.naturalWidth, available / image.naturalHeight);
              const width = Math.max(1, Math.round(image.naturalWidth * scale));
              const height = Math.max(1, Math.round(image.naturalHeight * scale));
              context.clearRect(0, 0, size, size);
              context.drawImage(image, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
              resolve(canvas.toDataURL("image/png"));
            } catch (error) {
              reject(error);
            } finally {
              release();
            }
          };
          image.onerror = () => {
            release();
            reject(new Error(App.t("frontend.website.unable_to_decode_favicon_ico")));
          };
          image.src = objectUrl;
        });

      const switches = [
        [
          maintenance,
          App.t("admin.maintenance_mode"),
          App.t("frontend.website.when_enabled_users_guests_only_see_maintenance_signed_in_admins_c")
        ],
        [
          registrationEnabled,
          App.t("frontend.website.registration_title"),
          App.t("frontend.website.registration_hint")
        ],
        [
          requireEmailVerification,
          App.t("frontend.website.new_account_verification"),
          App.t("frontend.website.only_applies_to_accounts_created_while_this_option_is_enabled_smt")
        ],
        [
          singleLoginSession,
          App.t("frontend.website.only_one_active_login_session"),
          App.t("frontend.website.on_keep_the_latest_valid_session_and_sign_out_older_sessions_off_")
        ]
      ];
      let baseline = switches.map(([input]) => input.checked);
      const review = node("aside", "", "website-review");
      review.setAttribute("aria-live", "polite");
      const changed = () =>
        switches.flatMap(([control, label, hint], i) =>
          control.checked === baseline[i]
            ? []
            : [
                [
                  label +
                    " · " +
                    App.t(baseline[i] ? "notice_editor.enabled" : "notice_editor.disabled") +
                    " → " +
                    App.t(control.checked ? "notice_editor.enabled" : "notice_editor.disabled"),
                  hint
                ]
              ]
        );
      function renderReview() {
        const changes = changed();
        review.hidden = !changes.length;
        review.replaceChildren(node("h5", w("review")));
        for (const [label, hint] of changes) review.append(node("strong", label), node("div", hint, "text-muted"));
        review.append(
          button(w("undo_access"), () => {
            switches.forEach(([control], i) => {
              control.checked = baseline[i];
            });
            maintenanceNotice.classList.toggle("d-none", !maintenance.checked);
            renderReview();
          })
        );
      }
      access.addEventListener("change", renderReview);
      renderReview();
      const basicActions = node("div", "", "website-save-bar d-flex justify-content-end gap-3 mt-6");
      const saveBasic = node("button", words.save, "btn btn-primary");
      saveBasic.type = "submit";
      saveBasic.dataset.siteSettingsSave = "basic";
      basicActions.append(saveBasic);

      basicForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(basicAlert);
        if (saveBasic.disabled || !hasGrant("settings.write")) return;
        const checkpoint = App.formDraftSnapshot?.(basicForm);
        const next = switches.map(([control]) => control.checked);
        saveBasic.disabled = true;
        try {
          if (
            next[0] !== baseline[0] &&
            !(await App.confirm(
              changed()
                .map(([label]) => label)
                .join(" · ") +
                " " +
                w("confirm_access")
            ))
          )
            return;
          if (disposed || !basicForm.isConnected || checkpoint !== App.formDraftSnapshot?.(basicForm)) return;
          const response = await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              websiteRevision: revisions.general,
              appName: appName.value.trim(),
              contactEmail: contactEmail.value.trim(),
              description: description.value.trim(),
              theme: theme.value,
              pageLoader: pageLoaderMode.value,
              language: language.value,
              maintenance: maintenance.checked,
              registrationEnabled: registrationEnabled.checked,
              requireEmailVerification: requireEmailVerification.checked,
              singleLoginSession: singleLoginSession.checked
            }
          });
          revisions.general = response.websiteRevisions?.general;
          baseline = next;
          renderReview();
          App.markFormClean?.(basicForm, checkpoint);
          document.body.dataset.pageLoaderMode = pageLoaderMode.value;
          showLocal(basicAlert, App.t("frontend.website.general_settings_saved"));
        } catch (error) {
          showLocal(basicAlert, error.message || words.failed, true);
        } finally {
          saveBasic.disabled = false;
        }
      });

      basicBody.append(basicGrid, section(w("access")), access, maintenanceNotice, review, basicAlert, basicActions);
      basicCard.append(basicHead, basicBody);
      basicForm.append(basicCard);
      basicPane.append(basicForm);

      // Visitor announcement tab.
      const announcementForm = document.createElement("form");
      announcementForm.dataset.editModal = "admin.edit";
      const announcementCard = node("div", "", "card border border-gray-200 announcement-editor");
      const announcementHead = node("div", "", "d-flex flex-wrap align-items-center gap-4 p-5 p-lg-7 border-bottom");
      const announcementTitleBox = node("div", "", "me-auto");
      announcementTitleBox.append(
        node("h3", App.t("frontend.website.visitor_announcement"), "fw-bold mb-1"),
        node("span", App.t("notice_editor.announcement_help"), "text-gray-600 fs-7")
      );
      const announcementEnabled = document.createElement("input");
      announcementEnabled.type = "checkbox";
      announcementEnabled.className = "form-check-input";
      announcementEnabled.checked = data.announcement?.enabled === true;
      const announcementSwitch = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      announcementSwitch.append(
        announcementEnabled,
        node("span", App.t("frontend.website.enable_announcement"), "form-check-label fw-semibold text-gray-800")
      );
      announcementHead.append(announcementTitleBox, announcementSwitch);

      const announcementBody = node("div", "", "p-5 p-lg-7");
      const announcementColumns = node("div", "", "announcement-columns");
      const announcementGrid = node("div", "", "d-flex flex-column gap-5");
      const announcementFormat = document.createElement("select");
      announcementFormat.className = "form-select";
      announcementFormat.dataset.announcementFormat = "1";
      for (const [value, key] of [
        ["text", "announcement_template.text"],
        ["template", "announcement_template.mode"]
      ]) {
        const option = node("option", App.t(key));
        option.value = value;
        announcementFormat.append(option);
      }
      announcementFormat.value = data.announcement?.format || "text";
      const formatCol = node("div");
      const formatLabel = node("label", App.t("announcement_template.format"), "form-label fw-semibold");
      formatLabel.htmlFor = announcementFormat.id = "site-announcement-format";
      const formatHelp = node("p", App.t("announcement_template.help"), "form-text mb-0");
      formatCol.append(formatLabel, announcementFormat, formatHelp);
      const announcementTitle = input(data.announcement?.title || "");
      announcementTitle.className = "form-control";
      announcementTitle.placeholder = App.t("site_announcement.default_title");
      if (!App.adminEditorUnlimited) announcementTitle.maxLength = 160;
      const announcementContent = document.createElement("textarea");
      announcementContent.className = "form-control";
      announcementContent.rows = 7;
      announcementContent.value = data.announcement?.content || "";
      const titleCount = countCharacters(announcementTitle, 160);
      const contentCount = countCharacters(announcementContent, () => announcementContent.maxLength);
      const editorField = (control, id, caption, count) => {
        const wrapper = node("div");
        const row = node("div", "", "d-flex align-items-baseline justify-content-between flex-wrap gap-2 mb-2");
        const label = node("label", caption, "form-label fw-semibold mb-0");
        label.htmlFor = control.id = id;
        row.append(label, count.counter);
        wrapper.append(row, control);
        return wrapper;
      };
      const titleCol = editorField(
        announcementTitle,
        "site-announcement-title",
        App.t("addons.public_note_title"),
        titleCount
      );
      const contentCol = editorField(
        announcementContent,
        "site-announcement-content",
        App.t("addons.public_note_content"),
        contentCount
      );
      const textHelp = node(
        "div",
        App.t("frontend.website.content_is_rendered_as_safe_text_and_preserves_line_breaks"),
        "form-text"
      );
      contentCol.append(textHelp);
      announcementGrid.append(formatCol, titleCol, contentCol);

      const reshow = input();
      reshow.type = "checkbox";
      reshow.className = "form-check-input";
      const reshowLabel = node("label", "", "form-check form-check-custom form-check-solid align-items-start");
      reshowLabel.append(
        reshow,
        node("span", App.t("notice_editor.reshow"), "form-check-label fw-semibold text-gray-800")
      );
      const reshowCol = node("div", "", "border-top pt-5");
      const visibility = node("div", "", "form-text");
      visibility.setAttribute("role", "status");
      reshowCol.append(reshowLabel, visibility);
      announcementGrid.append(reshowCol);

      const previewLanguage = document.createElement("select");
      previewLanguage.className = "form-select form-select-sm";
      previewLanguage.dataset.announcementLanguage = "1";
      for (const item of data.languages?.length ? data.languages : availableLanguages) {
        const option = node("option", item.name);
        option.value = item.code;
        previewLanguage.append(option);
      }
      if (!previewLanguage.options.length) {
        const option = node("option", App.t("announcement_template.current_language"));
        option.value = "";
        previewLanguage.append(option);
      }
      const currentLanguage = document.documentElement.lang || data.language;
      if (Array.from(previewLanguage.options).some(item => item.value === currentLanguage))
        previewLanguage.value = currentLanguage;
      const languageCol = node("div");
      const languageLabel = node("label", App.t("announcement_template.preview_language"), "form-label fw-semibold");
      languageLabel.htmlFor = previewLanguage.id = "site-announcement-language";
      languageCol.append(languageLabel, previewLanguage);

      // Keep templates inert until the Admin explicitly opens the sandboxed preview.
      const announcementPreview = node("aside", "", "announcement-preview bg-light rounded-3 p-4 p-lg-5");
      announcementPreview.dataset.notificationPreview = "1";
      const previewHead = node("div", "", "d-flex flex-wrap align-items-center gap-2 justify-content-between");
      const previewStatus = node("span");
      previewHead.append(node("h4", App.t("notice_editor.preview"), "fs-6 mb-0"), previewStatus);
      const draftCard = node("div", "", "bg-body border rounded-3 overflow-hidden");
      const mast = node("div", "", "announcement-mast");
      const bell = node("span", "", "announcement-bell");
      bell.setAttribute("aria-hidden", "true");
      bell.append(node("i", "", "ki-outline ki-notification"));
      mast.append(bell, node("span", data.appName, "announcement-source"));
      const draftBody = node("div", "", "announcement-draft-body p-4");
      const draftTitle = node("h5", "", "announcement-title fs-5");
      const draftCopy = node("div", "", "announcement-copy");
      draftBody.append(draftTitle, draftCopy);
      draftCard.append(mast, draftBody);
      const unsaved = node("span", App.t("notice_editor.unsaved"), "text-gray-700 fw-semibold fs-7");
      unsaved.setAttribute("role", "status");
      const buildAnnouncement = () => ({
        announcementEnabled: announcementEnabled.checked,
        announcementTitle: announcementTitle.value.trim(),
        announcementContent: announcementContent.value.trim(),
        announcementFormat: announcementFormat.value,
        announcementReshow: announcementEnabled.checked && reshow.checked
      });
      let savedAnnouncement = buildAnnouncement();
      const updateAnnouncementPreview = () => {
        const draft = buildAnnouncement();
        const isTemplate = draft.announcementFormat === "template";
        if (!App.adminEditorUnlimited) announcementContent.maxLength = isTemplate ? 64000 : 5000;
        contentCount.update();
        announcementContent.classList.toggle("font-monospace", isTemplate);
        announcementContent.spellcheck = !isTemplate;
        formatHelp.hidden = !isTemplate;
        textHelp.hidden = isTemplate;
        announcementContent.required = draft.announcementEnabled;
        announcementContent.setCustomValidity(
          draft.announcementEnabled && !draft.announcementContent ? App.t("notice_editor.content_required") : ""
        );
        reshow.disabled = !draft.announcementEnabled || !hasGrant("settings.write");
        visibility.textContent = draft.announcementEnabled
          ? w(draft.announcementReshow || !savedAnnouncement.announcementEnabled ? "reshow" : "keep_hidden")
          : App.t("notice_editor.hidden");
        previewStatus.textContent = App.t(
          draft.announcementEnabled ? "notice_editor.enabled" : "notice_editor.disabled"
        );
        previewStatus.className = draft.announcementEnabled ? "badge badge-light-success" : "badge badge-secondary";
        draftTitle.textContent = draft.announcementTitle || App.t("site_announcement.default_title");
        draftCopy.textContent = isTemplate
          ? App.t("announcement_template.preview_help")
          : draft.announcementContent || App.t("notice_editor.preview_empty");
        draftCopy.classList.toggle("text-muted", isTemplate || !draft.announcementContent);
        unsaved.hidden = !Object.keys(draft).some(key => draft[key] !== savedAnnouncement[key]);
      };
      for (const control of [announcementTitle, announcementContent, announcementEnabled, announcementFormat, reshow])
        control.addEventListener("input", updateAnnouncementPreview);
      announcementFormat.addEventListener("change", updateAnnouncementPreview);
      updateAnnouncementPreview();

      const announcementAlert = localAlert();
      announcementAlert.dataset.siteSettingsAlert = "announcement";
      const announcementActions = node(
        "div",
        "",
        "announcement-actions website-save-bar d-flex flex-wrap align-items-center justify-content-end gap-3 mt-5 pt-4 border-top"
      );
      const insertExample = button(
        App.t("announcement_template.example"),
        async () => {
          if (saveAnnouncement.disabled) return;
          if (announcementContent.value.trim() && !(await App.confirm(App.t("announcement_template.replace")))) return;
          announcementFormat.value = "template";
          announcementContent.value =
            '<style>.notice{padding:16px;border-radius:12px;background:var(--announcement-panel,#eef6ff);color:var(--announcement-text,#173b68)}</style>\n<div class="notice"><h3><%= t("system.modal_notification") %></h3><p><%= site.name %></p><button id="notice-action"><%= t("site_announcement.close") %></button></div>\n<script>document.getElementById("notice-action").addEventListener("click", function(){ this.textContent = App.t("site_announcement.close"); });</script>';
          window.jQuery?.(announcementFormat).trigger("change.select2");
          announcementContent.dispatchEvent(new Event("input", { bubbles: true }));
        },
        "btn btn-sm btn-light"
      );
      const previewAnnouncement = button(
        App.t("frontend.website.preview_modal"),
        async () => {
          clearLocal(announcementAlert);
          previewAnnouncement.disabled = true;
          try {
            await App.loadModal("site", "announcement", {
              preview: true,
              title: announcementTitle.value.trim(),
              content: announcementContent.value.trim(),
              format: announcementFormat.value,
              language: previewLanguage.value
            });
          } catch (error) {
            showLocal(announcementAlert, error.message || words.failed, true);
          } finally {
            previewAnnouncement.disabled = false;
          }
        },
        "btn btn-light-primary w-100"
      );
      const saveAnnouncement = node("button", App.t("frontend.website.save_visitor_announcement"), "btn btn-primary");
      saveAnnouncement.type = "submit";
      saveAnnouncement.dataset.siteSettingsSave = "announcement";
      const eye = node("i", "", "ki-outline ki-eye fs-4");
      eye.setAttribute("aria-hidden", "true");
      previewAnnouncement.prepend(eye);
      const saveIcon = node("i", "", "ki-outline ki-check fs-4");
      saveIcon.setAttribute("aria-hidden", "true");
      saveAnnouncement.prepend(saveIcon);
      insertExample.classList.add("mt-3");
      contentCol.append(insertExample);
      announcementPreview.append(previewHead, draftCard, languageCol, previewAnnouncement);
      announcementColumns.append(announcementGrid, announcementPreview);
      announcementActions.append(unsaved, saveAnnouncement);

      announcementForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (saveAnnouncement.disabled) return;
        updateAnnouncementPreview();
        if (!announcementForm.reportValidity()) return;
        clearLocal(announcementAlert);
        const controls = [...announcementForm.querySelectorAll("input, textarea, select, button")];
        const disabled = controls.map(control => control.disabled);
        const draft = buildAnnouncement();
        controls.forEach(control => {
          control.disabled = true;
        });
        try {
          const response = await request("/api/admin/site-settings", {
            method: "PUT",
            body: { ...draft, websiteRevision: revisions.announcement }
          });
          revisions.announcement = response.websiteRevisions?.announcement;
          reshow.checked = false;
          savedAnnouncement = { ...draft, announcementReshow: false };
          App.markFormClean?.(announcementForm);
          if (panel.contains(announcementForm))
            showLocal(announcementAlert, App.t("frontend.website.visitor_announcement_saved"));
        } catch (error) {
          showLocal(announcementAlert, error.message || words.failed, true);
        } finally {
          controls.forEach((control, index) => {
            control.disabled = disabled[index];
          });
          updateAnnouncementPreview();
        }
      });

      announcementBody.append(announcementColumns, announcementAlert, announcementActions);
      announcementCard.append(announcementHead, announcementBody);
      announcementForm.append(announcementCard);
      announcementPane.append(announcementForm);

      historyPanel("general", basicPane, {
        appName,
        contactEmail,
        description,
        language,
        theme,
        pageLoader: pageLoaderMode,
        maintenance,
        registrationEnabled,
        requireEmailVerification,
        singleLoginSession
      });
      historyPanel("announcement", announcementPane, {
        announcementEnabled,
        announcementTitle,
        announcementContent,
        announcementFormat
      });

      // Plain-text templates render inside a controlled email layout.
      emailPane.append(
        node(
          "div",
          App.t("frontend.website.variables_is_required_and_allowed_only_in_the_login_approval_body"),
          "alert alert-light-primary mb-5"
        )
      );
      const studioLink = node("a", App.t("nc.studio_open_email"), "btn btn-light-primary");
      studioLink.href = "/admin?tab=layout&studio=email";
      emailPane.append(hasGrant("layout.read") ? studioLink : node("p", w("studio_access"), "text-muted"));

      if (hasGrant("retention.read")) {
        const link = node("a", App.t("cleanup_manager.title"), "btn btn-sm btn-light-primary");
        link.href = "/admin?tab=retention";
        header.append(link);
      }

      for (const [type, pane] of [
        ["css", cssPane],
        ["js", jsPane]
      ]) {
        pane.append(
          node("p", App.t("frontend.website.edit_and_publish_css_js_with_the_layout_in_website_studio"), "text-muted")
        );
        pane.append(
          button(
            App.t("frontend.website.open_studio"),
            () => App.navigate("/admin?tab=layout&editor=" + type),
            "btn btn-primary"
          )
        );
      }
      for (const [key, grant] of Object.entries({
        basic: "settings.write",
        login: "settings.write",
        announcement: "settings.write",
        email: "email.write"
      })) {
        if (!hasGrant(grant))
          tabs[key].pane
            .querySelectorAll("input, textarea, select, button")
            .forEach(control => (control.disabled = true));
      }
      for (const form of panel.querySelectorAll("form")) {
        const draft = App.watchFormDraft?.(form);
        if (draft) formDrafts.push(draft);
      }
      activateTab(new URLSearchParams(location.search).get("siteTab") || "basic");
    }

    async function notifications() {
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
      for (const control of [category, type, title, messageInput, url])
        control.addEventListener("input", updatePreview);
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
    }

    const languages = async () => {
      await loadScript("/api/admin/assets/js/language-editor.js");
      return window.renderLanguageEditor(panel, vi, hasGrant("languages.write"), ctx);
    };
    const layout = async () => {
      const generation = ++layoutGeneration;
      layoutCleanup?.();
      layoutCleanup = null;
      await loadScript("/api/admin/assets/js/layout-studio-pro.js");
      if (hasGrant("layout.read")) {
        await loadScript("/api/admin/assets/js/studio-theme.js");
        await loadScript("/api/admin/assets/js/studio-blocks.js");
      }
      await loadScript("/api/admin/assets/js/layout-editor.js");
      await loadScript("/api/admin/assets/js/admin/error-pages.js");
      await loadScript("/api/admin/assets/js/document-studio.js");
      if (disposed || generation !== layoutGeneration || !ctx.isActive("layout")) return;
      const cleanup = await window.renderStudioHub(panel, { App, vi, request, hasGrant, loadScript });
      if (disposed || generation !== layoutGeneration || !ctx.isActive("layout")) {
        cleanup?.();
        return;
      }
      layoutCleanup = cleanup;
      return layoutCleanup;
    };
    const errorPages = async () => {
      await loadScript("/api/admin/assets/js/admin/error-pages.js");
      if (disposed || !ctx.isActive("errorPages")) return;
      const cleanup = await window.renderErrorPageManager(panel, {
        App,
        vi,
        request,
        hasGrant,
        alive: () => !disposed && ctx.isActive("errorPages")
      });
      if (disposed || !ctx.isActive("errorPages")) cleanup?.();
      else errorPagesCleanup = cleanup;
      return errorPagesCleanup;
    };
    const siteView = async () => {
      await loadScript("/api/admin/assets/js/login-methods-admin.js");
      if (disposed || !ctx.isActive("site")) return;
      return site();
    };
    return {
      views: {
        site: siteView,
        siteTime: () => settingsView(siteTime),
        tables: () => settingsView(tableSettings),
        smtp: () => settingsView(smtpSettings),
        configs,
        notifications,
        languages,
        layout,
        errorPages
      },
      cleanup() {
        configsGeneration += 1;
        configsCleanup?.();
        configsCleanup = null;
        disposed = true;
        for (const cancel of imageTasks) cancel();
        imageTasks.clear();
        unregisterTableGuard?.();
        formDrafts.forEach(draft => draft.destroy());
        window.__layoutEditorCleanup?.();
        layoutGeneration++;
        if (typeof layoutCleanup === "function") layoutCleanup();
        layoutCleanup = null;
        errorPagesCleanup?.();
        errorPagesCleanup = null;
      }
    };
  });
})();
