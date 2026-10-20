"use strict";

(() => {
  window.AdminModuleRegistry.define("automation", ctx => {
    const { App, panel, node, button, field, note, request, hasGrant } = ctx;
    const t = key => App.t("android_automation." + key);
    const base = "/api/admin/android-automation";
    const writer = hasGrant("android.write");
    const starter = {
      formatVersion: 1,
      id: "demo_automation",
      title: "Demo Automation",
      scopes: ["ui.read"],
      steps: [{ type: "readText", selector: { text: "Ready" }, output: "status" }]
    };
    let disposed = false;
    let generation = 0;
    let listGeneration = 0;
    let selectedId = null;
    let revision = null;
    let enabled = false;
    let dirty = false;
    let listPager = null;
    let editor = null;
    let format = null;
    let device = null;
    let status = null;
    let scriptTable = null;
    let actions = null;
    let revisionLabel = null;
    let results = null;
    let history = null;
    let runControl = null;
    let scriptItems = new Map();
    let devices = [];
    let busy = false;

    const live = () => !disposed && ctx.isActive("automation");
    const api = (url, options = {}) => request(base + url, options);
    const fail = e => note(e?.message || t("failed"), true);
    const action = (label, callback, className = "btn btn-sm btn-light-primary") =>
      button(label, () => Promise.resolve().then(callback).catch(fail), className);
    const contentArea = (value, rows = 18) => {
      const control = node("textarea", "", "form-control font-monospace");
      control.rows = rows;
      control.spellcheck = false;
      control.value = value;
      control.addEventListener("input", () => {
        dirty = true;
        refreshButtons();
      });
      return control;
    };
    const select = options => {
      const element = node("select", "", "form-select form-select-sm");
      for (const [value, label] of options) {
        const item = node("option", label);
        item.value = value;
        element.append(item);
      }
      return element;
    };
    function refreshButtons() {
      if (!actions) return;
      for (const control of actions.querySelectorAll("[data-script-write]")) control.disabled = !writer || busy;
      if (runControl) runControl.disabled = !writer || busy || !enabled || dirty || !selectedId;
      const toggle = actions.querySelector("[data-script-toggle]");
      if (toggle) toggle.disabled = !writer || busy || !selectedId || dirty;
      if (status) status.textContent = dirty ? t("unsaved") : enabled ? t("enabled") : t("disabled");
      if (revisionLabel) revisionLabel.textContent = revision ? t("revision") + " " + revision : t("new_script");
    }
    function setBusy(value) {
      busy = value;
      refreshButtons();
    }
    function readPayload() {
      const source = editor.value;
      if (format.value === "json") {
        let workflow;
        try {
          workflow = JSON.parse(source);
        } catch {
          throw new Error(t("invalid_json"));
        }
        return { workflow };
      }
      return { format: format.value, source };
    }
    function loadEditor(item = null) {
      selectedId = item?.id || null;
      revision = item?.revision || null;
      enabled = item?.enabled || false;
      editor.value = item ? JSON.stringify(item.workflow, null, 2) : JSON.stringify(starter, null, 2);
      format.value = "json";
      dirty = false;
      refreshButtons();
    }
    async function validate() {
      const value = await api("/validate", { method: "POST", body: readPayload() });
      if (!live()) return;
      note(t("valid") + " · " + value.steps + " " + t("steps"));
    }
    async function save() {
      if (!writer || busy) return;
      if (!(await App.ensureRecentAuth())) return;
      const input = readPayload();
      setBusy(true);
      try {
        const path = selectedId ? "/" + encodeURIComponent(selectedId) : "/import";
        const payload = selectedId ? { ...input, expectedRevision: revision } : input;
        const result = await api(path, { method: selectedId ? "PUT" : "POST", body: payload });
        if (!live()) return;
        selectedId = result.id;
        revision = result.revision;
        enabled = false;
        dirty = false;
        refreshButtons();
        await refreshList();
        note(t("saved"));
      } finally {
        setBusy(false);
      }
    }
    async function toggle() {
      if (!selectedId || dirty || busy || !writer || !(await App.ensureRecentAuth())) return;
      if (!(await App.confirm(t(enabled ? "confirm_disable" : "confirm_enable")))) return;
      setBusy(true);
      try {
        const result = await api("/" + encodeURIComponent(selectedId) + "/enabled", {
          method: "POST",
          body: { expectedRevision: revision, enabled: !enabled }
        });
        if (!live()) return;
        enabled = result.enabled;
        refreshButtons();
        await refreshList();
        note(t("saved"));
      } finally {
        setBusy(false);
      }
    }
    async function openScript(id) {
      if (dirty && !(await App.confirm(t("discard_changes")))) return;
      const index = ++generation;
      const data = await api("/" + encodeURIComponent(id));
      if (!live() || index !== generation) return;
      loadEditor(data);
    }
    async function showRevision() {
      if (!selectedId || dirty) return;
      const value = await App.prompt(t("enter_revision"), String(revision));
      if (value === null || !/^\d{1,6}$/.test(String(value))) return;
      const data = await api("/" + encodeURIComponent(selectedId) + "?revision=" + encodeURIComponent(value));
      if (!live()) return;
      editor.value = JSON.stringify(data.workflow, null, 2);
      format.value = "json";
      dirty = data.selectedRevision !== data.revision;
      revision = data.revision;
      enabled = data.enabled;
      refreshButtons();
      note(t("revision_loaded"));
    }
    async function exportSource() {
      if (!selectedId) return;
      const fileFormat = format.value === "js" ? "js" : "json";
      const params = new URLSearchParams({ format: fileFormat, revision: String(revision) });
      const artifact = await api("/" + encodeURIComponent(selectedId) + "/export?" + params);
      if (!live()) return;
      const blob = new Blob([artifact.source], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      try {
        const link = node("a");
        link.href = url;
        link.download = artifact.filename;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    async function refreshDevices() {
      const result = await request("/api/admin/android-devices");
      if (!live()) return;
      devices = (result.items || []).filter(d => !d.revoked);
      device.replaceChildren();
      for (const row of devices) {
        const option = node("option", row.name + (row.online ? " · " + t("online") : " · " + t("offline")));
        option.value = row.id;
        device.append(option);
      }
    }
    async function run() {
      if (
        !selectedId ||
        !enabled ||
        dirty ||
        busy ||
        !writer ||
        !(await App.ensureRecentAuth()) ||
        !(await App.confirm(t("confirm_run")))
      )
        return;
      if (!device.value) {
        note(t("select_device"), true);
        return;
      }
      setBusy(true);
      results.textContent = t("running");
      try {
        const data = await api("/" + encodeURIComponent(selectedId) + "/run", {
          method: "POST",
          body: { deviceId: device.value, revision }
        });
        if (!live()) return;
        // Outputs visible only to the authenticated operator, never added to history or local storage.
        results.textContent = JSON.stringify(data, null, 2);
        await loadHistory();
      } catch (error) {
        results.textContent = t("unknown_outcome");
        throw error; // No blind retry if command state is uncertain.
      } finally {
        setBusy(false);
      }
    }
    async function loadHistory() {
      const response = await api("/runs");
      if (!live()) return;
      history.replaceChildren();
      const table = node("table", "", "table table-row-dashed align-middle");
      const body = node("tbody");
      for (const receipt of response.items || []) {
        const tr = node("tr");
        for (const text of [
          receipt.scriptId,
          t("revision") + " " + receipt.revision,
          receipt.state,
          receipt.lastType || "",
          receipt.reason || ""
        ]) {
          const td = node("td", text);
          tr.append(td);
        }
        body.append(tr);
      }
      table.append(body);
      history.append(table);
    }
    async function refreshList() {
      const index = ++listGeneration;
      listPager?.destroy();
      scriptTable.replaceChildren();
      scriptItems = new Map();
      let cursor = null;
      let hasMore = true;
      listPager = App.infiniteTable({
        target: scriptTable,
        threshold: 0.8,
        hasMore: () => live() && hasMore && index === listGeneration,
        loadMore: async () => {
          const data = await api(cursor ? "/?cursor=" + encodeURIComponent(cursor) : "/");
          if (!live() || index !== listGeneration) return;
          for (const item of data.items || []) {
            scriptItems.set(item.id, item);
            const row = node("tr");
            const title = node("td", item.title);
            const meta = node(
              "td",
              (item.enabled ? t("enabled") : t("disabled")) + " · " + t("revision") + " " + item.revision
            );
            const open = action(t("open"), () => openScript(item.id));
            const cell = node("td");
            cell.append(open);
            row.append(title, meta, cell);
            scriptTable.append(row);
          }
          cursor = data.cursor;
          hasMore = data.hasMore;
        }
      });
      await listPager.check(true);
    }
    function render() {
      panel.replaceChildren();
      ctx.heading(t("title"));
      const intro = node("p", t("description"), "text-muted mb-4");
      panel.append(intro);
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 mb-3");
      toolbar.append(
        action(t("refresh"), refreshList),
        action(
          t("new_script"),
          async () => {
            if (dirty && !(await App.confirm(t("discard_changes")))) return;
            loadEditor();
          },
          "btn btn-sm btn-primary"
        )
      );
      const file = node("input", "", "form-control form-control-sm");
      file.type = "file";
      file.accept = ".json,.yaml,.yml,.js";
      file.setAttribute("aria-label", t("import_file"));
      file.addEventListener("change", async () => {
        const selected = file.files?.[0];
        if (!selected || selected.size > 131072) {
          note(t("file_too_large"), true);
          return;
        }
        try {
          if (dirty && !(await App.confirm(t("discard_changes")))) return;
          const ext = selected.name.toLowerCase().split(".").pop();
          format.value = ext === "yml" || ext === "yaml" ? "yaml" : ext === "js" ? "js" : "json";
          editor.value = await selected.text();
          selectedId = null;
          revision = null;
          enabled = false;
          dirty = true;
          refreshButtons();
          note(t("ready_to_validate"));
        } catch (e) {
          fail(e);
        } finally {
          file.value = "";
        }
      });
      toolbar.append(file);
      panel.append(toolbar);

      const layout = node("div", "", "row g-4");
      const listCol = node("div", "", "col-12 col-xl-4");
      const editorCol = node("div", "", "col-12 col-xl-8");
      const listCard = node("div", "", "card card-flush h-100");
      const listBody = node("div", "", "card-body");
      const listTable = node("table", "", "table table-row-dashed align-middle");
      scriptTable = node("tbody");
      listTable.append(scriptTable);
      const wrap = node("div", "", "table-responsive");
      wrap.append(listTable);
      listBody.append(node("h3", t("scripts"), "fs-5 mb-3"), wrap);
      listCard.append(listBody);
      listCol.append(listCard);

      const editCard = node("div", "", "card card-flush");
      const editBody = node("div", "", "card-body");
      const heading = node("div", "", "d-flex justify-content-between align-items-center mb-3");
      heading.append(node("h3", t("editor"), "fs-5"));
      revisionLabel = node("span", "", "badge badge-light");
      heading.append(revisionLabel);
      editBody.append(heading);
      format = select([
        ["json", "JSON"],
        ["yaml", "YAML"],
        ["js", t("static_js")]
      ]);
      format.addEventListener("change", () => {
        dirty = true;
        refreshButtons();
      });
      field(editBody, t("format"), format);
      editor = contentArea(JSON.stringify(starter, null, 2));
      field(editBody, t("source"), editor);
      const notice = node("p", t("javascript_disabled"), "text-muted fs-8 mt-2");
      editBody.append(notice);
      status = node("div", "", "text-muted mb-3");
      editBody.append(status);
      actions = node("div", "", "d-flex flex-wrap gap-2 mb-4");
      const validateBtn = action(t("validate"), validate);
      const saveBtn = action(t("save"), save, "btn btn-sm btn-primary");
      const toggleBtn = action(t("enable_disable"), toggle);
      const revisionBtn = action(t("versions"), showRevision);
      const exportBtn = action(t("export"), exportSource);
      const runBtn = action(t("run"), run, "btn btn-sm btn-success");
      runControl = runBtn;
      for (const control of [saveBtn, toggleBtn, runBtn]) control.dataset.scriptWrite = "1";
      toggleBtn.dataset.scriptToggle = "1";
      runBtn.dataset.scriptRun = "1";
      actions.append(validateBtn, saveBtn, toggleBtn, revisionBtn, exportBtn);
      editBody.append(actions);
      const deviceRow = node("div", "", "d-flex gap-2 align-items-end mb-3");
      device = select([]);
      const deviceHolder = node("div", "", "flex-grow-1");
      field(deviceHolder, t("device"), device);
      deviceRow.append(deviceHolder, action(t("refresh_devices"), refreshDevices), runBtn);
      editBody.append(deviceRow);
      results = node("pre", "", "bg-light p-3 rounded overflow-auto text-wrap");
      results.textContent = t("no_results");
      editBody.append(node("h4", t("results"), "fs-6"), results);
      const historyToolbar = node("div", "", "d-flex justify-content-between align-items-center mt-4");
      historyToolbar.append(node("h4", t("history"), "fs-6"), action(t("refresh"), loadHistory));
      history = node("div", "", "table-responsive");
      editBody.append(historyToolbar, history);
      editCard.append(editBody);
      editorCol.append(editCard);
      layout.append(listCol, editorCol);
      panel.append(layout);
      loadEditor();
    }
    async function show() {
      if (disposed) return;
      render();
      await Promise.all([refreshList(), refreshDevices(), loadHistory()]);
    }
    return {
      views: { automation: show },
      cleanup() {
        disposed = true;
        generation++;
        listGeneration++;
        listPager?.destroy();
      }
    };
  });
})();
