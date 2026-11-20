"use strict";
(() => {
  window.AdminModuleRegistry.define("users", ctx => {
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
    const credentialRequest = async (url, options) => {
      if (!(await App.ensureRecentAuth()) || !ctx.isActive("users"))
        throw new DOMException("Authentication cancelled", "AbortError");
      return request(url, options);
    };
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
    let userInfinite = null;
    let adminPresenceHandler = null;
    async function users(page = 1, query = "", pageResult = null) {
      if (page === 1 && !panel.querySelector("[data-admin-users-body]")) {
        userInfinite?.destroy();
        userInfinite = null;
        panel.replaceChildren();
        const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
        toolbar.dataset.userToolbar = "1";
        const toolbarTitle = node("div");
        toolbarTitle.append(node("h2", words.users, "fs-2 fw-bold mb-0"));
        toolbar.append(toolbarTitle);
        const searchWrap = node("div", "", "position-relative w-100 w-md-350px");
        const searchIcon = node("i", "", "ki-solid ki-magnifier fs-5 position-absolute top-50 translate-middle-y ms-4");
        searchIcon.setAttribute("aria-hidden", "true");
        const search = input(query, "search");
        search.className = "form-control form-control-solid ps-12";
        search.placeholder = words.search;
        search.dataset.adminSearch = "1";
        searchWrap.append(searchIcon, search);
        toolbar.append(searchWrap);
        if (hasGrant("email.write") && hasGrant("users.read"))
          toolbar.append(
            button(
              App.t("email_batches.compose"),
              async () => {
                await loadScript("/api/admin/assets/js/admin-email.js");
                if (ctx.isActive("users")) window.AdminEmail.compose({ onQueued: () => ctx.show("outbox") });
              },
              "btn btn-primary"
            )
          );
        panel.append(toolbar);

        const summary = node("div", "", "row g-4 mb-6");
        summary.dataset.userSummary = "1";
        panel.append(summary);

        const editorHost = node("div", "", "mb-6");
        editorHost.dataset.userEditorHost = "1";
        panel.append(editorHost);

        const card = node("div", "", "card card-flush border border-gray-200 shadow-sm");
        const cardHead = node("div", "", "card-header border-0 pt-5");
        const cardTitle = node("div", "", "card-title d-flex align-items-center gap-2");
        cardTitle.append(
          node("h3", App.t("frontend.users.user_list"), "fw-bold mb-0"),
          node("span", "0", "badge badge-light-primary")
        );
        const countBadge = cardTitle.lastElementChild;
        countBadge.dataset.usersCount = "1";
        cardHead.append(cardTitle);
        const bodyWrap = node("div", "", "card-body pt-0 p-0");
        const responsive = node("div", "", "table-responsive");
        const t = node("table", "", "table table-row-dashed align-middle gy-5 mb-0");
        const thead = node("thead");
        const header = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
        [words.users, App.t("frontend.users.online"), words.role, words.status, words.access, words.actions].forEach(
          value => header.append(node("th", value))
        );
        thead.append(header);
        t.append(thead);
        const tbody = node("tbody");
        tbody.dataset.adminUsersBody = "1";
        t.append(tbody);
        responsive.append(t);
        bodyWrap.append(responsive);
        card.append(cardHead, bodyWrap);
        panel.append(card);

        const reload = () => {
          panel.querySelector("[data-user-editor-host]")?.replaceChildren();
          users(1, search.value.trim()).catch(error => note(error.message, true));
        };
        let searchTimer = null;
        search.addEventListener("input", () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(reload, 300);
        });
        search.addEventListener("search", reload);
      }

      const search = panel.querySelector("[data-admin-search]");
      const summaryHost = panel.querySelector("[data-user-summary]");
      const editorHost = panel.querySelector("[data-user-editor-host]");
      const body = panel.querySelector("[data-admin-users-body]");
      if (!search || !summaryHost || !editorHost || !body) return;
      const initialMount = !userInfinite;
      if (initialMount) {
        userInfinite = App.ui.remoteTable({
          target: body,
          mode: "page",
          limit: TABLE_PAGE_SIZE,
          isActive: () => ctx.isActive("users") && panel.contains(body),
          fetchPage: ({ page: nextPage, limit, query: filters, signal }) =>
            request(
              "/api/admin/users?page=" +
                nextPage +
                "&limit=" +
                limit +
                "&q=" +
                encodeURIComponent(filters.search || ""),
              { signal }
            ),
          append: (items, { page: nextPage, query: filters, result }) =>
            users(nextPage, filters.search || "", { ...result, items }),
          onEmpty: () => empty(body),
          onError: error => {
            if (ctx.isActive("users") && error?.name !== "AbortError") note(error.message, true);
          }
        });
      }
      if (!pageResult) {
        if (initialMount && !query) await userInfinite.ready;
        else await userInfinite.reload({ search: query });
        return;
      }

      async function showEditor(user) {
        const activity = await request("/api/admin/users/" + encodeURIComponent(user._id) + "/activity");
        editorHost.replaceChildren();
        const card = node("div", "", "card card-flush border border-gray-200 shadow-sm");
        const head = node("div", "", "card-header border-0 pt-5");
        const title = node("div", "", "card-title d-flex align-items-center gap-3");
        const editorSymbol = node("div", "", "symbol symbol-50px");
        if (user.avatar) {
          const avatar = document.createElement("img");
          avatar.src = user.avatar;
          avatar.alt = user.name || user.username || "";
          avatar.className = "object-fit-cover";
          editorSymbol.append(avatar);
        } else {
          editorSymbol.append(
            node(
              "div",
              String(user.name || user.username || user.email || "?")
                .charAt(0)
                .toUpperCase(),
              "symbol-label fs-3 fw-bold bg-light-primary text-primary"
            )
          );
        }
        const editorIdentity = node("div");
        editorIdentity.append(
          node("h3", user.name || user.username || words.editUser, "fw-bold mb-1"),
          node("div", user.email || "", "text-muted fs-7")
        );
        title.append(editorSymbol, editorIdentity);
        const closeEditor = button(words.cancel, () => editorHost.replaceChildren(), "btn btn-sm btn-light");
        const headTools = node("div", "", "card-toolbar");
        headTools.append(closeEditor);
        head.append(title, headTools);
        card.append(head);
        const cardBody = node("div", "", "card-body pt-0");
        const info = node("div", "", "row g-4 mb-7 p-5 bg-light rounded");
        const detail = (caption, value) => {
          const col = node("div", "", "col-md-6 col-xl-4");
          const result = node("div", value || "—", "fw-semibold text-break");
          col.append(node("div", caption, "text-muted fs-8 text-uppercase"), result);
          info.append(col);
          return result;
        };
        const presence = activity.presence || {};
        const stateNode = detail(
          App.t("login_security.state"),
          presence.online
            ? "Online"
            : "Offline" + (activity.lastSeenAt ? " · " + durationText(Date.now() - new Date(activity.lastSeenAt)) : "")
        );
        const pathNode = detail(
          App.t("frontend.users.current_last_url"),
          presence.online ? presence.path : activity.lastPath
        );
        stateNode.dataset.presenceStateUserId = user._id;
        pathNode.dataset.presencePathUserId = user._id;
        detail(App.t("frontend.users.last_login"), formatted(activity.lastLoginAt));
        detail(App.t("frontend.users.login_ip"), activity.lastLoginIp);
        detail(
          App.t("frontend.analytics.browser"),
          (activity.browser?.name || "") + " " + (activity.browser?.version || "")
        );
        detail(App.t("frontend.users.browser_timezone"), (presence.client || activity.lastClient)?.timezone);
        cardBody.append(info);
        const form = document.createElement("form");
        form.className = "border-top pt-6";
        const grid = node("div", "", "row g-5");

        const addControl = (caption, control, cls = "col-md-6") => {
          const col = node("div", "", cls);
          col.append(node("label", caption, "form-label fw-semibold"), control);
          grid.append(col);
        };

        const name = input(user.name || "");
        name.className = "form-control";
        name.maxLength = 200;
        name.required = true;
        const role = select(["user", "moderator", "admin"], user.role || "user");
        role.className = "form-select";
        const status = select(["active", "disabled", "banned"], user.status || "active");
        status.className = "form-select";
        addControl(words.name, name);
        addControl(words.role, role);
        addControl(words.status, status);

        const accessCol = node("div", "", "col-md-6");
        accessCol.append(node("label", words.access, "form-label fw-semibold d-block"));
        const switches = node("div", "", "d-flex flex-wrap gap-6 pt-2");
        const makeSwitch = (caption, checked) => {
          const wrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
          const check = document.createElement("input");
          check.type = "checkbox";
          check.className = "form-check-input";
          check.checked = checked;
          wrap.append(check, node("span", caption, "form-check-label fw-semibold"));
          switches.append(wrap);
          return check;
        };
        const active = makeSwitch(words.active, user.active !== false);
        const login = makeSwitch(words.login, user.permissions?.login !== false);
        accessCol.append(switches);
        grid.append(accessCol);

        const adminGrants = (await request("/api/admin/permissions")).grants;
        const grantBox = node("div", "", "col-12");
        grantBox.append(node("h4", App.t("frontend.users.delegated_administration"), "fs-5"));
        const grantInputs = [];
        if (root.dataset.adminRole === "admin")
          for (const grant of adminGrants) {
            const wrap = node("label", "", "form-check form-check-inline mb-3");
            const control = input("", "checkbox");
            control.checked = user.permissions?.admin?.includes(grant);
            control.className = "form-check-input";
            wrap.append(control, node("span", grant, "form-check-label"));
            grantBox.append(wrap);
            grantInputs.push({ grant, control });
          }
        grid.append(grantBox);
        form.append(node("h4", App.t("frontend.users.account_information"), "fw-bold mb-5"), grid);
        const actions = node("div", "", "d-flex justify-content-end gap-3 mt-6");
        actions.append(button(words.cancel, () => editorHost.replaceChildren(), "btn btn-light"));
        const save = node("button", words.save, "btn btn-primary");
        save.type = "submit";
        actions.append(save);
        form.append(actions);
        form.addEventListener("submit", event => {
          event.preventDefault();
          save.disabled = true;
          perform(
            async () => {
              const nextGrants = grantInputs.filter(item => item.control.checked).map(item => item.grant);
              const changingAuthority =
                role.value !== user.role ||
                (root.dataset.adminRole === "admin" &&
                  JSON.stringify(nextGrants) !== JSON.stringify(user.permissions?.admin || []));
              if (changingAuthority && !(await App.ensureRecentAuth())) return;
              await request("/api/admin/users/" + encodeURIComponent(user._id), {
                method: "PATCH",
                body: {
                  name: name.value.trim(),
                  role: role.value,
                  status: status.value,
                  active: active.checked,
                  permissions: {
                    login: login.checked,
                    ...(root.dataset.adminRole === "admin" ? { admin: nextGrants } : {})
                  }
                }
              });
              editorHost.replaceChildren();
              await users(1, search.value.trim());
            },
            words.saved,
            () => panel.querySelector("[data-user-toolbar]")
          ).finally(() => {
            save.disabled = false;
          });
        });
        cardBody.append(form);
        const security = node("div", "", "border-top pt-6 mt-6");
        security.append(node("h4", App.t("frontend.users.account_security"), "fw-bold mb-4"));
        const passwordForm = document.createElement("form");
        passwordForm.className = "d-flex flex-wrap gap-3 align-items-end mb-5";
        const passwordField = node("div", "", "flex-grow-1");
        passwordField.append(node("label", App.t("frontend.users.new_password_8_characters_minimum"), "form-label"));
        const newPassword = input("", "password");
        newPassword.className = "form-control pe-10";
        newPassword.minLength = 8;
        newPassword.maxLength = 128;
        newPassword.required = true;
        newPassword.autocomplete = "new-password";
        const meter = node("div");
        meter.dataset.uiPasswordMeter = "1";
        const passwordWrap = node("div", "", "position-relative");
        const visibility = node("button", "", "btn btn-sm btn-icon position-absolute top-50 end-0 translate-middle-y");
        visibility.type = "button";
        visibility.dataset.ktPasswordMeterControl = "visibility";
        visibility.setAttribute("aria-label", App.t("ui_forms.password_visibility"));
        visibility.append(node("i", "", "ki-solid ki-eye-slash"), node("i", "", "ki-solid ki-eye d-none"));
        passwordWrap.append(newPassword, visibility);
        const highlight = node("div", "", "d-flex align-items-center gap-2 mt-2");
        highlight.dataset.ktPasswordMeterControl = "highlight";
        for (let i = 0; i < 4; i++)
          highlight.append(node("div", "", "flex-grow-1 bg-secondary bg-active-success rounded h-5px"));
        meter.append(passwordWrap, highlight);
        passwordField.append(meter);
        passwordForm.append(passwordField);
        const reset = node("button", App.t("pages.change_password"), "btn btn-light-warning");
        reset.type = "submit";
        reset.disabled = String(user._id) === String(root.dataset.adminUserId);
        passwordForm.append(reset);
        passwordForm.addEventListener("submit", async event => {
          event.preventDefault();
          if (!(await App.confirm(App.t("frontend.users.change_password_and_sign_out_this_user")))) return;
          reset.disabled = true;
          perform(
            async () => {
              await credentialRequest("/api/admin/users/" + encodeURIComponent(user._id) + "/password", {
                method: "POST",
                body: { password: newPassword.value }
              });
              newPassword.value = "";
            },
            words.saved,
            passwordForm
          ).finally(() => {
            reset.disabled = false;
          });
        });
        security.append(passwordForm);
        const factor = activity.twoFactor || {};
        const factorRow = node("div", "", "d-flex flex-wrap align-items-center gap-4");
        factorRow.append(
          node(
            "span",
            factor.enrolled
              ? factor.active
                ? "2FA · " + App.t("frontend.addon_examples.enabled")
                : "2FA · " + App.t("frontend.users.paused")
              : App.t("frontend.users.user_has_not_enrolled_in_2fa"),
            "badge badge-light-info fs-7"
          )
        );
        if (factor.enrolled) {
          const toggle = button(
            factor.active ? App.t("frontend.users.pause_2fa") : App.t("frontend.users.resume_2fa"),
            async () => {
              if (
                !(await App.confirm(
                  App.t("frontend.users.change_2fa_status_and_sign_out_this_user_the_enrolled_authenticat")
                ))
              )
                return;
              toggle.disabled = true;
              perform(
                async () => {
                  await credentialRequest("/api/admin/users/" + encodeURIComponent(user._id) + "/2fa", {
                    method: "PATCH",
                    body: { active: !factor.active }
                  });
                  await users(1, search.value.trim());
                },
                words.saved,
                () => panel.querySelector("[data-user-toolbar]")
              ).finally(() => {
                toggle.disabled = false;
              });
            },
            "btn btn-sm btn-light-primary"
          );
          toggle.disabled = String(user._id) === String(root.dataset.adminUserId);
          factorRow.append(toggle);
        }
        security.append(factorRow);

        const control = user.accountControl || {};
        const lockedUntilDate = control.lockedUntil ? new Date(control.lockedUntil) : null;
        const locked = Boolean(lockedUntilDate && lockedUntilDate.getTime() > Date.now());
        const isSelf = String(user._id) === String(root.dataset.adminUserId);
        const advanced = node("div", "", "border-top pt-6 mt-6");
        const advancedHead = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
        const advancedTitle = node("div");
        advancedTitle.append(node("h4", App.t("frontend.users.advanced_account_controls"), "fw-bold mb-0"));
        const advancedBadges = node("div", "", "d-flex flex-wrap gap-2");
        if (locked)
          advancedBadges.append(
            node("span", App.t("frontend.users.locked_until") + formatted(lockedUntilDate), "badge badge-light-danger")
          );
        if (control.forcePasswordChange === true)
          advancedBadges.append(
            node("span", App.t("frontend.users.password_change_required"), "badge badge-light-warning")
          );
        advancedHead.append(advancedTitle, advancedBadges);
        advanced.append(advancedHead);

        if (locked && control.lockReason) {
          const reasonAlert = node("div", "", "alert alert-light-danger d-flex flex-column mb-5");
          reasonAlert.append(
            node("span", App.t("frontend.users.lock_reason"), "fw-bold mb-1"),
            node("span", control.lockReason, "text-gray-700")
          );
          advanced.append(reasonAlert);
        }

        const controlForm = document.createElement("form");
        const controlGrid = node("div", "", "row g-4 align-items-end");

        const untilCol = node("div", "", "col-lg-4");
        untilCol.append(node("label", App.t("frontend.users.lock_until"), "form-label fw-semibold"));
        const lockUntil = input("", "datetime-local");
        lockUntil.className = "form-control";
        if (locked) {
          const localDate = new Date(lockedUntilDate.getTime() - lockedUntilDate.getTimezoneOffset() * 60000);
          lockUntil.value = localDate.toISOString().slice(0, 16);
        }
        lockUntil.disabled = isSelf;
        untilCol.append(
          lockUntil,
          node("div", App.t("frontend.users.leave_empty_when_no_temporary_lock_is_needed"), "form-text")
        );

        const reasonCol = node("div", "", "col-lg-4");
        reasonCol.append(node("label", App.t("frontend.users.lock_reason"), "form-label fw-semibold"));
        const lockReason = input(locked ? control.lockReason || "" : "");
        lockReason.className = "form-control";
        lockReason.maxLength = 500;
        lockReason.placeholder = App.t("frontend.users.required_when_setting_a_lock");
        lockReason.disabled = isSelf;
        reasonCol.append(lockReason);

        const forceCol = node("div", "", "col-lg-4");
        forceCol.append(node("label", App.t("frontend.users.next_login"), "form-label fw-semibold d-block"));
        const forceWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-2");
        const forcePassword = document.createElement("input");
        forcePassword.type = "checkbox";
        forcePassword.className = "form-check-input";
        forcePassword.checked = control.forcePasswordChange === true;
        forcePassword.disabled = isSelf;
        forceWrap.append(
          forcePassword,
          node("span", App.t("frontend.users.require_password_change"), "form-check-label fw-semibold")
        );
        forceCol.append(forceWrap);

        controlGrid.append(untilCol, reasonCol, forceCol);
        controlForm.append(controlGrid);

        const controlActions = node("div", "", "d-flex flex-wrap justify-content-end gap-3 mt-5");
        const saveControl = node("button", App.t("frontend.users.save_controls"), "btn btn-sm btn-primary");
        saveControl.type = "submit";
        saveControl.disabled = isSelf;
        controlActions.append(saveControl);

        if (!isSelf) {
          const menuItems = [];
          if (locked) {
            menuItems.push({
              label: App.t("frontend.users.unlock_account"),
              action: async () => {
                if (!(await App.confirm(App.t("frontend.users.unlock_this_account")))) return;
                await perform(
                  async () => {
                    await credentialRequest("/api/admin/users/" + encodeURIComponent(user._id) + "/account-control", {
                      method: "PATCH",
                      body: { lockedUntil: null }
                    });
                    await users(1, search.value.trim());
                  },
                  App.t("frontend.users.account_unlocked"),
                  () => panel.querySelector("[data-user-toolbar]")
                );
              }
            });
          }
          menuItems.push({
            label: App.t("frontend.users.revoke_all_sessions"),
            danger: true,
            action: async () => {
              if (!(await App.confirm(App.t("frontend.users.sign_this_user_out_from_every_device_immediately"))))
                return;
              await perform(
                () =>
                  credentialRequest("/api/admin/users/" + encodeURIComponent(user._id) + "/revoke-sessions", {
                    method: "POST"
                  }),
                App.t("frontend.users.all_sessions_revoked"),
                advanced
              );
            }
          });
          controlActions.append(App.actionMenu(menuItems, { label: App.t("frontend.users.more_actions") }));
        }
        controlForm.append(controlActions);
        controlForm.addEventListener("submit", event => {
          event.preventDefault();
          if (isSelf) return;
          const untilValue = lockUntil.value.trim();
          const reasonValue = lockReason.value.trim();
          if (untilValue && !reasonValue) {
            App.toast(App.t("frontend.users.enter_a_lock_reason"), true);
            return;
          }
          const payload = { forcePasswordChange: forcePassword.checked };
          if (untilValue) {
            payload.lockedUntil = new Date(untilValue).toISOString();
            payload.lockReason = reasonValue;
          } else if (locked) {
            payload.lockedUntil = null;
          }
          saveControl.disabled = true;
          perform(
            async () => {
              await credentialRequest("/api/admin/users/" + encodeURIComponent(user._id) + "/account-control", {
                method: "PATCH",
                body: payload
              });
              await users(1, search.value.trim());
            },
            App.t("frontend.users.account_controls_saved"),
            () => panel.querySelector("[data-user-toolbar]")
          ).finally(() => {
            saveControl.disabled = false;
          });
        });

        advanced.append(controlForm);
        security.append(advanced);
        cardBody.append(security);
        card.append(cardBody);
        editorHost.append(card);
        App.editors.open(card, {
          record: true,
          title: App.t("admin.edit"),
          onClose: () => editorHost.replaceChildren()
        });
      }

      const result = pageResult;
      if (!ctx.isActive("users") || !body.isConnected) return;
      if (page === 1) {
        summaryHost.replaceChildren();
        const summaryCards = [
          [App.t("frontend.users.total_accounts"), result.summary?.total || 0, "primary", "ki-people"],
          [App.t("frontend.analytics.online_now"), result.summary?.online || 0, "success", "ki-wifi"],
          [
            "Admin / Moderator",
            (result.summary?.admins || 0) + " / " + (result.summary?.moderators || 0),
            "info",
            "ki-shield-tick"
          ],
          [App.t("frontend.users.restricted"), result.summary?.restricted || 0, "warning", "ki-lock"]
        ];
        for (const [label, value, colorName, iconName] of summaryCards) {
          const col = node("div", "", "col-6 col-xl-3");
          const card = node("div", "", "card card-flush border border-gray-200 shadow-sm h-100");
          const cardBody = node("div", "", "card-body p-5");
          const top = node("div", "", "d-flex align-items-center justify-content-between gap-3 mb-3");
          const symbol = node("span", "", "symbol symbol-40px");
          const symbolLabel = node("span", "", "symbol-label bg-light-" + colorName);
          const icon = node("i", "", "ki-solid " + iconName + " fs-2 text-" + colorName);
          icon.setAttribute("aria-hidden", "true");
          symbolLabel.append(icon);
          symbol.append(symbolLabel);
          top.append(node("span", label, "text-muted fw-semibold fs-7"), symbol);
          const valueNode = node("div", value, "fs-2x fw-bold text-gray-900");
          if (label === App.t("frontend.analytics.online_now")) valueNode.dataset.usersOnlineCount = "1";
          cardBody.append(top, valueNode);
          card.append(cardBody);
          col.append(card);
          summaryHost.append(col);
        }
        const countBadge = panel.querySelector("[data-users-count]");
        if (countBadge) countBadge.textContent = String(result.total || 0);
      }
      for (const user of result.items) {
        const row = node("tr");
        const identity = node("div", "", "d-flex align-items-center");
        const symbol = node("div", "", "symbol symbol-45px me-4");
        if (user.avatar) {
          const avatar = document.createElement("img");
          avatar.src = user.avatar;
          avatar.alt = user.name || user.username || "";
          avatar.className = "object-fit-cover";
          symbol.append(avatar);
        } else {
          symbol.append(
            node(
              "div",
              String(user.name || user.username || user.email || "?")
                .charAt(0)
                .toUpperCase(),
              "symbol-label fs-5 fw-bold"
            )
          );
        }
        const meta = node("div");
        meta.append(
          node("div", user.name || user.username || user.email, "fw-bold text-gray-900"),
          node("div", user.email || "", "text-muted fs-7")
        );
        if (user.username) meta.append(node("div", "@" + user.username, "text-muted fs-8"));
        identity.append(symbol, meta);
        cell(row, identity);
        const presenceStatus = node("span", "", "d-inline-flex align-items-center gap-2 fw-semibold fs-7");
        presenceStatus.dataset.presenceUserId = user._id;
        const presenceDot = node(
          "span",
          "",
          "bullet bullet-dot h-8px w-8px " + (user.presence?.online ? "bg-success" : "bg-secondary")
        );
        presenceDot.dataset.presenceDot = "1";
        const presenceLabel = node("span", user.presence?.online ? "Online" : "Offline", "text-gray-700");
        presenceLabel.dataset.presenceLabel = "1";
        presenceStatus.append(presenceDot, presenceLabel);
        cell(row, presenceStatus);
        cell(
          row,
          node(
            "span",
            user.role || "user",
            "badge badge-light-" +
              (user.role === "admin" ? "primary" : user.role === "moderator" ? "info" : "secondary")
          )
        );
        const statusText =
          { active: words.active, disabled: App.t("frontend.users.disabled"), banned: App.t("frontend.users.banned") }[
            user.status
          ] || user.status;
        cell(row, node("span", statusText, "badge badge-light-" + (user.status === "active" ? "success" : "danger")));
        const access = node("div", "", "d-flex flex-column gap-1");
        access.append(
          node(
            "span",
            user.active !== false ? words.active : words.inactive,
            "badge badge-light-" + (user.active !== false ? "success" : "warning")
          )
        );
        access.append(
          node(
            "span",
            words.login + ": " + (user.permissions?.login !== false ? words.yes : words.no),
            "text-muted fs-8"
          )
        );
        const rowLockUntil = user.accountControl?.lockedUntil ? new Date(user.accountControl.lockedUntil) : null;
        if (rowLockUntil && rowLockUntil.getTime() > Date.now()) {
          access.append(
            node(
              "span",
              App.t("frontend.users.locked_until") + formatted(rowLockUntil),
              "badge badge-light-danger text-wrap"
            )
          );
        }
        if (user.accountControl?.forcePasswordChange === true) {
          access.append(
            node("span", App.t("frontend.users.password_change_required"), "badge badge-light-warning text-wrap")
          );
        }
        cell(row, access);
        cell(
          row,
          button(
            words.edit,
            () => showEditor(user).catch(error => note(error.message, true)),
            "btn btn-sm btn-light-primary"
          )
        );
        if (hasGrant("email.write") && hasGrant("users.read"))
          row.lastElementChild.append(
            button(
              App.t("email_batches.compose"),
              async () => {
                await loadScript("/api/admin/assets/js/admin-email.js");
                if (ctx.isActive("users"))
                  window.AdminEmail.compose({ users: [user], onQueued: () => ctx.show("outbox") });
              },
              "btn btn-sm btn-light ms-2"
            )
          );
        body.append(row);
      }
      empty(body);
    }

    adminPresenceHandler = event => {
      if (!ctx.isActive("users")) return;
      for (const presence of panel.querySelectorAll("[data-presence-user-id]")) {
        if (presence.dataset.presenceUserId !== event.userId) continue;
        const dot = presence.querySelector("[data-presence-dot]");
        const label = presence.querySelector("[data-presence-label]");
        if (dot) dot.className = "bullet bullet-dot h-8px w-8px " + (event.online ? "bg-success" : "bg-secondary");
        if (label) label.textContent = event.online ? "Online" : "Offline";
      }
      const onlineCount = panel.querySelector("[data-users-online-count]");
      if (onlineCount && Number.isFinite(Number(event.onlineCount)))
        onlineCount.textContent = String(event.onlineCount);
      const state = panel.querySelector("[data-presence-state-user-id]");
      if (state?.dataset.presenceStateUserId === event.userId) {
        state.textContent = event.online
          ? "Online"
          : "Offline" + (event.lastSeenAt ? " · " + durationText(Date.now() - new Date(event.lastSeenAt)) : "");
        const path = panel.querySelector("[data-presence-path-user-id]");
        if (path) path.textContent = event.path || path.textContent;
      }
    };
    window.App?.socket?.on("admin:user-presence", adminPresenceHandler);
    return {
      views: { users },
      cleanup() {
        window.AdminEmail?.dispose();
        userInfinite?.destroy();
        userInfinite = null;
        if (adminPresenceHandler) window.App?.socket?.off("admin:user-presence", adminPresenceHandler);
        adminPresenceHandler = null;
      }
    };
  });
})();
