"use strict";

window.mountCacheRebuild = (host, { request, isActive }) => {
  const t = (key, vars) => App.t(`frontend.core_platform.cache_rebuild_${key}`, vars);
  const el = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const panel = el("section", "", "card card-bordered p-4 mb-5");
  panel.hidden = true;
  host.append(panel);
  const button = el("button", t("refresh"), "btn btn-light-primary btn-sm align-self-start");
  button.type = "button";
  let applying = false;
  let reading = false;
  let queued = false;
  const validId = value => /^[a-f0-9]{24}$/.test(value || "");
  const initial = new URL(location.href).searchParams.get("cacheReceipt");
  let jobId = validId(initial) ? initial : null;

  function render(value) {
    queued = value.id && ["queued", "running", "retry"].includes(value.status);
    panel.hidden = false;
    panel.replaceChildren(el("h4", t("result"), "fs-5 mb-3"));
    if (value.id) panel.append(el("p", t("job", { id: value.id }) + " · " + t(value.status), "text-break"), button);
    const report = value.result;
    if (!report) return;
    panel.append(el("p", t(report.status), report.status === "partial" ? "text-warning fw-semibold" : "fw-semibold"));
    panel.append(el("p", t("executed_by", { node: report.node, role: t("role_" + report.role) }), "text-break"));
    const list = el("ul", "", "mb-0 ps-5");
    for (const group of report.groups) {
      const item = el("li", "", "mb-2 text-break");
      item.append(
        el("strong", group.namespace),
        el("span", " · " + t("local_" + group.local, { count: group.cleared }))
      );
      const { shared } = group;
      item.append(el("div", t("redis_" + shared.state, { count: shared.recipients ?? 0 })));
      if (shared.state === "published") {
        const peers = el("ul", "", "ps-5");
        for (const peer of shared.peers)
          peers.append(el("li", peer.node + " · " + peer.instanceId.slice(0, 8) + " · " + t("peer_" + peer.outcome)));
        if (shared.expectedPeers > shared.peers.length)
          peers.append(el("li", t("peer_missing", { count: shared.expectedPeers - shared.peers.length })));
        if (peers.childElementCount) item.append(peers);
      }
      list.append(item);
    }
    panel.append(list);
  }

  async function refresh() {
    if (!jobId || reading || !isActive()) return;
    reading = true;
    button.disabled = true;
    const id = jobId;
    try {
      const result = await request("/api/admin/core/cache/rebuild/receipts/" + id);
      if (isActive() && jobId === id) render(result);
    } catch (error) {
      if (isActive() && jobId === id) App.toast(error.message, true);
    } finally {
      reading = false;
      button.disabled = false;
    }
  }
  button.onclick = refresh;
  const jobChanged = ({ id } = {}) => {
    if (id === jobId) void refresh();
  };
  App.socket?.on("core:jobs", jobChanged);
  App.socket?.on("connect", refresh);
  void refresh();

  return {
    async run(namespace) {
      if (applying || !isActive()) return;
      if (queued) return App.toast(t("busy"), true);
      applying = true;
      try {
        const body = namespace ? { namespace } : {};
        const plan = await request("/api/admin/core/cache/rebuild/preview", { method: "POST", body });
        if (!isActive()) return;
        const message = [
          t("confirm", { count: plan.groups.length }),
          t("preview_node", { node: plan.node }),
          t("preview_redis_" + plan.redis),
          t(plan.background ? "preview_background" : "preview_inline"),
          ...plan.groups.map(group => group.name + " · " + t("preview_entries", { count: group.entries }))
        ].join("\n");
        if (!(await App.confirm(message)) || !isActive()) return;
        const result = await request("/api/admin/core/cache/rebuild", {
          method: "POST",
          body: { ...body, planId: plan.id, revision: plan.revision, background: plan.background }
        });
        if (!isActive()) return;
        jobId = result.job?.id || null;
        const url = new URL(location.href);
        if (jobId) url.searchParams.set("cacheReceipt", jobId);
        else url.searchParams.delete("cacheReceipt");
        history.replaceState(history.state, "", url);
        render(result.job || result);
        App.toast(t(result.job ? "submitted" : result.result.status), result.result?.status === "partial");
        panel.scrollIntoView({ block: "nearest" });
      } catch (error) {
        if (isActive()) App.toast(error.message, true);
      } finally {
        applying = false;
      }
    },
    destroy() {
      App.socket?.off("core:jobs", jobChanged);
      App.socket?.off("connect", refresh);
    }
  };
};
