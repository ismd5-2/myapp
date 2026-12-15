"use strict";
(() => {
  const recoveryText = (key, values) => window.App.t(["recovery_center", key].join("."), values);
  function duration(ms) {
    const minutes = Math.ceil(ms / 60000);
    return recoveryText("hours_minutes", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  }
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
    const ui = window.AdminReleaseProgress;
    const activeStatuses = ["queued", "preflight", "running", "applying", "rolling_back"];
    const tones = { success: "done", rejected: "failed", rolled_back: "failed", recovery_required: "failed" };
    const preflightPhases = ["release_evidence", "backup_integrity", "target_image"];
    const phases = [
      "preflight",
      ...preflightPhases,
      "isolation",
      "checkpoint",
      "database_and_files",
      "database",
      "runtime-files",
      "code",
      "restart_services",
      "readiness",
      "complete"
    ];
    const rollbackPhases = [
      "rollback",
      "rollback_database",
      "rollback_runtime_files",
      "rollback_restart",
      "rollback_readiness",
      "rollback_complete"
    ];
    const componentsFor = {
      full: ["database", "runtime-files"],
      database: ["database"],
      "runtime-files": ["runtime-files"]
    };
    const components = { code: "component_code", database: "component_database", "runtime-files": "component_runtime" };
    const phaseLabel = phase =>
      t(
        { database: components.database, "runtime-files": components["runtime-files"], code: "activate_release" }[
          phase
        ] || phase
      );
    const statusText = status => t(status === "rejected" ? "blocked_before_apply" : status);
    const reason = code => {
      if (!code) return "";
      if (code.startsWith("release_ci_blocked:")) {
        const reasonCode = code.slice("release_ci_blocked:".length);
        const label = App.t(`update_management.reasons.${reasonCode}`);
        if (label !== "update_management.reasons." + reasonCode) return label;
        const gate = App.t(`update_management.reasons.release_ci_blocked_${reasonCode}`);
        if (gate !== "update_management.reasons.release_ci_blocked_" + reasonCode) return gate;
        return App.t("update_management.reasons.release_ci_blocked");
      }
      return t(code);
    };
    const clock = new Intl.DateTimeFormat(document.documentElement.lang || "vi", {
      dateStyle: "short",
      timeStyle: "medium"
    });
    const date = value => (Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)) : "");
    const card = node("section", undefined, "card border border-gray-200 mb-6");
    const body = node("div", undefined, "card-body");
    body.append(node("h3", t("title"), "card-title"), node("p", t("description"), "text-muted"));
    const history = node("div", undefined, "table-responsive");
    const table = node("table", undefined, "table table-row-bordered align-middle w-100");
    table.style.tableLayout = "fixed";
    const head = node("thead"),
      heading = node("tr");
    const column = node("th", t("history"), "fw-bold");
    column.scope = "col";
    heading.append(column);
    head.append(heading);
    const rows = node("tbody");
    rows.dataset.backupRecoveryItems = "1";
    table.append(head, rows);
    history.append(table);
    const retry = node("button", t("refresh"), "btn btn-sm btn-light-primary mb-3");
    retry.type = "button";
    const focusId = new URLSearchParams(location.search).get("recoveryId");
    const recoveryId = /^[a-f0-9]{32}$/.test(focusId || "") ? focusId : "";
    let initialFocus = recoveryId;
    let pager = null,
      expanded = null,
      focused = null,
      uploadCleanup,
      refreshImports = async () => {};

    function showProgress(item, view, events, percent, tone) {
      const selected = item.scope === "custom" ? item.components || [] : componentsFor[item.scope] || [];
      const current = events.at(-1)?.phase;
      const attemptedRollback = events.some(event => rollbackPhases.includes(event.phase));
      const observed = new Set(events.map(event => event.phase));
      const failed = new Set(events.filter(event => event.error).map(event => event.phase));
      const steps = [...phases, ...(attemptedRollback ? rollbackPhases : [])]
        .filter(phase => {
          if (phase === "database_and_files" && selected.some(component => observed.has(component))) return false;
          if (observed.has(phase)) return true;
          if (phase === "database_and_files") return false;
          if (preflightPhases.includes(phase) || phase === "restart_services")
            return activeStatuses.includes(item.status);
          if (phase === "database" || phase === "runtime-files") return selected.includes(phase);
          return !rollbackPhases.includes(phase) || ["rollback", "rollback_complete"].includes(phase);
        })
        .map(phase => {
          let status = "waiting";
          if (failed.has(phase) || (phase === current && tone === "failed" && item.status !== "rolled_back"))
            status = "failed";
          else if (observed.has(phase))
            status = phase === current && activeStatuses.includes(item.status) ? "running" : "done";
          return { id: phase, label: phaseLabel(phase), status };
        });
      view.timeline.render({ status: tone, summary: statusText(item.status), steps, percent });
      const at = date(item.createdAt);
      const log = [
        [at, t("queued")].filter(Boolean).join(" · "),
        ...events.map(event =>
          [date(event.at), phaseLabel(event.phase), reason(event.error)].filter(Boolean).join(" · ")
        ),
        item.status === "recovery_required" ? statusText(item.status) : ""
      ].filter(Boolean);
      view.log.update(log.join("\n"));
      view.metadata.replaceChildren(
        ...[
          [t("backup"), item.backupId],
          [t("operation_id"), item.id],
          [t("target"), item.targetSha],
          [t("checkpoint"), item.rollbackId],
          [recoveryText("writes_stopped"), item.writesStoppedAt && App.formatDateTime(item.writesStoppedAt)],
          [
            recoveryText("final_window"),
            item.scope !== "code" &&
              Date.parse(item.writesStoppedAt) >= Date.parse(item.dataAt) &&
              (item.scope !== "custom" || item.components?.some(value => value !== "code")) &&
              duration(Date.parse(item.writesStoppedAt) - Date.parse(item.dataAt))
          ]
        ]
          .filter(([, value]) => value)
          .map(([label, value]) => node("div", label + " · " + value))
      );

      if (activeStatuses.includes(item.status) || view.loading || view.loaded) return;
      const controller = new AbortController();
      view.loading = controller;
      view.diagnostics.textContent = App.t("common.loading");
      void request("/api/admin/backups/recovery/" + encodeURIComponent(item.id) + "/diagnostics", {
        signal: controller.signal
      })
        .then(data => {
          if (controller.signal.aborted || !alive()) return;
          const fields = [
            data?.step && data?.code ? t("stopped_at") + " · " + phaseLabel(data.step) : "",
            data?.code ? reason(data.code) + " · " + tCode(data.code) : item.error ? reason(item.error) : "",
            data?.rollback ? t("rollback_error") + " · " + tCode(data.rollback) : ""
          ].filter(Boolean);
          view.loaded = Boolean(data);
          view.diagnostics.replaceChildren(
            ...(fields.length ? fields : [t("diagnostics_missing")]).map(value => node("div", value))
          );
        })
        .catch(() => {
          if (!controller.signal.aborted && alive()) view.diagnostics.textContent = t("diagnostics_unreadable");
        })
        .finally(() => {
          if (view.loading === controller) view.loading = null;
        });
    }

    function tCode(code) {
      return App.t("backup_recovery.error_code", { code });
    }

    function renderRow(item) {
      const events = item.timeline?.filter(event => event?.phase) || [];
      if (!events.length && item.step && item.step !== "queued")
        events.push({ phase: item.step, at: item.updatedAt || item.createdAt, error: item.error });
      const tone = tones[item.status] || (item.status === "queued" ? "waiting" : "running");
      const percent = tone === "done" ? 100 : Math.max(0, Math.min(99, Number(item.progress) || 0));
      const row = node("tr");
      const cell = node("td", undefined, "w-100");
      const entry = node("details");
      entry.dataset.recoveryJob = item.id;
      const summary = node("summary", undefined, "cursor-pointer fw-semibold text-break");
      const color = tone === "done" ? "text-success-emphasis" : tone === "failed" ? "text-danger-emphasis" : "";
      const scope =
        item.scope === "custom" && item.components?.length
          ? item.components.map(value => t(components[value] || value)).join(", ")
          : t(item.scope === "runtime-files" ? "runtime_files" : item.scope);
      const elapsed = Date.parse(item.updatedAt) - Date.parse(item.createdAt);
      const duration =
        Number.isFinite(elapsed) && elapsed >= 0
          ? App.t("admin_p0.elapsed_seconds", { seconds: Math.round(elapsed / 1000) })
          : "";
      const meta = [scope, date(item.createdAt), duration].filter(Boolean).join(" · ");
      summary.append(node("span", statusText(item.status), color));
      if (meta) summary.append(" · " + meta);
      if (tone === "done" || activeStatuses.includes(item.status))
        summary.append(node("span", percent + "%", "ms-2 me-2 fw-bold"));
      else summary.append(" ");
      entry.open = expanded?.id === item.id;
      ui.addToggleLabel(entry, summary);
      const content = node("div", undefined, "mt-3");
      entry.append(summary, content);
      const paint = () => {
        content.append(expanded.timeline.element, expanded.metadata, expanded.diagnostics, expanded.log.element);
        showProgress(item, expanded, events, tone === "failed" && percent === 99 ? undefined : percent, tone);
      };
      if (entry.open) paint();
      summary.addEventListener("click", event => {
        event.preventDefault();
        const open = !entry.open;
        for (const sibling of rows.querySelectorAll("details[open]")) sibling.open = false;
        expanded?.loading?.abort();
        expanded = null;
        if (!open) return;
        entry.open = true;
        expanded = {
          id: item.id,
          timeline: ui.createTimeline(t("recovery_progress")),
          log: ui.createLog(App.t("release_progress.journal")),
          metadata: node("div", undefined, "my-3 text-muted small text-break"),
          diagnostics: node("div", undefined, "my-3 text-break")
        };
        expanded.diagnostics.setAttribute("role", "status");
        paint();
      });
      if (initialFocus && item.id === initialFocus) {
        initialFocus = null;
        summary.click();
      }
      cell.append(entry);
      row.append(cell);
      return row;
    }

    async function refresh() {
      if (!alive()) return;
      if (reading) {
        dirty = true;
        return;
      }
      reading = true;
      try {
        if (pager) {
          const top = history.scrollTop;
          await pager.refresh();
          if (alive()) history.scrollTop = top;
          return;
        }
        pager = App.ui.dataTable({
          tableId: "admin.backup-recovery",
          query: { q: recoveryId },
          search: true,
          target: rows,
          mode: "cursor",
          isActive: alive,
          fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
            const query = new URLSearchParams({ limit, q: filters.q || "" });
            if (numbered) query.set("page", page);
            else if (cursor) query.set("cursor", cursor);
            return request("/api/admin/backups/recovery?" + query, { signal });
          },
          emptyLabel: t("empty"),
          beforeRender() {
            const element = document.activeElement;
            const id = element?.closest("[data-recovery-job]")?.dataset.recoveryJob;
            if (id && rows.contains(element)) focused ??= { id, element };
          },
          afterRender() {
            if (!focused) return;
            const target = focused.element.isConnected
              ? focused.element
              : [...rows.querySelectorAll("[data-recovery-job]")]
                  .find(row => row.dataset.recoveryJob === focused.id)
                  ?.querySelector("summary");
            target?.focus({ preventScroll: true });
            focused = null;
          },
          append: (items, { target }) => {
            for (const item of items) target.append(renderRow(item));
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
      expanded?.loading?.abort();
      uploadCleanup?.();
      pager?.destroy();
      App.socket?.off("backup:changed", changed);
      App.socket?.off("connect", changed);
    };
  };
  async function prepareRestore(endpoint, id, selection, request, active, t) {
    const ui = window.AdminReleaseProgress;
    const timeline = ui.createTimeline(t("prepare_title"));
    const log = ui.createLog(t("prepare_log"));
    const taskLabel = document.createElement("p");
    taskLabel.className = "text-muted text-break mt-3";
    const message = document.createElement("p");
    message.className = "text-danger text-break";
    const body = document.createElement("div");
    body.className = "text-start";
    body.append(timeline.element, taskLabel, log.element, message);
    const stages = ["backup_prepare_check", "backup_verifying", "backup_prepare_preview"];
    const phase = key => t("prepare_" + key);
    let closed = false;
    const controller = new AbortController();
    const render = (task = {}, status = "running") => {
      const reused = task.events?.some(event => event.stage === "backup_prepare_reused");
      timeline.render({
        status,
        steps: ui.orderedSteps(stages, phase, {
          step: task.stage === "backup_prepare_reused" ? "backup_prepare_preview" : task.stage || stages[0],
          status,
          skip: reused ? ["backup_verifying"] : []
        })
      });
      taskLabel.textContent = task.id ? id + " · " + task.id : id;
      log.update(
        (task.events || []).map(event => window.App.formatDateTime(event.at) + " · " + phase(event.stage)).join("\n")
      );
    };
    render();
    const modal = window.Swal.fire({
      title: t("prepare_title"),
      html: body,
      width: "min(94vw, 48rem)",
      showConfirmButton: false,
      showCloseButton: true,
      didDestroy() {
        closed = true;
        controller.abort();
      }
    });
    const isActive = () => active() && !closed && window.Swal.getHtmlContainer()?.contains(body);
    const key = "backup-restore-prepare:" + JSON.stringify([location.pathname, id, selection]);
    let repeat = false;
    const start = Date.now();
    const waitLimit = 180000;
    const send = async (url, options) => {
      const timeout = setTimeout(() => controller.abort(), Math.max(1, waitLimit - (Date.now() - start)));
      try {
        return await request(url, { ...options, signal: controller.signal });
      } finally {
        clearTimeout(timeout);
      }
    };
    const forget = () => {
      if (task.id && sessionStorage.getItem(key) === task.id) sessionStorage.removeItem(key);
    };
    const pause = reason => {
      const retry = task.status === "unknown" && task.retryAllowed === true;
      const last = task.events?.at(-1)?.stage || task.stage;
      render({ ...task, stage: last }, "failed");
      message.textContent = reason + (last && stages.includes(last) ? " · " + phase(last) : "");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-primary";
      button.textContent = t(retry ? "prepare_retry" : "prepare_recheck");
      button.onclick = () => {
        if (!isActive() || repeat) return;
        if (retry) forget();
        repeat = true;
        window.Swal.close();
      };
      body.append(button);
    };
    let task = {};
    try {
      const saved = sessionStorage.getItem(key);
      if (saved && /^[a-f0-9]{24}$/.test(saved)) {
        task = await send(endpoint + "/prepare/" + saved).catch(error => {
          if (error.status === 404) return {};
          throw error;
        });
      }
      if (!isActive()) return null;
      if (!task.id || (task.status !== "unknown" && task.isTerminal && task.status !== "success")) {
        task = await send(endpoint + "/prepare", { method: "POST", body: selection });
        if (isActive()) sessionStorage.setItem(key, task.id);
      }
      const statusUrl = endpoint + "/prepare/" + task.id;
      while (isActive()) {
        if (task.status === "unknown" || Date.now() - start >= waitLimit) {
          pause(t(task.retryAllowed ? "prepare_expired" : "prepare_wait"));
          break;
        }
        task = await send(statusUrl);
        if (!isActive()) return null;
        if (task.status === "success") {
          task = { ...task, stage: "backup_prepare_preview" };
          render(task);
          const preview = await send(statusUrl + "?preview=true");
          if (!isActive()) return null;
          render(task, preview.plan?.allowed ? "done" : "failed");
          forget();
          window.Swal.close();
          await modal;
          return preview;
        }
        if (task.status === "unknown") continue;
        if (task.isTerminal) {
          render(task, "failed");
          forget();
          message.textContent =
            (task.errorKey ? window.App.t(task.errorKey) : t("prepare_failed")) +
            (task.errorCode ? " · " + task.errorCode : "");
          break;
        }
        render(task);
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    } catch (error) {
      if (isActive()) {
        if (error.status === 404) forget();
        pause(controller.signal.aborted ? t("prepare_wait") : error.message || t("prepare_failed"));
      }
    }
    await modal;
    if (repeat && active()) return prepareRestore(endpoint, id, selection, request, active, t);
    return null;
  }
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
      inputPlaceholder: recoveryText("choose_scope"),
      inputValidator: value => (value ? undefined : recoveryText("choose_scope")),
      showCancelButton: true
    });
    if (!mode.isConfirmed || !active() || !["code", "database", "runtime-files", "custom", "full"].includes(mode.value))
      return;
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
    const endpoint = "/api/admin/backups/" + encodeURIComponent(id);
    const preparation = await prepareRestore(endpoint, id, selection, request, active, t);
    if (!preparation || !active()) return;
    const plan = preparation.plan;
    const selectedText = plan.components?.length
      ? plan.components.map(value => componentLabels[value] || value).join(", ")
      : mode.value === "full"
        ? t("full")
        : labels[mode.value] || mode.value;
    const summary = [
      t("backup") + ": " + id,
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
      if (
        plan.databaseRestorePolicy !== "preserve-live-task-center-v1" ||
        plan.dispatchPolicy !== "review-before-dispatch-v1"
      ) {
        await App.alert(t("database_policy_changed"));
        return;
      }
      summary.push(t("task_center_preserved"), recoveryText("review_business"));
    }
    const impact = plan.impact;
    if (impact) {
      if (impact.database || impact.files) {
        summary.push(
          Number.isFinite(impact.lossWindowMs)
            ? recoveryText("window", {
                at: App.formatDateTime(plan.dataAt),
                elapsed: duration(impact.lossWindowMs)
              })
            : recoveryText("window_unknown")
        );
      }
      if (impact.database) {
        if (impact.backupData) summary.push(recoveryText("database_size", impact.backupData));
      } else summary.push(recoveryText("keep_live_database"));
      if (impact.sessionsRevoked) summary.push(recoveryText("revoke_sessions"));
      if (impact.code) {
        summary.push(impact.changes ? recoveryText("impact", impact.changes) : recoveryText("impact_unknown"));
        const migration = impact.migrations;
        if (migration)
          summary.push(
            recoveryText("migrations", {
              added: migration.added.length,
              removed: migration.removed.length,
              changed: migration.changed.length
            })
          );
      }
      for (const row of impact.runtime || []) {
        const counts = Number.isFinite(row.files)
          ? recoveryText("runtime_files", { files: row.files, mb: (row.bytes / 1024 ** 2).toFixed(2) })
          : "";
        summary.push([row.path, recoveryText("runtime_" + row.state), counts].filter(Boolean).join(" · "));
      }
    }
    if (Number.isFinite(plan.capacity?.requiredBytes) && Number.isFinite(plan.capacity?.availableBytes)) {
      const gib = bytes => (bytes / 1024 ** 3).toFixed(2) + " GiB";
      summary.push(
        t("estimated_space") + ": " + gib(plan.capacity.requiredBytes) + " / " + gib(plan.capacity.availableBytes)
      );
    }
    const host = plan.host;
    if (host) {
      const known = new Set([
        "observed",
        "compatible",
        "unsupported",
        "pruned",
        "measured",
        "insufficient",
        "unknown",
        "migration_schema_newer_than_source",
        "migration_checksum_drift",
        "migration_recovery_required",
        "migration_records_invalid",
        "migration_pending"
      ]);
      const show = value => t("host_" + (known.has(value) ? value : "unknown"));
      summary.push(
        t("host_coordinator") + " · " + show(host.coordinator),
        t("host_target_image") + " · " + show(host.image),
        t("host_migrations") + " · " + show(host.migration),
        t("host_snapshot_space") + " · " + show(host.disk)
      );
    } else summary.push(t("host_capacity_unverified"));
    if (!plan.allowed) {
      await App.alert(
        summary.concat(plan.blockers.map(key => (key === "dispatch_held" ? recoveryText(key) : t(key)))).join("\n")
      );
      return;
    }
    const result = await window.Swal.fire({
      title: t("restore"),
      text: summary.join("\n"),
      input: "text",
      inputLabel: t("restore_yes_no"),
      inputAttributes: { maxlength: "3", autocomplete: "off", autocapitalize: "characters" },
      showCancelButton: true,
      didOpen() {
        const content = window.Swal.getHtmlContainer();
        Object.assign(content.style, {
          whiteSpace: "pre-line",
          overflowWrap: "anywhere",
          maxHeight: "45vh",
          overflowY: "auto"
        });
      },
      inputValidator(value) {
        return ["YES", "NO"].includes(value.trim().toUpperCase()) ? undefined : t("restore_yes_no");
      }
    });
    if (!result.isConfirmed || result.value.trim().toUpperCase() !== "YES" || !active()) return;
    if (!(await App.ensureRecentAuth()) || !active()) return;
    const submission = {
      method: "POST",
      body: {
        ...selection,
        confirmation: "YES",
        digest: plan.digest,
        currentSha: plan.current.releaseSha,
        previewToken: plan.previewToken,
        requestKey: plan.requestKey,
        expiresAt: plan.expiresAt
      }
    };
    let job;
    try {
      job = await request(endpoint + "/recover", submission);
    } catch (error) {
      if (!plan.requestKey || !(error instanceof TypeError) || !active()) throw error;
      job = await request(endpoint + "/recover", submission);
    }
    if (active()) App.toast(t(job?.status && job.status !== "queued" ? "request_already_received" : "queued"));
  };
})();
