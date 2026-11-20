"use strict";

(() => {
  window.AdminModuleRegistry.define("automation", ctx => {
    const { App, panel, node, button, field, note, request, hasGrant } = ctx;
    const t = (key, vars) => App.t(`android_automation.${key}`, vars);
    const base = "/api/admin/android-automation";
    const writer = hasGrant("android.write");
    const starter = {
      formatVersion: 1,
      id: "demo_automation",
      title: t("example_title"),
      scopes: ["ui.read"],
      steps: [{ type: "readText", selector: { text: "Ready" }, output: "status" }]
    };
    let disposed = false,
      busy = false,
      dirty = false,
      selectedId = null,
      revision = null,
      enabled = false;
    let editor, format, device, status, revisionLabel, scriptTable, historyTable, results, visualList, editCard;
    let listPager,
      historyPager,
      deviceGeneration = 0;
    let triggerPanel = null,
      packagePanel = null,
      batchPanel = null;
    const controls = new Map();
    let importPicker = null;
    const live = () => !disposed && ctx.isActive("automation");
    const api = (url, options = {}) => request(base + url, options);
    const fail = error => {
      if (live() && error?.name !== "AbortError") note(error?.message || t("failed"), true);
    };
    const action = (key, callback, className = "btn btn-sm btn-light-primary") => {
      const control = button(t(key), () => Promise.resolve().then(callback).catch(fail), className);
      control.dataset.automationAction = key;
      controls.set(key, control);
      return control;
    };
    function refreshButtons() {
      if (!editor) return;
      const pendingProperties = visualList?.querySelector('[data-unapplied="1"]');
      editor.disabled = busy || !writer || !!pendingProperties;
      format.disabled = busy || !writer || !!pendingProperties;
      device.disabled = busy || !writer;
      for (const [key, control] of controls) {
        control.disabled =
          busy || (!writer && ["save", "validate", "enable_disable", "run", "new_script"].includes(key));
      }
      controls.get("run").disabled = !writer || busy || dirty || !enabled || !selectedId || !device.value;
      controls.get("enable_disable").disabled = !writer || busy || dirty || !selectedId;
      controls.get("versions").disabled = busy || dirty || !selectedId;
      controls.get("export").disabled = busy || dirty || !selectedId;
      controls.get("package_export").disabled = busy || dirty || !selectedId;
      if (visualList)
        visualList.querySelectorAll("button, textarea, select, input").forEach(control => {
          control.disabled = busy || !writer || format.value !== "json" || control.dataset.visualBoundary === "1";
        });
      if (visualList)
        visualList.querySelectorAll("[data-visual-step]").forEach(item => {
          item.draggable = writer && !busy;
        });
      if (pendingProperties) {
        for (const key of [
          "save",
          "validate",
          "run",
          "enable_disable",
          "versions",
          "export",
          "package_export",
          "new_script"
        ])
          controls.get(key).disabled = true;
        visualList.querySelectorAll("textarea").forEach(control => {
          control.disabled = busy || !writer || control !== pendingProperties;
        });
      }
      const upload = panel.querySelector('input[type="file"]');
      if (upload) upload.disabled = busy || !writer;
      status.textContent = dirty ? t("unsaved") : t(enabled ? "enabled" : "disabled");
      revisionLabel.textContent = revision ? t("revision") + " " + revision : t("new_script");
    }
    async function operation(task) {
      if (busy || !live()) return;
      busy = true;
      refreshButtons();
      try {
        await task();
      } finally {
        busy = false;
        if (live()) refreshButtons();
      }
    }
    function readPayload() {
      if (format.value !== "json") return { format: format.value, source: editor.value };
      try {
        return { workflow: JSON.parse(editor.value) };
      } catch {
        throw new Error(t("invalid_json"));
      }
    }
    function loadEditor(item = null, { open = false } = {}) {
      selectedId = item?.id || null;
      revision = item?.revision || null;
      enabled = item?.enabled || false;
      editor.value = JSON.stringify(item?.workflow || starter, null, 2);
      format.value = "json";
      dirty = false;
      results.textContent = t("no_results");
      renderVisual();
      refreshButtons();
      if (open && item) App.editors.open(editCard, { record: true, title: t("editor") });
    }
    // S4 editor modifies only declarative JSON. The existing S3 API validates all changes.
    function visualWorkflow() {
      if (format.value !== "json") throw new Error(t("invalid_json"));
      const value = JSON.parse(editor.value);
      if (
        !value ||
        typeof value !== "object" ||
        !Array.isArray(value.steps) ||
        !Array.isArray(value.scopes) ||
        typeof value.id !== "string" ||
        typeof value.title !== "string" ||
        value.javascript !== undefined
      )
        throw new Error(t("visual_json_only"));
      let count = 0;
      const inspect = (steps, depth) => {
        if (!Array.isArray(steps) || depth > 4) throw new Error(t("visual_json_only"));
        for (const step of steps) {
          if (
            !step ||
            typeof step !== "object" ||
            (++count > 60 && value.executionMode !== "continuous") ||
            !Object.hasOwn(defaultStep(step.type) || {}, "type")
          )
            throw new Error(t("visual_json_only"));
          if (step.type === "ifText") {
            inspect(step.then, depth + 1);
            inspect(step.else || [], depth + 1);
          }
          if (step.type === "repeat") inspect(step.steps, depth + 1);
        }
      };
      inspect(value.steps, 0);
      return value;
    }
    function mutateVisual(callback, propertyOwner = null) {
      if (!writer || busy || format.value !== "json") return;
      const pending = visualList?.querySelector('[data-unapplied="1"]');
      if (pending && pending !== propertyOwner) {
        fail(new Error(t("visual_apply_pending")));
        return;
      }
      try {
        const value = visualWorkflow();
        callback(value.steps, value);
        editor.value = JSON.stringify(value, null, 2);
        dirty = true;
        renderVisual();
        refreshButtons();
      } catch (error) {
        fail(error);
      }
    }
    const defaultStep = type =>
      ({
        sleep: { type: "sleep", ms: 1000 },
        command: { type: "command", operation: "ui.inspect", args: {} },
        readText: { type: "readText", selector: { text: "Ready" }, output: "result" },
        tapElement: { type: "tapElement", selector: { text: "Continue" } },
        ifText: {
          type: "ifText",
          selector: { text: "Ready" },
          operator: "contains",
          value: "Ready",
          then: [{ type: "sleep", ms: 100 }],
          else: []
        },
        repeat: { type: "repeat", times: 2, steps: [{ type: "sleep", ms: 100 }] }
      })[type];
    function renderVisual() {
      if (!visualList) return;
      visualList.replaceChildren();
      if (format.value !== "json") return;
      let workflow;
      try {
        workflow = visualWorkflow();
      } catch {
        visualList.append(node("p", t("visual_json_only"), "text-muted"));
        return;
      }
      for (const key of ["id", "title", "scopes"]) {
        const control = node("input", "", "form-control form-control-sm mb-2");
        control.value = key === "scopes" ? workflow.scopes.join(", ") : workflow[key];
        control.setAttribute("aria-label", t("visual_meta_" + key));
        control.addEventListener("change", () =>
          mutateVisual((_steps, value) => {
            value[key] =
              key === "scopes"
                ? control.value
                    .split(",")
                    .map(x => x.trim())
                    .filter(Boolean)
                : control.value;
          })
        );
        control.disabled = !writer || busy;
        field(visualList, t("visual_meta_" + key), control);
      }
      const mode = node("select", "", "form-select form-select-sm mb-2");
      for (const value of ["once", "continuous"]) {
        const option = node("option", t("execution_mode_" + value));
        option.value = value;
        mode.append(option);
      }
      mode.value = workflow.executionMode || "once";
      mode.dataset.executionMode = "1";
      mode.addEventListener("change", () =>
        mutateVisual((_steps, value) => {
          if (mode.value === "continuous") value.executionMode = "continuous";
          else delete value.executionMode;
        })
      );
      field(visualList, t("execution_mode"), mode);
      const findList = (root, route) => {
        let current = root;
        for (const entry of route) {
          if (entry.branch === "else" && current[entry.index].else === undefined) current[entry.index].else = [];
          current = current[entry.index][entry.branch];
        }
        return current;
      };
      const addToolbar = (route, container, depth) => {
        if (depth > 4) return;
        const toolbar = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-2");
        toolbar.dataset.visualBranch = route.at(-1)?.branch || "root";
        const select = node("select", "", "form-select form-select-sm w-auto");
        select.setAttribute("aria-label", t("visual_add"));
        for (const type of ["sleep", "command", "readText", "tapElement", "ifText", "repeat"]) {
          const option = node("option", t("visual_type_" + type));
          option.value = type;
          select.append(option);
        }
        const add = button(
          t("visual_add"),
          () =>
            mutateVisual(root => {
              const added = JSON.parse(JSON.stringify(defaultStep(select.value)));
              if (added.type === "readText") {
                const outputs = new Set();
                const walk = steps => {
                  for (const entry of steps) {
                    if (entry.output) outputs.add(entry.output);
                    for (const key of ["then", "else", "steps"]) if (Array.isArray(entry[key])) walk(entry[key]);
                  }
                };
                walk(root);
                let n = 1;
                while (outputs.has(added.output)) added.output = "result_" + ++n;
              }
              findList(root, route).push(added);
            }),
          "btn btn-sm btn-light-primary"
        );
        add.dataset.visualAdd = "1";
        add.disabled = !writer || busy;
        toolbar.append(select, add);
        container.append(toolbar);
      };
      let drag = null;
      const renderList = (steps, route, depth, container) => {
        addToolbar(route, container, depth);
        steps.forEach((step, index) => {
          const item = node("div", "", "border rounded p-2 mb-2");
          item.dataset.visualStep = step.type;
          item.draggable = writer && !busy;
          item.addEventListener("dragstart", event => {
            if (!writer || busy) {
              event.preventDefault();
              return;
            }
            drag = { route: JSON.stringify(route), index };
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", String(index));
          });
          item.addEventListener("dragend", () => {
            drag = null;
          });
          item.addEventListener("dragover", event => {
            if (writer && !busy && drag?.route === JSON.stringify(route)) {
              event.preventDefault();
              event.stopPropagation();
            }
          });
          item.addEventListener("drop", event => {
            if (!writer || busy) return;
            if (!drag || drag.route !== JSON.stringify(route)) return;
            const origin = drag.index;
            drag = null;
            if (!Number.isInteger(origin) || origin < 0 || origin >= steps.length || origin === index) return;
            event.preventDefault();
            event.stopPropagation();
            mutateVisual(root => {
              const list = findList(root, route);
              const [moved] = list.splice(origin, 1);
              list.splice(index, 0, moved);
            });
          });
          item.append(node("div", index + 1 + ". " + t("visual_type_" + step.type), "fw-semibold mb-2"));
          const controls = node("div", "", "d-flex flex-wrap gap-1 mb-2");
          const change = (key, callback) => {
            const control = button(
              t(key),
              () => mutateVisual(root => callback(findList(root, route))),
              "btn btn-sm btn-light"
            );
            const minimum = route.at(-1)?.branch === "else" ? 0 : 1;
            control.dataset.visualBoundary = String(
              (key === "visual_up" && index === 0) ||
                (key === "visual_down" && index === steps.length - 1) ||
                (key === "visual_remove" && steps.length <= minimum)
                ? 1
                : 0
            );
            control.dataset.visualAction = key;
            control.disabled = !writer || busy || control.dataset.visualBoundary === "1";
            controls.append(control);
          };
          change("visual_up", list => {
            if (index) [list[index - 1], list[index]] = [list[index], list[index - 1]];
          });
          change("visual_down", list => {
            if (index < list.length - 1) [list[index], list[index + 1]] = [list[index + 1], list[index]];
          });
          change("visual_remove", list => {
            if (list.length > (route.at(-1)?.branch === "else" ? 0 : 1)) list.splice(index, 1);
          });
          item.append(controls);
          const properties = node("textarea", "", "form-control form-control-sm font-monospace");
          properties.rows = 3;
          properties.value = JSON.stringify(
            Object.fromEntries(Object.entries(step).filter(([key]) => !["then", "else", "steps"].includes(key))),
            null,
            2
          );
          properties.setAttribute("aria-label", t("visual_properties"));
          properties.addEventListener("input", () => {
            properties.dataset.unapplied = "1";
            dirty = true;
            refreshButtons();
          });
          properties.disabled = !writer || busy;
          const apply = button(
            t("visual_apply"),
            () => {
              let parsed;
              try {
                parsed = JSON.parse(properties.value);
                if (
                  !parsed ||
                  Array.isArray(parsed) ||
                  parsed.type !== step.type ||
                  ["then", "else", "steps"].some(key => Object.hasOwn(parsed, key))
                )
                  throw new Error(t("visual_invalid_properties"));
              } catch {
                fail(new Error(t("visual_invalid_properties")));
                return;
              }
              mutateVisual(root => {
                const list = findList(root, route);
                const nested = Object.fromEntries(
                  ["then", "else", "steps"]
                    .filter(key => Object.hasOwn(list[index], key))
                    .map(key => [key, list[index][key]])
                );
                list[index] = { ...parsed, ...nested };
              }, properties);
            },
            "btn btn-sm btn-light-primary mt-1"
          );
          apply.dataset.visualApply = "1";
          apply.disabled = !writer || busy;
          const reset = button(
            t("visual_reset_properties"),
            () => {
              properties.value = JSON.stringify(
                Object.fromEntries(Object.entries(step).filter(([key]) => !["then", "else", "steps"].includes(key))),
                null,
                2
              );
              delete properties.dataset.unapplied;
              renderVisual();
              refreshButtons();
            },
            "btn btn-sm btn-light mt-1"
          );
          reset.dataset.visualReset = "1";
          reset.disabled = !writer || busy;
          item.append(properties, apply, reset);
          if (step.type === "ifText") {
            for (const branch of ["then", "else"]) {
              const group = node("div", "", "ms-2 mt-3");
              group.append(node("div", t("visual_" + branch), "fw-semibold"));
              renderList(step[branch] || [], [...route, { index, branch }], depth + 1, group);
              item.append(group);
            }
          } else if (step.type === "repeat") {
            const group = node("div", "", "ms-2 mt-3");
            renderList(step.steps || [], [...route, { index, branch: "steps" }], depth + 1, group);
            item.append(group);
          }
          container.append(item);
        });
      };
      renderList(workflow.steps, [], 0, visualList);
    }
    async function discard() {
      return !dirty || (await App.confirm(t("discard_changes")));
    }
    async function validate() {
      if (!writer) return;
      await operation(async () => {
        const value = await api("/validate", { method: "POST", body: readPayload() });
        if (live())
          note(t("valid") + " · " + (value.steps === null ? t("javascript") : value.steps + " " + t("steps")));
      });
    }
    async function save() {
      if (!writer) return;
      await operation(async () => {
        const input = readPayload();
        const id = selectedId,
          expectedRevision = revision;
        if (!(await App.ensureRecentAuth()) || !live()) return;
        const result = await api(id ? "/" + encodeURIComponent(id) : "/import", {
          method: id ? "PUT" : "POST",
          body: id ? { ...input, expectedRevision } : input
        });
        if (!live()) return;
        selectedId = result.id;
        revision = result.revision;
        enabled = false;
        dirty = false;
        await refreshList();
        if (live()) note(t("saved"));
      });
    }
    async function toggle() {
      if (!writer || !selectedId || dirty) return;
      await operation(async () => {
        const id = selectedId,
          expectedRevision = revision,
          next = !enabled;
        if (
          !(await App.ensureRecentAuth()) ||
          !live() ||
          !(await App.confirm(t(next ? "confirm_enable" : "confirm_disable"))) ||
          !live()
        )
          return;
        const result = await api("/" + encodeURIComponent(id) + "/enabled", {
          method: "POST",
          body: { expectedRevision, enabled: next }
        });
        if (!live()) return;
        enabled = result.enabled;
        await refreshList();
        if (live()) note(t("saved"));
      });
    }
    async function openScript(id) {
      await operation(async () => {
        if (!(await discard()) || !live()) return;
        const data = await api("/" + encodeURIComponent(id));
        if (live()) loadEditor(data, { open: true });
      });
    }
    async function showRevision() {
      if (!selectedId || dirty) return;
      await operation(async () => {
        const value = await App.prompt(t("enter_revision"), String(revision));
        if (!live() || value === null || !/^\d{1,6}$/.test(String(value))) return;
        const data = await api("/" + encodeURIComponent(selectedId) + "?revision=" + encodeURIComponent(value));
        if (!live()) return;
        editor.value = JSON.stringify(data.workflow, null, 2);
        format.value = "json";
        renderVisual();
        dirty = data.selectedRevision !== data.revision;
        revision = data.revision;
        enabled = data.enabled;
        results.textContent = t("no_results");
        note(t("revision_loaded"));
      });
    }
    async function exportSource() {
      if (!selectedId || dirty) return;
      await operation(async () => {
        const params = new URLSearchParams({
          format: format.value === "js" ? "js" : "json",
          revision: String(revision)
        });
        const artifact = await api("/" + encodeURIComponent(selectedId) + "/export?" + params);
        if (!live()) return;
        const url = URL.createObjectURL(new Blob([artifact.source], { type: "text/plain;charset=utf-8" }));
        try {
          const link = node("a");
          link.href = url;
          link.download = artifact.filename;
          link.click();
        } finally {
          URL.revokeObjectURL(url);
        }
      });
    }
    async function exportPackage() {
      if (!selectedId || dirty) return;
      await operation(async () => {
        const artifact = await api(
          "/" + encodeURIComponent(selectedId) + "/package?revision=" + encodeURIComponent(String(revision))
        );
        if (!live()) return;
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(artifact, null, 2)], {
            type: "application/json;charset=utf-8"
          })
        );
        try {
          const link = node("a");
          link.href = url;
          link.download = selectedId + "-r" + revision + ".aapkg";
          link.click();
        } finally {
          URL.revokeObjectURL(url);
        }
      });
    }
    async function refreshDevices() {
      const index = ++deviceGeneration,
        selected = device.value;
      const response = await request("/api/admin/android-devices");
      if (!live() || index !== deviceGeneration) return;
      device.replaceChildren();
      const placeholder = node("option", t("select_device"));
      placeholder.value = "";
      device.append(placeholder);
      for (const row of response.items || []) {
        if (row.revoked) continue;
        const option = node("option", row.name + " · " + t(row.online ? "online" : "offline"));
        option.value = row.id;
        option.disabled = !row.online;
        device.append(option);
      }
      if ([...device.options].some(option => option.value === selected && !option.disabled)) device.value = selected;
      refreshButtons();
    }
    async function run() {
      if (!writer || !selectedId || dirty || !enabled) return;
      await operation(async () => {
        const id = selectedId,
          payload = { deviceId: device.value, revision };
        if (!payload.deviceId) {
          note(t("select_device"), true);
          return;
        }
        if (!(await App.ensureRecentAuth()) || !live() || !(await App.confirm(t("confirm_run"))) || !live()) return;
        results.textContent = t("running");
        try {
          const data = await api("/" + encodeURIComponent(id) + "/run", { method: "POST", body: payload });
          if (!live()) return;
          results.textContent = JSON.stringify(data, null, 2);
          note(t("run_completed"));
        } catch (error) {
          if (live()) results.textContent = t("unknown_outcome");
          throw error;
        } finally {
          if (live()) await loadHistory().catch(fail);
        }
      });
    }
    function tableHead(table, keys) {
      const head = node("thead"),
        row = node("tr");
      for (const key of keys) {
        const th = node("th", t(key));
        th.scope = "col";
        row.append(th);
      }
      head.append(row);
      table.append(head);
    }
    function pager(target, kind) {
      const isList = kind === "list";
      const existing = isList ? listPager : historyPager;
      if (existing) return existing.reload();
      const ids = new Set();
      const control = App.ui.remoteTable({
        target,
        mode: "cursor",
        limit: 10,
        isActive: live,
        reset: () => {
          ids.clear();
          target.replaceChildren();
        },
        fetchPage: async ({ cursor, limit, signal }) => {
          const params = new URLSearchParams({ limit: String(limit) });
          if (cursor) params.set("cursor", cursor);
          const result = await api((isList ? "/" : "/runs") + "?" + params, { signal });
          return { items: result.items || [], nextCursor: result.cursor };
        },
        append: items => {
          for (const item of items) {
            if (ids.has(item.id)) continue;
            ids.add(item.id);
            const row = node("tr");
            if (isList) {
              row.append(
                node("td", item.title),
                node("td", t(item.enabled ? "enabled" : "disabled") + " · " + t("revision") + " " + item.revision)
              );
              const cell = node("td");
              const open = button(t("open"), () => openScript(item.id).catch(fail), "btn btn-sm btn-light-primary");
              cell.append(open);
              row.append(cell);
            } else {
              for (const text of [
                item.scriptId,
                item.revision,
                t("state_" + item.state),
                item.stepCount,
                item.lastType || "",
                item.reason || ""
              ])
                row.append(node("td", String(text)));
            }
            target.append(row);
          }
        },
        onError: fail
      });
      if (isList) listPager = control;
      else historyPager = control;
      return control.ready;
    }
    const refreshList = () => pager(scriptTable, "list");
    const loadHistory = () => pager(historyTable, "history");
    function render() {
      importPicker?.destroy();
      panel.replaceChildren();
      ctx.heading(t("title"));
      panel.dataset.automationManager = "1";
      panel.append(node("p", t("description"), "text-muted mb-4"));
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 mb-3");
      toolbar.append(
        action("refresh", refreshList),
        action(
          "new_script",
          () =>
            operation(async () => {
              if ((await discard()) && live()) loadEditor();
            }),
          "btn btn-sm btn-primary"
        )
      );
      const file = node("input", "", "form-control form-control-sm");
      file.type = "file";
      file.accept = ".json,.yaml,.yml,.js,.aapkg";
      file.setAttribute("aria-label", t("import_file"));
      const uploadBox = node("div", "", "w-100");
      uploadBox.append(file);
      const importSelectedFile = () => {
        const selected = file.files?.[0];
        if (!selected || !writer) return;
        operation(async () => {
          try {
            const ext = selected.name.toLowerCase().split(".").pop();
            if (selected.size > (ext === "aapkg" ? 262144 : 131072)) throw new Error(t("file_too_large"));
            if (!(await discard()) || !live()) return;
            const source = await selected.text();
            if (!live()) return;
            if (ext === "aapkg") {
              if (!(await App.ensureRecentAuth()) || !live()) return;
              const pack = JSON.parse(source);
              const targetId = await App.prompt(t("package_target"), pack.manifest?.id || "");
              if (targetId === null || !live()) return;
              const result = await api("/packages/import", {
                method: "POST",
                body: { package: pack, targetId }
              });
              if (!live()) return;
              const details = await api("/" + encodeURIComponent(result.id));
              if (!live()) return;
              loadEditor(details);
              await refreshList();
              if (live()) note(t("package_imported"));
              return;
            }
            format.value = ["yaml", "yml"].includes(ext) ? "yaml" : ext === "js" ? "js" : "json";
            editor.value = source;
            selectedId = null;
            revision = null;
            enabled = false;
            dirty = true;
            results.textContent = t("no_results");
            renderVisual();
            note(t("ready_to_validate"));
          } finally {
            importPicker?.clear();
          }
        }).catch(fail);
      };
      toolbar.append(uploadBox);
      importPicker = App.media.upload(uploadBox, { input: file, maxFiles: 1, maxBytes: 262144 });
      file.disabled = !writer;
      const importUpload = node("button", t("import_file"), "btn btn-success");
      importUpload.type = "button";
      importUpload.dataset.automationAction = "import_file";
      importUpload.onclick = importSelectedFile;
      importPicker.bindAction(importUpload);
      panel.append(toolbar);
      const layout = node("div", "", "row g-4");
      const listCol = node("div", "", "col-12 col-xl-4"),
        editorCol = node("div", "", "col-12 col-xl-8");
      const listCard = node("div", "", "card card-flush"),
        listBody = node("div", "", "card-body");
      const listTable = node("table", "", "table table-row-dashed align-middle");
      tableHead(listTable, ["scripts", "status", "actions"]);
      scriptTable = node("tbody");
      scriptTable.dataset.automationList = "1";
      listTable.append(scriptTable);
      const wrap = node("div", "", "table-responsive");
      wrap.append(listTable);
      listBody.append(wrap);
      listCard.append(listBody);
      listCol.append(listCard);
      editCard = node("div", "", "card card-flush");
      const editBody = node("div", "", "card-body");
      const heading = node("div", "", "d-flex flex-wrap justify-content-between gap-2 mb-3");
      revisionLabel = node("span", "", "badge badge-light");
      heading.append(node("h3", t("editor"), "fs-5"), revisionLabel);
      editBody.append(heading);
      format = node("select", "", "form-select form-select-sm");
      format.dataset.automationFormat = "1";
      for (const [value, label] of [
        ["json", "JSON"],
        ["yaml", "YAML"],
        ["js", t("javascript")]
      ]) {
        const option = node("option", label);
        option.value = value;
        format.append(option);
      }
      field(editBody, t("format"), format);
      editor = node("textarea", "", "form-control font-monospace");
      editor.rows = 18;
      editor.spellcheck = false;
      editor.dataset.automationSource = "1";
      for (const control of [editor, format])
        control.addEventListener("input", () => {
          dirty = true;
          renderVisual();
          refreshButtons();
        });
      format.addEventListener("change", () => {
        dirty = true;
        renderVisual();
        refreshButtons();
      });
      field(editBody, t("source"), editor);
      const visualCard = node("div", "", "border rounded p-3 mb-3");
      visualCard.append(node("h4", t("visual_title"), "fs-6"));
      visualList = node("div");
      visualList.dataset.automationVisual = "1";
      visualCard.append(visualList);
      editBody.append(visualCard);
      editBody.append(node("p", t("javascript_help"), "text-muted fs-8 mt-2"));
      status = node("div", "", "text-muted mb-3");
      status.dataset.automationStatus = "1";
      editBody.append(status);
      const actions = node("div", "", "d-flex flex-wrap gap-2 mb-4");
      actions.append(
        action("validate", validate),
        action("save", save, "btn btn-sm btn-primary"),
        action("enable_disable", toggle),
        action("versions", showRevision),
        action("export", exportSource),
        action("package_export", exportPackage)
      );
      editBody.append(actions);
      device = node("select", "", "form-select form-select-sm");
      device.dataset.automationDevice = "1";
      device.addEventListener("change", refreshButtons);
      field(editBody, t("device"), device);
      const deviceRow = node("div", "", "d-flex flex-wrap gap-2 mb-3");
      deviceRow.append(action("refresh_devices", refreshDevices), action("run", run, "btn btn-sm btn-success"));
      editBody.append(deviceRow);
      results = node("pre", "", "bg-light p-3 rounded overflow-auto text-wrap");
      results.dataset.automationResults = "1";
      editBody.append(node("h4", t("results"), "fs-6"), results);
      const historyToolbar = node("div", "", "d-flex flex-wrap justify-content-between gap-2 mt-4");
      historyToolbar.append(
        node("h4", t("history"), "fs-6"),
        button(t("refresh"), () => loadHistory().catch(fail), "btn btn-sm btn-light-primary")
      );
      const historyWrap = node("div", "", "table-responsive"),
        table = node("table", "", "table table-row-dashed align-middle");
      tableHead(table, ["scripts", "revision", "status", "steps", "last_type", "reason"]);
      historyTable = node("tbody");
      historyTable.dataset.automationHistory = "1";
      table.append(historyTable);
      historyWrap.append(table);
      editBody.append(historyToolbar, historyWrap);
      editCard.append(editBody);
      editorCol.append(editCard);
      layout.append(listCol, editorCol);
      panel.append(layout);
      loadEditor(null, { open: false });
    }
    const catalogChanged = () => {
      if (live()) refreshList().catch(fail);
    };
    const historyChanged = () => {
      if (live()) loadHistory().catch(fail);
    };
    const devicesChanged = () => {
      if (live() && !busy) refreshDevices().catch(fail);
    };
    const reconnect = () => {
      catalogChanged();
      historyChanged();
      devicesChanged();
    };
    const listeners = [
      ["android:automation-catalog", catalogChanged],
      ["android:automation-history", historyChanged],
      ["android:automation-batches", historyChanged],
      ["android:changed", devicesChanged],
      ["connect", reconnect]
    ];
    return {
      views: {
        automation: async () => {
          render();
          await ctx.loadScript("/api/admin/assets/js/admin/automation-triggers.js");
          if (!live()) return;
          triggerPanel = window.AndroidAutomationTriggerPanel(ctx, () => ({
            scriptId: selectedId,
            deviceId: device.value,
            dirty,
            revision,
            enabled
          }));
          await triggerPanel.refresh();
          await ctx.loadScript("/api/admin/assets/js/admin/automation-packages.js");
          if (!live()) return;
          packagePanel = window.AndroidAutomationPackagePanel(
            ctx,
            () => ({ scriptId: selectedId, revision, dirty }),
            async id => {
              if (!(await discard()) || !live()) return;
              const details = await api("/" + encodeURIComponent(id));
              if (live()) {
                loadEditor(details);
                await refreshList();
              }
            }
          );
          await packagePanel.refresh();
          await ctx.loadScript("/api/admin/assets/js/admin/automation-batches.js");
          if (!live()) return;
          batchPanel = window.AndroidAutomationBatchPanel(ctx, () => ({
            scriptId: selectedId,
            revision,
            dirty,
            enabled
          }));
          await batchPanel.refresh();

          for (const [event, callback] of listeners) App.socket?.on(event, callback);
          await Promise.all([refreshList(), refreshDevices(), loadHistory()]);
        }
      },
      cleanup() {
        App.editors.close(editCard);
        disposed = true;
        importPicker?.destroy();
        triggerPanel?.cleanup();
        packagePanel?.cleanup();
        batchPanel?.cleanup();
        deviceGeneration++;
        listPager?.destroy();
        historyPager?.destroy();
        for (const [event, callback] of listeners) App.socket?.off(event, callback);
        if (results) results.textContent = "";
        if (editor) editor.value = "";
        delete panel.dataset.automationManager;
      }
    };
  });
})();
