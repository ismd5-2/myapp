/** Admin addon manager. */

(() => {
  const modeKeys = {
    worker: "frontend.r6.mode_worker",
    in_process: "frontend.r6.mode_in_process",
    process: "frontend.r6.mode_process"
  };
  const storageKeys = {
    mongo: "frontend.r6.storage_mongo",
    local: "frontend.r6.storage_local",
    shared_asserted: "frontend.r6.storage_shared_asserted",
    blocked: "frontend.r6.storage_blocked"
  };
  const replicaKeys = Object.fromEntries(
    ["ready", "blocked", "disabled", "quarantined", "busy", "stale", "unknown"].map(state => [
      state,
      "addons.replica_" + state
    ])
  );

  window.renderAddonManager = async (panel, vi) => {
    const host = document.createElement("div");
    panel.replaceChildren(host);

    const node = (tag, content = "", classes = "") => {
      const element = document.createElement(tag);
      element.textContent = content;
      element.className = classes;
      return element;
    };
    const request = async (url, body) =>
      (await App.request("/api/admin/addons" + url, body === undefined ? {} : { method: "POST", body })).data;
    const notice = node("div", "", "alert d-none");
    notice.setAttribute("role", "status");
    const show = (message, error = false, anchor = null) => {
      if (anchor) return App.actionNotice(anchor, message, error);
      return App.toast(message, error);
    };
    const button = (label, action, style = "light-primary") => {
      const btn = node("button", label, "btn btn-sm btn-" + style);
      btn.type = "button";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await action();
        } catch (error) {
          show(error.message, true, btn);
        } finally {
          btn.disabled = false;
        }
      });
      return btn;
    };
    host.append(node("h2", App.t("frontend.addon_manager.utility_manager"), "mb-4"), notice);
    host.append(
      node(
        "p",
        App.t("frontend.addon_manager.install_trusted_code_only_utilities_include_server_and_browser_ja"),
        "text-gray-700"
      )
    );
    const links = node("div", "", "d-flex flex-wrap gap-2 mb-5");
    const examples = node("a", App.t("frontend.addon_manager.example_utilities"), "btn btn-sm btn-light-primary");
    examples.href = "/addons/examples";
    const utilities = node("a", App.t("frontend.addon_manager.open_utilities"), "btn btn-sm btn-light-primary");
    utilities.href = "/addons";
    links.append(examples, utilities);
    const compatibility = node("section", "", "card border mb-5 d-none");
    compatibility.id = "addon-compatibility-report";
    const reportButton = button(App.t("frontend.r6.report"), async () => {
      const report = await request("/compatibility");
      if (!host.isConnected) return;
      compatibility.classList.remove("d-none");
      const body = node("div", "", "card-body p-4");
      body.append(node("h3", App.t("frontend.r6.report"), "fs-5"));
      body.append(
        node(
          "p",
          App.t("frontend.r6.nodes", {
            active: report.activeNodes,
            expected: report.expectedNodes,
            missing: report.missingNodes
          }),
          "text-muted"
        )
      );
      const wrap = node("div", "", "table-responsive");
      const table = node("table", "", "table table-row-dashed align-middle fs-7");
      const head = node("tr");
      for (const label of [
        App.t("frontend.r6.package"),
        App.t("frontend.r6.compatibility"),
        App.t("frontend.r6.containment"),
        App.t("frontend.r6.node_state")
      ])
        head.append(node("th", label));
      const thead = node("thead");
      thead.append(head);
      table.append(thead);
      const tbody = node("tbody");
      for (const item of report.installed) {
        const row = node("tr");
        const packageCell = node("td");
        packageCell.append(
          node("div", item.id + " · " + item.version),
          node("div", item.digest, "text-break text-muted fs-8")
        );
        const compatible = node("td");
        compatible.append(
          node(
            "div",
            item.core + " · " + App.t(item.compatible ? "frontend.r6.compatible" : "frontend.r6.incompatible")
          ),
          node("div", App.t("frontend.r6.data_version", { value: item.dataVersion }))
        );
        const containment = node("td", App.t(modeKeys[item.mode]));
        containment.append(node("div", App.t(storageKeys[item.storage]), "text-muted"));
        const states = node("td");
        if (!item.nodes.length) states.append(node("div", App.t("addons.replica_unknown")));
        for (const replica of item.nodes) {
          const line = node("div", replica.node.slice(0, 8) + " · " + App.t(replicaKeys[replica.state]), "text-break");
          if (replica.reason) line.append(node("div", App.t(replica.reason), "text-danger fs-8"));
          states.append(line);
        }
        row.append(packageCell, compatible, containment, states);
        tbody.append(row);
      }
      table.append(tbody);
      wrap.append(table);
      body.append(wrap);
      body.append(node("p", App.t("frontend.r6.sample_count", { value: report.examples.length }), "text-muted fs-7"));
      body.append(node("p", App.t("frontend.r6.limits"), "text-muted fs-7 mb-0"));
      compatibility.replaceChildren(body);
    });
    links.append(reportButton);
    host.append(links, compatibility);
    const installer = node("div", "", "border rounded p-5 mb-6");
    installer.append(node("h3", App.t("frontend.addon_manager.install_update_zip"), "fs-5"));
    const file = node("input", "", "form-control form-control-sm mb-3");
    file.type = "file";
    file.accept = ".zip,application/zip";
    file.setAttribute("aria-label", App.t("frontend.addon_manager.utility_zip_up_to_2_mib"));
    const preview = node("div");
    installer.append(
      file,
      node(
        "p",
        App.t("frontend.addon_manager.up_to_2_mib_new_utilities_start_disabled_updates_create_a_backup_"),
        "text-muted fs-7"
      ),
      preview
    );
    host.append(installer);
    let generation = 0;
    let listGeneration = 0;
    let listInfinite = null;
    let destroyed = false;
    let pendingNotice = null;
    file.addEventListener("change", async () => {
      const current = ++generation;
      preview.replaceChildren();
      const selected = file.files[0];
      if (!selected) return;
      try {
        if (selected.size > 2 * 1024 * 1024) throw new Error(App.t("frontend.addon_manager.package_exceeds_2_mib"));
        const archive = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(selected);
        });
        const info = await request("/inspect", { archive });
        if (current !== generation || !host.isConnected) return;
        const trustClass = info.trust?.trusted ? "badge-light-success" : "badge-light-warning";
        const trustText = info.trust?.trusted
          ? info.trust.source === "official"
            ? App.t("frontend.addon_manager.official_content_verified")
            : App.t("frontend.addon_manager.trusted_checksum")
          : App.t("frontend.addon_manager.untrusted");
        const meta = node("div", "", "d-flex flex-wrap gap-2 mb-3");
        meta.append(
          node("span", trustText, "badge " + trustClass),
          node("span", App.t("frontend.addon_manager.data_v") + info.manifest.dataVersion, "badge badge-light")
        );
        preview.append(
          node("h4", `${info.manifest.name} · ${info.manifest.version}`, "fs-5"),
          node("p", info.manifest.description),
          meta,
          node(
            "p",
            App.t("frontend.addon_manager.requested_permissions") + (info.manifest.permissions.join(", ") || "—")
          ),
          node("p", App.t("frontend.addon_manager.installed_version") + (info.installedVersion || "—")),
          node("div", App.t("frontend.addon_manager.archive_sha_256") + info.digest, "font-monospace fs-8 text-break"),
          node(
            "div",
            App.t("frontend.addon_manager.content_sha_256") + info.contentDigest,
            "font-monospace fs-8 text-break mb-3"
          )
        );

        const limits = info.budget || {};
        preview.append(
          node(
            "div",
            App.t("frontend.addon_manager.budget_body_kib_upload_kib_runtime_s", {
              value: Math.round((limits.bodyBytes || 0) / 1024),
              value2: Math.round((limits.uploadBytes || 0) / 1024),
              value3: Math.round((limits.runtimeMs || 0) / 1000)
            }),
            "text-muted fs-7 mb-3"
          )
        );

        const diff = info.capabilityDiff || {};
        const additions = [
          ...(diff.addedPermissions || []).map(value => App.t("frontend.addon_examples.new_permission") + value),
          ...(diff.addedRoutes || []).map(value => App.t("frontend.addon_examples.new_route") + value),
          ...(diff.publicAssetsAdded || []).map(value => App.t("frontend.addon_manager.new_public_asset") + value),
          ...(diff.accessExpanded ? [App.t("frontend.addon_manager.access_audience_expanded")] : []),
          ...(diff.nativeAdded ? [App.t("frontend.addon_examples.adds_native_node_code")] : []),
          ...(diff.homepageAdded ? [App.t("frontend.addon_examples.can_replace_homepage")] : []),
          ...(diff.dataVersionChanged
            ? [
                App.t("frontend.addon_manager.data_schema_v_v", {
                  fromDataVersion: diff.fromDataVersion,
                  toDataVersion: diff.toDataVersion
                })
              ]
            : [])
        ];
        if (additions.length) {
          const warning = node("div", "", "alert alert-warning py-3 px-4 mb-4");
          warning.append(
            node("div", App.t("frontend.addon_manager.capability_changes_require_approval"), "fw-bold mb-2")
          );
          const list = node("ul", "", "mb-0 ps-5");
          for (const value of additions) list.append(node("li", value));
          warning.append(list);
          preview.append(warning);
        }

        let trustApproval = null;
        let nativeApproval = null;
        if (!info.trust?.trusted) {
          const box = node("div", "", "border rounded p-4 mb-4");
          const label = node("label", "", "form-check mb-3");
          trustApproval = node("input", "", "form-check-input");
          trustApproval.type = "checkbox";
          label.append(
            trustApproval,
            node(
              "span",
              App.t("frontend.addon_manager.trust_this_exact_content_sha_256_and_save_it_to_the_allowlist"),
              "form-check-label"
            )
          );
          box.append(label);
          if (info.manifest.native) {
            const nativeLabel = node("label", "", "form-check");
            nativeApproval = node("input", "", "form-check-input");
            nativeApproval.type = "checkbox";
            nativeLabel.append(
              nativeApproval,
              node(
                "span",
                App.t("frontend.addon_manager.allow_this_package_to_run_native_node_code_in_the_application_pro"),
                "form-check-label text-danger"
              )
            );
            box.append(nativeLabel);
          }
          preview.append(box);
        }

        const install = button(
          App.t("frontend.addon_manager.install_update"),
          async () => {
            if (!info.trust?.trusted) {
              if (!trustApproval?.checked)
                throw new Error(App.t("frontend.addon_manager.content_checksum_is_not_approved"));
              if (info.manifest.native && !nativeApproval?.checked)
                throw new Error(App.t("frontend.addon_manager.native_node_code_is_not_approved"));
              await request("/trust/approve", {
                archive,
                allowNative: nativeApproval?.checked === true,
                label: selected.name
              });
            }

            let capabilityApproval;
            if (diff.requiresApproval) {
              const approved = await App.confirm(
                App.t("frontend.addon_manager.this_update_requests_new_capabilities_approve_the_exact_changes_s")
              );
              if (!approved) return;
              capabilityApproval = diff.fingerprint;
            }

            await request("/install", { archive, digest: info.digest, capabilityApproval });
            generation++;
            file.value = "";
            preview.replaceChildren();
            show(App.t("frontend.addon_manager.installed_you_can_enable_the_utility_below"), false, install);
            await refresh();
          },
          "primary"
        );
        preview.append(install);
      } catch (error) {
        show(error.message || App.t("frontend.addon_manager.cannot_read_zip_package"), true, installer);
      }
    });
    const list = node("div", "", "d-flex flex-column gap-5");
    host.append(list);
    async function refresh() {
      if (destroyed || !host.isConnected) return;
      const version = ++listGeneration;
      listInfinite?.destroy();
      list.replaceChildren();
      let cursor = null;
      let hasMore = true;
      const loadNext = async () => {
        if (destroyed || !host.isConnected || version !== listGeneration || !hasMore) return;
        const query = new URLSearchParams({ limit: "10" });
        if (cursor) query.set("cursor", cursor);
        const result = await request("?" + query.toString());
        if (destroyed || !host.isConnected || version !== listGeneration) return;
        if (!result.items.length && !list.children.length)
          list.append(
            node(
              "p",
              App.t("frontend.addon_manager.no_utilities_installed_open_the_utility_library_to_install_one"),
              "text-muted"
            )
          );
        for (const item of result.items) {
          const card = node("article", "", "card border border-gray-200 shadow-sm");
          const body = node("div", "", "card-body p-5");
          const heading = node("div", "", "d-flex align-items-center flex-wrap gap-2 mb-3");
          const health = item.health?.status || "unknown";
          const healthLabels = {
            healthy: App.t("frontend.addon_manager.healthy"),
            degraded: App.t("frontend.addon_manager.degraded"),
            quarantined: App.t("frontend.addon_manager.quarantined"),
            unknown: App.t("frontend.addon_manager.unknown")
          };
          const healthClasses = {
            healthy: "badge-light-success",
            degraded: "badge-light-warning",
            quarantined: "badge-light-danger",
            unknown: "badge-light"
          };
          const trustSource = item.trust?.source || "legacy";
          const trustLabels = {
            official: App.t("frontend.addon_examples.official"),
            checksum: App.t("frontend.addon_manager.trusted_checksum_2"),
            legacy: App.t("frontend.addon_manager.legacy")
          };
          heading.append(
            node("h3", `${item.manifest.name} · ${item.manifest.version}`, "fs-5 mb-0 me-2"),
            node(
              "span",
              item.enabled ? App.t("frontend.addon_examples.enabled") : App.t("frontend.addon_manager.disabled"),
              "badge badge-light-primary"
            ),
            node("span", healthLabels[health] || health, "badge " + (healthClasses[health] || "badge-light")),
            node(
              "span",
              trustLabels[trustSource] || trustSource,
              "badge " +
                (["official", "checksum"].includes(trustSource) ? "badge-light-success" : "badge-light-warning")
            )
          );
          heading.append(
            node(
              "span",
              App.t(modeKeys[item.containment || (item.manifest.native ? "in_process" : "worker")]),
              "badge badge-light-info"
            )
          );
          const budget = item.budget || {};
          body.append(
            heading,
            node("p", item.manifest.description),
            node(
              "div",
              item._id + " · " + (item.manifest.permissions.join(", ") || App.t("frontend.r6.no_permissions")),
              "text-muted fs-7 mb-2"
            ),
            node(
              "div",
              App.t("frontend.addon_manager.budget_upload_mib_body_kib_runtime_s_concurrent", {
                value: Math.round((budget.uploadBytes || 0) / 1024 / 1024),
                value2: Math.round((budget.bodyBytes || 0) / 1024),
                value3: Math.round((budget.runtimeMs || 0) / 1000),
                value4: budget.maxConcurrent || 0
              }),
              "text-muted fs-8 mb-3"
            )
          );
          card.append(body);
          if (health === "quarantined") {
            const alert = node("div", "", "alert alert-danger d-flex flex-column gap-1 py-3 px-4");
            alert.append(
              node("div", App.t("frontend.addon_manager.utility_quarantined_from_core"), "fw-bold"),
              node(
                "div",
                item.health?.lastReason || App.t("frontend.addon_manager.safety_failure_threshold_exceeded"),
                "fs-7 text-break"
              )
            );
            body.append(alert);
          } else if (item.lastError) {
            body.append(
              node(
                "p",
                App.t("frontend.addon_manager.an_execution_failed_check_system_logs_for_utility") + item._id,
                "text-danger"
              )
            );
          }
          const accessRow = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4");
          const accessLabel = node("label", App.t("frontend.addon_manager.access"), "form-label mb-0");
          const accessSelect = node("select", "", "form-select form-select-sm w-auto");
          accessSelect.id = "addon-access-" + item._id;
          accessLabel.htmlFor = accessSelect.id;
          const rank = { user: 1, moderator: 2, admin: 3 };
          for (const [value, label] of [
            ["user", App.t("frontend.addon_manager.user_and_moderator")],
            ["moderator", App.t("frontend.addon_manager.moderator_only")],
            ["admin", App.t("frontend.addon_manager.admin_only")]
          ]) {
            const option = node("option", label);
            option.value = value;
            option.disabled = rank[value] < rank[item.manifest.access];
            accessSelect.append(option);
          }
          accessSelect.value = rank[item.access] > rank[item.manifest.access] ? item.access : item.manifest.access;
          const saveAccess = button(App.t("frontend.addon_manager.save_access"), async () => {
            await request(`/${item._id}/access`, { access: accessSelect.value });
            pendingNotice = {
              id: item._id,
              text: App.t("frontend.addon_manager.access_updated_admin_always_retains_access")
            };
            await refresh();
          });
          accessRow.append(accessLabel, accessSelect, saveAccess);
          body.append(accessRow);
          if (item.manifest.native?.homepage) {
            const row = node("div", "", "border rounded p-3 mb-4");
            row.append(
              node(
                "p",
                App.t("frontend.addon_manager.shared_homepage_for_everyone_including_guests_disabling_the_utili")
              )
            );
            const toggle = button(
              item.homepage
                ? App.t("frontend.addon_manager.restore_original_home")
                : App.t("frontend.addon_manager.use_as_shared_homepage"),
              async () => {
                await request(`/${item._id}/homepage`, { homepage: !item.homepage });
                await refresh();
              }
            );
            toggle.disabled = !item.enabled && !item.homepage;
            row.append(toggle);
            body.append(row);
          }
          const actionItems = [];
          if (health === "quarantined") {
            actionItems.push({
              label: App.t("frontend.addon_manager.validate_recover"),
              action: async () => {
                await request(`/${item._id}/recover`, {});
                pendingNotice = {
                  id: item._id,
                  text: App.t("frontend.addon_manager.utility_passed_validation_and_left_quarantine")
                };
                await refresh();
              }
            });
          } else {
            actionItems.push({
              label: item.enabled
                ? App.t("frontend.addon_manager.disable_utility")
                : App.t("frontend.addon_manager.enable_utility"),
              action: async () => {
                await request(`/${item._id}/enabled`, { enabled: !item.enabled });
                pendingNotice = {
                  id: item._id,
                  text: item.enabled
                    ? App.t("frontend.addon_examples.utility_disabled")
                    : App.t("frontend.addon_examples.utility_enabled")
                };
                await refresh();
              }
            });
          }
          if (item.enabled && health !== "quarantined")
            actionItems.push({
              label: App.t("frontend.addon_catalog.open_utility"),
              href: "/addons/" + item._id
            });
          if (item.history.length)
            actionItems.push({
              label: App.t("frontend.addon_manager.roll_back"),
              action: async () => {
                if (
                  !(await App.confirm(
                    App.t("frontend.addon_manager.restore_the_previous_code_and_settings_current_data_will_be_kept")
                  ))
                )
                  return;
                await request(`/${item._id}/rollback`, {});
                pendingNotice = { id: item._id, text: App.t("frontend.addon_manager.rolled_back") };
                await refresh();
              }
            });
          if (item.lastBackup)
            actionItems.push({
              label: App.t("frontend.addon_manager.download_backup"),
              href: "/api/admin/addons/backups/" + encodeURIComponent(item.lastBackup),
              download: true
            });
          if (item.lastBackupArchive)
            actionItems.push({
              label: App.t("frontend.addon_manager.download_recovery_zip"),
              href: "/api/admin/addons/backups/" + encodeURIComponent(item.lastBackupArchive),
              download: true
            });
          const actions = App.actionMenu(actionItems, { label: App.t("login_security.actions") });
          body.append(actions);
          const appearance = node("details", "", "my-4");
          appearance.append(node("summary", App.t("frontend.addon_manager.edit_presentation"), "cursor-pointer"));
          const appearanceForm = node("form", "", "mt-4");
          const appearanceInputs = {};
          for (const [key, label, max] of [
            ["name", App.t("frontend.addon_manager.display_name_empty_uses_package_name"), 100],
            ["description", App.t("frontend.addon_manager.display_description"), 1000],
            ["html", App.t("frontend.addon_manager.page_introduction_html"), 65536]
          ]) {
            const control = node(key === "name" ? "input" : "textarea", "", "form-control form-control-sm mb-3");
            control.id = `addon-presentation-${item._id}-${key}`;
            control.maxLength = max;
            control.value = item.presentation?.[key] || "";
            if (key !== "name") control.rows = key === "html" ? 6 : 3;
            const caption = node("label", label, "form-label");
            caption.htmlFor = control.id;
            appearanceForm.append(caption, control);
            appearanceInputs[key] = control;
          }
          const saveAppearance = node(
            "button",
            App.t("frontend.addon_manager.save_presentation"),
            "btn btn-sm btn-primary"
          );
          saveAppearance.type = "submit";
          appearanceForm.append(saveAppearance);
          appearanceForm.append(
            button(App.t("frontend.addon_manager.use_package_defaults"), async () => {
              await request(`/${item._id}/presentation`, { presentation: { name: "", description: "", html: "" } });
              for (const control of Object.values(appearanceInputs)) control.value = "";
              show(App.t("frontend.addon_manager.package_presentation_restored"), false, saveAppearance);
            })
          );
          appearanceForm.addEventListener("submit", async event => {
            event.preventDefault();
            saveAppearance.disabled = true;
            try {
              const presentation = Object.fromEntries(
                Object.entries(appearanceInputs).map(([key, control]) => [key, control.value])
              );
              await request(`/${item._id}/presentation`, { presentation });
              show(App.t("frontend.addon_manager.presentation_saved"), false, saveAppearance);
            } catch (error) {
              show(error.message, true, saveAppearance);
            } finally {
              saveAppearance.disabled = false;
            }
          });
          appearance.append(appearanceForm);
          body.append(appearance);
          if (pendingNotice?.id === item._id) {
            show(pendingNotice.text, pendingNotice.error === true, actions);
            pendingNotice = null;
          }
          const form = node("form", "", "mb-4");
          const controls = new Map();
          for (const field of item.manifest.settings) {
            const wrapper = node("div", "", "mb-3"),
              label = node("label", field.label, "form-label");
            const control = node(
              "input",
              "",
              field.type === "boolean" ? "form-check-input ms-3" : "form-control form-control-sm"
            );
            control.type = field.type === "boolean" ? "checkbox" : field.type === "number" ? "number" : "text";
            control.id = `addon-${item._id}-${field.key}`;
            label.htmlFor = control.id;
            if (field.type === "boolean") control.checked = item.settings[field.key];
            else control.value = item.settings[field.key] ?? field.default;
            if (field.type === "string") control.maxLength = 2000;
            if (field.type === "number") {
              control.step = "any";
              control.required = true;
            }
            controls.set(field.key, control);
            wrapper.append(label, control);
            form.append(wrapper);
          }
          if (controls.size) {
            const save = node("button", App.t("frontend.addon_manager.save_settings"), "btn btn-sm btn-primary");
            save.type = "submit";
            form.append(save);
            form.addEventListener("submit", async event => {
              event.preventDefault();
              save.disabled = true;
              try {
                const settings = Object.fromEntries(
                  item.manifest.settings.map(field => {
                    const input = controls.get(field.key);
                    return [
                      field.key,
                      field.type === "boolean"
                        ? input.checked
                        : field.type === "number"
                          ? Number(input.value)
                          : input.value
                    ];
                  })
                );
                await request(`/${item._id}/settings`, { settings });
                show(App.t("frontend.addon_manager.settings_saved"), false, save);
              } catch (error) {
                show(error.message, true, save);
              } finally {
                save.disabled = false;
              }
            });
            body.append(form);
          }
          const remove = node("details");
          remove.append(
            node("summary", App.t("frontend.addon_manager.uninstall_utility"), "text-danger cursor-pointer")
          );
          const choice = node("label", "", "form-check my-4"),
            deleteData = node("input", "", "form-check-input");
          deleteData.type = "checkbox";
          choice.append(
            deleteData,
            node("span", App.t("frontend.addon_manager.also_delete_data_kept_by_default"), "form-check-label")
          );
          remove.append(choice);
          if (item._id === "file-manager")
            remove.append(
              node(
                "p",
                App.t("frontend.addon_manager.binary_files_are_not_included_in_utility_snapshots_create_a_mongo"),
                "text-gray-700"
              )
            );
          remove.append(
            button(
              App.t("frontend.addon_manager.uninstall"),
              async () => {
                const confirmation = await App.prompt(
                  App.t("frontend.addon_manager.disable_first_then_enter_the_utility_id_to_uninstall") + item._id
                );
                if (confirmation !== item._id) return;
                const result = await request(`/${item._id}/uninstall`, {
                  confirmation,
                  deleteData: deleteData.checked
                });
                pendingNotice = {
                  id: null,
                  text: App.t("frontend.addon_manager.utility_uninstalled_backup") + result.backup
                };
                await refresh();
                show(pendingNotice.text, false, list);
                pendingNotice = null;
              },
              "light-danger"
            )
          );
          body.append(remove);
          list.append(card);
        }
        cursor = result.nextCursor;
        hasMore = Boolean(cursor);
      };
      listInfinite = App.infiniteTable({
        target: list,
        threshold: 0.8,
        hasMore: () => !destroyed && version === listGeneration && hasMore,
        loadMore: loadNext
      });
      await listInfinite.check(true);
    }
    await refresh();
    return () => {
      destroyed = true;
      generation += 1;
      listGeneration += 1;
      listInfinite?.destroy();
    };
  };
})();
