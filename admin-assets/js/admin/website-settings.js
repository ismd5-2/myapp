"use strict";

window.renderWebsiteSettings = async (ctx, { w, countCharacters, historyPanel, formDrafts, imageTasks, alive }) => {
  const { App, button, hasGrant, input, node, panel, request, select, vi, words } = ctx;
  panel.replaceChildren();

  const [data, availableLanguages] = await Promise.all([
    request("/api/admin/site-settings"),
    request("/api/system/languages")
  ]);
  if (!alive()) return;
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
  registrationCol.append(node("label", App.t("frontend.website.registration_title"), "form-label fw-semibold d-block"));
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
    node("span", App.t("frontend.website.require_email_verification_for_new_accounts"), "form-check-label fw-semibold")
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
        App.t(policy === "favicon" ? "frontend.website.ico_max_512_kb" : "frontend.website.jpeg_png_or_webp_max_2_mb"),
        "form-text"
      )
    );
    let pending = null,
      saving = false;
    const live = () => alive() && box.isConnected;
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
    [registrationEnabled, App.t("frontend.website.registration_title"), App.t("frontend.website.registration_hint")],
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
      if (!alive() || !basicForm.isConnected || checkpoint !== App.formDraftSnapshot?.(basicForm)) return;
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
  reshowLabel.append(reshow, node("span", App.t("notice_editor.reshow"), "form-check-label fw-semibold text-gray-800"));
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
    previewStatus.textContent = App.t(draft.announcementEnabled ? "notice_editor.enabled" : "notice_editor.disabled");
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
      tabs[key].pane.querySelectorAll("input, textarea, select, button").forEach(control => (control.disabled = true));
  }
  for (const form of panel.querySelectorAll("form")) {
    const draft = App.watchFormDraft?.(form);
    if (draft) formDrafts.push(draft);
  }
  activateTab(new URLSearchParams(location.search).get("siteTab") || "basic");
};
