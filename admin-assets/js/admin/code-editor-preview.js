"use strict";

// Each editor owns its preview subscription. Drafts and publication stay with the editor.
window.createCodeEditorPreview = ({
  App,
  node,
  t,
  base,
  workspace,
  request,
  mutate,
  hasGrant,
  addAction,
  signal,
  alive
}) => {
  let previewStatus = {},
    previewControls,
    previewStart,
    previewOpen,
    previewStop,
    previewRetry,
    previewDetails,
    previewExpiry,
    previewBeside,
    previewSize,
    previewFiles,
    previewMethod,
    previewClient;
  const previewScreens = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
  function leavePreview() {
    if (!previewClient) return;
    const client = previewClient;
    previewClient = null;
    // COOP separates the window handles. Revoke this page's grants on
    // the server instead of relying on cross-origin window access.
    void request(base + "/preview/leave", { method: "POST", body: { client }, keepalive: true }).catch(() => {});
  }
  function onPreviewSocket(value) {
    if (value && (value.workspace || "") === workspace) onPreview(value);
  }
  function onPreview(value) {
    if (!alive()) return;
    clearTimeout(previewExpiry);
    if (value.status && value.status !== "stopped" && Number.isSafeInteger(value.expiresAt)) {
      const expiry = { enabled: true, status: "expired" };
      const remaining = value.expiresAt - Date.now();
      if (remaining <= 0) value = expiry;
      else previewExpiry = setTimeout(() => onPreview(expiry), remaining);
    }
    previewStatus = value;
    if (!previewControls) return;
    const active = value.status && !["stopped", "expired"].includes(value.status);
    previewStart.classList.toggle("d-none", Boolean(active));
    const openable = active && Boolean(value.revision && (value.status === "ready" || value.previousRestored));
    for (const el of [previewOpen, previewBeside, previewSize]) el.classList.toggle("d-none", !openable);
    if (!active) previewClient = null;
    previewMethod.textContent = !navigator.onLine
      ? t("preview_offline")
      : value.previousRestored
        ? t("preview_prior")
        : active && value.update
          ? t("preview_" + value.update + (value.status === "ready" ? "_done" : ""))
          : "";
    previewFiles.replaceChildren();
    previewFiles.hidden = !active || !value.pending?.length;
    if (!previewFiles.hidden) {
      previewFiles.append(
        node("summary", t("preview_review_pending") + " (" + value.pending.length + ")", "fw-semibold")
      );
      const list = node("ul", "", "overflow-auto mt-2 text-break");
      list.style.maxHeight = "180px";
      for (const name of value.pending) list.append(node("li", name));
      previewFiles.append(list);
    }
    previewStop.classList.toggle("d-none", !active);
    previewRetry.classList.toggle("d-none", value.status !== "failed");
    previewDetails.textContent = active
      ? [
          t(value.error?.startsWith("preview_") ? value.error : "preview_" + (value.error || value.status)),
          value.baseSha?.slice(0, 12),
          value.revision?.slice(0, 12)
        ]
          .filter(Boolean)
          .join(" · ")
      : value.status === "expired"
        ? t("preview_expired")
        : "";
  }
  const previewRequest = action => mutate("preview/" + action, {});
  const previewSetupPath = base + "/preview/setup";
  const previewSetupSteps = [
    "account",
    "host",
    "dns",
    "resolution",
    "images",
    "certificate",
    "gateway",
    "https",
    "access"
  ];
  const previewSetupRunning = setup => ["queued", "running", "retry"].includes(setup.status);
  async function finishPreviewSetup(notifyReady) {
    const current = await request(base + "/preview", { signal });
    if (!alive()) return;
    onPreview(current);
    if (!current.enabled) return App.toast(t("preview_setup_saved_unavailable"), true);
    if (notifyReady) App.toast(t("preview_setup_completed"));
    else {
      const next = await previewRequest("start");
      if (next) onPreview(next);
    }
  }
  async function startPreview() {
    const current = await request(base + "/preview", { signal });
    if (!alive()) return;
    onPreview(current);
    if (!current.enabled) return showPreviewSetup();
    if (current.status === "ready") return openPreview();
    const value = await previewRequest("start");
    if (value) onPreview(value);
  }
  async function showPreviewSetup(initial) {
    let setup = initial || (await request(previewSetupPath, { signal }));
    if (!alive()) return;
    if (setup.status === "completed") return finishPreviewSetup(false);
    const content = node("div", "", "text-start");
    const message = node("p", "", "mb-3");
    message.setAttribute("role", "status");
    const list = node("ol", "", "ps-5 mb-0");
    content.append(message, list);
    let timer,
      visible = false;
    const stopPoll = () => {
      visible = false;
      clearTimeout(timer);
    };
    signal.addEventListener("abort", stopPoll, { once: true });
    function renderProgress() {
      const running = previewSetupRunning(setup);
      message.textContent = t(
        setup.error ||
          (running ? "preview_setup_queued" : setup.automatic ? "preview_setup_details" : "preview_setup_dns")
      );
      list.replaceChildren();
      if (!setup.status) return;
      const current = previewSetupSteps.indexOf(setup.step);
      previewSetupSteps.forEach((step, index) => {
        const state =
          index < current
            ? "done"
            : index > current
              ? "waiting"
              : setup.status === "failed"
                ? "failed"
                : setup.status === "retry"
                  ? "retry"
                  : "running";
        const row = node("li", "", "mb-2");
        row.dataset.previewStep = step;
        row.dataset.previewStepState = state;
        row.append(
          node("span", t("preview_step_" + step)),
          document.createTextNode(" · "),
          node("strong", t("preview_step_status_" + state))
        );
        list.append(row);
      });
    }
    async function poll() {
      if (!visible || !alive()) return;
      try {
        const value = await request(previewSetupPath, { signal });
        if (!visible || !alive()) return;
        setup = value;
        if (setup.status === "completed") {
          window.Swal.close();
          await finishPreviewSetup(true);
          return;
        }
        renderProgress();
        if (!previewSetupRunning(setup)) {
          window.Swal.update({ showConfirmButton: setup.automatic });
          return;
        }
      } catch (error) {
        if (!visible || !alive() || error?.name === "AbortError") return;
        message.textContent = t("preview_setup_progress_unavailable");
      }
      if (visible) timer = setTimeout(poll, 3500);
    }
    renderProgress();
    const choice = await window.Swal.fire({
      titleText: t("preview_setup_title"),
      html: content,
      showConfirmButton: setup.automatic && !previewSetupRunning(setup),
      confirmButtonText: t("preview_setup_auto"),
      showDenyButton: true,
      denyButtonText: t("preview_setup_manual"),
      showCancelButton: true,
      cancelButtonText: t("preview_setup_cancel"),
      didOpen() {
        if (!alive()) return;
        visible = true;
        if (previewSetupRunning(setup)) timer = setTimeout(poll, 900);
      },
      willClose() {
        stopPoll();
        signal.removeEventListener("abort", stopPoll);
      }
    });
    if (!alive()) return;
    if (choice.isDenied) {
      const steps = node("ol", "", "text-start");
      for (const step of ["dns", "host", "verify"]) steps.append(node("li", t("preview_manual_" + step)));
      const manual = node("div");
      manual.append(steps);
      if (
        typeof setup.repository === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(setup.repository)
      ) {
        const guide = node("a", t("preview_manual_guide"));
        guide.href = "https://github.com/" + setup.repository + "/blob/main/DEPLOYMENT.md#code-editor-live-preview";
        guide.target = "_blank";
        guide.rel = "noopener noreferrer";
        manual.append(guide);
      }
      await window.Swal.fire({ titleText: t("preview_setup_manual"), html: manual });
    }
    if (choice.isConfirmed) {
      const next = await previewRequest("setup");
      if (next && alive()) await showPreviewSetup(next);
    }
  }
  async function stopPreview() {
    const value = await previewRequest("stop");
    if (value) onPreview(value);
  }
  async function openPreview(beside = false) {
    if (!navigator.onLine) return App.toast(t("preview_offline"), true);
    const size = beside ? previewSize.value : "auto";
    const origin = previewStatus.origin;
    if (!origin || !previewStatus.revision) return App.toast(t("preview_not_ready"), true);
    let features;
    if (beside) {
      const [w, h] = previewScreens[size];
      const width = Math.min(w + 24, Math.floor(screen.availWidth * 0.52)),
        height = Math.min(h + 96, screen.availHeight);
      const left = (screen.availLeft || 0) + screen.availWidth - width;
      features = [
        "popup=yes",
        "resizable=yes",
        "scrollbars=yes",
        "width=" + width,
        "height=" + height,
        "left=" + left,
        "top=" + (screen.availTop || 0)
      ].join(",");
    }
    const popup = window.open("", "_blank", features);
    if (!popup) return App.toast(t("preview_popup_blocked"), true);
    try {
      previewClient ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      const client = previewClient;
      const value = await mutate("preview/ticket", { client });
      if (!alive() || !navigator.onLine || previewClient !== client || value?.origin !== origin || popup.closed) {
        popup.close();
        return;
      }
      const form = popup.document.createElement("form");
      form.method = "POST";
      form.action = origin + "/__editor-preview/session";
      const field = popup.document.createElement("input");
      field.type = "hidden";
      field.name = "ticket";
      field.value = value.ticket;
      const mode = popup.document.createElement("input");
      mode.type = "hidden";
      mode.name = "size";
      mode.value = size;
      form.append(field, mode);
      popup.document.body.append(form);
      popup.opener = null;
      form.submit();
    } catch {
      popup.close();
      App.toast(t("preview_unavailable"), true);
    }
  }
  function loadPreview() {
    if (!hasGrant("capacity.write")) return;
    void request(base + "/preview", { signal })
      .then(value => {
        if (alive()) onPreview(value);
      })
      .catch(error => {
        if (alive() && [401, 403].includes(error.status)) onPreview({});
      });
  }

  // Reserve the space while Monaco, the conflict list and the release header settle.
  // Otherwise an early tap on a phone can land on a different action mid-layout.
  previewControls = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-3 invisible");
  previewStart = addAction(previewControls, "preview_start", startPreview);
  previewSize = node("select", "", "form-select form-select-sm w-auto mw-100");
  previewSize.dataset.editorPreviewSize = "1";
  previewSize.setAttribute("aria-label", t("preview_size"));
  for (const [name, [width, height]] of Object.entries(previewScreens)) {
    const option = node("option", t("preview_" + name) + " · " + width + " × " + height);
    option.value = name;
    previewSize.append(option);
  }
  previewSize.value = innerWidth >= 1200 ? "desktop" : "phone";
  previewControls.append(previewSize);
  previewBeside = addAction(previewControls, "preview_beside", () => openPreview(true));
  previewBeside.title = t("preview_separate");
  previewOpen = addAction(previewControls, "preview_open", () => openPreview());
  previewStop = addAction(previewControls, "preview_stop", stopPreview);
  previewRetry = addAction(previewControls, "preview_retry", startPreview);
  previewDetails = node("span", "", "text-muted fs-7");
  previewDetails.dataset.editorPreviewStatus = "";
  previewDetails.setAttribute("role", "status");
  previewFiles = node("details", "", "w-100 fs-7");
  previewFiles.dataset.editorPreviewPending = "1";
  previewMethod = node("span", "", "text-muted text-break fs-7");
  previewMethod.dataset.editorPreviewRefresh = "1";
  previewControls.append(previewDetails, previewMethod, previewFiles);
  window.addEventListener("offline", () => onPreview(previewStatus), { signal });
  window.addEventListener("online", loadPreview, { signal });
  window.addEventListener("pagehide", leavePreview, { signal });
  onPreview({});
  App.socket?.on("code-editor:preview", onPreviewSocket);
  App.socket?.on("connect", loadPreview);
  signal.addEventListener(
    "abort",
    () => {
      leavePreview();
      clearTimeout(previewExpiry);
      App.socket?.off("code-editor:preview", onPreviewSocket);
      App.socket?.off("connect", loadPreview);
    },
    { once: true }
  );
  loadPreview();
  return {
    controls: previewControls,
    get status() {
      return previewStatus;
    }
  };
};
