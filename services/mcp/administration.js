"use strict";
const { z } = require("zod");
const { num, time, flag, empty, number, iso, ref } = require("./metrics");
const statuses = ["open", "investigating", "mitigating", "monitoring", "resolved", "ignored"];
const id = z.string().regex(/^[a-f0-9]{24}$/);
const records = (model, condition, fields, order, limit = 100) =>
  model
    .find(condition)
    .select(fields)
    .sort(order)
    .limit(limit + 1)
    .maxTimeMS(1500)
    .lean();
const sum = (rows, key) => rows.reduce((s, r) => s + (number(r[key]) ?? 0), 0);
const version = v => (/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v) ? v : null);
function install(add, { digest, tools, ownAudit }) {
  const read = (name, grants, description, fields, handler) =>
    add(name, grants, description, empty, z.strictObject(fields), handler);
  const incidents = require("../../models/Incident");
  const filter = user => require("../incidents").filterFor({ status: "active" }, user._id);
  const incident = {
    id,
    at: time,
    severity: z.enum(["warning", "error", "critical"]),
    status: z.enum(statuses),
    episode: num,
    acknowledged: flag
  };
  read(
    "incident_list",
    ["incidents.read"],
    "Twenty active incident IDs and states. No descriptions, hosts, samples or identities.",
    { items: z.array(z.strictObject(incident)).max(20), limited: flag },
    async user => {
      const rows = await records(
        incidents,
        filter(user),
        "severity status lastSeenAt episode acknowledgement.episode",
        { lastSeenAt: -1 },
        20
      );
      return {
        items: rows
          .slice(0, 20)
          .map(r => ({
            id: String(r._id),
            at: iso(r.lastSeenAt),
            severity: r.severity,
            status: r.status,
            episode: r.episode,
            acknowledged: r.acknowledgement?.episode === r.episode
          })),
        limited: rows.length > 20
      };
    }
  );
  add(
    "incident_timeline",
    ["incidents.read"],
    "Event groups for the current incident episode only.",
    z.strictObject({ incidentId: id }),
    z.strictObject({
      episode: num,
      items: z
        .array(z.strictObject({ at: time, type: z.enum(["status", "acknowledged", "assignment", "other"]) }))
        .max(20),
      limited: flag
    }),
    async (user, a, now) => {
      const doc = await incidents
        .findOne({ ...filter(user), _id: a.incidentId })
        .select("episode")
        .lean();
      if (!doc) return null;
      const rows = await records(
        require("../../models/IncidentEvent"),
        { incident: doc._id, episode: doc.episode, expiresAt: { $gt: new Date(now) } },
        "type createdAt",
        { createdAt: -1 },
        20
      );
      return {
        episode: doc.episode,
        items: rows
          .slice(0, 20)
          .map(r => ({
            at: iso(r.createdAt),
            type: ["status", "acknowledged", "assignment"].includes(r.type) ? r.type : "other"
          })),
        limited: rows.length > 20
      };
    }
  );
  read(
    "security_overview",
    ["incidents.read", "security.read"],
    "Active incidents and nonexpired quarantine counts with no addresses.",
    { active: num, critical: num, quarantined: num, pending: num, limited: flag },
    async (user, a, now) => {
      const [rows, blocked] = await Promise.all([
        records(incidents, filter(user), "severity", { lastSeenAt: -1 }),
        records(require("../../models/SecurityQuarantine"), { expiresAt: { $gt: new Date(now) } }, "edgePending", {
          expiresAt: 1
        })
      ]);
      return {
        active: Math.min(rows.length, 100),
        critical: rows.slice(0, 100).filter(r => r.severity === "critical").length,
        quarantined: Math.min(blocked.length, 100),
        pending: blocked.slice(0, 100).filter(r => r.edgePending).length,
        limited: rows.length > 100 || blocked.length > 100
      };
    }
  );
  read(
    "admin_session_summary",
    ["security.read"],
    "Own unrevoked Admin sessions, grouped by trust and expiry.",
    { active: num, reauthRequired: num, expiresInHour: num, limited: flag },
    async (user, a, now) => {
      const rows = await records(
        require("../../models/AuthSession"),
        { user: user._id, adminDevice: { $ne: null }, revokedAt: null, expiresAt: { $gt: new Date(now) } },
        "adminReauthRequired expiresAt",
        { expiresAt: 1 }
      );
      return {
        active: Math.min(rows.length, 100),
        reauthRequired: rows.slice(0, 100).filter(r => r.adminReauthRequired).length,
        expiresInHour: rows.slice(0, 100).filter(r => +r.expiresAt <= now + 3600000).length,
        limited: rows.length > 100
      };
    }
  );
  read(
    "permission_review",
    ["permissions.read"],
    "Own MCP registration limits and pending expiry over the next seven days. No token material.",
    { registered: num, paused: num, expired: num, expiring: num, noDeadline: num },
    async (user, a, now) => {
      const rows = await records(
        require("../../models/Mcp").Client,
        { owner: user._id },
        "validUntil paused",
        { slot: 1 },
        12
      );
      return {
        registered: rows.length,
        paused: rows.filter(r => r.paused).length,
        expired: rows.filter(r => r.validUntil && +r.validUntil <= now).length,
        expiring: rows.filter(r => +r.validUntil > now && +r.validUntil <= now + 7 * 86400000).length,
        noDeadline: rows.filter(r => !r.validUntil).length
      };
    }
  );
  read(
    "credential_expiry",
    ["secrets.read", "security.read"],
    "Expiry of owned API keys within 30 days. Provider secrets without recorded expiry remain unknown.",
    { keys: num, expiring: num, noDeadline: num, unknownProviderExpiry: num, invalidChecks: num, limited: flag },
    async (user, a, now) => {
      const rows = await records(
        require("../../models/ApiKey"),
        {
          user: user._id,
          active: true,
          revokedAt: null,
          $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date(now) } }]
        },
        "expiresAt",
        { expiresAt: 1 }
      );
      const providers = await require("../credentials").list({ user }, { limit: 100 });
      return {
        keys: Math.min(100, rows.length),
        expiring: rows.slice(0, 100).filter(r => r.expiresAt && +r.expiresAt <= now + 30 * 86400000).length,
        noDeadline: rows.slice(0, 100).filter(r => !r.expiresAt).length,
        unknownProviderExpiry: providers.items.filter(r => r.configured).length,
        invalidChecks: providers.items.filter(r => r.validation?.status === "invalid").length,
        limited: rows.length > 100 || providers.total > 100
      };
    }
  );
  read(
    "audit_summary",
    ["audit.read"],
    "Own MCP requests over 24 hours, in six four-hour intervals, newest first.",
    { items: z.array(z.strictObject({ from: time, allowed: num, denied: num })).length(6), limited: flag },
    async (user, a, now) => {
      const rows = await ownAudit(user, {}, now);
      return {
        items: Array.from({ length: 6 }, (_, i) => {
          const from = now - (i + 1) * 14400000,
            group = rows.slice(0, 500).filter(r => +r.createdAt >= from && +r.createdAt < from + 14400000);
          return {
            from: iso(from),
            allowed: group.filter(r => r.metadata?.decision === "allow").length,
            denied: group.filter(r => r.metadata?.decision === "deny").length
          };
        }),
        limited: rows.length > 500
      };
    }
  );
  read(
    "feature_flag_status",
    ["features.read"],
    "Configured rollout and revision, not effective access for a given user.",
    { items: z.array(z.strictObject({ ref, enabled: flag, revision: num, rollout: num })).max(20), limited: flag },
    async () => {
      const rows = await records(
        require("../../models/FeatureFlag"),
        { _trash: { $exists: false } },
        "enabled rollout revision",
        { updatedAt: -1 },
        20
      );
      return {
        items: rows
          .slice(0, 20)
          .map(r => ({
            ref: digest("flag", r._id),
            enabled: r.enabled === true,
            revision: number(r.revision),
            rollout: number(r.rollout)
          })),
        limited: rows.length > 20
      };
    }
  );
  read(
    "module_dependencies",
    ["modules.read", "addons.manage"],
    "Module dependencies and versions by opaque reference. Quarantined addons counted separately.",
    {
      at: time,
      version: z.string().nullable(),
      degraded: num,
      quarantined: num,
      items: z
        .array(
          z.strictObject({ ref, version: z.string().nullable(), healthy: flag, dependencies: z.array(ref).max(16) })
        )
        .max(40),
      limited: flag
    },
    async user => {
      const [r, addons] = await Promise.all([require("../moduleRegistry").snapshot(), tools.addon_status.read(user)]);
      return {
        at: iso(r.checkedAt),
        version: version(r.coreVersion),
        degraded: number(r.summary.degraded),
        quarantined: addons.quarantined,
        items: r.items
          .slice(0, 40)
          .map(x => ({
            ref: digest("module", x.id),
            version: version(x.version),
            healthy: x.status === "healthy",
            dependencies: x.dependencies.slice(0, 16).map(k => digest("module", k))
          })),
        limited: addons.limited || r.items.length > 40 || r.items.some(x => x.dependencies.length > 16)
      };
    }
  );
  read(
    "api_performance",
    ["api.read"],
    "Last 15 minutes of stored API monitor samples. Trace coverage only, no request data.",
    { at: time, samples: num, failures: num, p95Ms: num, traced: num, uniqueTraces: num, limited: flag },
    async (u, a, now) => {
      const rows = await records(
        require("../../models/ApiMonitorEvent"),
        { at: { $gte: new Date(now - 900000), $lte: new Date(now) } },
        "durationMs success traceId at",
        { at: -1 },
        1000
      );
      const window = rows.slice(0, 1000),
        times = window
          .map(r => number(r.durationMs))
          .filter(x => x !== null)
          .sort((a, b) => a - b),
        ids = window.map(r => r.traceId).filter(Boolean);
      return {
        at: iso(window[0]?.at),
        samples: window.length,
        failures: window.length ? window.filter(r => r.success === false).length : null,
        p95Ms: times[Math.ceil(times.length * 0.95) - 1] ?? null,
        traced: ids.length,
        uniqueTraces: new Set(ids).size,
        limited: rows.length > 1000
      };
    }
  );
  read(
    "webhook_failures",
    ["webhooks.read"],
    "Recent outbound delivery failures and retries. No addresses, headers, or payloads.",
    { at: time, failed: num, retrying: num, limited: flag },
    async (u, a, now) => {
      const rows = await records(
        require("../../models/WebhookDelivery"),
        { createdAt: { $gte: new Date(now - 86400000) }, status: { $in: ["failed", "retry"] } },
        "status updatedAt",
        { updatedAt: -1 }
      );
      return {
        at: iso(rows[0]?.updatedAt),
        failed: rows.slice(0, 100).filter(r => r.status === "failed").length,
        retrying: rows.slice(0, 100).filter(r => r.status === "retry").length,
        limited: rows.length > 100
      };
    }
  );
  read(
    "notifyvn_health",
    ["notifications.write", "system.read"],
    "Admin only. NotifyVN push health without messages or device data.",
    { at: time, enabled: flag, checkedOk: flag.nullable() },
    async () => {
      const s = await require("../../models/NotifyVnFcm")
        .Config.findOne({})
        .select("checkedAt enabled checkedOk")
        .maxTimeMS(1000)
        .lean();
      return {
        enabled: s?.enabled === true,
        at: iso(s?.checkedAt),
        checkedOk: s?.checkedAt ? (s.checkedOk ?? null) : null
      };
    }
  );
  read(
    "storage_usage",
    ["storage.read", "trash.read"],
    "Managed storage size and logical trash visible to this owner. No object keys.",
    { files: num, bytes: num, trashItems: num, trashBytes: num, partial: flag },
    async user => {
      const [s, r] = await Promise.all([
        require("../storage")
          .stats()
          .catch(() => null),
        require("../trash").list({ user }, { limit: 1 })
      ]);
      return {
        files: number(s?.files),
        bytes: number(s?.bytes),
        trashItems: number(r.total),
        trashBytes: number(r.logicalBytes),
        partial: !s || !!s.truncated
      };
    }
  );
  read(
    "ai_budget",
    ["system.read", "system.write"],
    "Own UTC-day AI usage by profile. Estimated amounts only. Actual invoices are not available.",
    {
      day: z.iso.date(),
      items: z
        .array(
          z.strictObject({
            ref,
            requests: num,
            requestLimit: num,
            tokens: num,
            tokenLimit: num,
            estimatedUsd: num,
            actualUsd: z.null(),
            unpriced: num
          })
        )
        .max(21)
    },
    async (user, a, now) => {
      const day = new Date(now).toISOString().slice(0, 10);
      const [usage, profiles] = await Promise.all([
        require("../adminAssistantUsage").history({ user }),
        require("../adminAssistantProfiles").list({ user })
      ]);
      return {
        day,
        items: profiles.profiles.map(p => {
          const rows = usage.rows.filter(r => r.profile === p.id && r.day === day),
            requests = sum(rows, "requests"),
            priced = sum(rows, "pricedRequests");
          return {
            ref: digest("ai", p.id),
            requests,
            requestLimit: number(p.dailyRequests),
            tokens: sum(rows, "chargedTokens"),
            tokenLimit: number(p.dailyTokens),
            estimatedUsd: priced ? sum(rows, "estimatedUsd") : null,
            actualUsd: null,
            unpriced: Math.max(0, requests - priced)
          };
        })
      };
    }
  );
  for (const name of ["ai_budget", "notifyvn_health"]) tools[name].adminOnly = true;
}
module.exports = { install };
