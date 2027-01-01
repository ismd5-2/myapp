"use strict";

window.AdminModuleRegistry.define("backups", ctx => {
  const { App, button, cell, formatted, hasGrant, loadScripts, node, note, panel, perform, request, table, vi, words } =
    ctx;
  let backupInfinite = null;
  let backupOffsiteCleanup = null;
  let backupController = null;
  let backupRecoveryCleanup = null;
  let backupGeneration = 0;
  async function backups() {
    backupController?.abort();
    backupRecoveryCleanup?.();
    backupRecoveryCleanup = null;
    backupOffsiteCleanup?.();
    backupOffsiteCleanup = null;
    backupInfinite?.destroy();
    backupInfinite = null;
    const controller = new AbortController();
    backupController = controller;
    const generation = ++backupGeneration;
    const active = () => ctx.isActive("backups") && generation === backupGeneration && !controller.signal.aborted;
    const canWrite = hasGrant("backups.write");
    const read = async (url, options = {}) => {
      const result = await request(url, { ...options, signal: options.signal || controller.signal });
      if (!active()) throw new DOMException("View disposed", "AbortError");
      return result;
    };
    panel.replaceChildren();
    const formatBytes = value => {
      const bytes = Number(value || 0);
      if (value == null || !Number.isFinite(bytes) || bytes < 0) return "—";
      const units = ["B", "KiB", "MiB", "GiB", "TiB"];
      let size = bytes;
      let unit = 0;
      while (size >= 1024 && unit < units.length - 1) {
        size /= 1024;
        unit += 1;
      }
      return size.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 }) + " " + units[unit];
    };
    const params = new URLSearchParams(location.search);
    const selectedBackup = params.get("backupId") || "";
    const initial = {
      pane: /^[a-f0-9]{32}$/.test(params.get("recoveryId") || "") ? "recovery" : "local",
      query: { q: /^[0-9T.Z-]{10,64}$/.test(selectedBackup) ? selectedBackup : "" }
    };
    let refreshLocalTrash = () => {};
    const center = window.createBackupCenter({
      ctx,
      read,
      active,
      signal: controller.signal,
      formatBytes,
      initial,
      getTable: () => backupInfinite,
      refreshLocal: async () => {
        if (!active()) return;
        refreshLocalTrash();
        await backupInfinite?.refresh();
      }
    });
    const { panes, toolbar, icon, t, controls } = center;
    const canUpload = canWrite || hasGrant("backups.upload");
    const refresh = button(
      "",
      async () => {
        if (refresh.disabled || !active()) return;
        refresh.disabled = true;
        try {
          refreshLocalTrash();
          await Promise.all([syncInventory(true), loadDr(), backupRecoveryCleanup?.refresh?.()]);
        } finally {
          refresh.disabled = false;
        }
      },
      "btn btn-sm btn-icon btn-light-primary"
    );
    refresh.dataset.backupRefresh = "1";
    refresh.title = App.t("frontend.system.backup_refresh");
    refresh.setAttribute("aria-label", refresh.title);
    refresh.append(icon("arrows-circle"));
    toolbar.append(refresh);
    if (canUpload) {
      const upload = button(t("upload"), () => center.activate("recovery", true), "btn btn-sm btn-light-primary");
      upload.prepend(icon("file-up"));
      toolbar.append(upload);
    }
    if (canWrite || hasGrant("backups.create")) {
      const create = button(
        words.backup,
        async () => {
          if (create.disabled || !active()) return;
          create.disabled = true;
          create.textContent = t("creating");
          try {
            await perform(
              async () => {
                await request("/api/admin/backups", { method: "POST" });
                if (active()) await syncInventory();
              },
              words.created,
              () => panel.querySelector("[data-backup-toolbar]")
            );
          } finally {
            create.replaceChildren(icon("plus"), words.backup);
            create.disabled = false;
          }
        },
        "btn btn-sm btn-primary"
      );
      create.dataset.backupCreate = "";
      create.prepend(icon("plus"));
      toolbar.append(create);
    }
    const centerLabel = (key, vars) => App.t(["recovery_center", key].join("."), vars);
    const overview = window.AdminReleaseProgress.recoveryOverview({
      tab: "backups",
      getOverview: center.getOverview,
      vi,
      canReadUpdates: hasGrant("updates.read"),
      canReadBackups: true,
      canReadTasks: hasGrant("tasks.read") || hasGrant("system.read"),
      active,
      signal: controller.signal
    });
    panes.drill.append(overview.element);
    const drHost = node("div");
    panes.drill.prepend(drHost);

    async function syncInventory(explicit = false) {
      if (!active()) return;
      await Promise.all([backupInfinite?.refresh(), overview.refresh()]);
      if (active()) await center.changed(explicit === true);
    }
    const changed = () => {
      if (!active()) return;
      void backupInfinite?.refresh();
      void center.changed();
    };
    for (const event of ["backup:changed", "connect"]) {
      App.socket?.on(event, changed);
      controller.signal.addEventListener("abort", () => App.socket?.off(event, changed), { once: true });
    }
    const recoveryHost = panes.recovery;
    const cleanup = await window.renderBackupRecovery(recoveryHost, {
      request: (url, options) =>
        !options?.method || options.method === "GET" ? read(url, options) : request(url, options),
      active,
      canUpload,
      reload: syncInventory
    });
    if (!active()) {
      cleanup?.();
      return;
    }
    backupRecoveryCleanup = cleanup;
    recoveryHost.append(node("p", App.t("backup_recovery.maintenance_help"), "text-muted mt-3"));
    let drRequest;
    function loadDr() {
      if (!drRequest)
        drRequest = renderDr().finally(() => {
          drRequest = null;
        });
      return drRequest;
    }
    async function renderDr() {
      try {
        const dr = await read("/api/admin/backups/disaster-recovery/status");
        const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
        const cardBody = node("div", "", "card-body p-5 p-lg-6");
        const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-5");
        const intro = node("div");
        intro.append(
          node("h3", App.t("frontend.system.disaster_recovery"), "fs-4 fw-bold mb-1"),
          node(
            "p",
            App.t("frontend.system.track_rpo_rto_and_drill_full_mongodb_source_uploads_custom_and_ad"),
            "text-muted mb-0"
          )
        );
        const runDrill = async source => {
          try {
            const result = await request("/api/admin/backups/disaster-recovery/drill", {
              method: "POST",
              body: { source }
            });
            if (active())
              App.toast(
                App.t("frontend.system.dr_drill_succeeded_seconds", { value: Math.round(result.durationMs / 1000) })
              );
            if (active()) await Promise.all([syncInventory(), loadDr()]);
          } catch (error) {
            if (active()) App.toast(error.message, true);
          }
        };
        header.append(
          intro,
          App.actionMenu(
            [
              {
                label: App.t("frontend.system.run_local_restore_drill"),
                action: () => runDrill("local")
              },
              ...(dr.offsite?.configured
                ? [
                    {
                      label: App.t("frontend.system.run_offsite_restore_drill"),
                      action: () => runDrill("offsite")
                    }
                  ]
                : [])
            ],
            { label: App.t("frontend.system.run_drill") }
          )
        );
        cardBody.append(header);

        const grid = node("div", "", "row g-4");
        const metric = (label, value, ok, detail) => {
          const col = node("div", "", "col-12 col-md-6 col-xl-4");
          const box = node("div", "", "border rounded p-4 h-100");
          const top = node("div", "", "d-flex align-items-center justify-content-between gap-2 mb-2");
          top.append(
            node("span", label, "text-muted fs-7 fw-semibold"),
            node(
              "span",
              ok ? App.t("frontend.system.ok") : App.t("frontend.system.attention"),
              "badge " + (ok ? "badge-light-success" : "badge-light-warning")
            )
          );
          box.append(
            top,
            node("div", value, "fs-4 fw-bold text-gray-900"),
            node("div", detail || "", "text-muted fs-8 mt-1 text-break")
          );
          col.append(box);
          return col;
        };
        const latest = dr.local?.latest;
        const lastDrill = dr.drill?.last;
        const acceptance = dr.operations?.acceptance;
        const real = acceptance?.environment === "production";
        const timeMs = value =>
          Number.isFinite(value)
            ? centerLabel("seconds", { seconds: (value / 1000).toFixed(1) })
            : centerLabel("unknown");
        const ageHours = value =>
          Number.isFinite(value)
            ? centerLabel("age", { hours: Math.max(0, value).toFixed(1) })
            : centerLabel("unknown");
        grid.append(
          metric(
            "RPO",
            ageHours(latest?.ageHours) + " / " + (dr.targets?.rpoHours || 24) + " h",
            dr.local?.verifiedRpoMet === true,
            latest?.createdAt ? formatted(latest.createdAt) : App.t("frontend.system.no_dr_ready_backup")
          ),
          metric(
            App.t("frontend.system.drill_duration"),
            timeMs(lastDrill?.durationMs),
            lastDrill?.evidenceVersion === 2 && lastDrill?.status === "success" && lastDrill?.rtoMet === true,
            lastDrill?.checkedAt ? formatted(lastDrill.checkedAt) : App.t("frontend.system.no_drill_yet")
          ),
          metric(
            App.t("frontend.system.latest_backup"),
            dr.local?.verified ? App.t("frontend.system.drilled") : App.t("frontend.system.not_drilled"),
            dr.local?.verified === true,
            latest?.application?.version ? "Core " + latest.application.version : latest?.id || "—"
          ),
          metric(
            "Offsite",
            dr.offsite?.state === "verified" ? App.t("frontend.system.verified") : App.t("frontend.system.unverified"),
            dr.offsite?.rpoMet === true,
            ageHours(dr.offsite?.ageHours) + " · " + (dr.offsite?.latest?.id || "—")
          ),
          metric(
            centerLabel("service_rto"),
            timeMs(acceptance?.fullServiceRtoMs),
            real && acceptance.rtoMet,
            centerLabel("target_minutes", { minutes: dr.targets?.rtoMinutes || 120 })
          ),
          metric(
            centerLabel("escrow"),
            real ? App.t("frontend.system.verified") : centerLabel(acceptance ? "lab" : "unknown"),
            real,
            acceptance ? formatted(acceptance.openedAt) : centerLabel("escrow_needed")
          )
        );
        cardBody.append(grid);
        cardBody.append(
          node(
            "p",
            acceptance
              ? centerLabel("dr_details", {
                  at: formatted(acceptance.acceptedAt),
                  name: acceptance.approver,
                  id: acceptance.backupId,
                  sha: acceptance.releaseSha.slice(0, 12),
                  version: acceptance.keyVersion,
                  loss: timeMs(acceptance.rpoMs),
                  files: timeMs(acceptance.dataFilesRtoMs)
                })
              : App.t("frontend.system.full_service_rto_not_measured_decryptability_on_this_vps_does_not"),
            "text-muted mt-4 mb-2 text-break"
          )
        );
        const blockerLabels = {
          local_recovery_point_missing_or_stale: App.t("frontend.system.local_point_missing_or_stale"),
          latest_local_point_not_drilled: App.t("frontend.system.latest_local_point_not_drilled"),
          offsite_not_configured: App.t("frontend.system.offsite_not_configured"),
          offsite_recovery_point_not_verified_or_stale: App.t("frontend.system.offsite_point_unverified_or_stale"),
          external_key_escrow_unverified: App.t("frontend.system.external_key_escrow_unverified"),
          full_service_rto_not_measured: App.t("frontend.system.full_service_rto_not_measured"),
          insufficient_capacity: App.t("backup_recovery.insufficient_capacity"),
          full_service_rto_exceeded: centerLabel("rto_exceeded"),
          incident_rpo_exceeded: centerLabel("rpo_exceeded"),
          lab_evidence_only: centerLabel("lab_only")
        };
        cardBody.append(
          node(
            "div",
            (dr.operations?.blockers || []).map(code => blockerLabels[code] || code).join(" · "),
            "text-warning fw-semibold"
          )
        );
        const evidence = dr.local?.evidence;
        if (evidence?.evidenceVersion === 2 && evidence.status === "success")
          cardBody.append(
            node(
              "p",
              App.t("frontend.system.evidence") +
                evidence.backupId +
                " · " +
                evidence.collections +
                " collections · " +
                evidence.documents +
                " documents · " +
                evidence.credentials?.encrypted +
                App.t("frontend.system.decrypted_encrypted_values"),
              "text-muted mt-3 mb-0"
            )
          );
        if (!canWrite) header.querySelector(".dropdown")?.remove();
        if (canWrite || hasGrant("backups.verify")) {
          const upload = button(
            centerLabel("accept_receipt"),
            async () => {
              const choice = await window.Swal.fire({
                title: centerLabel("accept_receipt"),
                text: centerLabel("receipt_help"),
                input: "file",
                inputAttributes: { accept: ".json,application/json" },
                showCancelButton: true,
                inputValidator: file => (file?.size && file.size <= 16384 ? undefined : centerLabel("receipt_invalid"))
              });
              if (!choice.isConfirmed || !active()) return;
              let body;
              try {
                body = JSON.parse(await choice.value.text());
                if (!body?.proof || typeof body.signature !== "string" || Object.keys(body).length !== 2) throw Error();
              } catch {
                App.toast(centerLabel("receipt_invalid"), true);
                return;
              }
              if (!active() || !(await App.ensureRecentAuth()) || !active()) return;
              try {
                await request("/api/admin/backups/disaster-recovery/acceptance", { method: "POST", body });
                if (active()) await Promise.all([syncInventory(), loadDr()]);
              } catch (error) {
                if (active()) App.toast(error.message, true);
              }
            },
            "btn btn-sm btn-light-primary mt-3"
          );
          cardBody.append(upload);
        }
        card.dataset.backupDr = "1";
        card.append(cardBody);
        drHost.replaceChildren(card);
      } catch (error) {
        if (active()) drHost.replaceChildren(node("p", error.message, "text-break"), button(t("retry"), loadDr));
      }
    }
    void loadDr();
    const body = table([
      App.t("frontend.system.backup_2"),
      words.time,
      App.t("frontend.core_platform.size"),
      t("verification"),
      words.actions
    ]);
    body.dataset.backupItems = "1";
    const localTable = body.closest("table");
    localTable.classList.add("backup-table");
    const viewport = localTable.closest(".table-responsive");
    panes.local.append(viewport);
    if (canWrite || hasGrant("backups.delete")) {
      const prune = button(
        t("prune"),
        async () => {
          if (prune.disabled || !active()) return;
          prune.disabled = true;
          try {
            const text = await App.prompt(centerLabel("prune_keep"), "14");
            if (text === null || !active()) return;
            const result = await window.AdminReleaseProgress.reviewPrune({ keep: Number(text), request, active });
            if (!result || !active()) return;
            App.toast(centerLabel("pruned", { count: result.removed.length }));
            await syncInventory();
          } catch (error) {
            if (active()) App.toast(error.message, true);
          } finally {
            prune.disabled = false;
          }
        },
        "btn btn-sm btn-light-warning"
      );
      prune.dataset.backupPrune = "";
      prune.prepend(icon("delete-folder"));
      prune.title = centerLabel("prune_local");
      center.localTools.append(prune);
    }
    const trashNotice = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    toolbar.after(trashNotice);
    const canRestoreTrash = (canWrite || hasGrant("backups.restore")) && hasGrant("trash.write");
    async function restoreLocalBackup(handle, control) {
      control.disabled = true;
      try {
        if (
          !(await App.confirm(App.t("frontend.trash.local_backup_restore_confirm"))) ||
          !(await App.ensureRecentAuth()) ||
          !active()
        )
          return;
        await request("/api/admin/backups/trash/" + encodeURIComponent(handle) + "/restore", {
          method: "POST",
          body: {}
        });
        if (!active()) return;
        trashNotice.replaceChildren();
        note(App.t("frontend.trash.local_backup_returned"));
        refreshLocalTrash();
        await syncInventory();
      } catch (error) {
        if (active()) note(error.message, true);
      } finally {
        control.disabled = false;
      }
    }
    async function verifyLocalBackup(id, control) {
      control.disabled = true;
      try {
        await request("/api/admin/backups/" + encodeURIComponent(id) + "/verify", { method: "POST", body: {} });
        if (!active()) return;
        App.toast(App.t("frontend.system.mongodb_source_and_runtime_archives_verified_successfully_in_isol"));
        await syncInventory();
      } catch (error) {
        if (active()) App.toast(error.message, true);
      } finally {
        control.disabled = false;
      }
    }
    if (hasGrant("trash.read")) {
      const trashSection = node("details", "", "card border p-4 mb-4");
      trashSection.dataset.localBackupTrash = "";
      trashSection.append(node("summary", App.t("frontend.trash.local_backup_trash"), "fw-semibold cursor-pointer"));
      const trashList = node("div", "", "mt-3");
      const trashMore = button(
        App.t("login_security.refresh"),
        () => loadTrash(!trashCursor),
        "btn btn-sm btn-light-primary mt-2"
      );
      const selection = window.backupTrashControls({
        list: trashList,
        more: trashMore,
        active,
        canRestore: canRestoreTrash,
        allowed: (canWrite || hasGrant("backups.delete")) && hasGrant("trash.write"),
        request,
        signal: controller.signal,
        reload: () => Promise.all([loadTrash(true), syncInventory()]),
        onPurged: syncInventory
      });
      let trashCursor = null,
        trashRequest = null,
        trashLoaded = false;
      async function loadTrash(reset) {
        if (!active() || (trashRequest && !reset)) return;
        trashRequest?.abort();
        const loading = new AbortController();
        trashRequest = loading;
        trashMore.disabled = true;
        try {
          const data = await read(
            "/api/admin/backups/trash?" +
              new URLSearchParams({ limit: "10", ...(!reset && trashCursor ? { cursor: trashCursor } : {}) }),
            { signal: AbortSignal.any([controller.signal, loading.signal]) }
          );
          if (loading.signal.aborted) return;
          if (reset) trashList.replaceChildren();
          trashLoaded = true;
          trashCursor = data.nextCursor;
          for (const item of data.items) {
            const row = node(
              "div",
              "",
              "d-flex flex-wrap align-items-center justify-content-between gap-2 border-bottom py-2"
            );
            row.append(node("span", item.id + " · " + formatted(item.deletedAt), "text-break"));
            if (!item.purgePending && canRestoreTrash) {
              const restoreButton = button(
                App.t("admin.restore"),
                () => restoreLocalBackup(item.handle, restoreButton),
                "btn btn-sm btn-light-primary"
              );
              restoreButton.dataset.localBackupRestore = "";
              row.append(restoreButton);
            }
            if (item.purgePending)
              row.append(node("span", App.t("frontend.trash.backup_purge_pending"), "text-warning"));
            selection.add(row, item);
            trashList.append(row);
          }
          if (!trashList.childElementCount)
            trashList.append(
              node("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted")
            );
          selection.loaded(data);
          trashMore.textContent = App.t(trashCursor ? "frontend.trash.local_backup_more" : "login_security.refresh");
        } catch (error) {
          if (active() && !loading.signal.aborted) note(error.message, true);
        } finally {
          if (trashRequest === loading) {
            trashRequest = null;
            trashMore.disabled = false;
          }
        }
      }
      refreshLocalTrash = () => {
        trashLoaded = false;
        if (trashSection.open) void loadTrash(true);
        else trashRequest?.abort();
      };
      trashSection.addEventListener("toggle", () => {
        if (trashSection.open && !trashLoaded) void loadTrash(true);
      });
      const previewStatus = node("p", "", "text-muted small text-break");
      const previewButton = button(
        App.t("frontend.trash.retention_preview"),
        async () => {
          previewButton.disabled = true;
          try {
            const data = await read("/api/admin/backups/trash-retention?kind=local");
            if (!active()) return;
            previewStatus.textContent =
              App.t("frontend.trash.retention_preview_result", {
                mode: data.mode,
                days: data.days,
                scanned: data.scanned,
                eligible: data.ageEligible,
                pending: data.pendingManual
              }) +
              (!data.valid || !data.supported || data.truncated
                ? " · " + App.t("frontend.trash.retention_preview_blocked")
                : "");
          } catch (error) {
            if (active()) note(error.message, true);
          } finally {
            previewButton.disabled = false;
          }
        },
        "btn btn-sm btn-light-primary mb-2"
      );
      previewButton.dataset.localBackupRetentionPreview = "";
      previewStatus.dataset.localBackupRetentionResult = "";
      trashSection.append(
        node("p", App.t("frontend.trash.local_backup_note"), "text-muted mt-3"),
        previewButton,
        previewStatus,
        selection.bar,
        trashList,
        trashMore
      );
      panes.trash.append(trashSection);
      center.disclosure("trash", trashSection);
    }
    async function offsiteSettings() {
      const host = panes.offsite;
      host.replaceChildren(node("p", t("loading"), "text-muted"));
      try {
        const offsiteHost = node("div");
        await window.renderOffsiteSettings(offsiteHost, vi, {
          formatBytes,
          canWrite,
          hasGrant,
          isActive: active,
          onCleanup: cleanup => {
            backupOffsiteCleanup = cleanup;
          },
          request: async (url, options = {}) => {
            if (["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase()))
              return { data: await read(url, options) };
            const data = await request(url, options);
            if (active() && (options.method === "PUT" || url.endsWith("/import"))) void syncInventory();
            return { data };
          }
        });
        if (!active()) return;
        host.replaceChildren(...offsiteHost.childNodes);
        center.disclosure("offsite", host.querySelector("details"));
      } catch (error) {
        if (active()) host.replaceChildren(node("p", error.message, "text-break"), button(t("retry"), offsiteSettings));
      }
    }
    void offsiteSettings();
    const archiveLabels = {
      pinned: App.t("backup_library.pinned"),
      newest: App.t("frontend.trash.local_backup_protected_newest"),
      verified: App.t("frontend.trash.local_backup_protected_verified"),
      recoveryJob: App.t("frontend.trash.local_backup_protected_recovery"),
      verification: App.t("frontend.trash.local_backup_replacement_unverified"),
      cluster: App.t("admin.backup_single_node_required")
    };
    const appendItems = (items, { target }) => {
      for (const item of items) {
        const row = document.createElement("tr");
        row.dataset.backupItem = item.id;
        const identity = node("div", "", "backup-identity");
        const origin = centerLabel("origin_" + (item.origin || "other"));
        const source = node("div", "", "d-flex align-items-center gap-2 flex-wrap");
        source.append(node("span", origin, "fw-bold"));
        if (item.releaseSha) {
          const sha = node("span", item.releaseSha.slice(0, 12), "font-monospace text-muted fs-8");
          sha.title = item.releaseSha;
          source.append(sha);
        }
        identity.append(source, node("div", item.id, "backup-id"));
        if (item.reason && !["manual", "scheduled"].includes(item.reason))
          identity.append(node("div", item.reason, "backup-reason"));
        const proof = item.evidence;
        const checked = proof?.recoveryReady && proof.isolated;
        const verification = node("div");
        const status = node(
          "span",
          centerLabel(checked ? "checked" : proof ? "changed" : "unknown"),
          "badge " + (checked ? "badge-light-success" : "badge-light-warning")
        );
        verification.append(status);
        if (proof?.checkedAt)
          verification.append(
            node(
              "div",
              formatted(proof.checkedAt) + (proof.credentials && checked ? " · " + centerLabel("decrypt_ok") : ""),
              "text-muted fs-8 mt-1 text-break"
            )
          );
        const archiveBlock = item.archiveBlock;
        if (archiveBlock) {
          const protection = node("div", archiveLabels[archiveBlock.reason], "text-muted fs-8");
          protection.dataset.localBackupProtection = "";
          protection.prepend(icon("lock-2"));
          identity.append(protection);
        }
        cell(row, identity).dataset.tableExport = item.id;
        const created = node("div", item.createdAt ? App.siteTime.formatDate(item.createdAt) : "—", "fw-semibold");
        if (item.createdAt) created.append(node("div", App.siteTime.formatTime(item.createdAt), "backup-time"));
        cell(row, created).dataset.tableExport = item.createdAt || "";
        cell(row, formatBytes(item.sizeBytes)).dataset.tableExport = String(item.sizeBytes ?? "");
        cell(row, verification);
        const downloadArchive = async () => {
          try {
            if (!(await App.ensureRecentAuth()) || !active() || !row.isConnected) return;
            const link = document.createElement("a");
            link.href = "/api/admin/backups/" + encodeURIComponent(item.id) + "/download";
            link.download = "";
            link.click();
          } catch (error) {
            if (active()) note(error.message, true);
          }
        };
        let actions;
        actions = App.actionMenu(
          [
            {
              label: words.inspect,
              readOnly: true,
              action: async () => {
                try {
                  const info = await read("/api/admin/backups/" + encodeURIComponent(item.id) + "/inspect");
                  if (!active()) return;
                  const record = node("section");
                  const grid = node("dl", "", "row g-3");
                  const cells = [
                    [App.t("backup_recovery.backup"), info.id || item.id],
                    [words.time, formatted(item.createdAt)],
                    [App.t("frontend.core_platform.size"), formatBytes(item.sizeBytes)],
                    [App.t("backup_recovery.target"), info.recovery?.application?.release?.releaseSha || "—"],
                    [
                      App.t("backup_recovery.status"),
                      App.t(
                        info.verification?.result?.success ? "backup_recovery.verified" : "backup_recovery.unverified"
                      )
                    ],
                    [
                      App.t("backup_recovery.provenance"),
                      App.t(info.provenance?.trusted ? "backup_recovery.trusted" : "backup_recovery.untrusted")
                    ]
                  ];
                  for (const [label, value] of cells) {
                    const col = node("div", "", "col-12 col-md-6");
                    col.append(node("dt", label, "text-muted fs-7"), node("dd", value, "fw-semibold text-break"));
                    grid.append(col);
                  }
                  record.append(grid);
                  if (info.collections?.length) {
                    const entries = node("ul", "", "list-group");
                    for (const collection of info.collections) {
                      const entry = node("li", "", "list-group-item d-flex flex-wrap justify-content-between gap-2");
                      entry.append(
                        node("span", collection.name, "text-break"),
                        node("span", String(collection.documents))
                      );
                      entries.append(entry);
                    }
                    record.append(node("h3", App.t("admin_p0.backup_collections"), "fs-5"), entries);
                  }
                  panel.append(record);
                  App.editors.open(record, {
                    record: true,
                    title: words.inspect,
                    trigger: actions.querySelector("button"),
                    onClose: () => record.remove()
                  });
                } catch (error) {
                  if (active() && error.name !== "AbortError") note(error.message, true);
                }
              }
            },
            {
              label: App.t("backup_recovery.restore"),
              grant: "backups.restore",
              action: async () => {
                try {
                  await window.openBackupRestore(item.id, { request, active });
                } catch (error) {
                  if (active()) App.toast(error.message, true);
                }
              }
            },
            {
              grant: "backups.verify",
              label: App.t("frontend.system.verify_isolated_restore"),
              action: (_event, control) => verifyLocalBackup(item.id, control)
            },
            {
              label: App.t("frontend.system.upload_offsite"),
              action: async () => {
                try {
                  await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/offsite", {
                    method: "POST",
                    body: {}
                  });
                  if (active()) App.toast(App.t("frontend.system.encrypted_snapshot_uploaded"));
                } catch (error) {
                  if (active()) App.toast(error.message, true);
                }
              }
            },
            hasGrant("backups.download") && {
              grant: "backups.download",
              label: App.t("addons.public_note_download"),
              action: downloadArchive
            },
            { divider: true },
            archiveBlock?.verifyId && {
              label: App.t("frontend.trash.local_backup_verify_replacement"),
              grant: "backups.verify",
              trashRequired: true,
              action: (_event, control) => verifyLocalBackup(archiveBlock.verifyId, control)
            },
            !archiveBlock && {
              label: App.t("frontend.trash.local_backup_move"),
              grant: "backups.delete",
              trashRequired: true,
              danger: true,
              action: async (_event, control) => {
                control.disabled = true;
                try {
                  if (
                    !hasGrant("trash.write") ||
                    !(await App.confirm(App.t("frontend.trash.local_backup_confirm") + "\n" + item.id)) ||
                    !(await App.ensureRecentAuth()) ||
                    !active()
                  )
                    return;
                  const result = await request("/api/admin/backups/" + encodeURIComponent(item.id), {
                    method: "DELETE"
                  });
                  if (!active()) return;
                  const message = node("span", App.t("frontend.trash.moved_to_trash") + " · " + item.id);
                  message.setAttribute("role", "status");
                  trashNotice.replaceChildren(message);
                  if (canRestoreTrash) {
                    const undo = button(
                      App.t("frontend.trash.local_backup_undo"),
                      () => restoreLocalBackup(result.handle, undo),
                      "btn btn-sm btn-light-primary"
                    );
                    undo.dataset.localBackupUndo = "";
                    trashNotice.append(undo);
                  }
                  refreshLocalTrash();
                  await syncInventory();
                } catch (error) {
                  if (active()) {
                    note(error.message, true);
                    await syncInventory();
                  }
                } finally {
                  control.disabled = false;
                }
              }
            }
          ].filter(
            item =>
              item &&
              (!item.trashRequired || hasGrant("trash.write")) &&
              (canWrite || item.readOnly || (item.grant && hasGrant(item.grant)))
          ),
          { label: words.actions }
        );

        cell(row, actions);
        target.append(row);
      }
    };
    backupInfinite = App.ui.dataTable({
      tableId: "admin.local-backups",
      exportColumns: [0, 1, 2],
      search: true,
      searchLabel: t("search"),
      query: initial.query,
      target: body,
      mode: "cursor",
      isActive: active,
      fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
        const query = new URLSearchParams({ limit, q: filters.q || "", trashAvailability: "1" });
        for (const key of Object.keys(controls)) if (filters[key]) query.set(key, filters[key]);
        if (numbered) query.set("page", page);
        else if (cursor) query.set("cursor", cursor);
        return read("/api/admin/backups?" + query, { signal });
      },
      append: appendItems
    });
    const search = viewport.parentNode.querySelector('input[type="search"]');
    if (search) {
      const holder = node("label", "", "backup-search");
      holder.append(icon("magnifier"), search);
      center.localTools.prepend(holder);
    }
    await backupInfinite.ready;
  }

  return {
    views: {
      backups: async () => {
        const generation = backupGeneration;
        await loadScripts([
          "/api/admin/assets/js/admin-operations.js",
          "/api/admin/assets/js/admin-release-progress.js",
          "/api/admin/assets/js/admin-backup-center.js",
          "/api/admin/assets/js/backup-recovery.js"
        ]);
        if (generation === backupGeneration && ctx.isActive("backups")) return backups();
      }
    },
    cleanup() {
      backupRecoveryCleanup?.();
      backupRecoveryCleanup = null;
      backupOffsiteCleanup?.();
      backupOffsiteCleanup = null;
      backupGeneration += 1;
      backupController?.abort();
      backupController = null;
      backupInfinite?.destroy();
      backupInfinite = null;
    }
  };
});
