"use strict";
/** D4 Metronic build job panel; App.socket owns live notifications, no browser polling. */
window.renderDockerBuild = (host, changed, currentTarget = () => true) => {
  const t = key => App.t(`docker_build.${key}`);
  const socket = window.App?.socket;
  const el = (tag, value = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    if (cls) node.className = cls;
    return node;
  };
  let disposed = false,
    pending = false,
    watching = null,
    selected = null,
    seq = 0,
    pager = null;
  const live = () => !disposed && host.isConnected;
  const card = el("section", "", "card border mt-6");
  const body = el("div", "", "card-body p-4 p-lg-6");
  const header = el("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3");
  header.append(el("h3", t("history"), "fw-bold fs-4"));
  const refresh = el("button", t("refresh"), "btn btn-sm btn-light");
  refresh.type = "button";
  header.append(refresh);
  const hint = el("p", t("hint"), "text-muted fs-7 mb-4");
  hint.dataset.dockerBuildHint = "1";
  const scroll = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-3");
  table.dataset.ui3DockerHistory = "build";
  const head = el("thead");
  const th = el("tr");
  for (const key of ["service", "mode", "status", "source", "actions"]) th.append(el("th", t(key), "min-w-100px"));
  head.append(th);
  const rows = el("tbody");
  table.append(head, rows);
  scroll.append(table);
  const progress = el("div", "", "d-none mt-4");
  const progressTitle = el("div", "", "fw-semibold fs-6 mb-2");
  const progressStatus = el("div", "", "text-muted fs-7 mb-2");
  const log = el("pre", "", "rounded bg-light p-4 fs-7 overflow-auto text-break");
  log.style.maxHeight = "320px";
  log.style.whiteSpace = "pre-wrap";
  log.style.overflowWrap = "anywhere";
  progress.append(progressTitle, progressStatus, log);
  body.append(header, hint, scroll, progress);
  card.append(body);
  host.replaceChildren(card);

  function showProgress(job) {
    if (!live() || !job) return;
    progress.classList.remove("d-none");
    progressTitle.textContent = [job.preview?.host, job.preview?.project, job.preview?.service]
      .filter(Boolean)
      .join(" / ");
    progressStatus.textContent =
      t(job.progress?.status || job.status) + " · " + String(job.progress?.code || job.result?.code || "");
    log.textContent = String(job.progress?.logTail || "").slice(-12000) || t("no_log");
    log.scrollTop = log.scrollHeight;
    if (["succeeded", "failed", "unknown"].includes(job.progress?.status || job.status)) stopWatch();
  }
  async function detail(id) {
    selected = id;
    const epoch = ++seq;
    try {
      const data = (await App.request("/api/admin/core/docker/build/jobs/" + id)).data;
      if (!live() || seq !== epoch) return;
      showProgress(data);
      if (["queued", "running"].includes(data.progress?.status || data.status)) watch(id);
    } catch {
      if (live()) App.toast(t("unavailable"), true);
    }
  }
  function appendItems(items, { target: destination }) {
    if (!live()) return;
    for (const job of items) {
      const row = el("tr");
      const p = job.preview || {};
      for (const val of [
        [p.project, p.service].filter(Boolean).join(" / "),
        t(job.mode),
        t(job.status),
        p.sourceSha?.slice(0, 12) || "—"
      ])
        row.append(el("td", val || "—", "fs-7 text-break"));
      const cell = el("td");
      if (job.status !== "prepared") {
        const btn = el("button", t("view"), "btn btn-sm btn-light-primary");
        btn.type = "button";
        btn.addEventListener("click", () => {
          void detail(job._id);
        });
        cell.append(btn);
      }
      row.append(cell);
      destination.append(row);
    }
  }
  function history() {
    return live() ? pager?.refresh() : Promise.resolve();
  }
  function stopWatch() {
    watching = null;
    socket?.emit("system:docker-build-watch", null);
  }
  function watch(id) {
    if (!live() || !socket?.connected || document.hidden) return;
    if (watching === id) return;
    stopWatch();
    watching = id;
    socket.emit("system:docker-build-watch", id, response => {
      if (response?.error && watching === id && live()) {
        stopWatch();
        void detail(id);
      }
    });
  }
  function onProgress(packet) {
    if (!live() || packet?.id !== watching) return;
    const result = packet.progress || {};
    progress.classList.remove("d-none");
    progressStatus.textContent = t(result.status || packet.status) + " · " + String(result.code || "");
    log.textContent = String(result.logTail || "").slice(-12000) || t("no_log");
    log.scrollTop = log.scrollHeight;
    if (["succeeded", "failed", "unknown"].includes(result.status || packet.status)) {
      stopWatch();
      void history();
      if (typeof changed === "function") void changed();
    }
  }
  function onChanged() {
    void history();
  }
  function onConnect() {
    void history();
    if (selected) {
      watching = null;
      watch(selected);
      void detail(selected);
    }
  }
  function onVisibility() {
    if (document.hidden) stopWatch();
    else {
      void history();
      onConnect();
    }
  }
  async function run(item, mode) {
    if (!live() || pending) return;
    pending = true;
    let staged = null;
    try {
      staged = (
        await App.request("/api/admin/core/docker/build/prepare", {
          method: "POST",
          body: { project: item.project, service: item.service, mode }
        })
      ).data;
      if (!live()) return;
      hint.textContent = t("hint");
      hint.classList.remove("text-danger");
      const p = staged.preview;
      if (!currentTarget(item, p)) return;
      const lines = [
        t("confirm"),
        t("host") + ": " + p.host,
        t("service") + ": " + p.project + " / " + p.service,
        t("source") + ": " + p.sourceSha,
        t("old_image") + ": " + p.beforeImage,
        t("impact") + ": " + t(p.impact),
        t("rollback") + ": " + (p.rollbackEligible ? t("eligible") : t("unavailable"))
      ];
      if (!(await App.confirm(lines.join("\n"))) || !live()) return;
      if (!currentTarget(item) || !(await App.ensureRecentAuth()) || !live() || !currentTarget(item)) return;
      const result = (
        await App.request("/api/admin/core/docker/build/jobs/" + staged._id + "/start", {
          method: "POST",
          body: { confirmed: true }
        })
      ).data;
      if (!live()) return;
      App.toast(t(result.status));
      await history();
      await detail(staged._id);
      if (typeof changed === "function") void changed();
    } catch (error) {
      if (live()) {
        const message =
          !staged && [403, 409].includes(error?.status) ? error.message : t(staged ? "unknown" : "unavailable");
        if (!staged && [403, 409].includes(error?.status)) {
          hint.textContent = message;
          hint.classList.add("text-danger", "text-break");
        }
        App.toast(message, true);
        await history(); // Check persisted owner history, never auto-reissue build.
      }
    } finally {
      pending = false;
    }
  }
  async function approval(item, mode, action) {
    if (!live() || pending || !["build", "update"].includes(mode) || !["grant", "revoke"].includes(action)) return;
    pending = true;
    try {
      const label = t(action === "grant" ? "approval_confirm" : "revoke_confirm");
      if (!(await App.confirm(label + "\n" + item.project + " / " + item.service + " · " + t(mode))) || !live()) return;
      if (!currentTarget(item) || !(await App.ensureRecentAuth()) || !live() || !currentTarget(item)) return;
      const result = (
        await App.request("/api/admin/core/docker/build/approval", {
          method: "POST",
          body: { project: item.project, service: item.service, mode, action, confirmed: true }
        })
      ).data;
      if (!live()) return;
      hint.textContent = t(result.status);
      hint.classList.remove("text-danger");
      App.toast(t(result.status));
      await history();
      if (typeof changed === "function") await changed();
    } catch (error) {
      if (live()) {
        const message = [403, 409].includes(error?.status) ? error.message : t("unavailable");
        hint.textContent = message;
        hint.classList.add("text-danger", "text-break");
        App.toast(message, true);
      }
    } finally {
      pending = false;
    }
  }
  function cleanup() {
    disposed = true;
    pager?.destroy();
    seq++;
    selected = null;
    stopWatch();
    refresh.removeEventListener("click", history);
    socket?.off("system:docker-build", onProgress);
    socket?.off("system:docker-build-changed", onChanged);
    socket?.off("connect", onConnect);
    document.removeEventListener("visibilitychange", onVisibility);
    host.replaceChildren();
  }
  pager = App.ui.dataTable({
    tableId: "admin.docker-builds",
    target: rows,
    mode: "cursor",
    search: true,
    isActive: live,
    fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
      const query = new URLSearchParams({
        limit,
        q: filters.q || "",
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      return App.request("/api/admin/core/docker/build/jobs?" + query, { signal }).then(response => response.data);
    },
    append: appendItems,
    onError: () => {
      if (live()) hint.textContent = t("unavailable");
    }
  });
  refresh.addEventListener("click", history);
  socket?.on("system:docker-build", onProgress);
  socket?.on("system:docker-build-changed", onChanged);
  socket?.on("connect", onConnect);
  document.addEventListener("visibilitychange", onVisibility);
  return { run, approval, cleanup };
};
