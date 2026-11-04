"use strict";
(() => {
  window.AdminModuleRegistry.define("website", ctx => {
    const App = ctx.App;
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
    let editingKey = null;
    let configsInfinite = null;
    let configsGeneration = 0;
    let layoutCleanup = null;
    let errorPagesCleanup = null;
    let disposed = false;
    const formDrafts = [];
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
      const active = () => !disposed && ctx.isActive("configs") && generation === configsGeneration;
      const canWrite = hasGrant("settings.write");
      configsInfinite?.destroy();
      configsInfinite = null;
      editingKey = null;
      panel.replaceChildren();

      const toolbar = node("div", "", "d-flex align-items-center justify-content-between mb-6");
      toolbar.append(node("h2", words.configs, "fs-2 fw-bold mb-0"));
      panel.append(toolbar);

      const editorCard = node("div", "", "card border border-gray-200 shadow-sm mb-8");
      const editorBody = node("div", "", "card-body p-6");
      const form = document.createElement("form");
      const grid = node("div", "", "row g-5");
      const addControl = (caption, control, cls = "col-md-6") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        grid.append(col);
      };

      const key = input();
      key.className = "form-control";
      key.required = true;
      const type = select(["string", "number", "boolean", "array", "object", "null"], "string");
      type.className = "form-select";
      const value = document.createElement("textarea");
      value.className = "form-control font-monospace";
      value.rows = 4;
      const description = input();
      description.className = "form-control";
      addControl(words.key, key);
      addControl(words.type, type);
      addControl(words.value, value, "col-12");
      addControl(words.description, description, "col-md-8");

      const publicCol = node("div", "", "col-md-4");
      publicCol.append(node("label", words.public, "form-label fw-semibold d-block"));
      const publicWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const publicInput = document.createElement("input");
      publicInput.type = "checkbox";
      publicInput.className = "form-check-input";
      publicWrap.append(publicInput, node("span", words.public, "form-check-label fw-semibold"));
      publicCol.append(publicWrap);
      grid.append(publicCol);

      form.append(grid);
      const actions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
      actions.dataset.configActions = "1";
      const cancel = button(words.cancel, () => resetConfigForm(), "btn btn-light");
      const submit = node("button", words.save, "btn btn-primary");
      submit.type = "submit";
      actions.append(cancel, submit);
      form.append(actions);
      form.querySelectorAll("input,select,textarea").forEach(el => {
        el.disabled = !canWrite;
      });
      submit.disabled = !canWrite;
      editorBody.append(form);
      editorCard.append(editorBody);
      panel.append(editorCard);

      function resetConfigForm() {
        App.editors.close(editorCard);
        editingKey = null;
        form.reset();
        key.disabled = false;
        type.value = "string";
        publicInput.checked = false;
        submit.textContent = words.save;
      }

      form.addEventListener("submit", event => {
        event.preventDefault();
        if (!active() || !canWrite || submit.disabled) return;
        submit.disabled = true;
        perform(
          async () => {
            const payload = {
              value: parseValue(value.value, type.value),
              type: type.value,
              description: description.value.trim(),
              public: publicInput.checked
            };
            if (editingKey)
              await request("/api/admin/configs/" + encodeURIComponent(editingKey), { method: "PUT", body: payload });
            else await request("/api/admin/configs", { method: "POST", body: { key: key.value.trim(), ...payload } });
            if (active()) await configs();
          },
          editingKey ? words.saved : words.created,
          () => panel.querySelector("[data-config-actions]")
        ).finally(() => {
          submit.disabled = false;
        });
      });

      const listCard = node("div", "", "card border border-gray-200 shadow-sm");
      const listBody = node("div", "", "card-body p-0");
      const responsive = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-dashed align-middle gy-5 mb-0");
      const thead = node("thead");
      const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
      [words.key, words.value, words.type, words.public, words.actions].forEach(label => tr.append(node("th", label)));
      thead.append(tr);
      t.append(thead);
      const body = node("tbody");
      t.append(body);
      responsive.append(t);
      listBody.append(responsive);
      listCard.append(listBody);
      panel.append(listCard);

      const renderConfigRow = item => {
        const row = node("tr");
        cell(row, node("span", item.key, "fw-bold text-gray-900"));
        // Cấu hình bí mật (mật khẩu/token/API key) được server che giá trị: chỉ báo "đã có giá trị".
        const valueCell = item.masked
          ? node("span", item.hasValue ? words.secretSet : words.secretEmpty, "badge badge-light-warning")
          : node("code", valueText(item.value), "text-gray-700");
        cell(row, valueCell);
        cell(row, node("span", item.type, "badge badge-light-dark"));
        cell(
          row,
          node(
            "span",
            item.public ? words.yes : words.no,
            "badge badge-light-" + (item.public ? "success" : "secondary")
          )
        );
        let rowActions;
        rowActions = App.actionMenu(
          [
            {
              label: words.edit,
              action: () => {
                editingKey = item.key;
                key.value = item.key;
                key.disabled = true;
                type.value = item.type;
                value.value = item.masked ? "" : valueText(item.value);
                // Với cấu hình bí mật: để trống nghĩa là giữ nguyên giá trị cũ (server không ghi đè).
                value.placeholder = item.masked ? words.secretKeep : "";
                description.value = item.description || "";
                publicInput.checked = item.public === true;
                submit.textContent = words.save;
                App.editors.open(editorCard, { record: true, title: App.t("admin.edit"), onClose: resetConfigForm });
                value.focus({ preventScroll: true });
              }
            },
            { divider: true },
            {
              label: words.remove,
              danger: true,
              action: async () => {
                if (!active() || !canWrite || !(await App.confirm(words.confirm)) || !active()) return;
                perform(
                  async () => {
                    await request("/api/admin/configs/" + encodeURIComponent(item.key), { method: "DELETE" });
                    row.classList.add("opacity-50");
                    setTimeout(() => row.remove(), 900);
                  },
                  words.removed,
                  rowActions
                );
              }
            }
          ],
          { label: words.actions }
        );
        cell(row, canWrite ? rowActions : "—");
        body.append(row);
      };
      const appendConfigRows = items => items.forEach(renderConfigRow);
      configsInfinite = App.ui.remoteTable({
        target: body,
        mode: "cursor",
        limit: 10,
        isActive: () => ctx.isActive("configs") && generation === configsGeneration && listCard.isConnected,
        fetchPage: ({ cursor, limit, signal }) => {
          const query = new URLSearchParams({ limit: String(limit) });
          if (cursor) query.set("cursor", cursor);
          return request("/api/admin/configs?" + query.toString(), { signal });
        },
        append: appendConfigRows,
        onEmpty: () => empty(body)
      });
      await configsInfinite.ready;
    }

    async function site() {
      panel.replaceChildren();

      const [data, codeData, smtpData, siteCronJobs, emailTemplates] = await Promise.all([
        request("/api/admin/site-settings"),
        hasGrant("layout.read") ? request("/api/admin/site-code") : {},
        hasGrant("email.read") ? request("/api/admin/smtp") : {},
        hasGrant("cron.read")
          ? Promise.all(
              ["backup_cleanup", "audit_cleanup", "analytics_cleanup"].map(task =>
                request("/api/admin/cron?task=" + encodeURIComponent(task) + "&limit=1")
              )
            ).then(pages => pages.flatMap(page => page.items))
          : [],
        hasGrant("email.read") ? request("/api/admin/email-templates") : {}
      ]);

      if (disposed || !ctx.isActive("site")) return;
      const header = node("div", "", "mb-6");
      header.append(
        node("h2", App.t("admin.site_settings"), "fs-2 fw-bold mb-1"),
        node("p", App.t("frontend.website.each_tab_has_its_own_save_action_and_result_alert"), "text-muted mb-0")
      );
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
      window.renderLoginMethodsSettings(loginPane, data.loginMethods, vi, hasGrant("settings.write"));
      const announcementPane = addTab("announcement", App.t("site_announcement.default_title"));
      const smtpPane = addTab("smtp", "SMTP");
      const emailPane = addTab("email", App.t("frontend.website.email_templates"));
      const automationPane = addTab("automation", App.t("frontend.website.automation"));
      const cssPane = addTab("css", "CSS");
      const jsPane = addTab("js", "JS");

      for (const key of ["smtp", "email", "automation", "css", "js"]) {
        const grant = ["css", "js"].includes(key) ? "layout.read" : key === "automation" ? "cron.read" : "email.read";
        tabs[key].button.hidden = !hasGrant(grant);
      }

      function activateTab(key) {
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

      const addBasicControl = (caption, control, cls = "col-md-6", hint = "") => {
        const col = node("div", "", cls);
        col.append(node("label", caption, "form-label fw-semibold"), control);
        if (hint) col.append(node("div", hint, "form-text"));
        basicGrid.append(col);
        return control;
      };

      const appName = input(data.appName || "");
      appName.className = "form-control";
      if (!App.adminEditorUnlimited) appName.maxLength = 120;
      appName.required = true;
      addBasicControl(App.t("setup.app_name"), appName);

      const availableLanguages = await request("/api/system/languages");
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
      basicGrid.append(maintenanceCol);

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
      basicGrid.append(registrationCol);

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
      basicGrid.append(emailVerificationCol);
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
      basicGrid.append(sessionsCol);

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
        basicGrid.append(col);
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

      const basicActions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
      const saveBasic = node("button", words.save, "btn btn-primary");
      saveBasic.type = "submit";
      saveBasic.dataset.siteSettingsSave = "basic";
      basicActions.append(saveBasic);

      basicForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(basicAlert);
        const checkpoint = App.formDraftSnapshot?.(basicForm);
        saveBasic.disabled = true;
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              appName: appName.value.trim(),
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
          App.markFormClean?.(basicForm, checkpoint);
          document.body.dataset.pageLoaderMode = pageLoaderMode.value;
          showLocal(basicAlert, App.t("frontend.website.general_settings_saved"));
        } catch (error) {
          showLocal(basicAlert, error.message || words.failed, true);
        } finally {
          saveBasic.disabled = false;
        }
      });

      basicBody.append(basicGrid, maintenanceNotice, basicAlert, basicActions);
      basicCard.append(basicHead, basicBody);
      basicForm.append(basicCard);
      basicPane.append(basicForm);

      // Visitor announcement tab.
      const announcementForm = document.createElement("form");
      announcementForm.dataset.editModal = "admin.edit";
      const announcementCard = node("div", "", "card border border-gray-200 shadow-sm");
      const announcementHead = node("div", "", "card-header border-0 pt-6");
      const announcementTitleBox = node("div", "", "card-title flex-column align-items-start");
      announcementTitleBox.append(
        node("h3", App.t("frontend.website.visitor_announcement"), "fw-bold mb-1"),
        node("span", App.t("notice_editor.announcement_help"), "text-muted fs-7")
      );
      announcementHead.append(announcementTitleBox);
      const announcementBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const announcementGrid = node("div", "", "row g-6");

      const announcementEnabled = document.createElement("input");
      announcementEnabled.type = "checkbox";
      announcementEnabled.className = "form-check-input";
      announcementEnabled.checked = data.announcement?.enabled === true;
      const announcementSwitch = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      announcementSwitch.append(
        announcementEnabled,
        node("span", App.t("frontend.website.enable_announcement"), "form-check-label fw-semibold text-gray-800")
      );
      const announcementSwitchCol = node("div", "", "col-12");
      announcementSwitchCol.append(announcementSwitch);
      announcementGrid.append(announcementSwitchCol);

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
      const formatCol = node("label", "", "col-12");
      formatCol.append(
        node("span", App.t("announcement_template.format"), "form-label"),
        announcementFormat,
        node("p", App.t("announcement_template.help"), "form-text")
      );
      announcementGrid.append(formatCol);
      const announcementTitle = input(data.announcement?.title || "");
      announcementTitle.className = "form-control";
      if (!App.adminEditorUnlimited) announcementTitle.maxLength = 160;
      const titleCol = node("div", "", "col-12");
      titleCol.append(node("label", App.t("addons.public_note_title"), "form-label fw-semibold"), announcementTitle);
      announcementGrid.append(titleCol);

      const announcementContent = document.createElement("textarea");
      announcementContent.className = "form-control";
      announcementContent.rows = 6;
      if (!App.adminEditorUnlimited) announcementContent.maxLength = 5000;
      announcementContent.value = data.announcement?.content || "";
      const titleCount = countCharacters(announcementTitle, 160);
      const contentCount = countCharacters(announcementContent, () => announcementContent.maxLength);
      titleCol.append(titleCount.counter);
      const contentCol = node("div", "", "col-12");
      contentCol.append(
        node("label", App.t("addons.public_note_content"), "form-label fw-semibold"),
        announcementContent,
        contentCount.counter,
        node("div", App.t("frontend.website.content_is_rendered_as_safe_text_and_preserves_line_breaks"), "form-text")
      );
      announcementGrid.append(contentCol);

      const reshow = input();
      reshow.type = "checkbox";
      reshow.className = "form-check-input";
      const reshowLabel = node("label", "", "form-check form-check-custom form-check-solid align-items-start");
      reshowLabel.append(reshow, node("span", App.t("notice_editor.reshow"), "form-check-label text-gray-800"));
      const reshowCol = node("div", "", "col-12");
      reshowCol.append(reshowLabel, node("div", App.t("notice_editor.reshow_help"), "form-text"));
      announcementGrid.append(reshowCol);
      const previewLanguage = document.createElement("select");
      previewLanguage.className = "form-select";
      previewLanguage.dataset.announcementLanguage = "1";
      for (const item of data.languages || []) {
        const option = node("option", item.name);
        option.value = item.code;
        previewLanguage.append(option);
      }
      if (!previewLanguage.options.length) {
        const option = node("option", App.t("announcement_template.current_language"));
        option.value = "";
        previewLanguage.append(option);
      }
      const languageCol = node("label", "", "col-12");
      languageCol.append(node("span", App.t("announcement_template.preview_language"), "form-label"), previewLanguage);
      announcementGrid.append(languageCol);
      const announcementPreview = messagePreview();
      const updateAnnouncementPreview = () => {
        if (!App.adminEditorUnlimited)
          announcementContent.maxLength = announcementFormat.value === "template" ? 64000 : 5000;
        contentCount.update();
        announcementContent.classList.toggle("font-monospace", announcementFormat.value === "template");
        announcementContent.required = announcementEnabled.checked;
        announcementContent.setCustomValidity(
          announcementEnabled.checked && !announcementContent.value.trim()
            ? App.t("notice_editor.content_required")
            : ""
        );
        reshow.disabled = !announcementEnabled.checked;
        announcementPreview.update({
          title: announcementTitle.value.trim(),
          message:
            announcementFormat.value === "template"
              ? App.t("announcement_template.preview_help")
              : announcementContent.value.trim(),
          status: App.t(announcementEnabled.checked ? "notice_editor.enabled" : "notice_editor.disabled"),
          type: announcementEnabled.checked ? "success" : "secondary"
        });
      };
      for (const control of [announcementTitle, announcementContent, announcementEnabled, announcementFormat])
        control.addEventListener("input", updateAnnouncementPreview);
      updateAnnouncementPreview();
      const announcementColumns = node("div", "", "row g-6");
      const announcementEditorCol = node("div", "", "col-12 col-xl-8");
      const announcementPreviewCol = node("div", "", "col-12 col-xl-4");
      announcementEditorCol.append(announcementGrid);
      announcementPreviewCol.append(announcementPreview.card);
      announcementColumns.append(announcementEditorCol, announcementPreviewCol);

      const announcementAlert = localAlert();
      announcementAlert.dataset.siteSettingsAlert = "announcement";
      const announcementActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const insertExample = button(
        App.t("announcement_template.example"),
        async () => {
          if (saveAnnouncement.disabled) return;
          if (announcementContent.value.trim() && !(await App.confirm(App.t("announcement_template.replace")))) return;
          announcementFormat.value = "template";
          announcementContent.value =
            '<style>.notice{padding:16px;border-radius:12px;background:var(--announcement-panel,#eef6ff);color:var(--announcement-text,#173b68)}</style>\n<div class="notice"><h3><%= t("system.modal_notification") %></h3><p><%= site.name %></p><button id="notice-action"><%= t("site_announcement.close") %></button></div>\n<script>document.getElementById("notice-action").addEventListener("click", function(){ this.textContent = App.t("site_announcement.close"); });</script>';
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
        "btn btn-light-primary btn-sm"
      );
      const saveAnnouncement = node("button", words.save, "btn btn-primary btn-sm");
      saveAnnouncement.type = "submit";
      saveAnnouncement.dataset.siteSettingsSave = "announcement";
      announcementActions.append(insertExample, previewAnnouncement, saveAnnouncement);

      announcementForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (saveAnnouncement.disabled) return;
        updateAnnouncementPreview();
        if (!announcementForm.reportValidity()) return;
        clearLocal(announcementAlert);
        const controls = [...announcementForm.querySelectorAll("input, textarea, select, button")];
        const disabled = controls.map(control => control.disabled);
        const draft = {
          announcementEnabled: announcementEnabled.checked,
          announcementTitle: announcementTitle.value.trim(),
          announcementContent: announcementContent.value.trim(),
          announcementFormat: announcementFormat.value,
          announcementReshow: announcementEnabled.checked && reshow.checked
        };
        controls.forEach(control => {
          control.disabled = true;
        });
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: draft
          });
          reshow.checked = false;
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

      // SMTP tab.
      const smtpForm = document.createElement("form");
      smtpForm.dataset.editModal = "admin.edit";
      const smtpCard = node("div", "", "card border border-gray-200 shadow-sm");
      const smtpHead = node("div", "", "card-header border-0 pt-6");
      const smtpTitle = node("div", "", "card-title flex-column align-items-start");
      smtpTitle.append(
        node("h3", "SMTP", "fw-bold mb-1"),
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
        col.append(node("label", caption, "form-label fw-semibold"), control);
        if (hint) col.append(node("div", hint, "form-text"));
        smtpGrid.append(col);
        return control;
      };

      const smtpHost = input(smtpData.host || "");
      smtpHost.className = "form-control";
      smtpHost.required = true;
      smtpHost.maxLength = 255;
      smtpField("Host", smtpHost);

      const smtpPort = input(smtpData.port || 587, "number");
      smtpPort.className = "form-control";
      smtpPort.min = "1";
      smtpPort.max = "65535";
      smtpPort.required = true;
      smtpField("Port", smtpPort);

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
      smtpFromName.placeholder = data.appName || "Website";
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
      const senderPreviewText = node("div", "", "fw-semibold text-gray-800");
      senderPreview.append(senderPreviewText);
      senderPreviewCol.append(senderPreview);
      smtpGrid.append(senderPreviewCol);
      const updateSenderPreview = () => {
        const name = smtpFromName.value.trim() || data.appName || App.t("admin.site");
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

      const smtpAlert = localAlert();
      smtpAlert.dataset.siteSettingsAlert = "smtp";
      const smtpActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const testSmtp = button(
        App.t("frontend.website.save_send_test"),
        async () => {
          clearLocal(smtpAlert);
          if (!smtpTestTo.value.trim()) {
            showLocal(smtpAlert, App.t("frontend.website.enter_a_test_recipient"), true);
            return;
          }
          testSmtp.disabled = true;
          const checkpoint = App.formDraftSnapshot?.(smtpForm);
          try {
            await request("/api/admin/smtp", {
              method: "PUT",
              body: {
                host: smtpHost.value.trim(),
                port: Number(smtpPort.value),
                username: smtpUsername.value.trim(),
                password: smtpPassword.value || undefined,
                secure: smtpSecure.checked,
                fromName: smtpFromName.value.trim(),
                fromEmail: smtpFromEmail.value.trim()
              }
            });
            App.markFormClean?.(smtpForm, checkpoint);
            await request("/api/admin/smtp/test", {
              method: "POST",
              body: { to: smtpTestTo.value.trim() }
            });
            showLocal(smtpAlert, App.t("frontend.website.smtp_saved_and_test_email_sent"));
          } catch (error) {
            showLocal(smtpAlert, error.message || words.failed, true);
          } finally {
            testSmtp.disabled = false;
          }
        },
        "btn btn-light-primary"
      );

      const saveSmtp = node("button", words.save, "btn btn-primary");
      saveSmtp.type = "submit";
      saveSmtp.dataset.siteSettingsSave = "smtp";
      smtpActions.append(testSmtp, saveSmtp);

      smtpForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(smtpAlert);
        const checkpoint = App.formDraftSnapshot?.(smtpForm);
        saveSmtp.disabled = true;
        try {
          await request("/api/admin/smtp", {
            method: "PUT",
            body: {
              host: smtpHost.value.trim(),
              port: Number(smtpPort.value),
              username: smtpUsername.value.trim(),
              password: smtpPassword.value || undefined,
              secure: smtpSecure.checked,
              fromName: smtpFromName.value.trim(),
              fromEmail: smtpFromEmail.value.trim()
            }
          });
          App.markFormClean?.(smtpForm, checkpoint);
          showLocal(smtpAlert, App.t("frontend.website.smtp_settings_saved"));
        } catch (error) {
          showLocal(smtpAlert, error.message || words.failed, true);
        } finally {
          saveSmtp.disabled = false;
        }
      });

      smtpBody.append(smtpGrid, smtpAlert, smtpActions);
      smtpCard.append(smtpHead, smtpBody);
      smtpForm.append(smtpCard);
      smtpPane.append(smtpForm);

      // Plain-text templates render inside a controlled email layout.
      emailPane.append(
        node(
          "div",
          App.t("frontend.website.variables_is_required_and_allowed_only_in_the_login_approval_body"),
          "alert alert-light-primary mb-5"
        )
      );
      for (const [kind, titleText] of [
        ["welcome", App.t("frontend.website.account_welcome")],
        ["verification", App.t("frontend.website.email_verification")],
        ["reset", App.t("frontend.website.password_recovery")],
        ["login_alert", App.t("frontend.website.new_login_alert")],
        ["login_approval", App.t("frontend.website.login_approval_code")],
        ["smtp_test", App.t("frontend.website.smtp_test")],
        ["critical", App.t("frontend.website.critical_system_error")]
      ]) {
        const template = emailTemplates[kind] || {};
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-5");
        const head = node("div", "", "card-header border-0 pt-5");
        head.append(node("h3", titleText, "card-title fw-bold"));
        const body = node("div", "", "card-body pt-2 p-5");
        const form = document.createElement("form");
        const subject = input(template.subject || "");
        subject.className = "form-control";
        if (!App.adminEditorUnlimited) subject.maxLength = 200;
        subject.required = true;
        const subjectField = node("div", "", "mb-4");
        subjectField.append(node("label", App.t("frontend.system.subject"), "form-label fw-semibold"), subject);
        const content = document.createElement("textarea");
        content.className = "form-control";
        content.rows = 6;
        if (!App.adminEditorUnlimited) content.maxLength = 12000;
        content.required = true;
        content.value = template.body || "";
        const contentField = node("div", "", "mb-4");
        contentField.append(node("label", App.t("frontend.website.body"), "form-label fw-semibold"), content);
        const alertBox = localAlert();
        alertBox.dataset.siteSettingsAlert = "email-" + kind;
        const previewFrame = document.createElement("iframe");
        previewFrame.className = "w-100 border rounded d-none mt-4";
        previewFrame.style.height = "250px";
        previewFrame.setAttribute("sandbox", "");
        previewFrame.title = App.t("frontend.website.email_preview");
        const actionRow = node("div", "", "d-flex justify-content-end gap-2");
        const previewBtn = button(
          App.t("frontend.layout_editor.preview"),
          async () => {
            previewBtn.disabled = true;
            clearLocal(alertBox);
            try {
              const result = await request("/api/admin/email-templates/" + kind + "/preview", {
                method: "POST",
                body: { subject: subject.value, body: content.value }
              });
              previewFrame.srcdoc = result.html;
              previewFrame.classList.remove("d-none");
            } catch (error) {
              showLocal(alertBox, error.message || words.failed, true);
            } finally {
              previewBtn.disabled = false;
            }
          },
          "btn btn-light-primary"
        );
        const saveBtn = node("button", words.save, "btn btn-primary");
        saveBtn.type = "submit";
        saveBtn.dataset.siteSettingsSave = "email-" + kind;
        actionRow.append(previewBtn, saveBtn);
        form.append(subjectField, contentField, alertBox, actionRow, previewFrame);
        form.addEventListener("submit", async event => {
          event.preventDefault();
          saveBtn.disabled = true;
          const checkpoint = App.formDraftSnapshot?.(form);
          clearLocal(alertBox);
          try {
            await request("/api/admin/email-templates/" + kind, {
              method: "PUT",
              body: { subject: subject.value, body: content.value }
            });
            App.markFormClean?.(form, checkpoint);
            showLocal(alertBox, App.t("frontend.website.email_template_saved"));
          } catch (error) {
            showLocal(alertBox, error.message || words.failed, true);
          } finally {
            saveBtn.disabled = false;
          }
        });
        form.dataset.editModal = "admin.edit";
        body.append(form);
        card.append(head, body);
        emailPane.append(card);
      }

      // Automatic cleanup tab. These are native Cron jobs and still appear in the Cron manager.
      const automationCard = node("div", "", "card border border-gray-200 shadow-sm");
      const automationHead = node("div", "", "card-header border-0 pt-6");
      const automationTitle = node("div", "", "card-title flex-column align-items-start");
      automationTitle.append(
        node("h3", App.t("frontend.website.automatic_cleanup"), "fw-bold mb-1"),
        node(
          "span",
          App.t("frontend.website.these_jobs_run_through_the_application_s_shared_cron_scheduler"),
          "text-muted fs-7"
        )
      );
      automationHead.append(automationTitle);
      const automationBody = node("div", "", "card-body pt-2 p-6 p-lg-8");
      const cleanupList = node("div", "", "d-flex flex-column gap-5");
      const automationAlert = localAlert();
      automationAlert.dataset.siteSettingsAlert = "automation";

      const cleanupSpecs = [
        {
          task: "backup_cleanup",
          name: "Cleanup old backups",
          label: App.t("frontend.system.delete_old_backups"),
          days: 30,
          time: "03:30"
        },
        {
          task: "audit_cleanup",
          name: "Cleanup audit logs",
          label: App.t("frontend.website.delete_old_admin_logs"),
          days: 90,
          time: "03:40"
        },
        {
          task: "analytics_cleanup",
          name: "Cleanup analytics logs",
          label: App.t("frontend.website.delete_old_analytics_logs"),
          days: 90,
          time: "03:50"
        }
      ];
      const cleanupControls = [];

      for (const spec of cleanupSpecs) {
        const job = siteCronJobs.find(item => item.task === spec.task) || null;
        const box = node("div", "", "border border-gray-200 rounded-3 p-4 p-md-5");
        const boxTop = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
        const boxTitle = node("div");
        boxTitle.append(
          node("div", spec.label, "fw-bold text-gray-900"),
          node("div", App.t("frontend.website.data_older_than_the_retention_period_will_be_deleted"), "text-muted fs-8")
        );
        const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
        const cleanupEnabled = input(job?.enabled === true, "checkbox");
        cleanupEnabled.className = "form-check-input";
        enabledWrap.append(cleanupEnabled, node("span", App.t("activity.enabled"), "form-check-label fw-semibold"));
        boxTop.append(boxTitle, enabledWrap);

        const row = node("div", "", "row g-4");
        const daysCol = node("div", "", "col-md-4");
        const daysInput = input(job?.cleanup?.retentionDays || spec.days, "number");
        daysInput.className = "form-control";
        daysInput.min = "1";
        daysInput.max = "3650";
        daysCol.append(node("label", App.t("frontend.system.retention_days"), "form-label fw-semibold"), daysInput);

        const timeCol = node("div", "", "col-md-4");
        const timeInput = input(job?.schedule?.time || spec.time, "time");
        timeInput.className = "form-control";
        timeCol.append(node("label", App.t("frontend.system.run_at"), "form-label fw-semibold"), timeInput);

        const zoneCol = node("div", "", "col-md-4");
        const zoneInput = select(["Asia/Ho_Chi_Minh", "UTC"], job?.schedule?.timezone || "Asia/Ho_Chi_Minh");
        zoneInput.className = "form-select";
        zoneCol.append(node("label", App.t("frontend.system.time_zone"), "form-label fw-semibold"), zoneInput);

        row.append(daysCol, timeCol, zoneCol);
        box.append(boxTop, row);
        cleanupList.append(box);
        cleanupControls.push({
          spec,
          job,
          enabled: cleanupEnabled,
          days: daysInput,
          time: timeInput,
          timezone: zoneInput
        });
      }

      const automationActions = node("div", "", "d-flex justify-content-end mt-6");
      const saveAutomation = node("button", words.save, "btn btn-primary");
      saveAutomation.type = "button";
      saveAutomation.dataset.siteSettingsSave = "automation";
      automationActions.append(saveAutomation);

      saveAutomation.addEventListener("click", async () => {
        clearLocal(automationAlert);
        saveAutomation.disabled = true;
        try {
          for (const item of cleanupControls) {
            const payload = {
              name: item.job?.name || item.spec.name,
              task: item.spec.task,
              enabled: item.enabled.checked,
              cleanup: { retentionDays: Number(item.days.value) },
              schedule: {
                ...(item.job?.schedule || {}),
                type: item.job?.schedule?.type || "daily",
                time: item.time.value || item.spec.time,
                timezone: item.timezone.value
              }
            };
            if (item.job?._id) {
              await request("/api/admin/cron/" + encodeURIComponent(item.job._id), { method: "PATCH", body: payload });
            } else {
              const created = await request("/api/admin/cron", { method: "POST", body: payload });
              item.job = created;
            }
          }
          showLocal(automationAlert, App.t("frontend.website.cleanup_schedules_saved"));
        } catch (error) {
          showLocal(automationAlert, error.message || words.failed, true);
        } finally {
          saveAutomation.disabled = false;
        }
      });

      automationBody.append(cleanupList, automationAlert, automationActions);
      automationCard.append(automationHead, automationBody);
      automationCard.dataset.editModal = "frontend.website.automatic_cleanup";
      automationPane.append(automationCard);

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
        smtp: "email.write",
        email: "email.write",
        automation: "cron.write"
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
      activateTab("basic");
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
      form.append(searchRow, searchStatus, labelled(App.t("frontend.admin_operations.recipient"), recipients));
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
      actions.append(send);
      form.append(actions);
      card.append(form);
      editorCol.append(card);
      previewCol.append(preview.card);
      columns.append(editorCol, previewCol);
      panel.append(columns);

      async function findUsers() {
        if (sending) return;
        const version = ++searchVersion;
        const selected = recipients.value;
        searchButton.disabled = true;
        recipients.disabled = true;
        send.disabled = true;
        searchStatus.textContent = App.t("notice_editor.searching");
        try {
          const result = await request("/api/admin/users?limit=100&q=" + encodeURIComponent(search.value.trim()));
          if (version !== searchVersion || !panel.contains(form)) return;
          recipients.replaceChildren();
          const placeholder = node("option", App.t("frontend.website.choose_recipient"));
          placeholder.value = "";
          recipients.append(placeholder);
          for (const user of result.items) {
            const option = node("option", (user.name || user.username) + " · " + user.email);
            option.value = user._id;
            recipients.append(option);
          }
          if ([...recipients.options].some(option => option.value === selected)) recipients.value = selected;
          searchStatus.textContent = App.t(
            result.items.length ? "notice_editor.search_results" : "notice_editor.no_users",
            {
              count: result.items.length
            }
          );
        } catch (error) {
          if (version === searchVersion && panel.contains(form)) {
            searchStatus.textContent = App.t("notice_editor.search_failed");
            note(error.message, true);
          }
        } finally {
          if (version === searchVersion) {
            searchButton.disabled = false;
            recipients.disabled = false;
            send.disabled = false;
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
        if (sending || send.disabled) return;
        updatePreview();
        if (!form.reportValidity()) return;
        const draft = {
          userId: recipients.value,
          category: category.value,
          type: type.value,
          title: title.value.trim(),
          message: messageInput.value.trim(),
          url: url.value.trim() || "/"
        };
        const recipient = recipients.selectedOptions[0]?.textContent || "";
        sending = true;
        const controls = [...form.querySelectorAll("input, select, textarea, button")];
        controls.forEach(control => {
          control.disabled = true;
        });
        try {
          if (!(await App.confirm(App.t("notice_editor.confirm_send", { recipient })))) return;
          if (!panel.contains(form)) return;
          await request("/api/admin/notifications", { method: "POST", body: draft });
          if (!panel.contains(form)) return;
          note(App.t("notice_editor.saved"));
          title.value = "";
          messageInput.value = "";
          titleCount.update();
          messageCount.update();
          updatePreview();
        } catch (error) {
          if (panel.contains(form)) note(error.message, true);
        } finally {
          sending = false;
          controls.forEach(control => {
            control.disabled = false;
          });
        }
      });
      await findUsers();
    }

    const languages = async () => {
      await loadScript("/js/language-editor.js");
      return window.renderLanguageEditor(panel, vi);
    };
    const layout = async () => {
      await loadScript("/js/layout-studio-pro.js");
      await loadScript("/js/layout-editor.js");
      if (disposed || !ctx.isActive("layout")) return;
      const cleanup = await window.renderLayoutEditor(panel, vi);
      if (disposed || !ctx.isActive("layout")) {
        cleanup?.();
        return;
      }
      layoutCleanup = cleanup;
      return layoutCleanup;
    };
    const errorPages = async () => {
      await loadScript("/js/admin/error-pages.js");
      if (disposed || !ctx.isActive("errorPages")) return;
      const cleanup = await window.renderErrorPageManager(panel, { App, vi, request, hasGrant });
      if (disposed || !ctx.isActive("errorPages")) cleanup?.();
      else errorPagesCleanup = cleanup;
      return errorPagesCleanup;
    };
    const siteView = async () => {
      await loadScript("/js/login-methods-admin.js");
      if (disposed || !ctx.isActive("site")) return;
      return site();
    };
    return {
      views: { site: siteView, configs, notifications, languages, layout, errorPages },
      cleanup() {
        configsGeneration += 1;
        configsInfinite?.destroy();
        configsInfinite = null;
        disposed = true;
        for (const cancel of imageTasks) cancel();
        imageTasks.clear();
        formDrafts.forEach(draft => draft.destroy());
        window.__layoutEditorCleanup?.();
        if (typeof layoutCleanup === "function") layoutCleanup();
        layoutCleanup = null;
        errorPagesCleanup?.();
        errorPagesCleanup = null;
      }
    };
  });
})();
