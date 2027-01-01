"use strict";

window.renderCoreMigrations = async ({
  badge,
  has,
  host,
  node,
  request,
  show,
  summary,
  tableShell,
  isActive,
  onCleanup
}) => {
  const items = await request("/api/admin/core/migrations");
  if (!isActive()) return;
  const pending = items.filter(item => item.status !== "applied").length;
  const failed = items.filter(item => ["failed", "interrupted"].includes(item.status)).length;
  const drift = items.filter(item => item.drift).length;
  host.append(
    summary([
      [App.t("frontend.core_platform.total_migrations"), items.length],
      [App.t("frontend.core_platform.pending"), pending, "warning"],
      [App.t("frontend.admin_updates.failed"), failed, "danger"],
      [App.t("frontend.core_platform.checksum_drift"), drift, drift ? "danger" : "success"]
    ])
  );

  if (has("migrations.write")) {
    const toolbar = node("div", "", "d-flex flex-wrap gap-2 justify-content-end mb-5");
    const apply = node("button", App.t("frontend.core_platform.apply_pending_migrations"), "btn btn-sm btn-primary");
    const rollback = node(
      "button",
      App.t("frontend.core_platform.rollback_last_migration"),
      "btn btn-sm btn-light-danger"
    );
    toolbar.append(apply, rollback);
    host.append(toolbar);
    apply.addEventListener("click", async () => {
      try {
        await request("/api/admin/core/migrations/apply", { method: "POST", body: {} });
        App.toast(App.t("frontend.core_platform.migrations_applied"));
        await show("migrations");
      } catch (error) {
        App.toast(error.message, true);
      }
    });
    rollback.addEventListener("click", async () => {
      if (!(await App.confirm(App.t("frontend.core_platform.rollback_the_latest_applied_migration")))) return;
      try {
        const last = [...items]
          .filter(
            item =>
              item.status === "applied" ||
              (["failed", "interrupted"].includes(item.status) && item.direction === "down")
          )
          .sort((a, b) => b.id.localeCompare(a.id))[0];
        let confirmation = "";
        if (last && (!last.rollbackSafe || last.status !== "applied")) {
          const expected = (last.status === "applied" ? "ROLLBACK " : "RECOVER ") + last.id;
          confirmation = await App.prompt(
            App.t("frontend.core_platform.stop_workers_and_review_partial_effects_first_enter") + expected
          );
          if (confirmation !== expected) return;
        }
        await request("/api/admin/core/migrations/rollback-last", { method: "POST", body: { confirmation } });
        App.toast(App.t("frontend.core_platform.migration_rolled_back"));
        await show("migrations");
      } catch (error) {
        App.toast(error.message, true);
      }
    });
  }

  const shell = tableShell([
    "Migration",
    App.t("admin.description_label"),
    App.t("login_security.state"),
    App.t("frontend.core_platform.execution"),
    App.t("frontend.core_platform.checksum"),
    App.t("login_security.actions")
  ]);
  const renderRow = item => {
    const tr = node("tr");
    tr.append(node("td", item.id, "fw-bold font-monospace fs-7"), node("td", item.description || "—"));
    const state = node("td");
    state.append(
      badge(
        item.drift ? "drift" : item.status,
        item.drift ? "danger" : item.status === "applied" ? "success" : item.status === "failed" ? "danger" : "warning"
      )
    );
    if (item.error) state.append(node("div", item.error, "text-danger fs-8 mt-1"));
    state.append(node("div", item.compatibility || "unknown", "text-muted fs-8 mt-1"));
    if (item.workerId)
      state.append(node("div", item.workerId + " · " + App.formatDateTime(item.leaseUntil), "text-muted fs-8 mt-1"));
    tr.append(
      state,
      node("td", item.executionMs ? item.executionMs + " ms" : "—"),
      node("td", item.checksum.slice(0, 12) + "…", "font-monospace fs-8")
    );
    const actions = node("td");
    if (
      has("migrations.write") &&
      !item.drift &&
      ["pending", "failed", "interrupted"].includes(item.status) &&
      item.direction !== "down"
    ) {
      const button = node("button", App.t("frontend.core_platform.apply"), "btn btn-sm btn-light-primary");
      button.addEventListener("click", async () => {
        try {
          let confirmation = "";
          if (item.status !== "pending" || item.compatibility !== "backward-compatible") {
            const expected = (item.status === "pending" ? "MIGRATE " : "RECOVER ") + item.id;
            confirmation = await App.prompt(
              App.t("frontend.core_platform.stop_workers_and_review_partial_effects_first_enter") + expected
            );
            if (confirmation !== expected) return;
          }
          await request("/api/admin/core/migrations/apply", { method: "POST", body: { id: item.id, confirmation } });
          App.toast(App.t("frontend.core_platform.migration_applied"));
          await show("migrations");
        } catch (error) {
          App.toast(error.message, true);
        }
      });
      actions.append(button);
    } else actions.append("—");
    tr.append(actions);
    return tr;
  };
  host.append(shell.wrap);
  const pager = App.ui.snapshotTable({
    tableId: "admin.core-migrations",
    target: shell.body,
    items: items,
    searchText: item => [item.id, item.description, item.status, item.compatibility].join(" "),
    isActive,
    append: (rows, { target }) => target.append(...rows.map(renderRow))
  });
  onCleanup(() => pager.destroy());
  await pager.ready;
};
