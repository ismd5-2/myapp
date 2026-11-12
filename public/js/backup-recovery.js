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
    let pager = null;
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
                t(item.scope),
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
    if (canUpload) {
      const form = node("form", undefined, "mt-6 border-top pt-5");
      const label = node("label", t("upload"), "form-label");
      const file = node("input", undefined, "form-control");
      file.type = "file";
      file.accept = ".tar.gz,.tgz";
      file.required = true;
      const fileId = "backup-upload-" + Math.random().toString(36).slice(2);
      file.id = fileId;
      label.htmlFor = fileId;
      const progress = node("progress", undefined, "w-100 mt-3");
      progress.max = 100;
      progress.value = 0;
      progress.setAttribute("aria-label", t("progress"));
      const state = node("div", t("upload_help"), "text-muted mt-2 text-break");
      state.setAttribute("aria-live", "polite");
      const submit = node("button", t("upload_start"), "btn btn-primary mt-3");
      submit.type = "submit";
      form.append(label, file, progress, state, submit);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || !alive() || !file.files[0]) return;
        const selected = file.files[0];
        if (selected.size <= 0 || selected.size > 4 * 1024 ** 3) {
          App.toast(t("size_limit"), true);
          return;
        }
        if (!(await App.ensureRecentAuth()) || !alive()) return;
        busy = true;
        submit.disabled = true;
        file.disabled = true;
        try {
          const chunkBytes = 512 * 1024;
          let digest = new Uint8Array(32);
          state.textContent = t("hashing");
          for (let offset = 0; offset < selected.size; offset += chunkBytes) {
            if (!alive()) return;
            const chunk = new Uint8Array(await selected.slice(offset, offset + chunkBytes).arrayBuffer());
            const input = new Uint8Array(32 + chunk.length);
            input.set(digest);
            input.set(chunk, 32);
            digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
            progress.value = Math.round((Math.min(selected.size, offset + chunkBytes) / selected.size) * 20);
          }
          const sha256 = [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
          const storageKey = "app.backup-upload." + sha256;
          let upload;
          const saved = sessionStorage.getItem(storageKey);
          if (saved) {
            try {
              upload = await request("/api/admin/backups/uploads/" + saved);
            } catch {
              sessionStorage.removeItem(storageKey);
            }
          }
          if (!alive()) return;
          if (!upload) {
            upload = await request("/api/admin/backups/uploads", {
              method: "POST",
              body: { bytes: selected.size, sha256, scheme: "chain-v1" }
            });
            sessionStorage.setItem(storageKey, upload.id);
          }
          state.textContent = t("uploading");
          for (let offset = upload.offset; offset < selected.size;) {
            if (!alive()) return;
            const bytes = new Uint8Array(await selected.slice(offset, offset + chunkBytes).arrayBuffer());
            let raw = "";
            for (let index = 0; index < bytes.length; index += 8192)
              raw += String.fromCharCode(...bytes.subarray(index, index + 8192));
            const result = await request("/api/admin/backups/uploads/" + upload.id, {
              method: "PUT",
              body: { offset, data: btoa(raw) }
            });
            offset = result.offset;
            progress.value = 20 + Math.round((offset / selected.size) * 70);
          }
          if (!alive()) return;
          state.textContent = t("checking");
          const result = await request("/api/admin/backups/uploads/" + upload.id + "/finish", {
            method: "POST",
            body: {}
          });
          sessionStorage.removeItem(storageKey);
          await request("/api/admin/backups/uploads/" + upload.id, { method: "DELETE" });
          if (!alive()) return;
          progress.value = 100;
          state.textContent = t("uploaded") + " · " + result.id;
          App.toast(t("uploaded"));
          await reload();
        } catch (error) {
          if (alive()) {
            state.textContent = t("resume_help");
            App.toast(error.message, true);
          }
        } finally {
          busy = false;
          submit.disabled = false;
          file.disabled = false;
        }
      });
      body.insertBefore(form, retry);
    }
    card.append(body);
    host.append(card);
    const changed = () => {
      void refresh();
    };
    App.socket?.on("backup:changed", changed);
    App.socket?.on("connect", changed);
    void refresh();
    return () => {
      disposed = true;
      pager?.destroy();
      App.socket?.off("backup:changed", changed);
      App.socket?.off("connect", changed);
    };
  };
  window.openBackupRestore = async function (id, { request, active }) {
    const App = window.App,
      t = key => App.t(["backup_recovery", key].join("."));
    if (!active()) return;
    const mode = await window.Swal.fire({
      title: t("restore"),
      input: "select",
      inputOptions: { full: t("full"), database: t("database"), code: t("code") },
      inputValue: "full",
      showCancelButton: true
    });
    if (!mode.isConfirmed || !active()) return;
    const plan = await request("/api/admin/backups/" + encodeURIComponent(id) + "/plan", {
      method: "POST",
      body: { scope: mode.value }
    });
    if (!active()) return;
    const summary = [
      t("current") + ": " + (plan.current?.releaseSha || "—"),
      t("target") + ": " + (plan.target?.release?.releaseSha || "—"),
      t("restore_help")
    ];
    if (!plan.allowed) {
      await App.alert(summary.concat(plan.blockers.map(t)).join("\n"));
      return;
    }
    const confirmation = await App.prompt(summary.join("\n") + "\n" + plan.confirmation);
    if (confirmation !== plan.confirmation || !active()) return;
    if (!(await App.ensureRecentAuth()) || !active()) return;
    await request("/api/admin/backups/" + encodeURIComponent(id) + "/recover", {
      method: "POST",
      body: { scope: mode.value, confirmation, digest: plan.digest, currentSha: plan.current.releaseSha }
    });
    if (active()) App.toast(t("queued"));
  };
})();
