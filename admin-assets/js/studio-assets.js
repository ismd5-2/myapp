"use strict";

window.renderStudioAssets = ({ active, allowed, button, content, el, field, reads, render, run }) => {
  const chooser = el("div", "", "mb-4");
  const file = el("input", "", "form-control");
  file.type = "file";
  file.setAttribute("aria-label", App.t("frontend.layout_editor.upload_images_fonts_videos_or_files"));
  if (!allowed("layout.code")) file.accept = ".png,.jpg,.jpeg,.gif,.webp,.avif,.ico";
  file.disabled = !allowed("layout.write");
  chooser.append(file);
  field(App.t("frontend.layout_editor.upload_images_fonts_videos_or_files"), chooser);
  const selection = App.media.upload(chooser, {
    input: file,
    maxFiles: App.adminEditorUnlimited ? 0 : 5,
    maxBytes: App.adminEditorUnlimited ? 0 : 10 * 1024 * 1024
  });
  const uploadButton = button(App.t("frontend.layout_editor.upload"), async () => {
    if (!allowed("layout.write") || !active()) return;
    uploadButton.setAttribute("data-kt-indicator", "on");
    uploadButton.setAttribute("aria-busy", "true");
    try {
      let failures = 0;
      for (const f of selection.files()) {
        try {
          selection.progress(f, 0, App.t("ui_media.uploading"));
          if (!active()) return;
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            const abort = () => {
              reader.abort();
              reject(new DOMException("Aborted", "AbortError"));
            };
            reads.signal.addEventListener("abort", abort, { once: true });
            const release = () => reads.signal.removeEventListener("abort", abort);
            reader.onload = () => {
              release();
              resolve(String(reader.result).split(",")[1]);
            };
            reader.onerror = () => {
              release();
              reject(new Error(App.t("ui_media.read_failed")));
            };
            reader.readAsDataURL(f);
          });
          if (!active()) return;
          const result = (
            await App.request("/api/admin/site-assets", { method: "POST", body: { name: f.name, base64 } })
          ).data;
          if (!active()) return;
          selection.remove(f);
          App.toast(result.url);
        } catch (error) {
          if (error.name === "AbortError" || !active()) return;
          failures++;
          selection.progress(f, 0, error.message);
        }
      }
      if (failures) App.toast(App.t("nc.upload_partial", { count: failures }), true);
      else if (active()) render();
    } finally {
      uploadButton.removeAttribute("data-kt-indicator");
      uploadButton.removeAttribute("aria-busy");
    }
  });
  uploadButton.dataset.ui5Upload = "1";
  uploadButton.textContent = "";
  const uploadLabel = el("span", App.t("frontend.layout_editor.upload"), "indicator-label");
  const uploadProgress = el("span", App.t("ui_media.uploading"), "indicator-progress");
  uploadProgress.append(el("span", "", "spinner-border spinner-border-sm align-middle ms-2"));
  uploadButton.append(uploadLabel, uploadProgress);
  uploadButton.disabled = !allowed("layout.write");
  content.append(uploadButton);
  selection.bindAction(uploadButton, { label: App.t("nc.upload_all") });
  if (allowed("trash.read")) {
    const trashHost = el("details", "", "border rounded p-3 mt-4");
    trashHost.append(el("summary", App.t("frontend.trash.media_trash"), "fw-semibold cursor-pointer"));
    const trashBody = el("div", "", "mt-3");
    const previewStatus = el("p", "", "text-muted small text-break");
    const previewButton = el("button", App.t("frontend.trash.retention_preview"), "btn btn-sm btn-light-primary");
    previewButton.type = "button";
    previewButton.dataset.mediaRetentionPreview = "";
    previewStatus.dataset.mediaRetentionResult = "";
    previewButton.onclick = () =>
      run(async () => {
        previewButton.disabled = true;
        try {
          const { data } = await App.request("/api/admin/site-assets/trash-retention");
          if (!active()) return;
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
        } finally {
          previewButton.disabled = false;
        }
      });
    trashHost.append(
      el("p", App.t("frontend.trash.media_note"), "text-muted fs-7"),
      previewButton,
      previewStatus,
      trashBody
    );
    trashHost.addEventListener("toggle", () => {
      if (!trashHost.open) return;
      void run(async () => {
        const result = await App.request("/api/admin/site-assets/trash");
        if (!active()) return;
        trashBody.replaceChildren();
        for (const item of result.data) {
          const row = el(
            "div",
            "",
            "d-flex flex-wrap gap-2 align-items-center justify-content-between border-bottom py-2"
          );
          row.append(el("span", item.name + " · " + App.formatDateTime(item.deletedAt), "text-break"));
          if (item.state && ["archiving", "restoring", "purging"].includes(item.state))
            row.append(el("span", App.t("frontend.trash.media_pending"), "text-warning fs-7"));
          if (item.restorable && allowed("trash.write") && allowed("layout.write")) {
            const restore = el("button", App.t("admin.restore"), "btn btn-sm btn-light-primary");
            restore.type = "button";
            restore.onclick = () =>
              run(async () => {
                if (
                  !(await App.confirm(App.t("frontend.trash.media_restore"))) ||
                  !(await App.ensureRecentAuth()) ||
                  !active()
                )
                  return;
                await App.request("/api/admin/site-assets/trash/" + encodeURIComponent(item.id) + "/restore", {
                  method: "POST",
                  body: {}
                });
                render();
              });
            row.append(restore);
          }
          if (item.purgeAllowed && allowed("trash.write") && allowed("layout.write")) {
            const purge = el("button", App.t("frontend.trash.delete_forever"), "btn btn-sm btn-light-danger");
            purge.type = "button";
            purge.onclick = () =>
              run(async () => {
                if (
                  !(await App.confirm(
                    App.t("frontend.trash.delete_forever_this_cannot_be_undone") + "\n" + item.name
                  )) ||
                  !(await App.ensureRecentAuth()) ||
                  !active()
                )
                  return;
                purge.disabled = true;
                try {
                  await App.request("/api/admin/site-assets/trash/" + encodeURIComponent(item.id) + "/purge", {
                    method: "POST",
                    body: { confirm: "PURGE " + item.id }
                  });
                  render();
                } finally {
                  purge.disabled = false;
                }
              });
            row.append(purge);
          }
          trashBody.append(row);
        }
        if (!trashBody.childElementCount)
          trashBody.append(
            el("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted")
          );
      });
    });
    content.append(trashHost);
  }
  App.request("/api/admin/site-assets")
    .then(result => {
      if (!active()) return;
      for (const item of result.data) {
        const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-3 gap-3");
        row.append(el("code", item.url));
        row.append(
          App.actionMenu(
            [
              {
                label: App.t("frontend.layout_editor.copy_url"),
                action: () =>
                  run(async () => {
                    await App.copyText(item.url, { isActive: active });
                  })
              },
              { label: App.t("frontend.core_platform.open"), href: item.url, target: "_blank" },
              { divider: true },
              {
                label: App.t("frontend.trash.media_move"),
                danger: true,
                action: () =>
                  run(async () => {
                    if (
                      !allowed("trash.write") ||
                      !allowed("layout.write") ||
                      !(await App.confirm(App.t("frontend.trash.media_confirm"))) ||
                      !(await App.ensureRecentAuth()) ||
                      !active()
                    )
                      return;
                    await App.request("/api/admin/site-assets/" + encodeURIComponent(item.name), {
                      method: "DELETE"
                    });
                    render();
                  })
              }
            ],
            { label: App.t("login_security.actions") }
          )
        );
        content.append(row);
      }
    })
    .catch(error => {
      if (active()) App.toast(error.message, true);
    });

  return selection;
};
