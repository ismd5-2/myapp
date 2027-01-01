"use strict";

window.renderCoreStorage = async ({
  bytes,
  fmt,
  has,
  host,
  loadScript,
  node,
  request,
  show,
  summary,
  tableShell,
  isActive,
  onCleanup
}) => {
  const pagers = new Map();
  function mountStorageTable(tableId, target, options) {
    pagers.get(tableId)?.destroy();
    pagers.set(tableId, App.ui.snapshotTable({ tableId, target, isActive, ...options }));
  }
  let filePager;
  let fileScope = 0;
  await loadScript("/api/admin/assets/js/core-storage-view.js");
  if (!isActive()) return;
  const settings = await request("/api/admin/core/storage/settings");
  const state = await request("/api/admin/core/storage").catch(e => {
    App.toast(e.message, true);
    return { driver: settings.driver, files: "—", bytes: null, namespaces: [] };
  });
  if (!isActive()) return;

  const view = window.createCoreStorageView({ host, node, summary, bytes, tableShell, fmt, state });

  const form = node("form", "", "card mb-6");
  const body = node("div", "", "card-body");
  body.append(node("h3", App.t("frontend.core_platform.object_storage_s3_r2_minio"), "fs-4 mb-5"));
  body.append(
    node(
      "p",
      App.t("frontend.core_platform.copy_retains_local_files_and_verifies_checksums_s3_keeps_uploads_"),
      "text-muted text-break"
    )
  );
  const grid = node("div", "", "row g-5");
  const inputs = {};
  for (const [field, label] of [
    ["driver", "Driver"],
    ["endpoint", "Endpoint"],
    ["region", "Region"],
    ["bucket", "Bucket"],
    ["prefix", "Prefix"],
    ["accessKey", App.t("frontend.core_platform.access_key")],
    ["secretKey", App.t("frontend.core_platform.secret_key")]
  ]) {
    const wrap = node("div", "", "col-12 col-lg-6"),
      labelEl = node("label", label, "form-label fw-semibold");
    const input = node(field === "driver" ? "select" : "input", "", "form-control");
    input.id = "storage-setting-" + field;
    labelEl.htmlFor = input.id;
    input.dataset.storageSetting = field;
    if (field === "driver")
      for (const name of ["local", "s3"]) {
        const option = node("option", name);
        option.value = name;
        input.append(option);
      }
    else {
      input.type = ["accessKey", "secretKey"].includes(field) ? "password" : "text";
      if (input.type === "password") {
        input.autocomplete = "new-password";
        input.placeholder = settings[field + "Configured"]
          ? App.t("frontend.core_platform.configured_blank_keeps_existing")
          : "";
      }
    }
    input.value = settings[field] || "";
    input.disabled = !has("storage.write");
    inputs[field] = input;
    wrap.append(labelEl, input);
    grid.append(wrap);
  }
  body.append(grid);
  const actions = node("div", "", "d-flex flex-wrap gap-3 mt-6");
  const save = node("button", App.t("frontend.addon_manager.save_settings"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.storageSave = "1";
  save.disabled = !has("storage.write");
  actions.append(save);
  if (has("storage.write"))
    actions.append(
      App.actionMenu(
        [
          {
            label: App.t("frontend.core_platform.test_read_write_delete"),
            action: async () => {
              try {
                await request("/api/admin/core/storage/test", { method: "POST", body: {} });
                App.toast(App.t("frontend.core_platform.connection_and_read_write_delete_passed"));
              } catch (e) {
                App.toast(e.message, true);
              }
            }
          },
          {
            label: App.t("frontend.core_platform.preview_and_copy_local"),
            action: async () => {
              try {
                const preview = await request("/api/admin/core/storage/copy-preview");
                if (
                  !(await App.confirm(
                    App.t("frontend.core_platform.copy") +
                      preview.files +
                      App.t("frontend.core_platform.files_retain_local_do_not_overwrite_conflicts")
                  ))
                )
                  return;
                const job = await request("/api/admin/core/storage/copy", {
                  method: "POST",
                  body: { version: preview.version }
                });
                App.toast(
                  App.t("frontend.core_platform.copy_queued_track_it_in_background_queue_system_tasks_id") + job._id
                );
              } catch (e) {
                App.toast(e.message, true);
              }
            }
          }
        ],
        { label: App.t("login_security.actions") }
      )
    );
  body.append(actions);
  form.append(body);
  host.append(form);
  form.dataset.editModal = "admin.edit";
  let dirty = false;
  form.addEventListener("input", () => {
    dirty = true;
  });
  form.addEventListener("change", () => {
    dirty = true;
  });
  const refreshStorage = () => {
    if (isActive()) {
      if (dirty) refreshLifecycle().catch(e => App.toast(e.message, true));
      else if (!has("storage.write") || !save.disabled) show("storage");
    }
  };
  App.socket?.on("core:storage", refreshStorage);
  App.socket?.on("connect", refreshStorage);
  onCleanup(() => {
    filePager?.destroy();
    for (const pager of pagers.values()) pager.destroy();
    App.socket?.off("core:storage", refreshStorage);
    App.socket?.off("connect", refreshStorage);
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!has("storage.write")) return;
    if (
      inputs.driver.value !== settings.driver &&
      !(await App.confirm(App.t("frontend.core_platform.change_storage_driver_connection_checks_run_before_saving")))
    )
      return;
    save.disabled = true;
    try {
      await request("/api/admin/core/storage/settings", {
        method: "PUT",
        body: {
          version: settings.version,
          ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]))
        }
      });
      App.toast(App.t("frontend.core_platform.storage_saved"));
      await show("storage");
    } catch (e) {
      App.toast(e.message, true);
      save.disabled = false;
    } finally {
      inputs.accessKey.value = "";
      inputs.secretKey.value = "";
    }
  });

  const lifecycleHost = node("div", "", "mb-6");
  lifecycleHost.dataset.storageLifecycle = "1";
  host.append(lifecycleHost);
  const lifecycleLabels = {
    scan: "frontend.core_platform.lifecycle_scan",
    migration: "frontend.core_platform.lifecycle_migration",
    purge: "frontend.core_platform.lifecycle_purge",
    public_media: "frontend.core_platform.lifecycle_public_media",
    private_files: "frontend.core_platform.lifecycle_private_files",
    addon_data: "frontend.core_platform.lifecycle_addon_data",
    custom_assets: "frontend.core_platform.lifecycle_custom_assets",
    local: "frontend.core_platform.lifecycle_local",
    shared: "frontend.core_platform.lifecycle_shared",
    shared_asserted: "frontend.core_platform.lifecycle_shared_asserted",
    blocked: "frontend.core_platform.lifecycle_blocked",
    draft: "frontend.core_platform.lifecycle_draft",
    running: "frontend.core_platform.lifecycle_running",
    failed: "frontend.core_platform.lifecycle_failed",
    scanned: "frontend.core_platform.lifecycle_scanned",
    copied: "frontend.core_platform.lifecycle_copied",
    committing: "frontend.core_platform.lifecycle_committing",
    committed: "frontend.core_platform.lifecycle_committed",
    rolling_back: "frontend.core_platform.lifecycle_rolling_back",
    rolled_back: "frontend.core_platform.lifecycle_rolled_back",
    purged: "frontend.core_platform.lifecycle_purged"
  };
  const lifecycleLabel = value => (lifecycleLabels[value] ? App.t(lifecycleLabels[value]) : value);
  async function lifecycleRequest(path, body) {
    return request("/api/admin/core/storage/lifecycle" + path, { method: "POST", body });
  }
  async function refreshLifecycle() {
    const result = await request("/api/admin/core/storage/lifecycle");
    if (!isActive()) return;
    // Keep controls connected so realtime updates cannot close an open Bootstrap menu.
    const existingControls = lifecycleHost.querySelector("[data-lifecycle-controls]");
    const card = lifecycleHost.firstElementChild || node("div", "", "card");
    const body = card.firstElementChild || node("div", "", "card-body");
    if (!existingControls) {
      body.append(node("h3", App.t("frontend.core_platform.lifecycle_title"), "fs-4 mb-4"));
      body.append(node("p", App.t("frontend.core_platform.lifecycle_help"), "text-muted text-break"));
    }
    const classes = tableShell([
      App.t("frontend.core_platform.lifecycle_resource"),
      App.t("frontend.core_platform.storage_driver"),
      App.t("frontend.core_platform.status")
    ]);
    const classificationRow = item => {
      const tr = node("tr");
      tr.append(node("td", lifecycleLabel(item.id)), node("td", item.backend), node("td", lifecycleLabel(item.state)));
      return tr;
    };
    classes.wrap.dataset.lifecycleClasses = "1";
    const priorClasses = body.querySelector("[data-lifecycle-classes]");
    if (priorClasses) priorClasses.replaceWith(classes.wrap);
    else body.append(classes.wrap);
    const controls = [
      {
        label: App.t("frontend.core_platform.lifecycle_refresh"),
        action: () => refreshLifecycle().catch(e => App.toast(e.message, true))
      }
    ];
    async function createPlan(kind) {
      try {
        const target = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
        if (kind === "migration" && !(await App.confirm(App.t("frontend.core_platform.lifecycle_prepare_confirm"))))
          return;
        const plan = await lifecycleRequest(kind === "purge" ? "/purge-preview" : "/plans", {
          kind,
          version: settings.version,
          ...(kind === "migration" ? { target } : {})
        });
        if (kind === "scan") await lifecycleRequest("/" + plan.id + "/run", {});
        if (kind === "migration") {
          inputs.accessKey.value = "";
          inputs.secretKey.value = "";
        }
        App.toast(App.t("frontend.core_platform.lifecycle_created", { id: plan.id }));
        await refreshLifecycle();
      } catch (e) {
        App.toast(e.message, true);
      }
    }
    if (has("storage.write"))
      controls.push(
        { label: App.t("frontend.core_platform.lifecycle_scan"), action: () => createPlan("scan") },
        { label: App.t("frontend.core_platform.lifecycle_prepare"), action: () => createPlan("migration") },
        { label: App.t("frontend.core_platform.lifecycle_purge_preview"), action: () => createPlan("purge") }
      );
    const controlMenu = existingControls || App.actionMenu(controls, { label: App.t("login_security.actions") });
    controlMenu.dataset.lifecycleControls = "1";
    if (!existingControls) {
      // Keep actions above the classification table: large tables previously
      // pushed the dropdown below the viewport, where overlays could intercept clicks.
      controlMenu.classList.add("mb-4");
      body.insertBefore(controlMenu, classes.wrap);
    }
    const plans = tableShell([
      App.t("frontend.core_platform.lifecycle_manifest"),
      App.t("frontend.core_platform.status"),
      App.t("frontend.core_platform.files"),
      App.t("frontend.core_platform.lifecycle_progress"),
      App.t("login_security.actions")
    ]);
    const planRow = plan => {
      const tr = node("tr"),
        info = node("td", "", "text-break");
      info.append(node("div", lifecycleLabel(plan.kind), "fw-bold"), node("div", plan.id, "fs-7 font-monospace"));
      info.append(node("div", plan.manifestHash || "—", "fs-8 font-monospace"));
      info.append(node("div", App.t("frontend.core_platform.lifecycle_counts", plan.counts), "fs-7 text-muted"));
      if (plan.target)
        info.append(
          node(
            "div",
            plan.target.driver + " · " + (plan.target.bucket || "") + " · " + (plan.target.prefix || ""),
            "fs-7"
          )
        );
      const status = node("td", lifecycleLabel(plan.status));
      if (plan.error) status.append(node("div", App.t(plan.error), "fs-7 text-danger"));
      tr.append(
        info,
        status,
        node("td", String(plan.files) + " · " + bytes(plan.bytes)),
        node("td", String(plan.verified) + "/" + plan.files)
      );
      const actions = node("td"),
        menu = [];
      async function act(operation) {
        try {
          let confirmation = "",
            manifestHash = "";
          if (operation !== "run" || plan.kind === "purge") {
            const value = await App.prompt(App.t("frontend.core_platform.lifecycle_confirm_id", { id: plan.id }), "");
            if (value == null) return;
            if (value !== plan.id) {
              App.toast(App.t("storage.confirm_manifest"), true);
              return;
            }
            confirmation = plan.id;
            manifestHash = plan.manifestHash;
          }
          await lifecycleRequest("/" + plan.id + "/" + operation, { confirmation, manifestHash });
          App.toast(App.t("frontend.core_platform.lifecycle_accepted"));
          if (operation === "commit" || operation === "rollback") await show("storage");
          else await refreshLifecycle();
        } catch (e) {
          App.toast(e.message, true);
        }
      }
      if (has("storage.write")) {
        if (["draft", "failed", "running"].includes(plan.status))
          menu.push({
            label: App.t(
              plan.kind === "purge" ? "frontend.core_platform.lifecycle_delete" : "frontend.core_platform.lifecycle_run"
            ),
            action: () => act("run")
          });
        if (["copied", "committing"].includes(plan.status))
          menu.push({
            label: App.t("frontend.core_platform.lifecycle_commit"),
            action: () => act("commit")
          });
        if (["committed", "rolling_back"].includes(plan.status))
          menu.push({
            label: App.t("frontend.core_platform.lifecycle_rollback"),
            action: () => act("rollback")
          });
      }
      if (menu.length) actions.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
      else actions.textContent = "—";
      tr.append(actions);
      return tr;
    };
    plans.wrap.dataset.lifecyclePlans = "1";
    const priorPlans = body.querySelector("[data-lifecycle-plans]");
    if (priorPlans) priorPlans.replaceWith(plans.wrap);
    else body.append(plans.wrap);
    if (!body.parentNode) card.append(body);
    if (!card.parentNode) lifecycleHost.append(card);
    mountStorageTable("admin.storage-classes", classes.body, {
      items: result.classifications,
      searchText: item => [lifecycleLabel(item.id), lifecycleLabel(item.state)].join(" "),
      append: (items, { target }) => target.append(...items.map(classificationRow))
    });
    mountStorageTable("admin.storage-plans", plans.body, {
      items: result.items,
      searchText: plan =>
        [plan.id, lifecycleLabel(plan.kind), lifecycleLabel(plan.status), plan.manifestHash].join(" "),
      append: (items, { target }) => target.append(...items.map(planRow))
    });
  }
  await refreshLifecycle();
  if (!isActive()) return;

  const { target, detailsHost, namespaceRow } = view.namespaces(showFiles);

  async function showFiles(namespace) {
    const scope = ++fileScope;
    const live = () => isActive() && scope === fileScope;
    filePager?.destroy();
    detailsHost.replaceChildren();
    const remote = settings.driver === "s3";
    const result = remote
      ? await request("/api/admin/core/storage/files?" + new URLSearchParams({ namespace, limit: 100 }))
      : null;
    if (!live()) return;
    const { target, renderRow } = view.fileList(detailsHost, namespace, remote);
    const options = {
      target,
      isActive: live,
      append: (items, { target }) => target.append(...items.map(renderRow)),
      emptyLabel: App.t("frontend.core_platform.this_namespace_has_no_files")
    };
    filePager = remote
      ? App.ui.snapshotTable({
          ...options,
          tableId: "admin.storage-provider-files",
          items: result.items,
          searchText: item => item.name
        })
      : App.ui.dataTable({
          ...options,
          tableId: "admin.storage-local-files",
          mode: "page",
          search: true,
          fetchPage: ({ page, limit, query, signal, numbered }) =>
            request(
              "/api/admin/core/storage/files?" +
                new URLSearchParams({
                  namespace,
                  browse: "1",
                  limit,
                  ...query,
                  ...(numbered ? { page } : { cursor: (page - 1) * limit })
                }),
              { signal }
            )
        });
  }

  mountStorageTable("admin.storage-namespaces", target, {
    items: state.namespaces || [],
    searchText: item => item.namespace,
    append: (items, { target }) => target.append(...items.map(namespaceRow))
  });
};
