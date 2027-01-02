"use strict";
(() => {
  window.AdminModuleRegistry.define("website", ctx => {
    const App = ctx.App;
    const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
    const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
    const { words, panel, node, button, input, select, request, hasGrant, loadScript, loadScripts, vi } = ctx;
    let configsCleanup = null;
    let configsGeneration = 0;
    let layoutCleanup = null;
    let layoutGeneration = 0;
    let errorPagesCleanup = null;
    let disposed = false;
    const formDrafts = [];
    let unregisterTableGuard;
    const imageTasks = new Set();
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

    const languages = async () => {
      await loadScript("/api/admin/assets/js/language-editor.js");
      return window.renderLanguageEditor(panel, vi, hasGrant("languages.write"), ctx);
    };
    const layout = async () => {
      const generation = ++layoutGeneration;
      layoutCleanup?.();
      layoutCleanup = null;
      await loadScript("/api/admin/assets/js/document-studio.js");
      if (disposed || generation !== layoutGeneration || !ctx.isActive("layout")) return;
      const cleanup = await window.renderStudioHub(panel, { App, vi, request, hasGrant, loadScript, loadScripts });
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
      await loadScripts([
        "/api/admin/assets/js/login-methods-admin.js",
        "/api/admin/assets/js/admin/website-settings.js"
      ]);
      if (disposed || !ctx.isActive("site")) return;
      return window.renderWebsiteSettings(ctx, {
        w,
        countCharacters,
        historyPanel,
        formDrafts,
        imageTasks,
        alive: () => !disposed && ctx.isActive("site")
      });
    };
    return {
      views: {
        site: siteView,
        siteTime: () => settingsView(siteTime),
        tables: () => settingsView(tableSettings),
        smtp: () => settingsView(smtpSettings),
        configs,
        notifications: async () => {
          await loadScript("/api/admin/assets/js/admin/website-notifications.js");
          if (!disposed && ctx.isActive("notifications"))
            return window.renderWebsiteNotifications(ctx, { w, wn, countCharacters, labelled });
        },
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
