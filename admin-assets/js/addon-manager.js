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
    const icon = name => {
      const element = node("i", "", "ki-outline ki-" + name);
      element.setAttribute("aria-hidden", "true");
      return element;
    };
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
    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4");
    toolbar.append(node("h2", App.t("frontend.addon_manager.utility_manager"), "mb-0"));
    host.append(toolbar);
    host.append(
      node(
        "p",
        App.t("frontend.addon_manager.install_trusted_code_only_utilities_include_server_and_browser_ja"),
        "text-gray-700 mb-4"
      )
    );
    const policyHost = node("div");
    let policyEpoch = 0;
    async function openLimits(id) {
      const epoch = ++policyEpoch;
      if (!(await App.ensureRecentAuth())) return;
      let policy = await request("/limit-policies/" + encodeURIComponent(id));
      if (!host.isConnected || epoch !== policyEpoch) return;
      const form = node("form", "", "addon-limits-form card card-body mb-5");
      const heading = node("div", "", "d-flex justify-content-between align-items-center gap-3 mb-4");
      heading.append(
        node("h3", App.t("addon_limits.title") + " · " + id, "fs-4 text-break mb-0"),
        button(App.t("common.close"), () => form.remove(), "light")
      );
      form.append(heading);
      policyHost.replaceChildren(form);
      form.append(node("p", App.t("addon_limits.help"), "text-muted"));
      const tabs = node("ul", "", "nav nav-tabs nav-line-tabs mb-5"),
        panels = node("div", "", "tab-content");
      const inputs = { standard: new Map(), admin: new Map() };
      const prefix = "limits-" + crypto.randomUUID();
      for (const [index, role] of ["standard", "admin"].entries()) {
        const tab = node(
          "button",
          App.t(role === "admin" ? "addon_limits.admin" : "addon_limits.standard"),
          "nav-link" + (!index ? " active" : "")
        );
        tab.type = "button";
        tab.dataset.bsToggle = "tab";
        tab.dataset.bsTarget = "#" + prefix + role;
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", String(!index));
        const li = node("li", "", "nav-item");
        li.append(tab);
        tabs.append(li);
        const panel = node("div", "", "tab-pane" + (!index ? " show active" : ""));
        panel.id = prefix + role;
        panel.setAttribute("role", "tabpanel");
        const addField = item => {
          if (inputs[role].has(item.key)) return;
          const row = node("div", "", "row g-3 align-items-center border-bottom py-3"),
            label = node(
              "label",
              item.label || App.t(["addon_limits", "label_" + item.key].join(".")),
              "col-sm-7 form-label text-break mb-0"
            );
          if (label.textContent === "addon_limits.label_" + item.key) label.textContent = item.key;
          const column = node("div", "", "col-sm-5"),
            input = node("input", "", "form-control form-control-sm");
          input.type = "number";
          input.min = "0";
          input.step = "1";
          input.id = prefix + role + item.key;
          label.htmlFor = input.id;
          input.value = policy[role][item.key] ?? "";
          input.placeholder =
            App.t("addon_limits.inherit") + " (" + (policy.effective[role][item.key] ?? item.default) + ")";
          column.append(input, node("div", item.key + " · " + item.unit, "form-text text-break"));
          row.append(label, column);
          panel.append(row);
          inputs[role].set(item.key, input);
        };
        policy.catalog.forEach(addField);
        const add = button(App.t("addon_limits.add_key"), async () => {
          const key = await App.prompt(App.t("addon_limits.key"));
          if (!key) return;
          if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(key) || ["constructor", "prototype", "__proto__"].includes(key))
            throw Error(App.t("addon_limits.invalid"));
          addField({ key, unit: "count", default: 0 });
        });
        panel.append(add);
        panels.append(panel);
      }
      tabs.setAttribute("role", "tablist");
      form.append(tabs, panels);
      const save = node("button", App.t("admin.save"), "btn btn-primary btn-sm mt-5");
      save.type = "submit";
      form.append(save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!form.reportValidity() || save.disabled) return;
        const body = { revision: policy.revision, standard: {}, admin: {} };
        for (const role of ["standard", "admin"])
          for (const [key, input] of inputs[role]) {
            if (input.value === "") continue;
            const value = Number(input.value);
            if (!Number.isSafeInteger(value) || value < 0) {
              App.toast(App.t("addon_limits.invalid"), true);
              return;
            }
            body[role][key] = value;
          }
        save.disabled = true;
        try {
          if (!(await App.ensureRecentAuth())) return;
          policy = (
            await App.request("/api/admin/addons/limit-policies/" + encodeURIComponent(id), { method: "PUT", body })
          ).data;
          App.toast(App.t("addon_limits.saved"));
          form.remove();
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });
      form.scrollIntoView({ block: "start", behavior: "instant" });
    }
    const canManageLimits = await request("/limit-policies/*").then(
      () => true,
      () => false
    );

    const links = node("div", "", "d-flex flex-wrap gap-2 mb-5");
    const examples = node("a", App.t("addons.examples"), "btn btn-sm btn-primary");
    examples.prepend(icon("package"));
    examples.href = "/addons/examples";
    const utilities = node("a", App.t("frontend.addon_manager.open_utilities"), "btn btn-sm btn-light-primary");
    utilities.href = "/addons";
    utilities.prepend(icon("category"));
    const shortcuts = node("div", "", "d-flex gap-2 flex-wrap");
    shortcuts.append(examples, utilities);
    toolbar.append(shortcuts);
    if (canManageLimits) {
      links.append(button(App.t("addon_limits.global"), () => openLimits("*")));
      links.append(
        button(App.t("addon_limits.future"), async () => {
          const id = await App.prompt(App.t("addon_limits.addon_id"));
          if (id) await openLimits(id);
        })
      );
    }
    const compatibility = node("section", "", "card border mb-5 d-none");
    compatibility.id = "addon-compatibility-report";
    let compatibilityPager;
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
      const reportRow = item => {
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
        return row;
      };
      table.append(tbody);
      wrap.append(table);
      body.append(wrap);
      body.append(node("p", App.t("frontend.r6.sample_count", { value: report.examples.length }), "text-muted fs-7"));
      body.append(node("p", App.t("frontend.r6.limits"), "text-muted fs-7 mb-0"));
      compatibilityPager?.destroy();
      compatibility.replaceChildren(body);
      compatibilityPager = App.ui.snapshotTable({
        tableId: "admin.addon-compatibility",
        target: tbody,
        items: report.installed,
        isActive: () => compatibility.isConnected,
        searchText: item =>
          [
            item.id,
            item.version,
            item.digest,
            item.core,
            App.t(item.compatible ? "frontend.r6.compatible" : "frontend.r6.incompatible"),
            App.t(modeKeys[item.mode]),
            App.t(storageKeys[item.storage]),
            ...item.nodes.map(replica => App.t(replicaKeys[replica.state]))
          ].join(" "),
        append: (items, { target }) => target.append(...items.map(reportRow))
      });
    });

    const metrics = node("section", "", "card border mb-5 text-break");
    metrics.id = "addon-performance";
    metrics.hidden = true;
    const metricsBody = node("div", "", "card-body p-4");
    const metricsHead = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-3");
    const metricTitle = node("h3", App.t("addon_performance.title"), "fs-5 me-auto mb-0");
    metricTitle.id = "addon-performance-title";
    metrics.setAttribute("aria-labelledby", metricTitle.id);
    const metricsNote = node("div", "", "fs-7 mb-3");
    metricsNote.setAttribute("role", "status");
    const metricSearch = node("input", "", "form-control form-control-sm mb-3");
    metricSearch.type = "search";
    metricSearch.placeholder = App.t("addon_performance.search");
    metricSearch.setAttribute("aria-label", metricSearch.placeholder);
    metricSearch.hidden = true;
    const metricsList = node("div");
    const noMatch = node("p", App.t("addon_performance.nomatch"), "text-muted");
    noMatch.hidden = true;
    const rows = new Map();
    let pending;
    function filterMetrics() {
      const query = metricSearch.value.trim().toLowerCase();
      let visible = 0;
      for (const [id, row] of rows) {
        row.hidden = !id.toLowerCase().includes(query);
        if (!row.hidden) visible++;
      }
      noMatch.hidden = !rows.size || visible > 0;
    }
    metricSearch.addEventListener("input", filterMetrics);
    const formatter = new Intl.NumberFormat(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 2 });
    function size(value) {
      if (value === null) return App.t("addon_performance.unknown");
      let i = 0;
      while (value >= 1024 && i < 4) {
        value /= 1024;
        i++;
      }
      return formatter.format(value) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][i];
    }
    function metricRow(row, item) {
      const header = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-2");
      header.append(
        node("h4", item.id + " · " + item.version, "fs-6 mb-0"),
        node("span", App.t(modeKeys[item.mode]), "badge badge-light-primary")
      );
      const grid = node("dl", "", "row g-3 mb-2");
      const add = (label, value, style = "", hint = "") => {
        const cell = node("div", "", "col-6 col-md-4 col-xl");
        cell.append(node("dt", label, "text-muted fw-normal fs-8"), node("dd", value, "fw-bold mb-0 " + style));
        if (hint) cell.append(node("dd", hint, "text-muted fs-8 mb-0"));
        grid.append(cell);
      };
      add(App.t("addon_performance.calls"), formatter.format(item.calls));
      add(
        App.t("addon_performance.errors"),
        item.calls ? formatter.format(item.errors) + " (" + formatter.format(item.errorPercent) + "%)" : "—",
        item.errors ? "text-danger" : ""
      );
      add(
        App.t("addon_performance.p95"),
        item.p95Ms === null ? "—" : formatter.format(item.p95Ms) + " ms",
        "text-primary",
        item.samples < item.calls ? App.t("addon_performance.sampled", { samples: item.samples }) : ""
      );
      add(App.t("addon_performance.bundle"), size(item.packageBytes));
      add(App.t("addon_performance.data"), size(item.dataBytes));
      let note = App.t("addon_performance.shared");
      if (item.mode === "process") {
        add(App.t("addon_performance.cpu"), item.meanCpuMs === null ? "—" : formatter.format(item.meanCpuMs) + " ms");
        add(App.t("addon_performance.ram"), item.peakRssBytes === null ? "—" : size(item.peakRssBytes));
        note = App.t("addon_performance.coverage", { measured: item.measured, calls: item.calls });
      }
      row.replaceChildren(header, grid, node("div", note, "fs-8 text-muted"));
    }
    function clearMetrics() {
      rows.clear();
      metricsList.replaceChildren();
      metricSearch.hidden = true;
      noMatch.hidden = true;
    }
    function renderMetrics(report) {
      const { items, scope } = report;
      metricsNote.replaceChildren();
      if (scope === "off" || !items.length) {
        clearMetrics();
        metricsNote.textContent = App.t(scope === "off" ? "addon_performance.off" : "addon_performance.empty");
        return;
      }
      const active = items.filter(item => item.calls > 0).length;
      metricsNote.append(
        node(
          "strong",
          App.t(scope === "admin" ? "addon_performance.admin" : "addon_performance.all"),
          "d-block text-primary"
        ),
        node(
          "div",
          App.t("addon_performance.window", {
            minutes: report.minutes,
            time: new Date(report.at).toLocaleTimeString(vi ? "vi-VN" : "en-US")
          })
        ),
        node(
          "div",
          active
            ? App.t("addon_performance.active", {
                active,
                calls: items.reduce((n, x) => n + x.calls, 0),
                errors: items.reduce((n, x) => n + x.errors, 0)
              })
            : App.t("addon_performance.idle"),
          "fw-bold my-2"
        ),
        node("div", App.t("addon_performance.details"), "text-muted"),
        node("div", App.t("addon_performance.storage"), "text-muted")
      );
      if (report.limited) metricsNote.append(node("div", App.t("addon_performance.limited"), "text-warning"));
      const ids = new Set(items.map(item => item.id));
      for (const [id, row] of rows)
        if (!ids.has(id)) {
          row.remove();
          rows.delete(id);
        }
      items.forEach((item, i) => {
        const row = rows.get(item.id) || node("article", "", "border-top py-3");
        row.dataset.addonMetric = item.id;
        rows.set(item.id, row);
        metricRow(row, item);
        if (metricsList.children[i] !== row) metricsList.insertBefore(row, metricsList.children[i] || null);
      });
      metricSearch.hidden = false;
      filterMetrics();
    }
    async function refreshMetrics() {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      metricsNote.textContent = App.t("addon_performance.loading");
      try {
        const { data } = await App.request("/api/admin/addons/performance", { signal: controller.signal });
        if (!controller.signal.aborted && !destroyed && host.isConnected) renderMetrics(data);
      } catch {
        if (controller.signal.aborted || destroyed || !host.isConnected) return;
        clearMetrics();
        metricsNote.textContent = App.t("addon_performance.unavailable");
      } finally {
        if (pending === controller) pending = null;
      }
    }
    function hideMetrics() {
      pending?.abort();
      pending = null;
      metrics.hidden = true;
      clearMetrics();
      toggleMetrics.setAttribute("aria-expanded", "false");
      toggleMetrics.focus();
    }
    const toggleMetrics = button(App.t("addon_performance.title"), () => {
      if (!metrics.hidden) return hideMetrics();
      metrics.hidden = false;
      toggleMetrics.setAttribute("aria-expanded", "true");
      return refreshMetrics();
    });
    toggleMetrics.setAttribute("aria-controls", metrics.id);
    toggleMetrics.setAttribute("aria-expanded", "false");
    metricsHead.append(
      metricTitle,
      button(App.t("addon_performance.refresh"), refreshMetrics),
      button(App.t("addon_performance.close"), hideMetrics, "light")
    );
    metricsBody.append(metricsHead, metricsNote, metricSearch, noMatch, metricsList);
    metrics.append(metricsBody);
    links.append(reportButton, toggleMetrics);
    host.append(links, metrics, policyHost, compatibility);
    const upload = node("details", "", "mb-6");
    const uploadTitle = node(
      "summary",
      App.t("frontend.addon_manager.install_update_zip"),
      "cursor-pointer text-primary fw-semibold fs-6 p-4 bg-light-primary rounded"
    );
    const installer = node("div", "", "border rounded p-5 mb-6");
    upload.append(uploadTitle, installer);
    const file = node("input", "", "form-control form-control-sm mb-3");
    file.type = "file";
    file.accept = ".zip,application/zip";
    file.setAttribute("aria-label", App.t("frontend.addon_manager.utility_zip_up_to_2_mib"));
    const uploadBox = node("div", "", "mb-3");
    uploadBox.append(file);
    const preview = node("div");
    installer.append(
      uploadBox,
      node(
        "p",
        App.t("frontend.addon_manager.up_to_2_mib_new_utilities_start_disabled_updates_create_a_backup_"),
        "text-muted fs-7"
      ),
      preview
    );
    host.append(upload);
    const uploadPicker = App.media.upload(uploadBox, { input: file, maxFiles: 1, maxBytes: 2 * 1024 * 1024 });
    const inspectUpload = node("button", App.t("nc.inspect_package"), "btn btn-success");
    inspectUpload.type = "button";
    inspectUpload.onclick = () => uploadBox.dispatchEvent(new CustomEvent("ui:files-changed"));
    uploadPicker.bindAction(inspectUpload);
    let reader = null;
    let generation = 0;
    let listGeneration = 0;
    let listInfinite = null;
    let destroyed = false;
    let pendingNotice = null;
    uploadBox.addEventListener("ui:files-changed", async () => {
      const current = ++generation;
      reader?.abort();
      preview.replaceChildren();
      const selected = file.files[0];
      if (!selected) return;
      upload.open = true;
      try {
        if (selected.size > 2 * 1024 * 1024) throw new Error(App.t("frontend.addon_manager.package_exceeds_2_mib"));
        const archive = await new Promise((resolve, reject) => {
          reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onabort = () => reject(new DOMException("Selection changed", "AbortError"));
          reader.onerror = reject;
          reader.readAsDataURL(selected);
        });
        reader = null;
        if (destroyed || current !== generation || !host.isConnected) return;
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
            if (destroyed || current !== generation || !host.isConnected) return;
            if (!(await App.ensureRecentAuth()) || destroyed || current !== generation || !host.isConnected) return;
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

            if (destroyed || current !== generation || !host.isConnected) return;
            await request("/install", { archive, digest: info.digest, capabilityApproval });
            generation++;
            uploadPicker.clear();
            preview.replaceChildren();
            show(App.t("frontend.addon_manager.installed_you_can_enable_the_utility_below"), false, install);
            await refresh();
          },
          "primary"
        );
        preview.append(install);
      } catch (error) {
        if (!destroyed && current === generation && host.isConnected && error.name !== "AbortError")
          show(error.message || App.t("frontend.addon_manager.cannot_read_zip_package"), true, installer);
      }
    });
    const list = node("div", "", "d-flex flex-column gap-5");
    list.dataset.ui3AddonList = "1";
    host.append(node("h3", App.t("addons.installed_list"), "fs-4 mb-4"), list);
    async function refresh() {
      if (destroyed || !host.isConnected) return;
      const version = ++listGeneration;
      listInfinite?.destroy();
      App.ui.unmount(list);
      list.replaceChildren();
      const renderCard = item => {
        const card = node("article", "", "card border border-gray-200 shadow-sm");
        const body = node("div", "", "card-body p-5");
        const top = node("div", "", "d-flex flex-wrap align-items-start justify-content-between gap-3 mb-3");
        const heading = node("div", "", "d-flex align-items-center flex-wrap gap-2 min-w-0");
        top.append(heading);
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
          node("h4", `${item.manifest.name} · ${item.manifest.version}`, "fs-5 mb-0 text-break w-100"),
          node(
            "span",
            item.enabled ? App.t("frontend.addon_examples.enabled") : App.t("frontend.addon_manager.disabled"),
            item.enabled ? "badge badge-light-primary" : "badge badge-light"
          ),
          node("span", healthLabels[health] || health, "badge " + (healthClasses[health] || "badge-light")),
          node(
            "span",
            trustLabels[trustSource] || trustSource,
            "badge " + (["official", "checksum"].includes(trustSource) ? "badge-light-success" : "badge-light-warning")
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
        body.append(top, node("p", item.manifest.description, "text-gray-700 text-break mb-3"));
        const permissions = node("details", "", "mb-4");
        permissions.append(
          node("summary", App.t("addons.permissions_budget"), "cursor-pointer fw-semibold text-primary mb-2"),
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
        body.append(permissions);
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
        const accessRow = node("div", "", "d-flex flex-wrap align-items-center gap-3 py-3 border-top border-bottom");
        const accessLabel = node("label", App.t("frontend.addon_manager.access"), "form-label mb-0");
        const accessSelect = node("select", "", "form-select form-select-sm");
        accessSelect.dataset.uiSelect = "";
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
        const accessField = node("div", "", "min-w-0 mw-100 w-225px");
        accessField.append(accessSelect);
        accessRow.append(accessLabel, accessField, saveAccess);
        body.append(accessRow);
        if (item.manifest.native?.homepage) {
          const row = node("div", "", "border rounded p-3 mb-4");
          row.append(
            node("p", App.t("frontend.addon_manager.shared_homepage_for_everyone_including_guests_disabling_the_utili"))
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
              if (!(await App.ensureRecentAuth()) || destroyed || !host.isConnected) return;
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
              if (!(await App.ensureRecentAuth()) || destroyed || !host.isConnected) return;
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
        if (canManageLimits)
          actionItems.unshift({ label: App.t("addon_limits.title"), action: () => openLimits(item._id) });
        const actions = App.actionMenu(actionItems, { label: App.t("login_security.actions") });
        top.append(actions);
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
          if (key !== "name") {
            control.rows = key === "html" ? 6 : 3;
            control.dataset.uiAutosize = "";
          }
          control.dataset.uiMaxlength = "";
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
        saveAppearance.classList.add("me-2", "my-2");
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
        appearanceForm.dataset.uiInactive = "";
        appearance.addEventListener("toggle", () => {
          if (appearance.open && appearanceForm.hasAttribute("data-ui-inactive")) {
            delete appearanceForm.dataset.uiInactive;
            App.ui.mount(appearanceForm);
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
        const remove = node("details", "", "mt-4");
        remove.append(node("summary", App.t("frontend.addon_manager.uninstall_utility"), "text-danger cursor-pointer"));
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
              if (!(await App.ensureRecentAuth()) || destroyed || !host.isConnected) return;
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
        App.ui.mount(card);
      };
      listInfinite = App.ui.remoteTable({
        target: list,
        mode: "cursor",
        limit: 10,
        isActive: () => !destroyed && host.isConnected && version === listGeneration,
        fetchPage: ({ cursor, limit, signal }) => {
          const query = new URLSearchParams({ limit: String(limit) });
          if (cursor) query.set("cursor", cursor);
          return App.request("/api/admin/addons?" + query, { signal }).then(response => response.data);
        },
        append: items => items.forEach(renderCard),
        onEmpty: () =>
          list.append(
            node(
              "p",
              App.t("frontend.addon_manager.no_utilities_installed_open_the_utility_library_to_install_one"),
              "text-muted"
            )
          ),
        onError: error => show(error.message, true)
      });
      await listInfinite.ready;
    }
    await refresh();
    return () => {
      destroyed = true;
      pending?.abort();
      reader?.abort();
      uploadPicker.destroy();
      generation += 1;
      listGeneration += 1;
      listInfinite?.destroy();
      App.ui.unmount(list);
      compatibilityPager?.destroy();
    };
  };
})();
