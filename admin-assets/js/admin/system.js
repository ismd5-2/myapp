"use strict";

window.AdminModuleRegistry.define("system", ctx => {
  const { App, hasGrant, loadScript, loadScripts, node, panel, request, root, show, vi } = ctx;
  let emailInfinite = null;
  let healthCleanup = null;
  let capacityCleanup = null;
  let tasksCleanup = null;
  let retentionCleanup = null;
  let updatesCleanup = null;
  let releaseCleanup = null;
  let dockerCleanup = null;
  let sshCleanup = null;
  let operationsCleanup = null;
  async function emails() {
    await loadScript("/api/admin/assets/js/admin-email.js");
    if (!ctx.isActive("emails")) return;
    emailInfinite?.destroy();
    emailInfinite = null;
    const { body, appendEmails } = window.AdminEmail.renderHistory(ctx);
    emailInfinite = App.ui.dataTable({
      tableId: "admin.email-logs",
      search: true,
      target: body,
      mode: "cursor",
      isActive: () => ctx.isActive("emails") && body.isConnected,
      fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) => {
        const query = new URLSearchParams({ limit, q: filters.q || "" });
        if (numbered) query.set("page", page);
        else if (cursor) query.set("before", cursor);
        return request("/api/admin/emails?" + query, { signal });
      },
      append: appendEmails
    });
    await emailInfinite.ready;
  }

  return {
    views: {
      systemGuide: async () => {
        await loadScript("/api/admin/assets/js/system-guide.js");
        window.renderSystemGuide(panel, ctx.systemGuideTopics, new URLSearchParams(location.search).get("guide"));
      },
      emails,
      docker: async () => {
        await loadScripts([
          "/api/admin/assets/js/log-formatter.js",
          "/api/admin/assets/js/admin-docker.js",
          "/api/admin/assets/js/admin-docker-detail.js",
          "/api/admin/assets/js/admin-docker-operations.js",
          "/api/admin/assets/js/admin-docker-build.js"
        ]);
        dockerCleanup = window.renderDockerInventory(panel, {
          canResources: root?.dataset.adminRole === "admin",
          canFleet: hasGrant("loadbalancer.read"),
          canLogs: hasGrant("docker.logs"),
          canOperate: hasGrant("docker.operate"),
          canDeploy: hasGrant("docker.deploy")
        });
      },
      retention: async () => {
        await loadScript("/api/admin/assets/js/retention-manager.js");
        const dispose = await window.renderRetentionManager(panel, {
          has: hasGrant,
          active: () => ctx.isActive("retention")
        });
        if (!ctx.isActive("retention")) dispose();
        else retentionCleanup = dispose;
      },
      tasks: async () => {
        await loadScript("/api/admin/assets/js/system-tasks.js");
        if (!ctx.isActive("tasks")) return;
        tasksCleanup = window.renderSystemTasks(panel, vi, {
          node,
          loadScript,
          canReadQueue: hasGrant("jobs.read"),
          canWriteJobs: hasGrant("jobs.write"),
          canReadGithub: hasGrant("system.read") || (hasGrant("tasks.read") && hasGrant("updates.read")),
          canReadV2: hasGrant("system.read") || hasGrant("tasks.read"),
          canReadLegacy: hasGrant("system.read"),
          canReadLogs: hasGrant("system.read") || hasGrant("tasks.logs.read"),
          canLocks: hasGrant("system.read"),
          canDiagnostics: hasGrant("system.read") || hasGrant("tasks.diagnostics"),
          canSettings: hasGrant("system.write") || hasGrant("tasks.settings"),
          canDiscard: hasGrant("system.write") && hasGrant("trash.write")
        });
      },
      updates: async () => {
        await loadScripts([
          "/api/admin/assets/js/admin-release-progress.js",
          "/api/admin/assets/js/admin-updates-ci.js",
          "/api/admin/assets/js/admin-updates-center.js",
          "/api/admin/assets/js/admin-updates.js"
        ]);
        if (!ctx.isActive("updates")) return;
        updatesCleanup = window.renderSystemUpdates(panel, vi, {
          canWrite: hasGrant("updates.write"),
          canReadTasks: hasGrant("tasks.read") || hasGrant("system.read"),
          canReadBackups: hasGrant("backups.read"),
          canManageSecrets: hasGrant("secrets.write"),
          canReadLogs: hasGrant("system.read")
        });
      },
      health: async () => {
        await loadScripts(["/api/admin/assets/js/system-health-metrics.js", "/api/admin/assets/js/system-health.js"]);
        if (!ctx.isActive("health")) return;
        healthCleanup = window.renderSystemHealth(panel, vi, () => show("logs"), {
          canWrite: hasGrant("system.write")
        });
      },
      capacity: async () => {
        await loadScript("/api/admin/assets/js/slo-capacity.js");
        capacityCleanup = window.renderSloCapacity(panel, vi, { canWrite: hasGrant("system.write") });
      },
      "release-smoke": async () => {
        await loadScript("/api/admin/assets/js/release-smoke.js");
        releaseCleanup = window.renderReleaseSmoke(panel, vi, { canWrite: hasGrant("system.write") });
      },
      operations: async () => {
        await loadScript("/api/admin/assets/js/admin-operations.js");
        operationsCleanup = await window.renderOperations(panel, vi, {
          canWrite: hasGrant("system.write"),
          canReadIncidents: hasGrant("incidents.read")
        });
        window.__adminOperationsCleanup = operationsCleanup;
      },
      outbox: async () => {
        await loadScripts(["/api/admin/assets/js/admin-operations.js", "/api/admin/assets/js/admin-email.js"]);
        operationsCleanup = await window.renderEmailOutbox(panel, vi, {
          canWrite: hasGrant("email.write"),
          canCompose: hasGrant("email.write") && hasGrant("users.read")
        });
        window.__adminOperationsCleanup = operationsCleanup;
      },
      ssh: async () => {
        await loadScript("/api/admin/assets/js/admin-ssh.js");
        if (ctx.isActive("ssh")) sshCleanup = window.renderSshTerminal(panel);
      }
    },
    cleanup() {
      retentionCleanup?.();
      retentionCleanup = null;
      emailInfinite?.destroy();
      emailInfinite = null;
      window.AdminEmail?.dispose();
      healthCleanup?.();
      healthCleanup = null;
      capacityCleanup?.();
      capacityCleanup = null;
      tasksCleanup?.();
      tasksCleanup = null;
      releaseCleanup?.();
      releaseCleanup = null;
      updatesCleanup?.();
      updatesCleanup = null;
      dockerCleanup?.();
      dockerCleanup = null;
      sshCleanup?.();
      sshCleanup = null;
      if (typeof operationsCleanup === "function") operationsCleanup();
      if (window.__adminOperationsCleanup === operationsCleanup) window.__adminOperationsCleanup = null;
      operationsCleanup = null;
    }
  };
});
