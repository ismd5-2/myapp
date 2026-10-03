/** System update manager UI. Initial state via API, progress through Socket.IO. */
window.renderSystemUpdates = (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
  const socket = window.App?.socket;
  let disposed = false;
  let state = null;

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

  const cardValue = (label, value, sub = "") => {
    const col = node("div", "", "col-md-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4");
    body.append(
      node("div", value, "fs-3 fw-bold text-gray-900"),
      node("div", label, "text-muted fw-semibold fs-7 mt-1")
    );
    if (sub) body.append(node("div", sub, "text-muted fs-8 mt-1 text-break"));
    card.append(body);
    col.append(card);
    return col;
  };

  const badge = (text, color) => node("span", text, "badge badge-light-" + color);

  const renderSummary = data => {
    summary.replaceChildren();
    const current = data.current || {};
    const latest = data.latest || {};
    summary.append(
      cardValue(
        t("Phiên bản hiện tại", "Current version"),
        current.version || data.packageVersion || "—",
        short(current.sha)
      ),
      cardValue(t("Bản mới nhất", "Latest version"), latest.version || "—", short(latest.sha)),
      cardValue(
        t("Số commit chênh lệch", "Commits behind"),
        String(data.behind || 0),
        data.updateAvailable ? t("Có bản cập nhật", "Update available") : t("Đã đồng bộ", "Up to date")
      ),
      cardValue(t("Lần kiểm tra", "Last checked"), date(data.checkedAt))
    );
  };

  const renderProgress = data => {
    progressBody.replaceChildren();
    progressBody.append(node("h3", t("Trạng thái triển khai", "Deployment status"), "fw-bold mb-4"));
    const job = data.state;
    if (!job) {
      progressBody.append(node("div", t("Chưa có tác vụ cập nhật.", "No update job has run yet."), "text-muted"));
      return;
    }
    const color = job.status === "success" ? "success" : job.status === "failed" ? "danger" : "primary";
    const top = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3");
    top.append(
      node(
        "div",
        (job.action === "rollback" ? t("Rollback", "Rollback") : t("Triển khai", "Deploy")) + " · " + short(job.target),
        "fw-bold text-gray-900"
      ),
      badge(
        job.status === "success"
          ? t("Thành công", "Success")
          : job.status === "failed"
            ? t("Thất bại", "Failed")
            : t("Đang chạy", "Running"),
        color
      )
    );
    progressBody.append(top);
    const progress = node("div", "", "progress h-8px mt-4");
    const bar = node("div", "", "progress-bar bg-" + color);
    const percent = Math.min(100, Math.max(0, Number(job.progress) || 0));
    bar.style.width = percent + "%";
    progress.append(bar);
    progressBody.append(progress);
    progressBody.append(
      node("div", (job.message || "") + " · " + percent + "%", "text-muted fs-7 mt-2"),
      node(
        "div",
        t("Bắt đầu: ", "Started: ") + date(job.startedAt) + (job.backupId ? " · Backup: " + job.backupId : ""),
        "text-muted fs-8 mt-1 text-break"
      )
    );
    if (job.log) {
      const details = document.createElement("details");
      details.className = "mt-4";
      const label = document.createElement("summary");
      label.className = "fw-semibold cursor-pointer";
      label.textContent = t("Xem log triển khai", "View deployment log");
      const pre = node("pre", job.log, "bg-light rounded p-4 mt-3 fs-8 overflow-auto");
      pre.style.maxHeight = "320px";
      details.append(label, pre);
      progressBody.append(details);
    }
  };

  const renderChanges = data => {
    changesBody.replaceChildren();
    changesBody.append(node("h3", t("Nội dung bản mới", "What's new"), "fw-bold mb-4"));
    const items = Array.isArray(data.changes) ? data.changes : [];
    if (!items.length) {
      changesBody.append(node("div", t("Không có commit mới.", "No new commits."), "text-muted"));
      return;
    }
    const list = node("div", "", "d-flex flex-column gap-3");
    for (const item of items) {
      const row = node("div", "", "d-flex justify-content-between gap-3 border-bottom pb-3");
      const left = node("div");
      left.append(
        node("div", item.subject || "—", "fw-semibold text-gray-900"),
        node("div", short(item.sha), "text-muted fs-8")
      );
      row.append(left, node("div", date(item.date), "text-muted fs-8 text-end"));
      list.append(row);
    }
    changesBody.append(list);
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
      await request("/rollback", { method: "POST", body: { commit: item.sha, confirm: "ROLLBACK" } });
      App.toast(t("Đã bắt đầu rollback.", "Rollback started."));
    } catch (error) {
      App.toast(error.message || t("Không thể rollback.", "Rollback failed."), true);
    }
  };

  const renderVersions = data => {
    versionsBody.replaceChildren();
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
    const versions = Array.isArray(data.versions) ? data.versions : [];
    if (!versions.length) {
      versionsBody.append(node("div", t("Chưa có dữ liệu phiên bản.", "No version data."), "text-muted"));
      return;
    }
    const table = node("div", "", "table-responsive");
    const tableEl = document.createElement("table");
    tableEl.className = "table table-row-bordered align-middle gy-3";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const label of [t("Version", "Version"), "Commit", t("Nội dung", "Subject"), t("Thời gian", "Time"), ""])
      hr.append(node("th", label, "fw-bold text-muted"));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    const currentSha = data.current?.sha;
    for (const item of versions) {
      const tr = document.createElement("tr");
      tr.append(
        node("td", item.version || "—", "fw-semibold"),
        node("td", short(item.sha), "font-monospace fs-8"),
        node("td", item.subject || "—"),
        node("td", date(item.date), "text-muted fs-8")
      );
      const action = document.createElement("td");
      if (item.sha === currentSha) action.append(badge(t("Đang dùng", "Current"), "success"));
      else {
        const button = node("button", t("Rollback", "Rollback"), "btn btn-sm btn-light-warning");
        button.type = "button";
        button.disabled = isRunning(data);
        button.addEventListener("click", () => rollback(item));
        action.append(button);
      }
      tr.append(action);
      tbody.append(tr);
    }
    tableEl.append(thead, tbody);
    table.append(tableEl);
    versionsBody.append(table);
  };

  const renderHistory = data => {
    historyBody.replaceChildren();
    historyBody.append(node("h3", t("Lịch sử triển khai", "Deployment history"), "fw-bold mb-4"));
    const items = Array.isArray(data.history) ? data.history : [];
    if (!items.length) {
      historyBody.append(
        node(
          "div",
          t("Chưa có lịch sử triển khai từ trình quản lý này.", "No managed deployment history yet."),
          "text-muted"
        )
      );
      return;
    }
    const list = node("div", "", "d-flex flex-column gap-3");
    for (const item of items) {
      const color = item.status === "success" ? "success" : "danger";
      const row = node("div", "", "border rounded p-4");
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
      list.append(row);
    }
    historyBody.append(list);
  };

  const render = data => {
    if (disposed || !data) return;
    state = data;
    const ok = data.available !== false;
    unavailable.classList.toggle("d-none", ok);
    unavailable.textContent = ok
      ? ""
      : t(
          "Updater nội bộ chưa được cấu hình hoặc không kết nối được host.",
          "The internal updater is not configured or cannot reach the host."
        );
    checkButton.disabled = !ok || isRunning(data);
    deployButton.disabled = !ok || !data.updateAvailable || isRunning(data);
    deployButton.classList.toggle("d-none", !data.updateAvailable);
    renderSummary(data);
    renderProgress(data);
    renderChanges(data);
    renderVersions(data);
    renderHistory(data);
  };

  checkButton.addEventListener("click", async () => {
    checkButton.disabled = true;
    try {
      const response = await request("/check", { method: "POST", body: {} });
      render(response?.data || response);
      App.toast(t("Đã kiểm tra cập nhật.", "Update check completed."));
    } catch (error) {
      App.toast(error.message || t("Không thể kiểm tra cập nhật.", "Update check failed."), true);
    } finally {
      if (!disposed) checkButton.disabled = isRunning(state);
    }
  });

  deployButton.addEventListener("click", async () => {
    if (!(await App.confirm(t("Triển khai bản mới nhất lên production?", "Deploy the latest version to production?"))))
      return;
    deployButton.disabled = true;
    try {
      await request("/deploy", { method: "POST", body: { confirm: "DEPLOY" } });
      App.toast(t("Đã bắt đầu cập nhật.", "Deployment started."));
    } catch (error) {
      App.toast(error.message || t("Không thể bắt đầu cập nhật.", "Unable to start deployment."), true);
      deployButton.disabled = false;
    }
  });

  const subscribe = () => {
    if (disposed || !socket?.connected) return;
    socket.emit("system:updates-watch", true, result => {
      if (disposed || result?.error) return;
      render(result);
    });
  };
  const onUpdate = data => render(data);
  const onConnect = () => subscribe();
  socket?.on("connect", onConnect);
  socket?.on("system:updates", onUpdate);

  request("")
    .then(response => render(response?.data || response))
    .catch(() => render({ available: false }));
  subscribe();

  return () => {
    disposed = true;
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("system:updates", onUpdate);
  };
};
