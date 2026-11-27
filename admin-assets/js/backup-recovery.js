"use strict";
(() => {
  window.renderBackupRecovery = async function (host, { request, active, canUpload, reload }) {
    const App = window.App;
    const t = key => {
      const name = ["backup_recovery", key].join(".");
      const label = App.t(name);
      return label === name ? App.t("backup_recovery.error_code", { code: key }) : label;
    };
    let disposed = false,
      busy = false,
      reading = false,
      dirty = false;
    const alive = () => !disposed && active();
    const node = (tag, text, className = "") => {
      const el = document.createElement(tag);
      el.className = className;
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const card = node("section", undefined, "card border border-gray-200 mb-6");
    const body = node("div", undefined, "card-body");
    body.append(node("h3", t("title"), "card-title"), node("p", t("description"), "text-muted"));
    const history = node("div", undefined, "table-responsive");
    const table = node("table", undefined, "table table-row-bordered align-middle");
    const head = node("thead"),
      row = node("tr");
    ["time", "backup", "scope", "status", "step"].forEach(key => row.append(node("th", t(key))));
    head.append(row);
    const rows = node("tbody");
    rows.dataset.backupRecoveryItems = "1";
    table.append(head, rows);
    history.append(table);
    const retry = node("button", t("refresh"), "btn btn-sm btn-light-primary mb-3");
    retry.type = "button";
    let pager = null,
      uploadCleanup,
      refreshImports = async () => {};
    async function refresh() {
      if (!alive()) return;
      if (reading) {
        dirty = true;
        return;
      }
      reading = true;
      try {
        pager?.destroy();
        rows.replaceChildren();
        pager = App.ui.remoteTable({
          target: rows,
          mode: "cursor",
          limit: 10,
          isActive: alive,
          fetchPage: ({ cursor, limit, signal }) => {
            const query = new URLSearchParams({ limit: String(limit) });
            if (cursor) query.set("cursor", cursor);
            return request("/api/admin/backups/recovery?" + query, { signal });
          },
          append: items => {
            for (const item of items) {
              const tr = node("tr");
              [
                item.createdAt + " · " + item.id,
                item.backupId,
                item.scope === "custom" && Array.isArray(item.components)
                  ? item.components
                      .map(value =>
                        t(
                          {
                            code: "component_code",
                            database: "component_database",
                            "runtime-files": "component_runtime"
                          }[value] || value
                        )
                      )
                      .join(", ")
                  : t(item.scope === "runtime-files" ? "runtime_files" : item.scope),
                t(item.status),
                t(item.step || "queued") +
                  (item.error ? " · " + t(item.error) : "") +
                  " · " +
                  (item.progress || 0) +
                  "%" +
                  (item.rollbackId ? " · " + t("checkpoint") + ": " + item.rollbackId : "")
              ].forEach(text => {
                tr.append(node("td", text, "text-break"));
              });
              // BK6: click a row to open the log-detail modal with timeline.
              tr.style.cursor = "pointer";
              tr.title = t("view_logs");
              tr.addEventListener("click", () => openJobLogs(item));
              rows.append(tr);
            }
          },
          onEmpty: () => {
            const tr = node("tr"),
              cell = node("td", t("empty"), "text-muted");
            cell.colSpan = 5;
            tr.append(cell);
            rows.append(tr);
          }
        });
        await pager.ready;
      } catch (error) {
        if (alive()) App.toast(error.message, true);
      } finally {
        reading = false;
        if (dirty) {
          dirty = false;
          void refresh();
        }
      }
    }
    retry.addEventListener("click", refresh);
    body.append(retry, history);

    // BK6: log-detail modal & timeline for a recovery job. Fetches the job
    // diagnostics and renders a chronological timeline with the failure code.
    async function openJobLogs(item) {
      const App = window.App;
      const modal = App.ui.modal({ title: t("log_detail") + " · " + item.id });
      const body = modal.body;
      const timeline = node("div", undefined, "timeline timeline-left mb-0");
      const entries = [{ at: item.createdAt, label: t("queued"), detail: t(item.scope) }];
      if (item.step)
        entries.push({ at: item.updatedAt || item.createdAt, label: t(item.step), detail: (item.progress || 0) + "%" });
      if (item.error) entries.push({ at: item.updatedAt || item.createdAt, label: t("error"), detail: t(item.error) });
      if (item.status === "success")
        entries.push({ at: item.updatedAt || item.createdAt, label: t("success"), detail: "100%" });
      if (item.rollbackId)
        entries.push({ at: item.updatedAt || item.createdAt, label: t("checkpoint"), detail: item.rollbackId });
      for (const entry of entries) {
        const item_el = node("div", undefined, "timeline-item mb-3");
        const dot = node("div", undefined, "timeline-marker bg-primary");
        const content = node("div", undefined, "timeline-content");
        content.append(
          node("div", entry.label, "fw-bold"),
          node("div", (entry.at || "") + " · " + (entry.detail || ""), "text-muted small")
        );
        item_el.append(dot, content);
        timeline.append(item_el);
      }
      body.append(timeline);
      // Fetch sanitized diagnostics if available (BK5).
      try {
        const data = await request("/api/admin/backups/recovery/" + item.id + "/diagnostics");
        if (data?.code || data?.step) {
          const diag = node("div", undefined, "alert alert-warning mt-3");
          diag.append(
            node("strong", t("diagnostics") + ": "),
            node("span", (data.code || "") + " · " + (data.step || ""))
          );
          body.append(diag);
        }
      } catch (error) {
        // Diagnostics are best-effort; the timeline above is always shown.
      }
      modal.show();
    }
    if (canUpload) {
      // Literal keys are included in the page-scoped translation bundle even
      // though the durable worker returns the selected key dynamically.
      const importErrors = {
        "admin.backup_capacity": () => App.t("admin.backup_capacity"),
        "admin.backup_source_archive_unsupported": () => App.t("admin.backup_source_archive_unsupported"),
        "admin.backup_invalid_upload": () => App.t("admin.backup_invalid_upload"),
        "admin.backup_publish_unconfirmed": id => App.t("admin.backup_publish_unconfirmed", { id })
      };
      const form = node("form", undefined, "mt-6 border-top pt-5");
      const label = node("label", t("upload"), "form-label");
      const zone = node("div", undefined, "border border-dashed border-primary rounded p-4");
      zone.dataset.backupUpload = "1";
      const file = node("input", undefined, "form-control");
      file.type = "file";
      file.accept = ".tar.gz,.tgz";
      file.id = "backup-upload-" + Math.random().toString(36).slice(2);
      label.htmlFor = file.id;
      zone.append(file);
      const state = node("div", t("upload_help"), "text-muted mt-2 text-break");
      state.dataset.backupUploadState = "1";
      state.setAttribute("aria-live", "polite");
      const importStates = node("div", "", "text-muted text-break mt-4");
      importStates.dataset.backupUploadImports = "1";
      importStates.setAttribute("aria-live", "polite");
      let readingImports = false,
        importsDirty = false;
      refreshImports = async () => {
        if (!alive()) return;
        if (readingImports) {
          importsDirty = true;
          return;
        }
        readingImports = true;
        try {
          const items = await request("/api/admin/backups/uploads");
          if (!alive()) return;
          importStates.replaceChildren();
          for (const item of items.filter(item => item.import)) {
            if (item.import.state === "imported") {
              sessionStorage.removeItem("app.backup-upload." + item.sha256);
              const selected = picker.files()[0];
              if (selected && hashes.get(selected) === item.sha256) picker.clear();
            }
            const line = node(
              "div",
              t("import_" + item.import.state) + " · " + (item.import.result?.id || item.id),
              "py-2"
            );
            if (item.import.errorKey) {
              const translate = importErrors[item.import.errorKey];
              const message = translate ? translate(item.import.result?.id || "") : App.t(item.import.errorKey);
              line.append(node("span", " · " + message));
            }
            if (item.import.state === "failed") {
              const retryImport = node("button", t("refresh"), "btn btn-sm btn-light-primary ms-3");
              retryImport.type = "button";
              retryImport.onclick = async () => {
                if (!(await App.ensureRecentAuth())) return;
                retryImport.disabled = true;
                try {
                  await request("/api/admin/backups/uploads/" + item.id + "/finish", { method: "POST", body: {} });
                  await refreshImports();
                } catch (error) {
                  if (alive()) App.toast(error.message, true);
                } finally {
                  retryImport.disabled = false;
                }
              };
              line.append(retryImport);
            }
            importStates.append(line);
          }
        } catch (error) {
          if (alive()) App.toast(error.message, true);
        } finally {
          readingImports = false;
          if (importsDirty) {
            importsDirty = false;
            void refreshImports();
          }
        }
      };
      const submit = node("button", t("upload_start"), "btn btn-primary mt-3");
      submit.type = "submit";
      const pause = node("button", t("pause"), "btn btn-light-warning mt-3 ms-2");
      pause.type = "button";
      pause.dataset.backupUploadPause = "1";
      pause.disabled = true;
      form.append(label, zone, state, submit, pause, importStates);
      body.insertBefore(form, retry);
      const picker = App.media.upload(zone, { input: file, maxFiles: 1, maxBytes: 0 });
      picker.bindAction(submit, { label: t("upload_start") });
      void request("/api/admin/backups/upload-policy")
        .then(policy => {
          if (alive()) {
            picker.setMaxBytes(policy.effectiveMaxBytes ?? policy.maxUploadBytes ?? 0);
            if (policy.effectiveMaxBytes === 0) {
              submit.disabled = true;
              state.textContent = App.t("admin.backup_capacity");
            }
          }
        })
        .catch(error => {
          if (alive()) App.toast(error.message, true);
        });
      zone.querySelector(".dz-message")?.remove();
      const hashes = new WeakMap();
      let operation;
      pause.addEventListener("click", () => operation?.abort());
      uploadCleanup = () => {
        operation?.abort();
        picker.destroy();
      };
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const selected = picker.files()[0];
        if (busy || !alive() || !selected) return;
        if (selected.size <= 0) {
          App.toast(t("size_limit"), true);
          return;
        }
        if (!(await App.ensureRecentAuth()) || !alive()) return;
        busy = true;
        submit.disabled = file.disabled = true;
        pause.disabled = false;
        operation = new AbortController();
        const signal = operation.signal;
        const endpoint = "/api/admin/backups/uploads";
        const check = () => {
          if (!alive() || signal.aborted) throw new DOMException("Paused", "AbortError");
        };
        const send = (url, options = {}) => {
          check();
          return request(url, { ...options, signal });
        };
        const wait = ms =>
          new Promise((resolve, reject) => {
            const stop = () => {
              clearTimeout(timer);
              reject(new DOMException("Paused", "AbortError"));
            };
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", stop);
              resolve();
            }, ms);
            signal.addEventListener("abort", stop, { once: true });
            if (signal.aborted) stop();
          });
        let received = 0;
        const paint = () => {
          const percent = Math.min(100, Math.floor((received / selected.size) * 100));
          const text =
            percent +
            "% · " +
            (received / 1024 ** 2).toFixed(1) +
            " / " +
            (selected.size / 1024 ** 2).toFixed(1) +
            " MiB";
          picker.progress(selected, percent, text);
        };
        try {
          const chunkBytes = 512 * 1024;
          let sha256 = hashes.get(selected);
          if (!sha256) {
            let digest = new Uint8Array(32);
            for (let offset = 0; offset < selected.size; offset += chunkBytes) {
              check();
              const chunk = new Uint8Array(await selected.slice(offset, offset + chunkBytes).arrayBuffer());
              const input = new Uint8Array(32 + chunk.length);
              input.set(digest);
              input.set(chunk, 32);
              digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
              state.textContent =
                t("hashing") +
                " " +
                Math.floor((Math.min(selected.size, offset + chunkBytes) / selected.size) * 100) +
                "%";
            }
            sha256 = [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
            hashes.set(selected, sha256);
          }
          const storageKey = "app.backup-upload." + sha256;
          let upload;
          const saved = sessionStorage.getItem(storageKey);
          if (saved) {
            try {
              upload = await send(endpoint + "/" + saved);
            } catch (error) {
              if (![404, 410].includes(error.status)) throw error;
              sessionStorage.removeItem(storageKey);
            }
          }
          if (!upload) {
            upload = await send(endpoint, {
              method: "POST",
              body: { bytes: selected.size, sha256, scheme: "chain-v1" }
            });
            sessionStorage.setItem(storageKey, upload.id);
          }
          if (
            upload.bytes !== selected.size ||
            (upload.sha256 && upload.sha256 !== sha256) ||
            !Number.isSafeInteger(upload.offset) ||
            upload.offset < 0 ||
            upload.offset > selected.size
          )
            throw new Error(t("session_mismatch"));
          received = upload.offset;
          paint();
          state.textContent = received ? t("resuming") : t("uploading");
          while (received < selected.size) {
            check();
            const offset = received;
            const bytes = new Uint8Array(await selected.slice(offset, offset + chunkBytes).arrayBuffer());
            let raw = "";
            for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
            for (let attempt = 0; ; attempt++) {
              try {
                const result = await send(endpoint + "/" + upload.id, {
                  method: "PUT",
                  body: { offset, data: btoa(raw) }
                });
                if (result.offset !== offset + bytes.length) throw new Error(t("session_mismatch"));
                received = result.offset;
                break;
              } catch (error) {
                if (
                  error.name === "AbortError" ||
                  attempt >= 4 ||
                  (error.status && ![408, 409, 429, 500, 502, 503, 504].includes(error.status))
                )
                  throw error;
                state.textContent = t("retrying") + " · " + (attempt + 1) + "/5";
                await wait(
                  Math.max(
                    Math.min(10000, 1000 * 2 ** attempt),
                    Math.min(300000, Math.max(0, Number(error.retryAfterMs) || 0))
                  )
                );
                const status = await send(endpoint + "/" + upload.id);
                if (status.offset === offset + bytes.length) {
                  received = status.offset;
                  break;
                }
                if (status.offset !== offset) throw new Error(t("session_mismatch"));
              }
            }
            paint();
            state.textContent = t("uploading");
          }
          check();
          state.textContent = t("checking");
          const result = await send(endpoint + "/" + upload.id + "/finish", { method: "POST", body: {} });
          if (!alive()) return;
          paint();
          if (result.import) {
            state.textContent = t("import_" + result.import.state) + " · " + (result.import.result?.id || result.id);
            await refreshImports();
          } else {
            // Compatibility with an older server during a rolling upgrade.
            sessionStorage.removeItem(storageKey);
            state.textContent = t("uploaded") + " · " + result.id;
            await reload();
          }
          App.toast(state.textContent);
        } catch (error) {
          if (alive()) {
            state.textContent = error.name === "AbortError" ? t("paused") : error.message + " · " + t("resume_help");
            if (error.name !== "AbortError") App.toast(error.message, true);
          }
        } finally {
          busy = false;
          if (alive()) {
            submit.disabled = file.disabled = false;
            pause.disabled = true;
            submit.textContent = t("upload_start");
          }
        }
      });
    }
    card.append(body);
    host.append(card);
    const changed = () => {
      void refresh();
      void refreshImports();
    };
    App.socket?.on("backup:changed", changed);
    App.socket?.on("connect", changed);
    void refresh();
    void refreshImports();
    return () => {
      disposed = true;
      uploadCleanup?.();
      pager?.destroy();
      App.socket?.off("backup:changed", changed);
      App.socket?.off("connect", changed);
    };
  };
  window.openBackupRestore = async function (id, { request, active }) {
    const App = window.App,
      t = key => App.t(["backup_recovery", key].join("."));
    if (!active()) return;
    const labels = { code: t("code"), database: t("database"), "runtime-files": t("runtime_files") };
    const componentLabels = {
      code: t("component_code"),
      database: t("component_database"),
      "runtime-files": t("component_runtime")
    };
    const mode = await window.Swal.fire({
      title: t("restore"),
      input: "select",
      inputOptions: { full: t("full"), ...labels, custom: t("custom") },
      inputValue: "full",
      showCancelButton: true
    });
    if (!mode.isConfirmed || !active()) return;
    let components = null;
    if (mode.value === "custom") {
      const inputs = [];
      const choice = await window.Swal.fire({
        title: t("custom_components"),
        html: '<div class="recovery-components"></div>',
        showCancelButton: true,
        didOpen() {
          const container = window.Swal.getHtmlContainer().querySelector(".recovery-components");
          for (const [value, labelText] of Object.entries(componentLabels)) {
            const label = document.createElement("label");
            label.className = "d-flex align-items-center gap-2 mb-2";
            const input = document.createElement("input");
            input.type = "checkbox";
            input.value = value;
            const text = document.createElement("span");
            text.textContent = labelText;
            label.append(input, text);
            container.append(label);
            inputs.push(input);
          }
        },
        preConfirm() {
          const selected = inputs.filter(input => input.checked).map(input => input.value);
          if (!selected.length) {
            window.Swal.showValidationMessage(t("custom_required"));
            return false;
          }
          return selected;
        }
      });
      if (!choice.isConfirmed || !active()) return;
      components = choice.value;
    }
    const selection = { scope: mode.value, ...(components ? { components } : {}) };
    const plan = await request("/api/admin/backups/" + encodeURIComponent(id) + "/plan", {
      method: "POST",
      body: selection
    });
    if (!active()) return;
    const selectedText = plan.components?.length
      ? plan.components.map(value => componentLabels[value] || value).join(", ")
      : mode.value === "full"
        ? t("full")
        : labels[mode.value] || mode.value;
    const summary = [
      t("scope") + ": " + selectedText,
      t("current") + ": " + (plan.current?.releaseSha || "—"),
      t("target") + ": " + (plan.target?.release?.releaseSha || "—"),
      t("restore_help")
    ];
    const databaseSelected =
      mode.value === "full" || mode.value === "database" || (components && components.includes("database"));
    if (databaseSelected) {
      // Do not submit if an older/mismatched server cannot describe the
      // boundary the operator is being asked to approve.
      if (plan.databaseRestorePolicy !== "preserve-live-task-center-v1") {
        await App.alert(t("database_policy_changed"));
        return;
      }
      summary.push(t("task_center_preserved"));
    }
    if (Number.isFinite(plan.capacity?.requiredBytes) && Number.isFinite(plan.capacity?.availableBytes)) {
      const gib = bytes => (bytes / 1024 ** 3).toFixed(2) + " GiB";
      summary.push(
        t("estimated_space") + ": " + gib(plan.capacity.requiredBytes) + " / " + gib(plan.capacity.availableBytes)
      );
    }
    const host = plan.host;
    const notices = {
      recovery_target_protocol_unsupported: [
        "Image đích không hỗ trợ giao thức khôi phục",
        "The target image does not support the recovery protocol"
      ],
      recovery_host_space_insufficient: [
        "Host thiếu chỗ cho bản sao và checkpoint",
        "The host lacks space for the snapshot and checkpoint"
      ],
      migration_schema_newer_than_source: [
        "Database có migration mới hơn mã nguồn đích",
        "The database contains migrations newer than the target source"
      ],
      migration_checksum_drift: ["Checksum migration không khớp", "Migration checksums differ"],
      migration_recovery_required: ["Có migration cần xử lý trước", "A migration requires recovery"],
      migration_records_invalid: ["Bản ghi migration không hợp lệ", "Migration records are invalid"],
      migration_pending: ["Còn migration chưa áp dụng", "Some migrations are pending"]
    };
    const vietnamese = (document.documentElement?.lang || "").startsWith("vi");
    const label = pair => pair[vietnamese ? 0 : 1];
    if (host) {
      const states = {
        observed: ["Đã nhận báo cáo", "Report received"],
        compatible: ["Tương thích", "Compatible"],
        unsupported: ["Không tương thích", "Unsupported"],
        pruned: ["Cần kiểm tra khả năng dựng lại", "Rebuild eligibility must be checked"],
        measured: ["Đủ tại thời điểm đo", "Available at the time of measurement"],
        insufficient: ["Thiếu dung lượng", "Insufficient space"],
        unknown: ["Chưa xác minh", "Unverified"]
      };
      const show = value => label(states[value] || notices[value] || states.unknown);
      summary.push(
        label(["Host điều phối", "Host coordinator"]) + " · " + show(host.coordinator),
        label(["Image đích", "Target image"]) + " · " + show(host.image),
        label(["Migration", "Migrations"]) + " · " + show(host.migration),
        label(["Dung lượng vùng snapshot", "Snapshot filesystem space"]) + " · " + show(host.disk)
      );
    } else summary.push(t("host_capacity_unverified"));
    if (!plan.allowed) {
      await App.alert(
        summary.concat(plan.blockers.map(code => (notices[code] ? label(notices[code]) : t(code)))).join("\n")
      );
      return;
    }
    const confirmation = await App.prompt(summary.join("\n") + "\n" + plan.confirmation);
    if (confirmation !== plan.confirmation || !active()) return;
    if (!(await App.ensureRecentAuth()) || !active()) return;
    await request("/api/admin/backups/" + encodeURIComponent(id) + "/recover", {
      method: "POST",
      body: {
        ...selection,
        confirmation,
        digest: plan.digest,
        currentSha: plan.current.releaseSha,
        previewToken: plan.previewToken
      }
    });
    if (active()) App.toast(t("queued"));
  };
})();
