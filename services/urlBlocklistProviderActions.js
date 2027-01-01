const Delivery = require("../models/UrlBlocklistDelivery");
const AppError = require("./appError");
const audit = require("./audit");
const cache = require("./cache");
const lock = require("./operationLock");
const matcher = require("./urlBlocklistMatcher");
const edgeStatistics = require("./urlBlocklistEdgeStats");
const expiry = require("./urlBlocklistExpiry");
const edge = require("./urlBlocklistEdge");
const cloudflareDelivery = require("./urlBlocklistCloudflare");
const nginxDelivery = require("./urlBlocklistNginx");
const automation = require("./urlBlocklistAutomation");
const { publicDelivery } = require("./urlBlocklistProviderStatus");
const jobs = require("./jobQueue");
const CoreJob = require("../models/CoreJob");
const cfConnection = require("./cloudflareDefense");
const { managedHosts, invalid } = require("./urlBlocklistRules");

module.exports = function createProviderActions({ authorizeTarget, enqueueDeliveries, head, namespace, status }) {
  async function retry(req) {
    return audit.operation(req, { action: "security.url_blocklist_retry", resource: "url-blocklist" }, async () => {
      return require("./systemTasks").run(
        {
          kind: "security.url_blocklist.sync",
          title: "URL Blocklist sync",
          actor: req.user._id,
          metadata: { layer: "system" }
        },
        async task => {
          await cache.rebuild(namespace);
          const snapshot = await head();
          const active = (snapshot.intents || []).filter(
            intent => !snapshot.automation?.find(setting => setting.host === intent.host)?.paused
          );
          await enqueueDeliveries(snapshot);
          const byKey = new Map(active.map(intent => [automation.jobKey(intent), intent]));
          const failed = await CoreJob.find({
            dedupeKey: { $in: [...byKey.keys()] },
            status: { $in: ["failed", "cancelled"] },
            archivedAt: null
          })
            .select("dedupeKey")
            .lean();
          for (const row of failed) {
            task.assertLease();
            await authorizeTarget(req.user, byKey.get(row.dedupeKey));
            await jobs.retry(String(row._id)).catch(error => {
              if (error.statusCode !== 409) throw error;
            });
          }
          return { ...status(), taskId: task.id };
        }
      );
    });
  }

  async function edgePreview(input) {
    const host = input?.host;
    if (
      !host ||
      matcher.hostname(host) !== host ||
      (!managedHosts().includes(host) && !(await Delivery.exists({ site: host })))
    )
      throw new AppError(400, "url_blocklist.host_invalid");
    const { _id, rules, holds } = await head();
    const effective = input.drafts === "1" ? rules : automation.effectiveRules(rules, holds);
    const active = layer =>
      effective.filter(
        rule => (rule.enabled || input.drafts === "1") && rule.host === input.host && rule.layers.includes(layer)
      );
    return {
      revision: _id,
      nginx: {
        ...edge.managedNginx(input.host, active("nginx"), _id),
        bootstrapHttp: edge.managedNginx(input.host, [], 0).http
      },
      cloudflare: edge.expressions(input.host, active("cloudflare"))
    };
  }

  async function inspectEdge(host) {
    if (!managedHosts().includes(host)) throw new AppError(400, "url_blocklist.host_invalid");
    return edge.inspect(host);
  }

  async function ruleEdgeEvidence(id, revision) {
    if (!/^(?:xmlrpc-example|[0-9a-f-]{36})$/i.test(id) || !/^(0|[1-9]\d*)$/.test(String(revision))) invalid();
    const current = await head();
    if (String(current._id) !== revision) throw new AppError(409, "errors.conflict");
    const rule = current.rules.find(item => item.id === id && item.enabled && item.layers.includes("cloudflare"));
    if (!rule) throw new AppError(404, "errors.not_found");
    if (expiry.pendingForTarget([rule], rule.host, "cloudflare"))
      return { revision: current._id, state: "awaiting_configuration", observedAt: null, checkedAt: new Date() };
    const intent = current.intents?.find(item => item.host === rule.host && item.layer === "cloudflare");
    const observed = intent
      ? await cloudflareDelivery.evidence(intent, rule, intent.createdAt || current.createdAt)
      : { state: "awaiting_configuration", observedAt: null, checkedAt: new Date() };
    return { revision: current._id, desired: intent?.revision ?? null, ...observed };
  }

  async function nginxTargets(req) {
    const items = await require("./nginxManager").hosts(req.user);
    return items
      .filter(item => item.configured !== false)
      .map(item => ({ id: item.id, name: item.name || item.label || item.id }));
  }

  async function syncDelivery(req, apply) {
    const { site, layer, target, revision, confirmed } = req.body || {};
    if (!site || matcher.hostname(site) !== site) throw new AppError(400, "url_blocklist.host_invalid");
    if (
      !["nginx", "cloudflare"].includes(layer) ||
      (layer === "nginx" && target !== "primary" && (typeof target !== "string" || !/^[a-f0-9]{24}$/i.test(target))) ||
      !Number.isSafeInteger(revision) ||
      (apply && confirmed !== true)
    )
      invalid();
    return lock.run(
      "security.url_blocklist_delivery",
      async guard => {
        const saved = await head();
        const intent = saved.intents?.find(
          item => item.host === site && item.layer === layer && (layer === "cloudflare" || item.target === target)
        );
        const snapshot = {
          ...saved,
          _id: intent?.revision ?? saved._id,
          rules: automation.effectiveRules(saved.rules, saved.holds)
        };
        if (saved._id !== revision) throw new AppError(409, "errors.conflict");
        const details = {
          action: apply ? "security.url_blocklist_edge_apply" : "security.url_blocklist_edge_check",
          resource: "url-blocklist",
          target: site,
          metadata: { revision, layer }
        };
        const perform = async task => {
          guard.assert();
          const result =
            layer === "nginx"
              ? await nginxDelivery.sync(req, site, target, snapshot, apply, guard)
              : await cloudflareDelivery.observe(site, snapshot, apply, task, intent?.target);
          if (apply && (!result || ["failed", "drift", "unknown", "rolled_back"].includes(result.state))) {
            const error = result?.error || "edge_outcome_unknown";
            throw new AppError(error === "zone_rate_limited" ? 429 : 409, "url_blocklist." + error);
          }
          const evidence =
            layer === "nginx" && !apply && result ? await edgeStatistics.nginxVerifications([result]) : null;
          return publicDelivery(result, snapshot._id, {
            zoneId: result?.layer === "cloudflare" ? cfConnection.settings().zoneId : null,
            nginxVerification: evidence?.get(result?._id)
          });
        };
        try {
          if (!apply) return await perform();
          return await audit.operation(req, details, () =>
            layer === "cloudflare"
              ? require("./systemTasks").run(
                  {
                    kind: "security.url_blocklist.sync",
                    title: "URL Blocklist Cloudflare",
                    actor: req.user._id,
                    metadata: { layer, revision }
                  },
                  perform
                )
              : perform()
          );
        } finally {
          require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", { revision });
        }
      },
      { key: "security:url-blocklist", busyMessage: "errors.conflict" }
    );
  }

  return { edgePreview, inspectEdge, ruleEdgeEvidence, nginxTargets, retry, syncDelivery };
};
