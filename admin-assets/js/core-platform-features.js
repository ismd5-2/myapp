"use strict";

window.renderCoreFeatures = async ({
  badge,
  field,
  fmt,
  has,
  host,
  input,
  node,
  request,
  show,
  summary,
  tableShell,
  isActive,
  onCleanup
}) => {
  const items = await request("/api/admin/core/features");
  if (!isActive()) return;
  host.append(
    summary([
      [App.t("frontend.core_platform.total_flags"), items.length],
      [App.t("frontend.addon_examples.enabled"), items.filter(item => item.enabled).length, "success"],
      [App.t("frontend.addon_manager.disabled"), items.filter(item => !item.enabled).length, "secondary"],
      [
        App.t("frontend.core_platform.partial_rollout"),
        items.filter(item => item.enabled && item.rollout < 100).length,
        "warning"
      ]
    ])
  );

  let editing = null;
  let editFn = null;
  if (has("features.write")) {
    const card = node("div", "", "card border border-gray-200 mb-6");
    const body = node("div", "", "card-body p-5");
    const form = document.createElement("form");
    const grid = node("div", "", "row g-4");
    const key = input();
    key.required = true;
    key.placeholder = "new-profile-ui";
    const name = input();
    name.required = true;
    const description = document.createElement("textarea");
    description.className = "form-control";
    description.rows = 2;
    const rollout = input("number");
    rollout.min = "0";
    rollout.max = "100";
    rollout.value = "100";
    const enabled = input("checkbox");
    enabled.className = "form-check-input";
    const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-8");
    enabledWrap.append(
      enabled,
      node("span", App.t("frontend.core_platform.feature_enabled"), "form-check-label fw-semibold")
    );
    const roles = input();
    roles.placeholder = "admin, moderator, beta-tester";
    roles.dataset.uiTags = "csv";
    const users = document.createElement("textarea");
    users.className = "form-control";
    users.rows = 2;
    users.placeholder = App.t("frontend.core_platform.user_ids_separated_by_newline_or_comma");
    grid.append(
      field("Key", key),
      field(App.t("admin.name"), name),
      field(App.t("admin.description_label"), description, "col-12"),
      field(App.t("frontend.core_platform.rollout"), rollout, "col-md-4"),
      field(App.t("frontend.core_platform.allowed_roles"), roles, "col-md-8"),
      field(App.t("frontend.core_platform.explicit_users"), users, "col-12"),
      (() => {
        const col = node("div", "", "col-12");
        col.append(enabledWrap);
        return col;
      })()
    );
    form.append(grid);
    const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
    const cancel = node("button", App.t("frontend.core_platform.cancel_edit"), "btn btn-sm btn-light d-none");
    cancel.type = "button";
    const save = node("button", App.t("frontend.core_platform.save_flag"), "btn btn-sm btn-primary");
    save.type = "submit";
    actions.append(cancel, save);
    form.append(actions);
    body.append(form);
    card.append(body);
    host.append(card);

    const clear = () => {
      App.editors.close(form);
      editing = null;
      key.disabled = false;
      key.value = "";
      name.value = "";
      description.value = "";
      rollout.value = "100";
      roles.value = "";
      roles.dispatchEvent(new Event("change", { bubbles: true }));
      users.value = "";
      enabled.checked = false;
      cancel.classList.add("d-none");
      save.textContent = App.t("frontend.core_platform.save_flag");
    };
    editFn = item => {
      editing = item;
      key.value = item.key;
      key.disabled = true;
      name.value = item.name || "";
      description.value = item.description || "";
      rollout.value = String(item.rollout ?? 100);
      roles.value = (item.roles || []).join(", ");
      roles.dispatchEvent(new Event("change", { bubbles: true }));
      users.value = (item.users || []).join("\n");
      enabled.checked = item.enabled === true;
      cancel.classList.remove("d-none");
      save.textContent = App.t("frontend.core_platform.update_flag");
      App.editors.open(form, { record: true, title: App.t("admin.edit"), onClose: clear });
    };
    cancel.addEventListener("click", clear);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        const previous = editing;
        const flagKey = previous?.key || key.value.trim();
        const draft = {
          name: name.value.trim(),
          description: description.value.trim(),
          enabled: enabled.checked,
          rollout: Number(rollout.value),
          roles: roles.value
            .split(",")
            .map(value => value.trim())
            .filter(Boolean),
          users: users.value
            .split(/[\n,]+/)
            .map(value => value.trim())
            .filter(Boolean),
          expectedRevision: previous ? (previous.revision ?? 0) : null
        };
        const state = flag => (flag ? App.t(flag.enabled ? "activity.enabled" : "activity.disabled") : "—");
        const fraction = flag => (flag ? flag.rollout + "%" : "—");
        const targets = flag => (flag ? (flag.roles || []).join(", ") || App.t("admin.all") : "—");
        const review = [
          App.t("admin_roadmap.flag_review", { key: flagKey }),
          App.t("admin_roadmap.flag_review_rollout", {
            before: state(previous) + " · " + fraction(previous),
            after: state(draft) + " · " + fraction(draft)
          }),
          App.t("admin_roadmap.flag_review_roles", { before: targets(previous), after: targets(draft) }),
          App.t("admin_roadmap.flag_review_users", {
            before: previous?.users?.length ?? 0,
            after: new Set(draft.users).size
          })
        ].join("\n");
        if (!(await App.confirm(review)) || !isActive()) return;
        await request("/api/admin/core/features/" + encodeURIComponent(flagKey), {
          method: "PUT",
          body: draft
        });
        App.toast(App.t("frontend.core_platform.feature_flag_saved"));
        await show("features");
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        save.disabled = false;
      }
    });
  }

  const shell = tableShell([
    App.t("frontend.core_platform.feature"),
    App.t("login_security.state"),
    "Rollout",
    App.t("frontend.core_platform.roles"),
    App.t("addons.public_share_updated"),
    App.t("login_security.actions")
  ]);
  const renderRow = item => {
    const tr = node("tr");
    const identity = node("td");
    identity.append(
      node("div", item.name, "fw-bold"),
      node("code", item.key, "fs-8"),
      node("div", item.description || "", "text-muted fs-8 mt-1")
    );
    tr.append(identity);
    const rollout = node("button", App.t("admin_roadmap.flag_preview"), "btn btn-sm btn-light mt-2");
    rollout.type = "button";
    rollout.addEventListener("click", async () => {
      rollout.disabled = true;
      try {
        const user = has("users.read") ? await App.prompt(App.t("admin_roadmap.flag_account"), "") : "";
        if (user == null || !isActive()) return;
        const result = await request(
          "/api/admin/core/features/" +
            encodeURIComponent(item.key) +
            "/preview?userId=" +
            encodeURIComponent(user.trim())
        );
        if (!isActive()) return;
        identity.querySelector("[data-flag-preview]")?.remove();
        const output = node("div", "", "border rounded p-2 mt-2 text-break");
        output.dataset.flagPreview = "1";
        output.append(
          node(
            "div",
            App.t(result.enabled ? "activity.enabled" : "activity.disabled") + " · " + result.rollout + "%",
            "fw-semibold"
          )
        );
        if (result.release && result.openOnRelease !== null) {
          const link = node(
            "a",
            App.t("admin_roadmap.flag_release_incidents", { count: result.openOnRelease }),
            "link-primary"
          );
          link.href = "/admin?tab=core&coreTab=incidents&release=" + encodeURIComponent(result.release);
          output.append(link);
        }
        identity.append(output);
      } catch (error) {
        if (isActive()) App.toast(error.message, true);
      } finally {
        rollout.disabled = false;
      }
    });
    identity.append(rollout);
    const status = node("td");
    status.append(
      badge(
        item.enabled ? App.t("activity.enabled") : App.t("activity.disabled"),
        item.enabled ? "success" : "secondary"
      )
    );
    tr.append(
      status,
      node("td", item.rollout + "%"),
      node("td", (item.roles || []).join(", ") || App.t("admin.all")),
      node("td", fmt(item.updatedAt))
    );
    const actions = node("td");
    if (has("features.write")) {
      actions.append(
        App.actionMenu(
          [
            { label: App.t("admin.edit"), action: () => editFn?.(item) },
            { divider: true },
            {
              label: App.t("admin.delete"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(App.t("frontend.core_platform.move_this_feature_flag_to_trash")))) return;
                try {
                  await request("/api/admin/core/features/" + encodeURIComponent(item.key), { method: "DELETE" });
                  App.toast(App.t("frontend.core_platform.feature_flag_moved_to_trash"));
                  await show("features");
                } catch (error) {
                  App.toast(error.message, true);
                }
              }
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
    } else actions.append("—");
    tr.append(actions);
    return tr;
  };
  host.append(shell.wrap);
  const pager = App.ui.snapshotTable({
    tableId: "admin.core-features",
    target: shell.body,
    items: items,
    searchText: item => [item.name, item.key, item.description, ...(item.roles || [])].join(" "),
    isActive,
    append: (rows, { target }) => target.append(...rows.map(renderRow))
  });
  if (has("transfer.read")) {
    const download = node(
      "button",
      App.t("frontend.data_transfer.export_filtered_flags"),
      "btn btn-sm btn-light-primary mb-3"
    );
    download.type = "button";
    download.dataset.exportFilteredFlags = "";
    download.addEventListener("click", async () => {
      download.disabled = true;
      try {
        const bundle = await request("/api/admin/core/data-transfer/export", {
          method: "POST",
          body: { resources: ["features"], filter: { q: pager.getQuery().q || "" } }
        });
        if (!isActive()) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
        const link = node("a");
        link.href = url;
        link.download = "feature-flags.json";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      } catch (error) {
        if (isActive()) App.toast(error.message, true);
      } finally {
        download.disabled = false;
      }
    });
    shell.wrap.before(download);
  }
  onCleanup(() => pager.destroy());
  await pager.ready;
};
