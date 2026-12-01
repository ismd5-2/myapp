"use strict";
window.renderRetentionManager = async (host, { has, active = () => true }) => {
  let stopped = false;
  let generation = 0;
  let controller;
  let dirty = false;
  const drafts = new Map();
  const valid = () => !stopped && active() && host.isConnected;
  const t = (key, vars) => App.t(["cleanup_manager", key].join("."), vars);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (url, options = {}) => (await App.request(url, options)).data;
  const fmt = value => (value ? App.formatDateTime(value) : "—");
  const shell = node("div");
  shell.dataset.retentionManager = "1";
  const tools = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-5");
  const refresh = node("button", t("refresh"), "btn btn-light-primary");
  refresh.type = "button";
  refresh.dataset.retentionRefresh = "1";
  const status = node("span", "", "text-muted text-break");
  status.setAttribute("role", "status");
  tools.append(node("h2", t("title"), "me-auto fs-2"), refresh);
  const content = node("div", "", "row g-5");
  shell.append(tools, status, node("p", t("estimate_note"), "text-muted"), content);
  host.replaceChildren(shell);
  async function load() {
    const token = ++generation;
    controller?.abort();
    controller = new AbortController();
    refresh.disabled = true;
    try {
      const items = await request("/api/admin/core/retention", { signal: controller.signal });
      if (!valid() || token !== generation) return;
      dirty = drafts.size > 0;
      content.replaceChildren();
      status.textContent = t("checked", { time: fmt(new Date()) });
      for (const item of items) {
        const col = node("div", "", "col-12 col-xl-6");
        const card = node("div", "", "card h-100 border border-gray-200");
        const body = node("div", "", "card-body");
        const title = App.t(["cleanup_manager", "groups", item.key].join("."));
        body.append(
          node("h3", title, "fs-4 text-break"),
          node(
            "p",
            t("policy", {
              days: item.days,
              count: item.candidateCount,
              bytes: Number(item.estimatedBytes || 0).toLocaleString()
            }),
            "text-break"
          ),
          node("p", t("cutoff", { time: fmt(item.cutoff) }), "text-muted text-break")
        );
        if (item.heldCount)
          body.append(
            node("p", App.t("admin_journal_v2.retention_held", { count: item.heldCount }), "text-muted fs-7")
          );
        if (item.lastCleanup)
          body.append(
            node(
              "p",
              t("last_result", {
                status: App.t(["cron_upgrade", "statuses", item.lastCleanup.status].join(".")),
                time: fmt(item.lastCleanup.updatedAt),
                deleted:
                  typeof item.lastCleanup.result?.deleted === "number"
                    ? item.lastCleanup.result.deleted
                    : Object.values(item.lastCleanup.result?.deleted || {}).reduce(
                        (sum, value) => sum + Number(value || 0),
                        0
                      ),
                remaining: item.lastCleanup.result?.remaining ?? "—"
              }),
              "fs-7 text-break"
            )
          );
        for (const job of item.schedulers || (item.scheduler ? [item.scheduler] : [])) {
          body.append(
            node(
              "p",
              t("schedule", {
                name: job.name,
                enabled: App.t(job.enabled ? "activity.enabled" : "activity.disabled"),
                next: fmt(job.nextRunAt),
                last: fmt(job.lastRunAt),
                status: App.t(["cron_upgrade", "statuses", job.lastStatus].join("."))
              }),
              "text-break fs-7"
            )
          );
        }
        if (has("cron.read")) {
          const link = node("a", t("manage_schedule"), "btn btn-sm btn-light-info mb-4");
          link.href = "/admin?tab=cron&task=" + encodeURIComponent(item.cronTask);
          body.append(link);
        }
        const form = node("div", "", "d-flex flex-wrap gap-2 align-items-center");
        const days = node("input", "", "form-control mw-150px");
        days.type = "number";
        days.min = "1";
        days.max = "3650";
        days.value = drafts.get(item.key)?.value ?? String(item.days);
        days.setAttribute("aria-label", t("days"));
        days.addEventListener("input", () => {
          dirty = true;
          const prior = drafts.get(item.key);
          drafts.set(item.key, {
            value: days.value,
            expectedDays: prior?.expectedDays ?? item.days,
            expectedRevision: prior?.expectedRevision ?? item.revision
          });
        });
        const save = node("button", App.t("admin.save"), "btn btn-primary");
        save.type = "button";
        form.append(days, save);
        if (has("retention.write")) body.append(form);
        save.onclick = async () => {
          save.disabled = true;
          try {
            await request("/api/admin/core/retention/" + item.key, {
              method: "PUT",
              body: {
                days: Number(days.value),
                expectedDays: drafts.get(item.key)?.expectedDays ?? item.days,
                expectedRevision: drafts.get(item.key)?.expectedRevision ?? item.revision
              }
            });
            drafts.delete(item.key);
            dirty = drafts.size > 0;
            App.toast(t("saved"));
            if (valid()) await load();
          } catch (error) {
            if (valid()) App.toast(error.message, true);
          } finally {
            save.disabled = false;
          }
        };
        const preview = node("button", t("preview"), "btn btn-light-warning mt-4");
        preview.type = "button";
        preview.dataset.retentionPreview = item.key;
        body.append(preview);
        preview.onclick = async () => {
          preview.disabled = true;
          try {
            const plan = await request("/api/admin/core/retention/" + item.key + "/preview", {
              method: "POST",
              body: {}
            });
            if (!valid()) return;
            const text =
              t("confirm", {
                name: title,
                count: plan.candidateCount,
                cutoff: fmt(plan.before),
                expires: fmt(plan.expiresAt)
              }) + (plan.heldCount ? "\n" + App.t("admin_journal_v2.retention_held", { count: plan.heldCount }) : "");
            if (!has("retention.write")) {
              await App.alert(text);
              return;
            }
            if (!(await App.confirm(text))) return;
            const run = await request("/api/admin/core/retention/" + item.key + "/run", {
              method: "POST",
              body: { previewId: plan.id }
            });
            if (!valid()) return;
            App.toast(t("accepted", { id: run.taskId || run.id }));
            status.textContent = t("accepted", { id: run.taskId || run.id });
          } catch (error) {
            if (valid()) App.toast(error.message, true);
          } finally {
            preview.disabled = false;
          }
        };
        card.append(body);
        col.append(card);
        content.append(col);
      }
      if (has("system.read")) {
        const link = node("a", t("history"), "btn btn-light-primary");
        link.href = "/admin?tab=tasks";
        content.append(link);
      }
    } catch (error) {
      if (valid() && error.name !== "AbortError") {
        status.textContent = error.message;
        App.toast(error.message, true);
      }
    } finally {
      if (valid() && token === generation) refresh.disabled = false;
    }
  }
  refresh.onclick = async () => {
    if (dirty && !(await App.confirm(t("discard")))) return;
    drafts.clear();
    dirty = false;
    await load();
  };
  const changed = () => {
    if (!valid()) return;
    if (dirty) status.textContent = t("changed");
    else load();
  };
  App.socket?.on("retention:changed", changed);
  App.socket?.on("connect", changed);
  await load();
  return () => {
    stopped = true;
    generation++;
    controller?.abort();
    App.socket?.off("retention:changed", changed);
    App.socket?.off("connect", changed);
  };
};
