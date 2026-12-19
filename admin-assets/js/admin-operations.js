/** Administration operations use one initial load and permission-scoped Socket.IO events. */
(() => {
  const node = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  let pendingAction;
  async function verifyAction({ sensitive = false, strict = false, force = false, signal, reason } = {}) {
    const controller = new AbortController();
    let form,
      password,
      code,
      toggle,
      verified = false,
      dismiss;
    const dismissed = new Promise(resolve => {
      dismiss = () => resolve({ isConfirmed: false });
    });
    const close = () => {
      controller.abort();
      dismiss();
      if (form && Swal.getPopup()?.contains(form)) Swal.close();
    };
    signal?.addEventListener("abort", close, { once: true });
    const off = App.onPageCleanup?.(close);
    const active = () => !controller.signal.aborted;
    const request = async (path, body) =>
      (
        await App.request(path, {
          method: body ? "POST" : "GET",
          body,
          signal: controller.signal
        })
      ).data;
    const api = (path, body) => request("/api/auth/admin-access/action/" + path, body);
    try {
      if (signal?.aborted) return false;
      const status = await api("status");
      if (!active()) return false;
      const recent = sensitive ? status.recent : status.credentialRecent;
      if (!force && (recent || (!strict && status.reauthRequired === false))) return true;
      const passkey =
        status.passkey && window.isSecureContext && window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn();
      const passwordAvailable = status.passwordAvailable !== false && (!sensitive || status.twoFactor);
      if (!passkey && !passwordAvailable) {
        App.toast(App.t("admin_device.action_setup"), true);
        return false;
      }
      form = node("div", "", "text-start");
      password = node("input", "", "form-control mb-3");
      code = node("input", "", "form-control mb-3");
      const methods = node("select", "", "form-select mb-4");
      methods.setAttribute("aria-label", App.t("admin_device.action_method"));
      methods.dataset.recentAuthMethod = "1";
      const fields = node("div");
      form.append(
        node("p", reason || App.t(sensitive ? "admin_device.action_hint" : "admin_device.action_hint_general"))
      );
      if (passkey) methods.append(new Option(App.t("admin_device.passkey"), "passkey"));
      if (passwordAvailable) {
        methods.append(new Option(App.t(status.twoFactor ? "admin_device.action_totp" : "password"), "password"));
        password.id = "recent-auth-password";
        password.type = "password";
        password.autocomplete = "current-password";
        password.maxLength = 128;
        password.dataset.recentAuthPassword = "1";
        const label = node("label", App.t("shop.auth_password"), "form-label");
        label.htmlFor = password.id;
        const passwordRow = node("div", "", "input-group mb-4");
        toggle = node("button", App.t("auth.reauth_show_password"), "btn btn-light");
        toggle.type = "button";
        toggle.dataset.recentAuthShowPassword = "1";
        toggle.setAttribute("aria-controls", password.id);
        toggle.setAttribute("aria-pressed", "false");
        toggle.onclick = () => {
          const show = password.type === "password";
          password.type = show ? "text" : "password";
          toggle.textContent = App.t(show ? "auth.reauth_hide_password" : "auth.reauth_show_password");
          toggle.setAttribute("aria-pressed", String(show));
        };
        passwordRow.append(password, toggle);
        fields.append(label, passwordRow);
        if (status.twoFactor) {
          code.id = "recent-auth-code";
          code.dataset.recentAuthCode = "1";
          code.autocomplete = "one-time-code";
          code.autocapitalize = "none";
          code.spellcheck = false;
          code.inputMode = sensitive ? "numeric" : "text";
          code.maxLength = sensitive ? 6 : 128;
          const codeLabel = node(
            "label",
            App.t(sensitive ? "auth.reauth_code" : "auth.two_factor_or_recovery"),
            "form-label"
          );
          codeLabel.htmlFor = code.id;
          fields.append(codeLabel, code);
        }
      }
      const sync = () => {
        fields.hidden = methods.value !== "password";
        password.value = code.value = "";
        password.type = "password";
        if (toggle) {
          toggle.textContent = App.t("auth.reauth_show_password");
          toggle.setAttribute("aria-pressed", "false");
        }
      };
      sync();
      methods.addEventListener("change", sync);
      form.append(methods, fields);
      const answer = await Promise.race([
        Swal.fire({
          willClose: () => {
            password.value = code.value = "";
            if (!verified) {
              controller.abort();
              dismiss();
            }
          },
          title: App.t("frontend.admin_operations.confirm_your_identity"),
          html: form,
          target: document.querySelector(".modal.show") || document.body,
          heightAuto: false,
          allowOutsideClick: false,
          showCancelButton: true,
          showLoaderOnConfirm: true,
          focusConfirm: false,
          customClass: { title: "text-gray-900", confirmButton: "btn btn-primary", cancelButton: "btn btn-light" },
          buttonsStyling: false,
          confirmButtonText: App.t("auth.reauth_continue"),
          cancelButtonText: App.t("common.cancel"),
          didOpen: () => (methods.value === "password" ? password : methods).focus(),
          preConfirm: async () => {
            const live = () => active() && Swal.getPopup()?.contains(form);
            try {
              if (!live()) return false;
              if (methods.value === "passkey") {
                const options = await api("passkey/options", {});
                if (!live()) return false;
                const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options.options });
                if (!live()) return false;
                const result = await api("verify", { method: "passkey", challengeId: options.challengeId, response });
                verified = live() && result.recent === true;
              } else {
                const proof = { currentPassword: password.value, code: code.value.trim() };
                if (sensitive || (status.twoFactor && /^\d{6}$/.test(proof.code))) {
                  const result = await api("verify", { method: "totp", ...proof });
                  verified = live() && result.recent === true;
                } else {
                  await request("/api/auth/reauthenticate", proof);
                  verified = Boolean(live());
                }
              }
              return verified;
            } catch (error) {
              if (live()) {
                Swal.showValidationMessage(" ");
                Swal.getValidationMessage().textContent = error.status
                  ? error.message
                  : App.t("admin_device.passkey_failed");
              }
              return false;
            }
          }
        }),
        dismissed
      ]);
      return active() && answer.isConfirmed && answer.value === true;
    } catch (error) {
      if (!active() || error.name === "AbortError") return false;
      throw error;
    } finally {
      if (password) password.value = "";
      if (code) code.value = "";
      signal?.removeEventListener("abort", close);
      off?.();
      controller.abort();
    }
  }
  window.ensureRecentAdminAuth = async (options = {}) => {
    if (options.signal?.aborted || pendingAction) return false;
    // One approval cannot dispatch a second, concurrently initiated action.
    try {
      pendingAction = verifyAction(options);
      return await pendingAction;
    } finally {
      pendingAction = null;
    }
  };
  // Both backup stores use one selection per open list. Only loaded,
  // explicitly selectable rows may be part of the confirmed request.
  window.backupTrashControls = ({
    list,
    more,
    allowed,
    canRestore,
    active,
    request,
    reload,
    remote = false,
    signal
  }) => {
    const limit = 50;
    const base = remote ? "/api/admin/backups/offsite/trash/" : "/api/admin/backups/trash/";
    const bar = node("div", "", "d-flex flex-wrap gap-3 align-items-center my-3");
    bar.dataset.backupTrashSelection = "";
    const label = node("label", "", "form-check form-check-sm form-check-custom form-check-solid gap-2");
    const all = node("input", "", "form-check-input");
    all.type = "checkbox";
    label.append(all, node("span", App.t("frontend.trash.backup_select_loaded", { limit })));
    const count = node("span", "", "text-muted");
    count.setAttribute("aria-live", "polite");
    const remove = node("button", App.t("frontend.trash.purge_selected"), "btn btn-sm btn-danger");
    remove.type = "button";
    const restore = node("button", App.t("backup_library.restoreSelected"), "btn btn-sm btn-light-primary");
    restore.type = "button";
    bar.append(label, count);
    if (allowed) bar.append(remove);
    if (canRestore) bar.append(restore);
    const total = rows => {
      const bytes = rows.reduce((sum, x) => sum + (x.item.bytes || 0), 0);
      return rows.every(x => Number.isSafeInteger(x.item.bytes))
        ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(bytes / 1048576) + " MiB"
        : App.t("backup_library.unknown");
    };
    const entries = new Map();
    let busy = false;
    let replacement = null,
      hasMore = false;
    const selected = () => [...entries.values()].filter(entry => entry.check.checked);
    function sync() {
      for (const row of entries.keys()) if (row.parentNode !== list) entries.delete(row);
      const size = selected().length;
      bar.classList.toggle("d-none", !entries.size);
      all.indeterminate = size > 0 && size < Math.min(entries.size, limit);
      all.checked = size > 0 && !all.indeterminate;
      all.disabled = busy;
      count.textContent = App.t("frontend.trash.selected") + " " + size;
      if (size) count.textContent += " · " + total(selected());
      remove.disabled = busy || !size || selected().some(x => remote && !x.item.purgeAllowed);
      restore.disabled = busy || !size || selected().some(x => x.item.purgePending);
      for (const { check } of entries.values()) check.disabled = busy || (!check.checked && size >= limit);
    }
    all.onchange = () => {
      let index = 0;
      for (const { check, item } of entries.values())
        check.checked = all.checked && (!allowed || !remote || item.purgeAllowed) && index++ < limit;
      sync();
    };
    remove.onclick = () => submit(selected(), true);
    restore.onclick = async () => {
      if (busy || !active() || more.disabled) return;
      const items = selected().map(({ item }) => ({ id: item.id, handle: item.handle, deletion: item.deletion }));
      const store = remote ? selected()[0]?.item.scope : "local";
      busy = true;
      sync();
      try {
        if (
          !items.length ||
          !(await App.confirm(
            App.t("backup_library.restoreSelected") +
              " · " +
              total(selected()) +
              "\n" +
              items.map(x => x.id).join("\n"),
            { signal }
          )) ||
          !active() ||
          !(await App.ensureRecentAuth({ signal })) ||
          !active()
        )
          return;
        const result = await request("/api/admin/backups/library/bulk", {
          method: "POST",
          body: { kind: remote ? "r2" : "local", store, action: "restore", items }
        });
        if (!active()) return;
        const done = result.items.filter(x => x.ok).length;
        App.toast(App.t("backup_library.result", { done, total: items.length }), done !== items.length);
        await reload();
      } catch (error) {
        if (active()) App.toast(error.message, true);
      } finally {
        busy = false;
        sync();
      }
    };
    async function submit(selection, multiple) {
      if (busy || more.disabled || !selection.length || !active()) return;
      const current = () => active() && selection.every(({ row }) => row.parentNode === list);
      const items = selection.map(entry => entry.item);
      const earlyCount = items.filter(item => !item.purgeAllowed).length;
      const early = earlyCount > 0;
      const action = early ? "early-purge" : "purge";
      const first = items[0];
      const url = base + (multiple ? "" : encodeURIComponent(first.handle || first.id) + "/") + action;
      const body = multiple ? { background: true } : {};
      if (remote) {
        if (multiple) body.items = items.map(({ id, deletion, scope }) => ({ id, deletion, scope }));
        else Object.assign(body, { deletion: first.deletion, scope: first.scope });
        body.confirm = "PURGE " + items.map(item => item.id + " " + item.deletion).join(" ");
      } else {
        const handles = items.map(item => item.handle);
        if (multiple) body.handles = handles;
        if (early && !replacement) return App.toast(App.t("frontend.trash.backup_verify_newer"), true);
        if (early) body.replacement = replacement;
        body.confirm = (early ? "PURGE EARLY " : "PURGE ") + handles.join(" ");
      }
      let submitted = false;
      busy = true;
      list.inert = more.disabled = true;
      sync();
      try {
        let warning = App.t("frontend.trash.backup_purge_confirm", { count: items.length });
        if (early)
          warning += "\n" + App.t("frontend.trash.backup_purge_early_warning", { count: earlyCount, replacement });
        warning += " · " + total(selection) + "\n" + items.map(item => item.id).join("\n");
        if (!(await App.confirm(warning, { signal })) || !current()) return;
        const auth = early ? { sensitive: true, strict: true, force: true, signal } : { signal };
        if (!(await App.ensureRecentAuth(auth)) || !current()) return;
        submitted = true;
        // A fast worker may finish over Socket.IO before HTTP 202 arrives.
        const earlyResults = new Map();
        const capture = data => earlyResults.set(data.taskId, data);
        if (multiple) App.socket?.on("backup:batch", capture);
        let result;
        try {
          result = await request(url, { method: "POST", body });
        } finally {
          App.socket?.off("backup:batch", capture);
        }
        if (!current()) return;
        result = earlyResults.get(result.taskId) || result;
        if (result.taskId && !result.items && !result.failed) {
          App.toast(App.t("backup_library.background"));
          const socket = App.socket;
          function clear() {
            socket?.off("backup:batch", complete);
            socket?.off("connect", refresh);
            clearTimeout(timer);
          }
          function refresh() {
            clear();
            if (active()) void reload();
          }
          function complete(data) {
            if (data.taskId !== result.taskId) return;
            if (active()) {
              const done = data.items?.filter(x => x.status === "purged").length || 0;
              App.toast(App.t("backup_library.result", { done, total: items.length }), done !== items.length);
            }
            refresh();
          }
          const timer = setTimeout(clear, 600000);
          socket?.on("backup:batch", complete);
          socket?.on("connect", refresh);
          signal?.addEventListener("abort", clear, { once: true });
          for (const { check } of selection) check.checked = false;
          return;
        }
        if (result.failed) {
          await reload();
          return App.toast(App.t("backup_library.failed"), true);
        }
        const blocked = multiple ? result.items.filter(item => item.status !== "purged") : [];
        const deleted = items.length - blocked.length;
        if (blocked.length) {
          App.toast(
            App.t("frontend.trash.backup_purge_partial", { deleted, blocked: blocked.length }) +
              " " +
              App.t(blocked[0].reason),
            true
          );
          await reload();
          return;
        }
        for (const { row } of selection) row.remove();
        if (!list.childElementCount && !hasMore)
          list.append(node("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted"));
        App.toast(App.t("frontend.trash.backup_purge_done", { count: deleted }));
      } catch (error) {
        if (!active()) return;
        App.toast(error.message, true);
        if (submitted) await reload();
      } finally {
        busy = false;
        list.inert = more.disabled = false;
        sync();
      }
    }
    function add(row, item) {
      const removable = allowed && (!remote || item.purgeAllowed);
      if (!removable && (!canRestore || item.purgePending)) return;
      const wrap = node(
        "label",
        "",
        "form-check form-check-sm form-check-custom form-check-solid gap-3 flex-grow-1 min-w-0"
      );
      const check = node("input", "", "form-check-input flex-shrink-0");
      check.type = "checkbox";
      check.dataset[removable ? "backupTrashCheck" : "backupRestoreCheck"] = "";
      check.onchange = sync;
      wrap.append(check, row.firstElementChild);
      row.prepend(wrap);
      const entry = { item, row, check };
      entries.set(row, entry);
      if (!removable) return;
      const purge = node(
        "button",
        App.t(item.purgeAllowed ? "frontend.trash.delete_forever" : "frontend.trash.local_backup_purge_early"),
        "btn btn-sm btn-light-danger"
      );
      purge.type = "button";
      if (!remote) purge.dataset[item.purgeAllowed ? "localBackupPurge" : "localBackupEarlyPurge"] = "";
      purge.onclick = () => submit([entry], false);
      row.append(purge);
    }
    bar.classList.add("d-none");
    return {
      bar,
      add,
      sync,
      loaded(data) {
        replacement = data.replacement;
        hasMore = !!data.nextCursor;
        sync();
      }
    };
  };
  window.renderOffsiteSettings = async (panel, vi, options = {}) => {
    const request = options.request || App.request;
    const active = options.isActive || (() => panel.isConnected);
    const canWrite = options.canWrite !== false;
    const notify = (...args) => {
      if (active()) App.toast(...args);
    };
    let state = (await request("/api/admin/backups/offsite/settings")).data;
    const hasGrant = options.hasGrant || (() => false);
    if (!active()) return;
    const details = node("details", "", "border rounded p-4 mb-5");
    details.append(node("summary", App.t("frontend.admin_operations.offsite_backup_s3_r2_minio"), "fw-bold"));
    const form = node("form", "", "mt-4"),
      controls = {};
    const providerWrap = node("div", "", "mb-3");
    const provider = node("select", "", "form-select");
    provider.id = "offsite-provider";
    provider.disabled = !canWrite;
    for (const [value, label] of [
      ["s3", "S3 / MinIO"],
      ["cloudflare-r2", "Cloudflare R2"]
    ]) {
      const option = node("option", label);
      option.value = value;
      provider.append(option);
    }
    provider.value = state.provider || "s3";
    const providerLabel = node("label", App.t("frontend.admin_operations.offsite_provider"), "form-label");
    providerLabel.htmlFor = provider.id;
    const r2Help = node("p", App.t("frontend.admin_operations.offsite_r2_help"), "text-muted fs-7 mt-2");
    providerWrap.append(providerLabel, provider, r2Help);
    controls.provider = provider;
    form.append(providerWrap);
    for (const [key, label, type] of [
      ["enabled", App.t("frontend.admin_operations.upload_new_backups_automatically"), "checkbox"],
      ["endpoint", "Endpoint (HTTPS)", "url"],
      ["region", "Region", "text"],
      ["bucket", "Bucket", "text"],
      ["prefix", "Prefix", "text"],
      ["retentionCount", App.t("frontend.admin_operations.offsite_retention_count"), "number"],
      ["accessKey", App.t("frontend.admin_operations.access_key"), "password"],
      ["secretKey", App.t("frontend.admin_operations.secret_key"), "password"]
    ]) {
      const wrap = node("div", "", "mb-3"),
        input = node("input", "", type === "checkbox" ? "form-check-input" : "form-control");
      input.type = type;
      input.disabled = !canWrite;
      input.id = "offsite-" + key;
      input.autocomplete = type === "password" ? "new-password" : "off";
      if (type === "number") {
        input.min = "1";
        input.max = "365";
      }
      if (type === "checkbox") input.checked = state[key];
      else input.value = state[key] || "";
      if (type === "password" && state.hasCredentials)
        input.placeholder = App.t("frontend.admin_operations.configured_leave_blank_to_keep");
      const labelNode = node("label", label, "form-label me-3");
      labelNode.htmlFor = input.id;
      wrap.append(labelNode, input);
      controls[key] = input;
      form.append(wrap);
    }
    const syncProvider = () => {
      const isR2 = provider.value === "cloudflare-r2";
      r2Help.hidden = !isR2;
      controls.region.readOnly = isR2;
      controls.endpoint.required = isR2;
      controls.bucket.required = isR2;
      controls.endpoint.placeholder = isR2 ? "https://<ACCOUNT_ID>.r2.cloudflarestorage.com" : "https://";
      if (isR2) controls.region.value = "auto";
    };
    provider.onchange = () => {
      controls.region.value = provider.value === "cloudflare-r2" ? "auto" : "us-east-1";
      syncProvider();
    };
    syncProvider();
    form.append(
      node(
        "p",
        App.t("frontend.admin_operations.snapshots_are_encrypted_before_upload_preserve_backup_encryption_"),
        "text-muted fs-7"
      )
    );
    const submit = node("button", App.t("frontend.addon_manager.save_settings"), "btn btn-sm btn-primary");
    submit.type = "submit";
    form.onsubmit = async event => {
      event.preventDefault();
      if (!canWrite || !active()) return;
      submit.disabled = true;
      try {
        const saved = await request("/api/admin/backups/offsite/settings", {
          method: "PUT",
          body: Object.fromEntries(
            Object.entries(controls).map(([key, input]) => [
              key,
              input.type === "checkbox" ? input.checked : input.value
            ])
          )
        });
        state = saved.data;
        resetRemoteList();
        notify(App.t("frontend.admin_operations.backup_destination_saved"));
      } catch (error) {
        notify(error.message, true);
      } finally {
        submit.disabled = false;
      }
    };
    let remotePager = null;
    let remoteGeneration = 0;
    const resetRemoteList = () => {
      remoteGeneration += 1;
      remotePager?.destroy();
      remotePager = null;
      list.replaceChildren();
    };
    options.onCleanup?.(resetRemoteList);
    const list = node("div", "", "mt-4"),
      actions = App.actionMenu(
        [
          {
            label: App.t("frontend.admin_operations.test_connection"),
            action: async () => {
              try {
                await request("/api/admin/backups/offsite/test", { method: "POST", body: {} });
                notify(App.t("frontend.admin_operations.connection_successful"));
              } catch (error) {
                notify(error.message, true);
              }
            }
          },
          {
            readOnly: true,
            label: App.t("frontend.admin_operations.list_remote_backups"),
            action: async () => {
              try {
                resetRemoteList();
                const generation = remoteGeneration;
                const current = () => active() && generation === remoteGeneration;
                const wrap = node("div", "", "table-responsive");
                const table = node("table", "", "table table-row-dashed align-middle gy-4");
                table.style.minWidth = "600px";
                const head = node("thead"),
                  tr = node("tr", "", "text-muted fs-7 text-uppercase");
                for (const label of [
                  App.t("frontend.admin_operations.remote_snapshot"),
                  App.t("login_security.time"),
                  App.t("frontend.core_platform.size"),
                  App.t("login_security.actions")
                ])
                  tr.append(node("th", label));
                head.append(tr);
                const body = node("tbody");
                body.dataset.offsiteItems = "1";
                table.append(head, body);
                wrap.append(table);
                list.append(node("p", App.t("frontend.admin_operations.remote_page_order"), "text-muted fs-7"), wrap);
                remotePager = App.ui.dataTable({
                  tableId: "admin.offsite-backups",
                  search: true,
                  searchLabel: App.adminUI.tableText("offsite_id_prefix"),
                  target: body,
                  mode: "cursor",
                  isActive: current,
                  fetchPage: async ({ cursor, limit, query: filters, signal }) => {
                    const query = new URLSearchParams({ limit, q: filters.q || "" });
                    if (cursor) query.set("cursor", cursor);
                    return (await request("/api/admin/backups/offsite/list?" + query, { signal })).data;
                  },
                  append: (items, { target }) => {
                    for (const item of items) {
                      const row = node("tr");
                      row.dataset.offsiteItem = item.id;
                      const point = node("td", item.id, "text-break");
                      if (item.verifiedAt)
                        point.append(
                          node(
                            "div",
                            App.t("recovery_center.checked") +
                              " · " +
                              App.formatDateTime(item.verifiedAt, vi ? "vi-VN" : "en-US"),
                            "text-success fs-8 fw-semibold"
                          )
                        );
                      row.append(
                        point,
                        node("td", App.formatDateTime(item.at, vi ? "vi-VN" : "en-US")),
                        node("td", String(item.bytes || 0) + " B")
                      );
                      const cell = node("td");
                      let busy = false;
                      const operate = async work => {
                        if (busy || !current() || !canWrite) return;
                        busy = true;
                        try {
                          await work();
                        } catch (error) {
                          notify(error.message, true);
                        } finally {
                          busy = false;
                        }
                      };
                      if (canWrite)
                        cell.append(
                          App.actionMenu(
                            [
                              {
                                label: App.t("frontend.admin_operations.import_into_local_backups"),
                                action: () =>
                                  operate(async () => {
                                    if (
                                      !(await App.confirm(
                                        App.t("frontend.admin_operations.download_this_snapshot_to_the_vps")
                                      )) ||
                                      !current()
                                    )
                                      return;
                                    await request(
                                      "/api/admin/backups/offsite/" + encodeURIComponent(item.id) + "/import",
                                      { method: "POST", body: {} }
                                    );
                                    notify(
                                      App.t("frontend.admin_operations.imported_reload_backups_to_inspect_and_restore")
                                    );
                                  })
                              },
                              {
                                label: App.t("frontend.admin_operations.verify_remote_restore"),
                                action: () =>
                                  operate(async () => {
                                    await request(
                                      "/api/admin/backups/offsite/" + encodeURIComponent(item.id) + "/verify",
                                      { method: "POST", body: {} }
                                    );
                                    notify(
                                      App.t(
                                        "frontend.admin_operations.the_offsite_backup_decrypted_and_restored_successfully_in_isolati"
                                      )
                                    );
                                    if (current()) await remotePager.refresh();
                                  })
                              },
                              { divider: true },
                              {
                                label: App.t(
                                  item.trashScope
                                    ? "frontend.trash.r2_move"
                                    : "frontend.admin_operations.delete_remote_backup"
                                ),
                                danger: true,
                                action: () =>
                                  operate(async () => {
                                    if (
                                      !(await App.confirm(
                                        App.t(
                                          item.trashScope
                                            ? "frontend.trash.r2_confirm"
                                            : "frontend.admin_operations.delete_this_remote_backup_permanently"
                                        )
                                      )) ||
                                      !current() ||
                                      (item.trashScope && (!hasGrant("trash.write") || !(await App.ensureRecentAuth())))
                                    )
                                      return;
                                    await request(
                                      "/api/admin/backups/offsite/" +
                                        (item.trashScope ? "trash/" : "") +
                                        encodeURIComponent(item.id),
                                      {
                                        method: item.trashScope ? "POST" : "DELETE",
                                        ...(item.trashScope ? { body: { scope: item.trashScope } } : {})
                                      }
                                    );
                                    if (current()) await remotePager.refresh();
                                    notify(
                                      App.t(
                                        item.trashScope
                                          ? "frontend.trash.moved_to_trash"
                                          : "frontend.admin_operations.remote_backup_deleted"
                                      )
                                    );
                                  })
                              }
                            ],
                            { label: App.t("login_security.actions") }
                          )
                        );
                      row.append(cell);
                      target.append(row);
                    }
                  }
                });
                await remotePager.ready;
              } catch (error) {
                notify(error.message, true);
              }
            }
          },
          {
            readOnly: true,
            label: App.t("frontend.trash.r2_trash"),
            action: async () => {
              try {
                if (state.provider !== "cloudflare-r2" || !hasGrant("trash.read"))
                  return notify(App.t("frontend.trash.r2_only"), true);
                resetRemoteList();
                const generation = remoteGeneration;
                const current = () => active() && generation === remoteGeneration;
                let cursor = null,
                  loading = false;
                const host = node("div"),
                  more = node("button", App.t("frontend.trash.local_backup_more"), "btn btn-sm btn-light-primary");
                more.type = "button";
                const selection = window.backupTrashControls({
                  list: host,
                  more,
                  remote: true,
                  active: current,
                  canRestore: hasGrant("trash.write") && hasGrant("backups.restore"),
                  allowed: hasGrant("trash.write") && hasGrant("backups.delete"),
                  request: async (url, options) => (await request(url, options)).data,
                  reload: async () => {
                    host.replaceChildren();
                    cursor = null;
                    more.hidden = false;
                    await load();
                  }
                });
                async function load() {
                  if (loading || !current()) return;
                  loading = true;
                  more.disabled = true;
                  try {
                    const result = (
                      await request(
                        "/api/admin/backups/offsite/trash?" +
                          new URLSearchParams({ limit: "10", ...(cursor ? { cursor } : {}) })
                      )
                    ).data;
                    if (!current()) return;
                    cursor = result.nextCursor;
                    for (const item of result.items) {
                      const row = node(
                        "div",
                        "",
                        "border-bottom py-2 d-flex flex-wrap gap-2 align-items-center justify-content-between"
                      );
                      row.append(node("span", item.id + " · " + App.formatDateTime(item.deletedAt), "text-break"));
                      if (!item.purgePending && canWrite && hasGrant("trash.write") && hasGrant("backups.restore")) {
                        const restore = node("button", App.t("admin.restore"), "btn btn-sm btn-light-primary");
                        restore.type = "button";
                        restore.onclick = async () => {
                          if (
                            !current() ||
                            !(await App.confirm(App.t("frontend.trash.r2_restore_confirm"))) ||
                            !(await App.ensureRecentAuth())
                          )
                            return;
                          restore.disabled = true;
                          try {
                            await request(
                              "/api/admin/backups/offsite/trash/" + encodeURIComponent(item.id) + "/restore",
                              { method: "POST", body: { deletion: item.deletion, scope: item.scope } }
                            );
                            if (current()) {
                              row.remove();
                              selection.sync();
                            }
                          } catch (error) {
                            notify(error.message, true);
                          } finally {
                            restore.disabled = false;
                          }
                        };
                        row.append(restore);
                      }
                      if (item.purgePending)
                        row.append(node("span", App.t("frontend.trash.backup_purge_pending"), "text-warning"));
                      selection.add(row, item);
                      host.append(row);
                    }
                    if (!host.children.length)
                      host.append(
                        node("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted")
                      );
                    selection.loaded(result);
                    more.hidden = !cursor;
                  } catch (error) {
                    notify(error.message, true);
                  } finally {
                    loading = false;
                    more.disabled = false;
                  }
                }
                more.onclick = () => void load();
                const previewStatus = node("p", "", "text-muted small text-break");
                const previewButton = node(
                  "button",
                  App.t("frontend.trash.retention_preview"),
                  "btn btn-sm btn-light-primary mb-2"
                );
                previewButton.type = "button";
                previewButton.onclick = async () => {
                  previewButton.disabled = true;
                  try {
                    const data = (await request("/api/admin/backups/trash-retention?kind=r2")).data;
                    if (!current()) return;
                    previewStatus.textContent =
                      App.t("frontend.trash.retention_preview_result", {
                        mode: data.mode,
                        days: data.days,
                        scanned: data.scanned,
                        eligible: data.ageEligible,
                        pending: data.pendingManual
                      }) +
                      (!data.valid || !data.supported || data.truncated || !data.scopeMatches
                        ? " · " + App.t("frontend.trash.retention_preview_blocked")
                        : "") +
                      (data.scope ? " · Scope: " + data.scope : "");
                  } catch (error) {
                    if (current()) notify(error.message, true);
                  } finally {
                    previewButton.disabled = false;
                  }
                };
                list.append(
                  node("p", App.t("frontend.trash.r2_note"), "text-muted"),
                  previewButton,
                  previewStatus,
                  selection.bar,
                  host,
                  more
                );
                await load();
              } catch (error) {
                notify(error.message, true);
              }
            }
          },
          {
            label: App.t("frontend.admin_operations.prune_remote_retention"),
            action: async () => {
              try {
                const keep = Math.max(1, Math.min(365, Number(controls.retentionCount.value) || 30));
                const result = await window.AdminReleaseProgress.reviewPrune({ keep, offsite: true, request, active });
                if (!result || !active()) return;
                await remotePager?.reload();
                notify(App.t("frontend.admin_operations.remote_retention_pruned") + String(result.removed.length));
              } catch (error) {
                notify(error.message, true);
              }
            }
          }
        ].filter(item => canWrite || item.readOnly),
        { label: App.t("frontend.admin_operations.backup_destination_actions") }
      );
    if (canWrite) form.append(submit);
    form.append(actions);
    details.append(form, list);
    panel.append(details);
  };
  window.renderEmailOutbox = (panel, vi, options = {}) => {
    const host = node("div");
    panel.replaceChildren(host);
    host.append(
      node("h2", App.t("frontend.admin_operations.email_outbox"), "fs-2"),
      node(
        "p",
        App.t("frontend.admin_operations.track_delivery_inspect_content_send_now_retry_or_delete_messages_"),
        "text-muted"
      )
    );
    if (options.canCompose) {
      const compose = node("button", App.t("email_batches.compose"), "btn btn-primary mb-5");
      compose.type = "button";
      compose.addEventListener("click", () =>
        window.AdminEmail.compose({ onQueued: () => refresh() }).catch(error => App.toast(error.message, true))
      );
      host.append(compose);
    }
    const search = node("input", "", "form-control form-control-solid mw-450px mb-4");
    search.type = "search";
    search.maxLength = 100;
    search.autocomplete = "off";
    search.placeholder = App.t("email_batches.search_outbox");
    search.setAttribute("aria-label", search.placeholder);
    search.dataset.outboxSearch = "1";
    host.append(search);
    const list = node("div");
    list.dataset.ui3Outbox = "1";
    host.append(list);
    const notify = (message, danger = false) => {
      if (!disposed && host.isConnected) App.toast(message, danger);
    };
    const statusText = status =>
      ({
        pending: App.t("frontend.admin_operations.pending"),
        running: App.t("frontend.admin_operations.sending"),
        sent: App.t("frontend.admin_operations.sent"),
        failed: App.t("frontend.admin_operations.failed"),
        cancelled: App.t("frontend.admin_operations.cancelled"),
        expired: App.t("frontend.admin_operations.expired")
      })[status] || status;
    let detailModal = null;
    let detailGeneration = 0;
    let detailController = null;
    const showDetail = async id => {
      if (!active()) return;
      const generation = ++detailGeneration;
      detailController?.abort();
      const controller = new AbortController();
      detailController = controller;
      let detail;
      try {
        detail = (await App.request("/api/admin/outbox/" + encodeURIComponent(id), { signal: controller.signal })).data;
      } catch (error) {
        if (controller.signal.aborted) return;
        throw error;
      }
      if (disposed || !host.isConnected || generation !== detailGeneration) return;
      if (detail.batch) {
        await window.AdminEmail.details(detail, { canWrite: options.canWrite });
        return;
      }
      let modal = detailModal;
      if (!modal) {
        modal = node("div", "", "modal fade");
        detailModal = modal;
        modal.id = "email-outbox-detail-modal";
        modal.tabIndex = -1;
        modal.innerHTML =
          '<div class="modal-dialog modal-dialog-scrollable modal-xl"><div class="modal-content">' +
          '<div class="modal-header"><h2 class="modal-title"></h2><button type="button" class="btn btn-sm btn-icon btn-active-color-primary" data-bs-dismiss="modal" aria-label=""><i class="ki-duotone ki-cross fs-1"><span class="path1"></span><span class="path2"></span></i></button></div>' +
          '<div class="modal-body"></div></div></div>';
        modal
          .querySelector("[data-bs-dismiss]")
          .setAttribute("aria-label", App.t("frontend.admin_operations.close_details"));
        modal.addEventListener("hide.bs.modal", () => {
          detailGeneration += 1;
          detailController?.abort();
        });
        document.body.append(modal);
      }
      const title = modal.querySelector(".modal-title"),
        body = modal.querySelector(".modal-body");
      title.textContent = detail.subject || App.t("frontend.admin_operations.email_details");
      body.replaceChildren();
      const grid = node("div", "", "row g-4 mb-6");
      for (const [label, value] of [
        [App.t("frontend.admin_operations.recipient"), detail.to],
        [App.t("login_security.state"), statusText(detail.status)],
        [App.t("frontend.admin_operations.attempts"), String(detail.attempts || 0)],
        [
          App.t("frontend.admin_operations.created"),
          detail.createdAt ? new Date(detail.createdAt).toLocaleString() : ""
        ],
        [App.t("frontend.admin_operations.sent_2"), detail.sentAt ? new Date(detail.sentAt).toLocaleString() : ""]
      ]) {
        const col = node("div", "", "col-md-6"),
          card = node("div", "", "border rounded p-3 h-100");
        card.append(node("div", label, "text-muted fs-7"), node("div", value || "—", "fw-semibold text-break"));
        col.append(card);
        grid.append(col);
      }
      body.append(grid);
      if (detail.lastError || detail.payloadError) {
        const alert = node(
          "div",
          detail.lastError || detail.payloadError,
          "alert alert-danger d-flex align-items-start text-break"
        );
        body.append(alert);
      }
      const message = detail.message || detail.delivery || {};
      if (message.text) {
        body.append(node("h4", App.t("frontend.admin_operations.text_body"), "mt-4 mb-3"));
        body.append(node("pre", message.text, "bg-light rounded p-4 overflow-auto text-wrap"));
      }
      if (message.html) {
        body.append(node("h4", "HTML", "mt-5 mb-3"));
        body.append(node("pre", message.html, "bg-light rounded p-4 overflow-auto text-wrap"));
      }
      if (!message.text && !message.html)
        body.append(
          node(
            "div",
            App.t("frontend.admin_operations.the_message_body_is_no_longer_in_the_queue_older_emails_sent_befo"),
            "alert alert-light"
          )
        );
      if (detail.delivery) {
        const delivery = detail.delivery;
        body.append(node("h4", App.t("frontend.admin_operations.smtp_result"), "mt-5 mb-3"));
        for (const [label, value] of [
          ["Message-ID", delivery.messageId],
          [App.t("frontend.admin_operations.accepted"), (delivery.accepted || []).join(", ")],
          [App.t("frontend.admin_operations.rejected"), (delivery.rejected || []).join(", ")],
          [App.t("frontend.admin_operations.response"), delivery.response]
        ])
          body.append(node("div", label + ": " + (value || "—"), "text-break mb-2"));
        if (delivery.error)
          body.append(
            node("pre", JSON.stringify(delivery.error, null, 2), "bg-light-danger rounded p-4 overflow-auto")
          );
      }
      const instance = bootstrap.Modal.getOrCreateInstance(modal);
      if (modal.style.display === "block" && !modal.classList.contains("show")) {
        modal.addEventListener(
          "hidden.bs.modal",
          () => {
            if (active() && generation === detailGeneration) instance.show();
          },
          { once: true }
        );
      } else instance.show();
    };
    let disposed = false,
      infinite = null;
    const active = () => !disposed && host.isConnected;
    let searchTimer;
    let searchQuery = "";
    const refresh = () => {
      clearTimeout(searchTimer);
      if (!active()) return Promise.resolve();
      searchQuery = search.value.trim();
      return infinite?.reload({ q: searchQuery }) || Promise.resolve();
    };
    const searchChanged = () => {
      if (search.value.trim() !== searchQuery) void refresh();
    };
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(searchChanged, 300);
    });
    search.addEventListener("keydown", event => {
      if (event.key === "Enter") searchChanged();
    });
    const appendItems = items => {
      for (const item of items) {
        const row = node("div", "", "d-flex flex-column flex-md-row justify-content-between gap-4 py-4 border-bottom"),
          text = node("div", "", "min-w-0 flex-grow-1"),
          meta = node("div", "", "d-flex flex-wrap align-items-center gap-2 mt-1");
        text.append(
          node(
            "div",
            (item.batch ? App.t("email_batches.batch", { count: item.batch.total }) : item.to) + " · " + item.subject,
            "fw-semibold text-break"
          )
        );
        if (item.batch)
          text.append(
            node(
              "div",
              App.t("email_batches.progress", {
                sent: item.batch.counts.sent || 0,
                failed: item.batch.counts.failed || 0,
                pending: (item.batch.counts.pending || 0) + (item.batch.counts.running || 0)
              }),
              "text-muted fs-7"
            )
          );
        meta.append(
          node(
            "span",
            statusText(item.status),
            "badge badge-light-" +
              (item.status === "sent"
                ? "success"
                : item.status === "failed"
                  ? "danger"
                  : item.status === "running"
                    ? "info"
                    : item.status === "pending"
                      ? "warning"
                      : "secondary")
          ),
          node("span", App.t("frontend.admin_operations.attempts_2") + ": " + item.attempts + "/5", "text-muted fs-7")
        );
        text.append(meta);
        if (item.lastError) text.append(node("div", item.lastError, "text-danger fs-7 mt-2 text-break"));
        row.append(text);
        if (item.batch) {
          row.dataset.emailBatch = item._id;
          const title = node(
            "button",
            text.firstElementChild.textContent,
            "btn btn-link text-start p-0 fw-semibold text-break"
          );
          title.type = "button";
          title.dataset.emailBatchOpen = "1";
          title.addEventListener("click", () => showDetail(item._id).catch(error => notify(error.message, true)));
          text.firstElementChild.replaceWith(title);
        }
        const actions = [
          {
            label: App.t("frontend.admin_operations.view_email_details"),
            action: async () => {
              try {
                await showDetail(item._id);
              } catch (error) {
                notify(error.message, true);
              }
            }
          }
        ];
        if (!item.batch && options.canWrite && ["pending", "failed"].includes(item.status)) {
          actions.push(
            {
              label: App.t("frontend.admin_operations.send_now"),
              action: async () => {
                try {
                  const result = (
                    await App.request("/api/admin/outbox/" + item._id + "/send-now", {
                      method: "POST",
                      body: {}
                    })
                  ).data;
                  const smtp = result.delivery?.response ? " · " + result.delivery.response : "";
                  notify(App.t("frontend.admin_operations.email_sent_successfully") + smtp);
                  await refresh();
                  await showDetail(item._id);
                } catch (error) {
                  notify(error.message, true);
                  await refresh();
                  try {
                    await showDetail(item._id);
                  } catch (_) {}
                }
              }
            },
            {
              label: App.t("frontend.admin_operations.queue_for_retry"),
              action: async () => {
                try {
                  await App.request("/api/admin/outbox/" + item._id + "/retry", { method: "POST", body: {} });
                  notify(App.t("frontend.admin_operations.queued_for_delivery"));
                  refresh();
                } catch (error) {
                  notify(error.message, true);
                }
              }
            },
            {
              label: App.t("frontend.admin_operations.cancel_delivery"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(App.t("frontend.admin_operations.cancel_this_message"))) || !active()) return;
                try {
                  await App.request("/api/admin/outbox/" + item._id + "/cancel", { method: "POST", body: {} });
                  notify(App.t("frontend.admin_operations.email_delivery_cancelled"));
                  refresh();
                } catch (error) {
                  notify(error.message, true);
                }
              }
            }
          );
        }
        if (options.canWrite)
          actions.push(
            { divider: true },
            {
              label: App.t("frontend.admin_operations.delete_from_outbox"),
              danger: true,
              action: async () => {
                if (
                  !(await App.confirm(App.t("frontend.admin_operations.delete_this_email_from_the_outbox"))) ||
                  !active()
                )
                  return;
                try {
                  await App.request("/api/admin/outbox/" + item._id, { method: "DELETE" });
                  notify(App.t("frontend.admin_operations.removed_from_the_outbox"));
                  refresh();
                } catch (error) {
                  notify(error.message, true);
                }
              }
            }
          );
        row.append(App.actionMenu(actions, { label: App.t("login_security.actions") }));
        list.append(row);
      }
    };
    infinite = App.ui.remoteTable({
      target: list,
      mode: "cursor",
      limit: 10,
      isActive: active,
      fetchPage: ({ cursor, limit, query: filters, signal }) => {
        const query = new URLSearchParams({ limit: String(limit) });
        if (filters.q) query.set("q", filters.q);
        if (cursor) query.set("cursor", cursor);
        return App.request("/api/admin/outbox?" + query, { signal }).then(result => result.data);
      },
      append: appendItems,
      onEmpty: () =>
        list.append(
          node(
            "p",
            App.t(searchQuery ? "email_batches.outbox_no_match" : "frontend.admin_operations.outbox_empty"),
            "text-muted py-4"
          )
        ),
      onError: error => notify(error.message, true)
    });
    App.socket?.on("email:outbox", refresh);
    App.socket?.on("connect", refresh);
    void infinite.ready.catch(() => {});
    return () => {
      disposed = true;
      clearTimeout(searchTimer);
      window.AdminEmail?.dispose();
      infinite?.destroy();
      detailGeneration += 1;
      detailController?.abort();
      if (detailModal) {
        const modal = detailModal;
        detailModal = null;
        const instance = bootstrap.Modal.getInstance(modal);
        const remove = () => {
          instance?.dispose();
          modal.remove();
        };
        if (modal.style.display === "block") {
          modal.addEventListener("hidden.bs.modal", remove, { once: true });
          modal.addEventListener("shown.bs.modal", () => instance?.hide(), { once: true });
          instance?.hide();
        } else remove();
      }
      App.socket?.off("email:outbox", refresh);
      App.socket?.off("connect", refresh);
    };
  };
  window.renderOperations = (panel, vi, options = {}) => {
    const t = (key, vars) => App.t(`frontend.admin_operations.${key}`, vars);
    const host = node("div");
    host.dataset.ui3Operations = "1";
    panel.replaceChildren(host);
    host.append(node("h2", t("diagnostics_and_operations_alerts"), "fs-2"));
    let disposed = false,
      initialized = false,
      generation = 0,
      eventVersion = 0;
    let loadController = null,
      checking = false,
      preflighting = false;
    const controllers = new Set();
    const active = () => !disposed && host.isConnected;
    const notify = (text, error = false) => {
      if (active()) App.toast(text, error);
    };
    const request = async (url, options = {}, controller = new AbortController()) => {
      controllers.add(controller);
      try {
        return (await App.request(url, { ...options, signal: controller.signal })).data;
      } finally {
        controllers.delete(controller);
      }
    };
    const status = node("p", t("monitor_loading"), "text-muted");
    status.setAttribute("role", "status");
    const retry = node("button", t("monitor_retry"), "btn btn-sm btn-light-primary mb-4 d-none");
    retry.type = "button";
    const form = node("form", "", "border rounded p-5 mb-5"),
      controls = {};
    for (const [key, label] of [
      ["enabled", "enable_scheduled_monitoring"],
      ["backupHours", "backup_age_threshold_hours"],
      ["certificateDays", "certificate_threshold_days"],
      ["diskPercent", "disk_usage_threshold"],
      ["memoryPercent", "memory_usage_threshold"]
    ]) {
      const labelNode = node("label", t(label), "form-label d-block");
      const input = node("input", "", key === "enabled" ? "form-check-input mb-4" : "form-control mb-4");
      input.id = "operations-" + key;
      labelNode.htmlFor = input.id;
      input.type = key === "enabled" ? "checkbox" : "number";
      input.disabled = true;
      if (key !== "enabled") input.min = "1";
      if (key.endsWith("Percent")) input.max = "100";
      controls[key] = input;
      form.append(labelNode, input);
    }
    const submit = node("button", t("save_thresholds"), "btn btn-sm btn-primary");
    submit.type = "submit";
    submit.disabled = true;
    if (options.canWrite) form.append(submit);
    const result = node("div", "", "text-break");
    result.dataset.operationsResult = "1";
    const checks = node("div", "", "text-break");
    checks.dataset.operationsChecks = "1";
    const renderReport = (target, data) => {
      target.replaceChildren();
      if (!data) {
        target.append(node("p", t("monitor_no_snapshot"), "fw-semibold"));
        return;
      }
      const issues = data.issues || [];
      target.append(
        node(
          "p",
          App.formatDateTime(data.checkedAt) +
            " · " +
            (data.status === "partial" ? t("monitor_partial") : issues.length ? t("monitor_warnings") : t("no_alerts")),
          "fw-semibold"
        )
      );
      if (data.source)
        target.append(node("p", [data.source, t("monitor_trigger." + data.trigger)].join(" · "), "text-muted"));
      if (data.stored === false) target.append(node("p", t("monitor_not_saved"), "text-warning"));
      if (issues.length) {
        const issueList = node("ul", "", "mb-4");
        for (const code of issues) {
          const key = "frontend.admin_operations.monitor_issue." + code;
          const label = App.t(key);
          const item = node("li", label === key ? code : label);
          item.dataset.operationsIssue = code;
          const incident = data.incidentIds?.[code];
          if (options.canReadIncidents && /^[a-f0-9]{24}$/.test(incident || "")) {
            const link = node("a", App.t("incidents_v2.open_details"), "ms-2");
            link.href = "/admin?tab=core&coreTab=incidents&focus=" + incident;
            item.append(link);
          }
          issueList.append(item);
        }
        target.append(issueList);
      }
      if (!data.checks) return;
      const grid = node("div", "", "row g-3 mb-5");
      const format = new Intl.NumberFormat(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 });
      for (const [name, unit] of [
        ["disk", "%"],
        ["memory", "%"],
        ["backup", t("monitor_hour_unit")],
        ["offsite_backup", t("monitor_hour_unit")],
        ["local_drill", t("monitor_hour_unit")],
        ["offsite_drill", t("monitor_hour_unit")],
        ["certificate", t("monitor_day_unit")],
        ["mail", ""]
      ]) {
        const item = data.checks[name];
        if (!item) continue;
        const col = node("div", "", "col-12 col-sm-6 col-xl-4");
        const card = node("div", "", "border rounded p-3 h-100");
        card.dataset.operationsCheck = name;
        const tone = { ok: "success", warning: "warning", unavailable: "danger", skipped: "secondary" }[item.status];
        card.append(
          node("div", t("monitor_check." + name), "fw-semibold"),
          node("span", t("monitor_state." + item.status), "badge badge-light-" + tone + " my-2")
        );
        if (Number.isFinite(item.value))
          card.append(
            node(
              "div",
              t("monitor_reading", {
                value: format.format(item.value) + unit,
                limit: format.format(item.limit) + unit
              }),
              "text-muted fs-7"
            )
          );
        col.append(card);
        grid.append(col);
      }
      target.append(grid);
    };
    const historySection = node("section", "", "card card-body mt-5");
    historySection.dataset.operationsHistory = "1";
    const historyList = node("div", "", "d-flex flex-column gap-2");
    const historyStatus = node("p", "", "text-muted");
    historyStatus.setAttribute("role", "status");
    const historyButton = node("button", t("monitor_history_more"), "btn btn-sm btn-light-primary align-self-start");
    historyButton.type = "button";
    historySection.append(
      node("h3", t("monitor_history"), "fs-4"),
      node("p", t("monitor_history_retention"), "text-muted"),
      historyList,
      historyStatus,
      historyButton
    );
    const seenHistory = new Set();
    let historyCursor = null;
    let historyController = null;
    let latestAt = 0;
    function addHistory(data, prepend = false) {
      if (!data?.id || !data.stored || seenHistory.has(data.id)) return;
      seenHistory.add(data.id);
      const item = node("details", "", "border rounded p-3 text-break");
      item.dataset.operationCheckId = data.id;
      const title = [App.formatDateTime(data.checkedAt), data.source, t("monitor_trigger." + data.trigger)].join(" · ");
      const content = node("div", "", "mt-3");
      item.append(node("summary", title, "fw-semibold"), content);
      item.addEventListener("toggle", () => {
        if (item.open && !content.hasChildNodes()) renderReport(content, data);
      });
      if (prepend) {
        historyList.prepend(item);
        if (historyStatus.textContent === t("monitor_history_empty")) historyStatus.textContent = "";
      } else historyList.append(item);
    }
    async function loadHistory(reset = false) {
      if (!active() || (!reset && historyController)) return;
      historyController?.abort();
      const controller = new AbortController();
      historyController = controller;
      historyButton.disabled = true;
      const query = new URLSearchParams({ limit: "10" });
      if (!reset && historyCursor) query.set("cursor", historyCursor);
      try {
        const data = await request("/api/admin/system/monitor/history?" + query, {}, controller);
        if (!active() || controller.signal.aborted) return;
        if (!data.available) throw new Error(t("monitor_history_unavailable"));
        if (reset) {
          historyList.replaceChildren();
          seenHistory.clear();
        }
        data.items.forEach(item => addHistory(item));
        historyCursor = data.nextCursor;
        historyStatus.textContent = historyList.childElementCount ? "" : t("monitor_history_empty");
        historyButton.hidden = !historyCursor;
        historyButton.textContent = t("monitor_history_more");
      } catch (error) {
        if (!active() || controller.signal.aborted) return;
        historyStatus.textContent = error.message;
        historyButton.textContent = t("monitor_retry");
        historyButton.hidden = false;
      } finally {
        if (historyController === controller) {
          historyController = null;
          if (active()) historyButton.disabled = false;
        }
      }
    }
    historyButton.addEventListener("click", () => loadHistory(!historyCursor));
    const show = data => {
      if (!active() || (data && Date.parse(data.checkedAt) < latestAt)) return;
      if (data) latestAt = Math.max(latestAt, Date.parse(data.checkedAt));
      renderReport(result, data);
    };
    const onUpdate = data => {
      eventVersion += 1;
      show(data);
      addHistory(data, true);
    };
    const refresh = async () => {
      if (!active()) return;
      const current = ++generation,
        version = eventVersion;
      loadController?.abort();
      loadController = new AbortController();
      status.textContent = t("monitor_loading");
      retry.classList.add("d-none");
      try {
        const data = await request("/api/admin/system/monitor", {}, loadController);
        if (!active() || current !== generation) return;
        if (!initialized) {
          for (const [key, input] of Object.entries(controls)) {
            if (key === "enabled") input.checked = data.settings[key];
            else input.value = data.settings[key];
            input.disabled = !options.canWrite;
          }
          submit.disabled = !options.canWrite;
          initialized = true;
        }
        if (version === eventVersion) show(data.latest);
        status.textContent = "";
      } catch (error) {
        if (!active() || current !== generation || loadController.signal.aborted) return;
        status.textContent = error.message;
        retry.classList.remove("d-none");
      }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!active() || !initialized || !options.canWrite || submit.disabled) return;
      submit.disabled = true;
      try {
        await request("/api/admin/system/monitor", {
          method: "PUT",
          body: Object.fromEntries(
            Object.entries(controls).map(([key, input]) => [
              key,
              key === "enabled" ? input.checked : Number(input.value)
            ])
          )
        });
        notify(t("monitoring_saved"));
      } catch (error) {
        notify(error.message, true);
      } finally {
        if (active()) submit.disabled = false;
      }
    };
    const actions = [];
    if (options.canWrite)
      actions.push({
        label: t("check_operations_now"),
        action: async () => {
          if (!active() || checking) return;
          checking = true;
          const version = eventVersion;
          try {
            const data = await request("/api/admin/system/monitor/check", { method: "POST", body: {} });
            if (version === eventVersion) show(data);
            if (active()) addHistory(data, true);
            notify(t(data.status === "partial" ? "monitor_partial" : "check_completed"));
          } catch (error) {
            notify(error.message, true);
          } finally {
            checking = false;
          }
        }
      });
    actions.push(
      {
        label: t("run_installation_preflight"),
        action: async () => {
          if (!active() || preflighting) return;
          preflighting = true;
          try {
            const report = await request("/api/admin/system/preflight");
            if (!active()) return;
            checks.replaceChildren();
            for (const item of report.checks)
              checks.append(
                node("p", item.status.toUpperCase() + " · " + item.name + " · " + item.detail, "text-break")
              );
            notify(t("configuration_checked"));
          } catch (error) {
            notify(error.message, true);
          } finally {
            preflighting = false;
          }
        }
      },
      {
        label: t("download_diagnostics"),
        href: "/api/admin/system/diagnostics",
        download: true
      }
    );
    host.append(
      status,
      retry,
      form,
      node("p", t("set_the_alert_recipient_in_system_logs_monitoring_runs_every_5_mi"), "text-muted"),
      App.actionMenu(actions, { label: t("operations_tools") }),
      result,
      checks,
      historySection
    );
    const onConnect = () => {
      void refresh();
      void loadHistory(true);
    };
    retry.addEventListener("click", refresh);
    App.socket?.on("operations:changed", onUpdate);
    App.socket?.on("connect", onConnect);
    onConnect();
    return () => {
      disposed = true;
      generation += 1;
      for (const controller of controllers) controller.abort();
      controllers.clear();
      retry.removeEventListener("click", refresh);
      form.onsubmit = null;
      App.socket?.off("operations:changed", onUpdate);
      App.socket?.off("connect", onConnect);
    };
  };
})();
