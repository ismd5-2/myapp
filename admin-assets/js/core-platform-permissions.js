"use strict";

window.renderCorePermissions = async ({
  badge,
  field,
  has,
  host,
  input,
  node,
  request,
  root,
  show,
  summary,
  tableShell,
  isActive,
  onCleanup
}) => {
  const state = await request("/api/admin/core/permissions");
  const delegable = new Set(state.delegableGrants);
  const canDelegate = role => role.grants.every(grant => delegable.has(grant));
  if (!isActive()) return;

  host.append(
    summary([
      [App.t("frontend.core_platform.system_grants"), state.grants.length],
      [App.t("frontend.core_platform.custom_roles"), state.roles.length, "info"],
      [App.t("frontend.core_platform.assigned_roles"), state.effective.roles.length, "success"],
      [
        App.t("frontend.core_platform.effective_grants"),
        state.effective.grants.includes("*") ? "ALL" : state.effective.grants.length,
        "warning"
      ]
    ])
  );

  let editing = null;
  let form = null;
  let keyInput = null;
  let nameInput = null;
  let descInput = null;
  const grantBoxes = new Map();

  if (has("permissions.write")) {
    const card = node("div", "", "card border border-gray-200 mb-6");
    const body = node("div", "", "card-body p-5");
    form = document.createElement("form");
    const grid = node("div", "", "row g-4");
    keyInput = input();
    keyInput.required = true;
    keyInput.placeholder = "support-manager";
    nameInput = input();
    nameInput.required = true;
    descInput = document.createElement("textarea");
    descInput.className = "form-control";
    descInput.rows = 2;
    grid.append(
      field(App.t("frontend.core_platform.role_key"), keyInput),
      field(App.t("frontend.core_platform.role_name"), nameInput),
      field(App.t("admin.description_label"), descInput, "col-12")
    );
    form.append(grid, node("div", App.t("frontend.core_platform.role_grants"), "fw-bold mt-5 mb-3"));

    const grantsGrid = node("div", "", "row g-2");
    for (const grant of delegable) {
      const col = node("div", "", "col-md-6 col-xl-4");
      const wrap = node("label", "", "form-check form-check-custom form-check-solid p-2 rounded bg-light");
      const check = input("checkbox");
      check.className = "form-check-input me-2";
      grantBoxes.set(grant, check);
      wrap.append(check, node("span", grant, "form-check-label font-monospace fs-7"));
      col.append(wrap);
      grantsGrid.append(col);
    }
    form.append(grantsGrid);

    const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
    const reset = node("button", App.t("frontend.core_platform.cancel_edit"), "btn btn-sm btn-light");
    reset.type = "button";
    reset.classList.add("d-none");
    const save = node("button", App.t("frontend.core_platform.save_role"), "btn btn-sm btn-primary");
    save.type = "submit";
    actions.append(reset, save);
    form.append(actions);
    body.append(form);
    card.append(body);
    host.append(card);

    const clear = () => {
      App.editors.close(form);
      editing = null;
      keyInput.disabled = false;
      keyInput.value = "";
      nameInput.value = "";
      descInput.value = "";
      for (const check of grantBoxes.values()) check.checked = false;
      reset.classList.add("d-none");
      save.textContent = App.t("frontend.core_platform.save_role");
    };
    const edit = role => {
      editing = role.key;
      keyInput.value = role.key;
      keyInput.disabled = true;
      nameInput.value = role.name || "";
      descInput.value = role.description || "";
      for (const [grant, check] of grantBoxes) check.checked = (role.grants || []).includes(grant);
      reset.classList.remove("d-none");
      save.textContent = App.t("frontend.core_platform.update_role");
      App.editors.open(form, { record: true, title: App.t("admin.edit"), onClose: clear });
    };
    reset.addEventListener("click", clear);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        if (!(await App.ensureRecentAuth()) || !isActive()) return;
        const payload = {
          key: keyInput.value.trim(),
          name: nameInput.value.trim(),
          description: descInput.value.trim(),
          grants: [...grantBoxes].filter(([, check]) => check.checked).map(([grant]) => grant)
        };
        await request(
          editing
            ? "/api/admin/core/permissions/roles/" + encodeURIComponent(editing)
            : "/api/admin/core/permissions/roles",
          { method: editing ? "PATCH" : "POST", body: payload }
        );
        App.toast(App.t("frontend.core_platform.role_saved"));
        await show("permissions");
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        save.disabled = false;
      }
    });

    host._editRole = edit;
  }

  const rolesCard = node("div", "", "card border border-gray-200 mb-6");
  const rolesHead = node("div", "", "card-header border-0 pt-5");
  rolesHead.append(node("h3", App.t("frontend.core_platform.role_list"), "card-title fw-bold"));
  const rolesBody = node("div", "", "card-body pt-0");
  const roleTable = tableShell([
    App.t("frontend.core_platform.role"),
    App.t("admin.description_label"),
    App.t("frontend.core_platform.grants"),
    App.t("login_security.actions")
  ]);
  const renderRow = role => {
    const tr = node("tr");
    const identity = node("td");
    identity.append(node("div", role.name, "fw-bold text-gray-900"), node("code", role.key, "fs-8"));
    tr.append(identity, node("td", role.description || "—", "text-muted"));
    const grantsCell = node("td");
    grantsCell.append(badge(String(role.grants?.length || 0), "info"));
    tr.append(grantsCell);
    const actions = node("td");
    if (has("permissions.write") && canDelegate(role) && !state.effective.roles.includes(role.key)) {
      actions.append(
        App.actionMenu(
          [
            {
              label: App.t("admin.edit"),
              action: () => host._editRole?.(role)
            },
            ...(state.effective?.grants?.includes("*") && !role.builtIn
              ? [
                  { divider: true },
                  {
                    label: App.t("frontend.trash.role_archive"),
                    danger: true,
                    action: async () => {
                      if (
                        role.builtIn ||
                        !(await App.confirm(App.t("frontend.trash.role_archive_confirm"))) ||
                        !(await App.ensureRecentAuth())
                      )
                        return;
                      try {
                        await request("/api/admin/core/permissions/roles/" + encodeURIComponent(role.key), {
                          method: "DELETE"
                        });
                        App.toast(App.t("frontend.trash.moved_to_trash"));
                        await show("permissions");
                      } catch (error) {
                        App.toast(error.message, true);
                      }
                    }
                  }
                ]
              : [])
          ],
          { label: App.t("login_security.actions") }
        )
      );
    } else actions.append("—");
    tr.append(actions);
    return tr;
  };
  rolesBody.append(roleTable.wrap);
  rolesCard.append(rolesHead, rolesBody);
  host.append(rolesCard);
  const pager = App.ui.snapshotTable({
    tableId: "admin.core-roles",
    target: roleTable.body,
    items: state.roles,
    searchText: role => [role.name, role.key, role.description].join(" "),
    isActive,
    append: (rows, { target }) => target.append(...rows.map(renderRow))
  });
  onCleanup(() => pager.destroy());
  await pager.ready;

  if (has("permissions.write") && has("users.read")) {
    const usersResult = await request("/api/admin/users?limit=100");
    if (!isActive()) return;
    const card = node("div", "", "card border border-gray-200");
    const cardHead = node("div", "", "card-header border-0 pt-5");
    cardHead.append(node("h3", App.t("frontend.core_platform.assign_roles_to_user"), "card-title fw-bold"));
    const cardBody = node("div", "", "card-body pt-2");
    const formAssign = document.createElement("form");
    const grid = node("div", "", "row g-4 align-items-end");
    const select = document.createElement("select");
    select.className = "form-select";
    select.required = true;
    select.append(node("option", App.t("frontend.core_platform.choose_user")));
    select.firstElementChild.value = "";
    for (const user of usersResult.items) {
      if (user._id === root.dataset.adminUserId) continue;
      const option = node("option", (user.name || user.username || user.email) + " · " + user.email);
      option.value = user._id;
      option.dataset.roles = JSON.stringify(user.permissions?.roles || []);
      select.append(option);
    }
    grid.append(field(App.t("notifications.user_sender"), select, "col-lg-6"));
    const rolesWrap = node("div", "", "col-lg-6");
    rolesWrap.append(node("label", App.t("frontend.core_platform.custom_roles"), "form-label fw-semibold"));
    const roleSelect = document.createElement("select");
    roleSelect.className = "form-select";
    roleSelect.multiple = true;
    roleSelect.size = Math.min(6, Math.max(3, state.roles.length || 3));
    for (const role of state.roles) {
      const option = node("option", role.name + " · " + role.key);
      option.value = role.key;
      option.disabled = !canDelegate(role);
      roleSelect.append(option);
    }
    rolesWrap.append(
      roleSelect,
      node("div", App.t("frontend.core_platform.hold_ctrl_to_select_multiple_roles"), "form-text")
    );
    grid.append(rolesWrap);
    formAssign.append(grid);
    const actions = node("div", "", "d-flex justify-content-end mt-4");
    const save = node("button", App.t("frontend.core_platform.save_assignment"), "btn btn-sm btn-primary");
    save.type = "submit";
    actions.append(save);
    formAssign.append(actions);
    select.addEventListener("change", () => {
      const selected = JSON.parse(select.selectedOptions[0]?.dataset.roles || "[]");
      for (const option of roleSelect.options) option.selected = selected.includes(option.value);
    });
    formAssign.addEventListener("submit", async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        if (!(await App.ensureRecentAuth()) || !isActive()) return;
        await request("/api/admin/core/permissions/users/" + encodeURIComponent(select.value), {
          method: "PATCH",
          body: { roles: [...roleSelect.selectedOptions].map(option => option.value) }
        });
        App.toast(App.t("frontend.core_platform.user_roles_updated"));
        await show("permissions");
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        save.disabled = false;
      }
    });
    formAssign.dataset.editModal = "admin.edit";
    cardBody.append(formAssign);
    card.append(cardHead, cardBody);
    host.append(card);
  }
};
