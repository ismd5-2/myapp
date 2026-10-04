/** System update manager UI. Initial snapshot followed by incremental updates. */
window.renderSystemUpdates = (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
  const socket = window.App?.socket;
  let disposed = false;
  let state = {};
  let currentJobId = null;

  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const short = value => String(value || "").slice(0, 8) || "—";
  const date = value => (value ? new Date(value).toLocaleString(vi ? "vi-VN" : "en-US") : "—");
  const isRunning = data => ["queued", "running"].includes(data?.state?.status);
  const request = (path, options) => App.request("/api/admin/system/updates" + path, options);

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const title = node("div");
  title.append(
    node("h2", t("Quản lý cập nhật", "Update management"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Kiểm tra phiên bản mới, theo dõi triển khai và quay lại phiên bản gần đây.",
        "Check for new versions, follow deployments and roll back to a recent version."
      ),
      "text-muted"
    )
  );
  const actions = node("div", "", "d-flex flex-wrap gap-2");
  const checkButton = node("button", t("Kiểm tra cập nhật", "Check for updates"), "btn btn-sm btn-light-primary");
  checkButton.type = "button";
  const deployButton = node("button", t("Cập nhật ngay", "Deploy update"), "btn btn-sm btn-primary");
  deployButton.type = "button";
  actions.append(checkButton, deployButton);
  header.append(title, actions);

  const unavailable = node("div", "", "alert alert-warning d-none mb-5");
  const summary = node("div", "", "row g-4 mb-5");

  const progressCard = node("div", "", "card border mb-5");
  const progressBody = node("div", "", "card-body");
  progressCard.append(progressBody);

  const changesCard = node("div", "", "card border mb-5");
  const changesBody = node("div", "", "card-body");
  changesCard.append(changesBody);

  const versionsCard = node("div", "", "card border mb-5");
  const versionsBody = node("div", "", "card-body");
  versionsCard.append(versionsBody);

  const historyCard = node("div", "", "card border");
  const historyBody = node("div", "", "card-body");
  historyCard.append(historyBody);

  panel.replaceChildren(header, unavailable, summary, progressCard, changesCard, versionsCard, historyCard);

  const summaryRefs = {};
  const makeSummaryCard = (key, label) => {
    const col = node("div", "", "col-md-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4");
    const value = node("div", "—", "fs-3 fw-bold text-gray-900");
    const sub = node("div", "", "text-muted fs-8 mt-1 text-break");
    body.append(value, node("div", label, "text-muted fw-semibold fs-7 mt-1"), sub);
    card.append(body);
    col.append(card);
    summaryRefs[key] = { value, sub };
    return col;
  };

  summary.append(
    makeSummaryCard("current", t("Phiên bản hiện tại", "Current version")),
    makeSummaryCard("latest", t("Bản mới nhất", "Latest version")),
    makeSummaryCard("behind", t("Số commit chênh lệch", "Commits behind")),
    makeSummaryCard("checked", t("Lần kiểm tra", "Last checked"))
  );

  const badge = (text, color) => node("span", text, "badge badge-light-" + color);

  const progressTitle = node("h3", t("Trạng thái triển khai", "Deployment status"), "fw-bold mb-4");
  const progressEmpty = node("div", t("Chưa có tác vụ cập nhật.", "No update job has run yet."), "text-muted");
  const progressJob = node("div", "", "d-none");
  const progressTop = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3");
  const progressName = node("div", "", "fw-bold text-gray-900");
  const progressBadge = badge("", "primary");
  progressTop.append(progressName, progressBadge);
  const progressWrap = node("div", "", "progress h-8px mt-4");
  const progressBar = node("div", "", "progress-bar bg-primary");
  progressWrap.append(progressBar);
  const progressMessage = node("div", "", "text-muted fs-7 mt-2");
  const progressStarted = node("div", "", "text-muted fs-8 mt-1 text-break");
  const progressDetails = document.createElement("details");
  progressDetails.className = "mt-4 d-none";
  const progressSummary = document.createElement("summary");
  progressSummary.className = "fw-semibold cursor-pointer";
  progressSummary.textContent = t("Xem log triển khai", "View deployment log");
  const progressLog = node("pre", "", "bg-light rounded p-4 mt-3 fs-8 overflow-auto");
  progressLog.style.maxHeight = "320px";
  progressDetails.append(progressSummary, progressLog);
  progressJob.append(progressTop, progressWrap, progressMessage, progressStarted, progressDetails);
  progressBody.append(progressTitle, progressEmpty, progressJob);

  const changesTitle = node("h3", t("Nội dung bản mới", "What's new"), "fw-bold mb-4");
  const changesList = node("div", "", "d-flex flex-column gap-3");
  const changesEmpty = node("div", t("Không có commit mới.", "No new commits."), "text-muted d-none");
  changesBody.append(changesTitle, changesEmpty, changesList);

  versionsBody.append(
    node("h3", t("Phiên bản gần đây", "Recent versions"), "fw-bold mb-1"),
    node(
      "div",
      t(
        "Chỉ các commit gần đây trên nhánh main mới được phép rollback.",
        "Only recent commits from the main branch can be rolled back."
      ),
      "text-muted fs-7 mb-4"
    )
  );
  const versionsEmpty = node("div", t("Chưa có dữ liệu phiên bản.", "No version data."), "text-muted d-none");
  const versionsWrap = node("div", "", "table-responsive");
  const versionsTable = document.createElement("table");
  versionsTable.className = "table table-row-bordered align-middle gy-3";
  const versionsHead = document.createElement("thead");
  const versionsHeadRow = document.createElement("tr");
  for (const label of [t("Version", "Version"), "Commit", t("Nội dung", "Subject"), t("Thời gian", "Time"), ""])
    versionsHeadRow.append(node("th", label, "fw-bold text-muted"));
  versionsHead.append(versionsHeadRow);
  const versionsRows = document.createElement("tbody");
  versionsTable.append(versionsHead, versionsRows);
  versionsWrap.append(versionsTable);
  versionsBody.append(versionsEmpty, versionsWrap);

  const historyTitle = node("h3", t("Lịch sử triển khai", "Deployment history"), "fw-bold mb-4");
  const historyEmpty = node(
    "div",
    t("Chưa có lịch sử triển khai từ trình quản lý này.", "No managed deployment history yet."),
    "text-muted"
  );
  const historyList = node("div", "", "d-flex flex-column gap-3");
  const historyIds = new Set();
  historyBody.append(historyTitle, historyEmpty, historyList);

  const updateControls = () => {
    const ok = state.available !== false;
    unavailable.classList.toggle("d-none", ok);
    unavailable.textContent = ok
      ? ""
      : t(
          "Updater nội bộ chưa được cấu hình hoặc không kết nối được host.",
          "The internal updater is not configured or cannot reach the host."
        );
    checkButton.disabled = !ok || isRunning(state);
    deployButton.disabled = !ok || !state.updateAvailable || state.ci?.verified === false || isRunning(state);
    deployButton.classList.toggle("d-none", !state.updateAvailable);
    for (const button of versionsRows.querySelectorAll("[data-rollback]")) {
      button.disabled = isRunning(state);
    }
  };

  const patchSummary = data => {
    const current = data.current || {};
    const latest = data.latest || {};
    summaryRefs.current.value.textContent = current.version || data.packageVersion || "—";
    summaryRefs.current.sub.textContent = short(current.sha);
    summaryRefs.latest.value.textContent = latest.version || "—";
    summaryRefs.latest.sub.textContent = short(latest.sha);
    summaryRefs.behind.value.textContent = String(data.behind || 0);
    summaryRefs.behind.sub.textContent = data.updateAvailable
      ? t("Có bản cập nhật", "Update available")
      : t("Đã đồng bộ", "Up to date");
    summaryRefs.checked.value.textContent = date(data.checkedAt);
    summaryRefs.checked.sub.textContent = "";
  };

  const patchChanges = items => {
    changesList.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    changesEmpty.classList.toggle("d-none", values.length > 0);
    for (const item of values) {
      const row = node("div", "", "d-flex justify-content-between gap-3 border-bottom pb-3");
      const left = node("div");
      left.append(
        node("div", item.subject || "—", "fw-semibold text-gray-900"),
        node("div", short(item.sha), "text-muted fs-8")
      );
      row.append(left, node("div", date(item.date), "text-muted fs-8 text-end"));
      changesList.append(row);
    }
  };

  const rollback = async item => {
    if (
      !(await App.confirm(
        t(
          "Khôi phục mã nguồn về " +
            short(item.sha) +
            "? Hệ thống sẽ tự tạo backup dữ liệu trước khi rollback và dịch vụ có thể gián đoạn ngắn.",
          "Roll back source to " +
            short(item.sha) +
            "? A data backup will be created first and service may be briefly interrupted."
        )
      ))
    )
      return;
    try {
      if (!(await App.ensureRecentAuth())) return;
      await request("/rollback", { method: "POST", body: { commit: item.sha, confirm: "ROLLBACK" } });
      App.toast(t("Đã bắt đầu rollback.", "Rollback started."));
    } catch (error) {
      App.toast(error.message || t("Không thể rollback.", "Rollback failed."), true);
    }
  };

  const patchVersions = (items, currentSha) => {
    versionsRows.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    versionsEmpty.classList.toggle("d-none", values.length > 0);
    versionsWrap.classList.toggle("d-none", values.length === 0);

    for (const item of values) {
      const tr = document.createElement("tr");
      tr.append(
        node("td", item.version || "—", "fw-semibold"),
        node("td", short(item.sha), "font-monospace fs-8"),
        node("td", item.subject || "—"),
        node("td", date(item.date), "text-muted fs-8")
      );
      const action = document.createElement("td");
      if (item.sha === currentSha) {
        action.append(badge(t("Đang dùng", "Current"), "success"));
      } else {
        const button = node("button", t("Rollback", "Rollback"), "btn btn-sm btn-light-warning");
        button.type = "button";
        button.dataset.rollback = item.sha;
        button.disabled = isRunning(state);
        button.addEventListener("click", () => rollback(item));
        action.append(button);
      }
      tr.append(action);
      versionsRows.append(tr);
    }
  };

  const patchProgress = job => {
    state.state = job || null;
    if (!job) {
      currentJobId = null;
      progressEmpty.classList.remove("d-none");
      progressJob.classList.add("d-none");
      progressDetails.classList.add("d-none");
      progressLog.textContent = "";
      updateControls();
      return;
    }

    const changedJob = currentJobId !== job.id;
    currentJobId = job.id || null;
    if (changedJob) progressLog.textContent = "";

    progressEmpty.classList.add("d-none");
    progressJob.classList.remove("d-none");
    const color = job.status === "success" ? "success" : job.status === "failed" ? "danger" : "primary";
    progressName.textContent =
      (job.action === "rollback" ? t("Rollback", "Rollback") : t("Triển khai", "Deploy")) + " · " + short(job.target);
    progressBadge.className = "badge badge-light-" + color;
    progressBadge.textContent =
      job.status === "success"
        ? t("Thành công", "Success")
        : job.status === "failed"
          ? t("Thất bại", "Failed")
          : t("Đang chạy", "Running");

    const percent = Math.min(100, Math.max(0, Number(job.progress) || 0));
    progressBar.className = "progress-bar bg-" + color;
    progressBar.style.width = percent + "%";
    progressMessage.textContent = (job.message || "") + " · " + percent + "%";
    progressStarted.textContent =
      t("Bắt đầu: ", "Started: ") + date(job.startedAt) + (job.backupId ? " · Backup: " + job.backupId : "");
    updateControls();
  };

  const patchLog = patch => {
    if (!patch || !patch.jobId || patch.jobId !== currentJobId) return;
    const wasAtBottom = progressLog.scrollHeight - progressLog.scrollTop - progressLog.clientHeight < 24;
    if (patch.mode === "append") progressLog.textContent += String(patch.text || "");
    else progressLog.textContent = String(patch.text || "");
    progressDetails.classList.toggle("d-none", !progressLog.textContent);
    if (progressDetails.open && wasAtBottom) progressLog.scrollTop = progressLog.scrollHeight;
  };

  const makeHistoryRow = item => {
    const color = item.status === "success" ? "success" : "danger";
    const row = node("div", "", "border rounded p-4");
    row.dataset.updateHistoryId = String(item.id || "");
    const top = node("div", "", "d-flex flex-wrap justify-content-between gap-3");
    top.append(
      node(
        "div",
        (item.action === "rollback" ? t("Rollback", "Rollback") : t("Triển khai", "Deploy")) +
          " · " +
          short(item.fromCommit) +
          " → " +
          short(item.toCommit),
        "fw-semibold text-gray-900"
      ),
      badge(item.status === "success" ? t("Thành công", "Success") : t("Thất bại", "Failed"), color)
    );
    row.append(top);
    row.append(
      node(
        "div",
        date(item.finishedAt) +
          (item.durationMs ? " · " + Math.round(item.durationMs / 1000) + "s" : "") +
          (item.backupId ? " · Backup: " + item.backupId : ""),
        "text-muted fs-8 mt-2 text-break"
      )
    );
    return row;
  };

  const prependHistory = items => {
    const fresh = (Array.isArray(items) ? items : []).filter(item => item?.id && !historyIds.has(String(item.id)));
    for (const item of [...fresh].reverse()) {
      historyIds.add(String(item.id));
      historyList.prepend(makeHistoryRow(item));
    }
    historyEmpty.classList.toggle("d-none", historyIds.size > 0);

    while (historyList.childElementCount > 30) {
      const old = historyList.lastElementChild;
      if (!old) break;
      if (old.dataset.updateHistoryId) historyIds.delete(old.dataset.updateHistoryId);
      old.remove();
    }
  };

  const applyMeta = data => {
    if (!data) return;
    state = { ...state, ...data };
    patchSummary(state);
    patchChanges(state.changes);
    patchVersions(state.versions, state.current?.sha);
    updateControls();
  };

  const applySnapshot = data => {
    if (disposed || !data) return;
    state = { ...data };
    patchSummary(state);
    patchChanges(state.changes);
    patchVersions(state.versions, state.current?.sha);
    patchProgress(state.state);
    patchLog({
      jobId: state.state?.id,
      mode: "replace",
      text: String(state.state?.log || "")
    });
    prependHistory(state.history);
    updateControls();
  };

  checkButton.addEventListener("click", async () => {
    checkButton.disabled = true;
    try {
      const response = await request("/check", { method: "POST", body: {} });
      applyMeta(response?.data || response);
      App.toast(t("Đã kiểm tra cập nhật.", "Update check completed."));
    } catch (error) {
      App.toast(error.message || t("Không thể kiểm tra cập nhật.", "Update check failed."), true);
    } finally {
      if (!disposed) updateControls();
    }
  });

  deployButton.addEventListener("click", async () => {
    if (!(await App.confirm(t("Triển khai bản mới nhất lên production?", "Deploy the latest version to production?"))))
      return;
    if (!(await App.ensureRecentAuth())) return;
    deployButton.disabled = true;
    try {
      await request("/deploy", { method: "POST", body: { confirm: "DEPLOY" } });
      App.toast(t("Đã bắt đầu cập nhật.", "Deployment started."));
    } catch (error) {
      App.toast(error.message || t("Không thể bắt đầu cập nhật.", "Unable to start deployment."), true);
      updateControls();
    }
  });

  const subscribe = () => {
    if (disposed || !socket?.connected) return;
    socket.emit("system:updates-watch", true, result => {
      if (disposed || result?.error) return;
      applySnapshot(result);
    });
  };

  const onMeta = data => applyMeta(data);
  const onState = job => patchProgress(job);
  const onLog = patch => patchLog(patch);
  const onHistory = items => prependHistory(items);
  const onConnect = () => subscribe();

  socket?.on("connect", onConnect);
  socket?.on("system:updates:meta", onMeta);
  socket?.on("system:updates:state", onState);
  socket?.on("system:updates:log", onLog);
  socket?.on("system:updates:history", onHistory);

  request("")
    .then(response => applySnapshot(response?.data || response))
    .catch(() => applySnapshot({ available: false }));
  subscribe();

  return () => {
    disposed = true;
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("system:updates:meta", onMeta);
    socket?.off("system:updates:state", onState);
    socket?.off("system:updates:log", onLog);
    socket?.off("system:updates:history", onHistory);
  };
};
