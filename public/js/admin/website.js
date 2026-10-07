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
    let layoutCleanup = null;
    async function configs() {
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
      editorBody.append(form);
      editorCard.append(editorBody);
      panel.append(editorCard);

      function resetConfigForm() {
        editingKey = null;
        form.reset();
        key.disabled = false;
        type.value = "string";
        publicInput.checked = false;
        submit.textContent = words.save;
      }

      form.addEventListener("submit", event => {
        event.preventDefault();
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
            await configs();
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

      const items = await request("/api/admin/configs");
      for (const item of items) {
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
                editorCard.scrollIntoView({ behavior: "smooth", block: "start" });
                value.focus({ preventScroll: true });
              }
            },
            { divider: true },
            {
              label: words.remove,
              danger: true,
              action: async () => {
                if (!(await App.confirm(words.confirm))) return;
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
        cell(row, rowActions);
        body.append(row);
      }
      empty(body);
    }

    async function site() {
      const label = (viText, enText) => (vi ? viText : enText);
      panel.replaceChildren();

      const [data, codeData, smtpData, siteCronJobs, emailTemplates] = await Promise.all([
        request("/api/admin/site-settings"),
        hasGrant("layout.read") ? request("/api/admin/site-code") : {},
        hasGrant("email.read") ? request("/api/admin/smtp") : {},
        hasGrant("cron.read") ? request("/api/admin/cron") : [],
        hasGrant("email.read") ? request("/api/admin/email-templates") : {}
      ]);

      const header = node("div", "", "mb-6");
      header.append(
        node("h2", label("Cài đặt website", "Site settings"), "fs-2 fw-bold mb-1"),
        node(
          "p",
          label("Mỗi tab có nút lưu và thông báo kết quả riêng.", "Each tab has its own save action and result alert."),
          "text-muted mb-0"
        )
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

      nav.append(navTabs);
      panel.append(nav);

      const panes = node("div");
      panel.append(panes);

      const tabs = {};
      const addTab = (key, titleText) => {
        const tabButton = button(
          titleText,
          () => activateTab(key),
          "nav-link btn btn-sm btn-color-gray-600 btn-active-primary px-3 py-2 text-nowrap"
        );
        tabButton.dataset.siteSettingsTab = key;
        navTabs.append(tabButton);

        const pane = node("div", "", "d-none");
        pane.dataset.siteSettingsPane = key;
        panes.append(pane);
        tabs[key] = { button: tabButton, pane };
        return pane;
      };

      const basicPane = addTab("basic", label("Cơ bản", "General"));
      const loginPane = addTab("login", label("Đăng nhập và CAPTCHA", "Sign-in and CAPTCHA"));
      window.renderLoginMethodsSettings(loginPane, data.loginMethods, vi, hasGrant("settings.write"));
      const announcementPane = addTab("announcement", label("Thông báo", "Announcement"));
      const smtpPane = addTab("smtp", "SMTP");
      const emailPane = addTab("email", label("Mẫu email", "Email templates"));
      const automationPane = addTab("automation", label("Tự động", "Automation"));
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
          item.pane.classList.toggle("d-none", !active);
        }
      }

      // General settings tab.
      const basicForm = document.createElement("form");
      const basicCard = node("div", "", "card border border-gray-200 shadow-sm");
      const basicHead = node("div", "", "card-header border-0 pt-6");
      basicHead.append(node("h3", label("Thông tin website", "Website details"), "card-title fw-bold"));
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
      appName.maxLength = 120;
      appName.required = true;
      addBasicControl(label("Tên ứng dụng", "Application name"), appName);

      const availableLanguages = await request("/api/system/languages");
      const language = select(
        availableLanguages.map(item => item.code),
        data.language || "vi"
      );
      language.className = "form-select";
      for (const option of language.options)
        option.textContent = availableLanguages.find(item => item.code === option.value)?.name || option.value;
      addBasicControl(label("Ngôn ngữ mặc định", "Default language"), language);

      const description = document.createElement("textarea");
      description.className = "form-control";
      description.rows = 4;
      description.maxLength = 500;
      description.value = data.description || "";
      addBasicControl(label("Mô tả website", "Site description"), description, "col-12");

      const theme = select(["system", "light", "dark"], data.theme || "system");
      theme.className = "form-select";
      for (const option of theme.options) {
        option.textContent = {
          system: label("Theo hệ thống", "System"),
          light: label("Sáng", "Light"),
          dark: label("Tối", "Dark")
        }[option.value];
      }
      addBasicControl(label("Giao diện mặc định", "Default theme"), theme);

      const maintenanceCol = node("div", "", "col-md-6");
      maintenanceCol.append(
        node("label", label("Chế độ bảo trì", "Maintenance mode"), "form-label fw-semibold d-block")
      );
      const maintenanceWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
      const maintenance = document.createElement("input");
      maintenance.type = "checkbox";
      maintenance.className = "form-check-input";
      maintenance.checked = data.maintenance === true;
      maintenanceWrap.append(
        maintenance,
        node("span", label("Bật bảo trì", "Enable maintenance"), "form-check-label fw-semibold")
      );
      maintenanceCol.append(
        maintenanceWrap,
        node(
          "div",
          label(
            "Khi bật, user/guest chỉ thấy trang bảo trì; admin đã đăng nhập vẫn hoạt động bình thường.",
            "When enabled, users/guests only see maintenance; signed-in admins continue normally."
          ),
          "form-text"
        )
      );
      basicGrid.append(maintenanceCol);

      const emailVerificationCol = node("div", "", "col-md-6");
      emailVerificationCol.append(
        node("label", label("Xác minh tài khoản mới", "New account verification"), "form-label fw-semibold d-block")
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
          label("Yêu cầu xác minh email khi tạo tài khoản", "Require email verification for new accounts"),
          "form-check-label fw-semibold"
        )
      );
      emailVerificationCol.append(
        emailVerificationWrap,
        node(
          "div",
          label(
            "Chỉ áp dụng cho tài khoản tạo mới khi tùy chọn này đang bật. Cần cấu hình SMTP để gửi liên kết xác minh.",
            "Only applies to accounts created while this option is enabled. SMTP must be configured to send the verification link."
          ),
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
        node(
          "span",
          label("Chỉ một phiên đăng nhập duy nhất", "Only one active login session"),
          "form-check-label fw-semibold"
        )
      );
      sessionsCol.append(
        sessionsWrap,
        node(
          "div",
          label(
            "Bật: giữ phiên còn hiệu lực mới nhất, đăng xuất các phiên cũ. Tắt: cho phép nhiều phiên và user tự đăng xuất từng phiên tại Bảo mật.",
            "On: keep the latest valid session and sign out older sessions. Off: allow multiple sessions; users can sign out individual sessions in Security."
          ),
          "form-text"
        )
      );
      basicGrid.append(sessionsCol);

      const logoCol = node("div", "", "col-12");
      logoCol.append(node("label", "Logo", "form-label fw-semibold d-block"));
      const logoBox = node("div", "", "d-flex flex-wrap align-items-center gap-5");
      const logoPreviewWrap = node("div", "", "symbol symbol-100px bg-light rounded p-3");
      const logoPreview = document.createElement("img");
      logoPreview.src = data.logo || "/media/logos/logo-2.svg";
      logoPreview.alt = "Logo";
      logoPreview.className = "mw-100 mh-100px object-fit-contain";
      logoPreviewWrap.append(logoPreview);
      const logoActions = node("div", "", "d-flex flex-column gap-2");
      const logoInput = document.createElement("input");
      logoInput.type = "file";
      logoInput.accept = "image/jpeg,image/png,image/webp";
      logoInput.className = "d-none";
      const chooseLogo = button(
        label("Chọn logo mới", "Choose new logo"),
        () => logoInput.click(),
        "btn btn-light-primary"
      );
      logoActions.append(
        chooseLogo,
        node("span", label("JPEG, PNG hoặc WebP · tối đa 2 MB", "JPEG, PNG or WebP · max 2 MB"), "text-muted fs-8")
      );
      logoBox.append(logoPreviewWrap, logoActions, logoInput);
      logoCol.append(logoBox);
      basicGrid.append(logoCol);

      const faviconCol = node("div", "", "col-12");
      faviconCol.append(node("label", "Favicon", "form-label fw-semibold d-block"));
      const faviconBox = node("div", "", "d-flex flex-wrap align-items-center gap-5");
      const faviconPreviewWrap = node("div", "", "symbol symbol-64px bg-light rounded p-2");
      const faviconPreview = document.createElement("img");
      faviconPreview.src = data.favicon || "/media/logos/favicon.ico";
      faviconPreview.alt = "Favicon";
      faviconPreview.className = "mw-100 mh-50px object-fit-contain";
      faviconPreviewWrap.append(faviconPreview);
      const faviconActions = node("div", "", "d-flex flex-column gap-2");
      const faviconInput = document.createElement("input");
      faviconInput.type = "file";
      faviconInput.accept = ".ico,image/x-icon,image/vnd.microsoft.icon";
      faviconInput.className = "d-none";
      const chooseFavicon = button(
        label("Chọn favicon.ico mới", "Choose new favicon.ico"),
        () => faviconInput.click(),
        "btn btn-light-primary"
      );
      faviconActions.append(
        chooseFavicon,
        node("span", label("ICO · tối đa 512 KB", "ICO · max 512 KB"), "text-muted fs-8")
      );
      faviconBox.append(faviconPreviewWrap, faviconActions, faviconInput);
      faviconCol.append(faviconBox);
      basicGrid.append(faviconCol);

      const maintenanceNotice = node("div", "", "alert alert-warning d-flex align-items-center mt-6");
      maintenanceNotice.classList.toggle("d-none", !maintenance.checked);
      maintenanceNotice.append(
        node("i", "", "ki-duotone ki-shield-tick fs-2x me-4"),
        node(
          "div",
          label(
            "Lối đăng nhập quản trị khi bảo trì: /login?admin=1",
            "Admin sign-in path during maintenance: /login?admin=1"
          ),
          "fw-semibold"
        )
      );
      maintenance.addEventListener("change", () => maintenanceNotice.classList.toggle("d-none", !maintenance.checked));

      const basicAlert = localAlert();
      basicAlert.dataset.siteSettingsAlert = "basic";

      logoInput.addEventListener("change", () => {
        const file = logoInput.files?.[0];
        if (!file) return;
        clearLocal(basicAlert);
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
          showLocal(
            basicAlert,
            label("Logo không hợp lệ hoặc vượt quá 2 MB.", "Invalid logo or file exceeds 2 MB."),
            true
          );
          logoInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", async () => {
          chooseLogo.disabled = true;
          try {
            const updated = await request("/api/admin/site-settings/logo", {
              method: "POST",
              body: { data: reader.result }
            });
            logoPreview.src = updated.logo;
            showLocal(basicAlert, label("Đã cập nhật logo.", "Logo updated."));
          } catch (error) {
            showLocal(basicAlert, error.message || words.failed, true);
          } finally {
            chooseLogo.disabled = false;
            logoInput.value = "";
          }
        });
        reader.readAsDataURL(file);
      });

      const pwaPng = (file, size) =>
        new Promise((resolve, reject) => {
          const objectUrl = URL.createObjectURL(file);
          const image = new Image();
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
              URL.revokeObjectURL(objectUrl);
            }
          };
          image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error(label("Không thể đọc favicon.ico.", "Unable to decode favicon.ico.")));
          };
          image.src = objectUrl;
        });

      faviconInput.addEventListener("change", () => {
        const file = faviconInput.files?.[0];
        if (!file) return;
        clearLocal(basicAlert);
        if (!file.name.toLowerCase().endsWith(".ico") || file.size > 512 * 1024) {
          showLocal(
            basicAlert,
            label("Favicon phải là file .ico và không vượt quá 512 KB.", "Favicon must be an .ico file up to 512 KB."),
            true
          );
          faviconInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", async () => {
          chooseFavicon.disabled = true;
          try {
            const [icon192, icon512, appleIcon] = await Promise.all([
              pwaPng(file, 192),
              pwaPng(file, 512),
              pwaPng(file, 180)
            ]);
            const updated = await request("/api/admin/site-settings/favicon", {
              method: "POST",
              body: {
                data: reader.result,
                pwa: { icon192, icon512, appleIcon }
              }
            });
            const version = updated.pwa?.version || Date.now();
            const url = updated.favicon + "?v=" + version;
            faviconPreview.src = url;
            for (const icon of document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]')) {
              icon.href = url;
            }
            const apple = document.querySelector('link[rel="apple-touch-icon"]');
            if (apple) apple.href = "/pwa/apple-touch-icon.png?v=" + version;
            const manifest = document.querySelector('link[rel="manifest"]');
            if (manifest) manifest.href = "/manifest.webmanifest?v=" + version;
            navigator.serviceWorker
              ?.getRegistration?.()
              .then(registration => registration?.update())
              .catch(() => {});
            showLocal(basicAlert, label("Đã cập nhật favicon và icon PWA.", "Favicon and PWA icons updated."));
          } catch (error) {
            showLocal(basicAlert, error.message || words.failed, true);
          } finally {
            chooseFavicon.disabled = false;
            faviconInput.value = "";
          }
        });
        reader.readAsDataURL(file);
      });

      const basicActions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
      const saveBasic = node("button", words.save, "btn btn-primary");
      saveBasic.type = "submit";
      saveBasic.dataset.siteSettingsSave = "basic";
      basicActions.append(saveBasic);

      basicForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(basicAlert);
        saveBasic.disabled = true;
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              appName: appName.value.trim(),
              description: description.value.trim(),
              theme: theme.value,
              language: language.value,
              maintenance: maintenance.checked,
              requireEmailVerification: requireEmailVerification.checked,
              singleLoginSession: singleLoginSession.checked
            }
          });
          showLocal(basicAlert, label("Đã lưu cài đặt cơ bản.", "General settings saved."));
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
      const announcementCard = node("div", "", "card border border-gray-200 shadow-sm");
      const announcementHead = node("div", "", "card-header border-0 pt-6");
      const announcementTitleBox = node("div", "", "card-title flex-column align-items-start");
      announcementTitleBox.append(
        node("h3", label("Thông báo khách truy cập", "Visitor announcement"), "fw-bold mb-1"),
        node(
          "span",
          label(
            "Hiển thị bằng modal AJAX và cho phép khách ẩn trong 1 hoặc 3 ngày.",
            "Loaded as an AJAX modal and can be hidden for 1 or 3 days."
          ),
          "text-muted fs-7"
        )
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
        node("span", label("Bật thông báo", "Enable announcement"), "form-check-label fw-semibold")
      );
      const announcementSwitchCol = node("div", "", "col-12");
      announcementSwitchCol.append(announcementSwitch);
      announcementGrid.append(announcementSwitchCol);

      const announcementTitle = input(data.announcement?.title || "");
      announcementTitle.className = "form-control";
      announcementTitle.maxLength = 160;
      const titleCol = node("div", "", "col-12");
      titleCol.append(node("label", label("Tiêu đề", "Title"), "form-label fw-semibold"), announcementTitle);
      announcementGrid.append(titleCol);

      const announcementContent = document.createElement("textarea");
      announcementContent.className = "form-control";
      announcementContent.rows = 6;
      announcementContent.maxLength = 5000;
      announcementContent.value = data.announcement?.content || "";
      const contentCol = node("div", "", "col-12");
      contentCol.append(
        node("label", label("Nội dung", "Content"), "form-label fw-semibold"),
        announcementContent,
        node(
          "div",
          label(
            "Nội dung được hiển thị dạng văn bản an toàn và giữ nguyên xuống dòng.",
            "Content is rendered as safe text and preserves line breaks."
          ),
          "form-text"
        )
      );
      announcementGrid.append(contentCol);

      const announcementAlert = localAlert();
      announcementAlert.dataset.siteSettingsAlert = "announcement";
      const announcementActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const previewAnnouncement = button(
        label("Xem thử modal", "Preview modal"),
        async () => {
          clearLocal(announcementAlert);
          previewAnnouncement.disabled = true;
          try {
            await App.loadModal("site", "announcement", {
              preview: true,
              title: announcementTitle.value.trim(),
              content: announcementContent.value.trim()
            });
          } catch (error) {
            showLocal(announcementAlert, error.message || words.failed, true);
          } finally {
            previewAnnouncement.disabled = false;
          }
        },
        "btn btn-light-primary"
      );
      const saveAnnouncement = node("button", words.save, "btn btn-primary");
      saveAnnouncement.type = "submit";
      saveAnnouncement.dataset.siteSettingsSave = "announcement";
      announcementActions.append(previewAnnouncement, saveAnnouncement);

      announcementForm.addEventListener("submit", async event => {
        event.preventDefault();
        clearLocal(announcementAlert);
        saveAnnouncement.disabled = true;
        try {
          await request("/api/admin/site-settings", {
            method: "PUT",
            body: {
              announcementEnabled: announcementEnabled.checked,
              announcementTitle: announcementTitle.value.trim(),
              announcementContent: announcementContent.value.trim()
            }
          });
          showLocal(announcementAlert, label("Đã lưu thông báo website.", "Visitor announcement saved."));
        } catch (error) {
          showLocal(announcementAlert, error.message || words.failed, true);
        } finally {
          saveAnnouncement.disabled = false;
        }
      });

      announcementBody.append(announcementGrid, announcementAlert, announcementActions);
      announcementCard.append(announcementHead, announcementBody);
      announcementForm.append(announcementCard);
      announcementPane.append(announcementForm);

      // SMTP tab.
      const smtpForm = document.createElement("form");
      const smtpCard = node("div", "", "card border border-gray-200 shadow-sm");
      const smtpHead = node("div", "", "card-header border-0 pt-6");
      const smtpTitle = node("div", "", "card-title flex-column align-items-start");
      smtpTitle.append(
        node("h3", "SMTP", "fw-bold mb-1"),
        node(
          "span",
          label(
            "Cấu hình máy chủ gửi email cho xác minh tài khoản, quên mật khẩu và thông báo.",
            "Configure the mail server used for verification, password recovery and notifications."
          ),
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
      smtpField(label("Tên đăng nhập", "Username"), smtpUsername);

      const smtpPassword = input("", "password");
      smtpPassword.placeholder = smtpData.hasPassword
        ? label("Để trống để giữ mật khẩu hiện tại", "Leave blank to keep current password")
        : "";
      smtpPassword.className = "form-control";
      smtpPassword.autocomplete = "new-password";
      smtpField(label("Mật khẩu", "Password"), smtpPassword);

      const smtpFromName = input(smtpData.fromName || "", "text");
      smtpFromName.className = "form-control";
      smtpFromName.maxLength = 120;
      smtpFromName.placeholder = data.appName || "Website";
      smtpField(
        label("Tên người gửi", "Sender name"),
        smtpFromName,
        "col-md-6",
        label(
          "Tên hiển thị trong hộp thư người nhận, ví dụ tên website của bạn.",
          "Display name shown in the recipient inbox, for example your website name."
        )
      );

      const smtpFromEmail = input(smtpData.fromEmail || "", "email");
      smtpFromEmail.className = "form-control";
      smtpFromEmail.required = true;
      smtpFromEmail.maxLength = 320;
      smtpFromEmail.placeholder = "noreply@example.com";
      smtpField(
        label("Email người gửi", "Sender email"),
        smtpFromEmail,
        "col-md-6",
        label(
          "Email phải được nhà cung cấp SMTP cho phép gửi.",
          "This address must be authorized by your SMTP provider."
        )
      );

      const senderPreviewCol = node("div", "", "col-12");
      const senderPreview = node("div", "", "alert alert-light-primary d-flex align-items-center gap-3 mb-0");
      senderPreview.append(node("i", "", "ki-duotone ki-sms fs-2 text-primary"));
      const senderPreviewText = node("div", "", "fw-semibold text-gray-800");
      senderPreview.append(senderPreviewText);
      senderPreviewCol.append(senderPreview);
      smtpGrid.append(senderPreviewCol);
      const updateSenderPreview = () => {
        const name = smtpFromName.value.trim() || data.appName || label("Website", "Website");
        const email = smtpFromEmail.value.trim() || "noreply@example.com";
        senderPreviewText.textContent = label("Xem trước Gmail: ", "Gmail preview: ") + name + " • " + email;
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
        node(
          "span",
          label("SSL/TLS trực tiếp (thường port 465)", "Direct SSL/TLS (usually port 465)"),
          "form-check-label fw-semibold"
        )
      );
      secureCol.append(smtpSecureWrap);
      smtpGrid.append(secureCol);

      const smtpTestTo = input("", "email");
      smtpTestTo.className = "form-control";
      smtpTestTo.placeholder = "you@example.com";
      smtpField(
        label("Email nhận thư thử", "Test recipient"),
        smtpTestTo,
        "col-md-6",
        label(
          "Nút Gửi thử sẽ lưu cấu hình hiện tại trước khi gửi.",
          "Test will save the current settings before sending."
        )
      );

      const smtpAlert = localAlert();
      smtpAlert.dataset.siteSettingsAlert = "smtp";
      const smtpActions = node("div", "", "d-flex flex-wrap justify-content-between gap-3 mt-6");
      const testSmtp = button(
        label("Lưu & gửi thử", "Save & send test"),
        async () => {
          clearLocal(smtpAlert);
          if (!smtpTestTo.value.trim()) {
            showLocal(smtpAlert, label("Hãy nhập email nhận thư thử.", "Enter a test recipient."), true);
            return;
          }
          testSmtp.disabled = true;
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
            await request("/api/admin/smtp/test", {
              method: "POST",
              body: { to: smtpTestTo.value.trim() }
            });
            showLocal(smtpAlert, label("Đã lưu SMTP và gửi thư thử thành công.", "SMTP saved and test email sent."));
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
          showLocal(smtpAlert, label("Đã lưu cấu hình SMTP.", "SMTP settings saved."));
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
          label(
            "Biến: {{name}}, {{appName}}, {{link}}, {{expiry}}, {{time}}, {{message}}, {{ip}}, {{userAgent}}. {{code}} chỉ dùng trong nội dung mẫu mã phê duyệt đăng nhập và bắt buộc giữ lại.",
            "Variables: {{name}}, {{appName}}, {{link}}, {{expiry}}, {{time}}, {{message}}, {{ip}}, {{userAgent}}. {{code}} is required and allowed only in the login approval body."
          ),
          "alert alert-light-primary mb-5"
        )
      );
      for (const [kind, titleText] of [
        ["welcome", label("Chào mừng tài khoản", "Account welcome")],
        ["verification", label("Xác minh email", "Email verification")],
        ["reset", label("Quên mật khẩu", "Password recovery")],
        ["login_alert", label("Cảnh báo đăng nhập mới", "New login alert")],
        ["login_approval", label("Mã phê duyệt đăng nhập", "Login approval code")],
        ["smtp_test", label("Kiểm tra SMTP", "SMTP test")],
        ["critical", label("Sự cố nghiêm trọng", "Critical system error")]
      ]) {
        const template = emailTemplates[kind] || {};
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-5");
        const head = node("div", "", "card-header border-0 pt-5");
        head.append(node("h3", titleText, "card-title fw-bold"));
        const body = node("div", "", "card-body pt-2 p-5");
        const form = document.createElement("form");
        const subject = input(template.subject || "");
        subject.className = "form-control";
        subject.maxLength = 200;
        subject.required = true;
        const subjectField = node("div", "", "mb-4");
        subjectField.append(node("label", label("Tiêu đề", "Subject"), "form-label fw-semibold"), subject);
        const content = document.createElement("textarea");
        content.className = "form-control";
        content.rows = 6;
        content.maxLength = 12000;
        content.required = true;
        content.value = template.body || "";
        const contentField = node("div", "", "mb-4");
        contentField.append(node("label", label("Nội dung", "Body"), "form-label fw-semibold"), content);
        const alertBox = localAlert();
        alertBox.dataset.siteSettingsAlert = "email-" + kind;
        const previewFrame = document.createElement("iframe");
        previewFrame.className = "w-100 border rounded d-none mt-4";
        previewFrame.style.height = "250px";
        previewFrame.setAttribute("sandbox", "");
        previewFrame.title = label("Xem trước email", "Email preview");
        const actionRow = node("div", "", "d-flex justify-content-end gap-2");
        const previewBtn = button(
          label("Xem trước", "Preview"),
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
          clearLocal(alertBox);
          try {
            await request("/api/admin/email-templates/" + kind, {
              method: "PUT",
              body: { subject: subject.value, body: content.value }
            });
            showLocal(alertBox, label("Đã lưu mẫu email.", "Email template saved."));
          } catch (error) {
            showLocal(alertBox, error.message || words.failed, true);
          } finally {
            saveBtn.disabled = false;
          }
        });
        body.append(form);
        card.append(head, body);
        emailPane.append(card);
      }

      // Automatic cleanup tab. These are native Cron jobs and still appear in the Cron manager.
      const automationCard = node("div", "", "card border border-gray-200 shadow-sm");
      const automationHead = node("div", "", "card-header border-0 pt-6");
      const automationTitle = node("div", "", "card-title flex-column align-items-start");
      automationTitle.append(
        node("h3", label("Tự động dọn dẹp", "Automatic cleanup"), "fw-bold mb-1"),
        node(
          "span",
          label(
            "Các tác vụ này chạy bằng Cron scheduler chung của ứng dụng.",
            "These jobs run through the application's shared Cron scheduler."
          ),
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
          label: label("Xóa bản sao lưu cũ", "Delete old backups"),
          days: 30,
          time: "03:30"
        },
        {
          task: "audit_cleanup",
          name: "Cleanup audit logs",
          label: label("Xóa nhật ký quản trị cũ", "Delete old admin logs"),
          days: 90,
          time: "03:40"
        },
        {
          task: "analytics_cleanup",
          name: "Cleanup analytics logs",
          label: label("Xóa nhật ký thống kê truy cập cũ", "Delete old analytics logs"),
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
          node(
            "div",
            label("Dữ liệu cũ hơn số ngày lưu giữ sẽ bị xóa.", "Data older than the retention period will be deleted."),
            "text-muted fs-8"
          )
        );
        const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
        const cleanupEnabled = input(job?.enabled === true, "checkbox");
        cleanupEnabled.className = "form-check-input";
        enabledWrap.append(cleanupEnabled, node("span", label("Bật", "Enabled"), "form-check-label fw-semibold"));
        boxTop.append(boxTitle, enabledWrap);

        const row = node("div", "", "row g-4");
        const daysCol = node("div", "", "col-md-4");
        const daysInput = input(job?.cleanup?.retentionDays || spec.days, "number");
        daysInput.className = "form-control";
        daysInput.min = "1";
        daysInput.max = "3650";
        daysCol.append(node("label", label("Lưu giữ (ngày)", "Retention days"), "form-label fw-semibold"), daysInput);

        const timeCol = node("div", "", "col-md-4");
        const timeInput = input(job?.schedule?.time || spec.time, "time");
        timeInput.className = "form-control";
        timeCol.append(node("label", label("Giờ chạy", "Run at"), "form-label fw-semibold"), timeInput);

        const zoneCol = node("div", "", "col-md-4");
        const zoneInput = select(["Asia/Ho_Chi_Minh", "UTC"], job?.schedule?.timezone || "Asia/Ho_Chi_Minh");
        zoneInput.className = "form-select";
        zoneCol.append(node("label", label("Múi giờ", "Time zone"), "form-label fw-semibold"), zoneInput);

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
          showLocal(automationAlert, label("Đã lưu lịch tự động dọn dẹp.", "Cleanup schedules saved."));
        } catch (error) {
          showLocal(automationAlert, error.message || words.failed, true);
        } finally {
          saveAutomation.disabled = false;
        }
      });

      automationBody.append(cleanupList, automationAlert, automationActions);
      automationCard.append(automationHead, automationBody);
      automationPane.append(automationCard);

      for (const [type, pane] of [
        ["css", cssPane],
        ["js", jsPane]
      ]) {
        pane.append(
          node(
            "p",
            label(
              "Chỉnh sửa và xuất bản CSS/JS cùng bố cục trong Studio giao diện.",
              "Edit and publish CSS/JS with the layout in Website studio."
            ),
            "text-muted"
          )
        );
        pane.append(
          button(
            label("Mở Studio", "Open studio"),
            () => {
              history.replaceState({}, "", "/admin?tab=layout&editor=" + type);
              show("layout");
            },
            "btn btn-primary"
          )
        );
      }
      activateTab("basic");
    }

    async function notifications() {
      panel.replaceChildren();
      heading(vi ? "Gửi thông báo" : "Send notification");
      const form = node("form");
      const search = input("");
      search.placeholder = vi ? "Tên, username hoặc email" : "Name, username or email";
      field(form, words.search, search);
      const recipients = node("select", "", "form-select");
      recipients.required = true;
      field(form, vi ? "Người nhận" : "Recipient", recipients);
      async function findUsers() {
        const result = await request("/api/admin/users?limit=100&q=" + encodeURIComponent(search.value.trim()));
        recipients.replaceChildren();
        const placeholder = node("option", vi ? "Chọn người nhận" : "Choose recipient");
        placeholder.value = "";
        recipients.append(placeholder);
        for (const user of result.items) {
          const option = node("option", (user.name || user.username) + " · " + user.email);
          option.value = user._id;
          recipients.append(option);
        }
      }
      form.append(
        button(words.search, () => findUsers().catch(error => note(error.message, true)), "btn btn-light-primary mb-4")
      );
      const title = input("");
      title.maxLength = 160;
      title.required = true;
      field(form, vi ? "Tiêu đề" : "Title", title);
      const messageInput = node("textarea", "", "form-control");
      messageInput.rows = 5;
      messageInput.maxLength = 2000;
      messageInput.required = true;
      field(form, vi ? "Nội dung" : "Message", messageInput);
      const url = input("/");
      url.maxLength = 500;
      url.placeholder = "/profile";
      field(form, vi ? "Đường dẫn trong website" : "Path within this website", url);
      const send = node("button", vi ? "Gửi thông báo" : "Send notification", "btn btn-primary");
      send.type = "submit";
      form.append(send);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        send.disabled = true;
        try {
          await request("/api/admin/notifications", {
            method: "POST",
            body: {
              userId: recipients.value,
              title: title.value.trim(),
              message: messageInput.value.trim(),
              url: url.value.trim() || "/"
            }
          });
          note(
            vi
              ? "Đã lưu thông báo cho người nhận. Push được gửi nếu thiết bị đủ điều kiện."
              : "Notification saved for the recipient. Push is sent to eligible devices."
          );
          title.value = "";
          messageInput.value = "";
        } catch (error) {
          note(error.message, true);
        } finally {
          send.disabled = false;
        }
      });
      panel.append(form);
      await findUsers();
    }

    const languages = async () => {
      await loadScript("/js/language-editor.js");
      return window.renderLanguageEditor(panel, vi);
    };
    const layout = async () => {
      await loadScript("/js/layout-editor.js");
      layoutCleanup = await window.renderLayoutEditor(panel, vi);
      return layoutCleanup;
    };
    const siteView = async () => {
      await loadScript("/js/login-methods-admin.js");
      return site();
    };
    return {
      views: { site: siteView, configs, notifications, languages, layout },
      cleanup() {
        window.__layoutEditorCleanup?.();
        if (typeof layoutCleanup === "function") layoutCleanup();
        layoutCleanup = null;
      }
    };
  });
})();
