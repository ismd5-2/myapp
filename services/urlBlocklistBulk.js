const listing = require("./urlBlocklistListing");
const crypto = require("node:crypto");
const AppError = require("./appError");
const transfer = require("./urlBlocklistTransfer");
const capacity = require("./urlBlocklistCapacity");
const automation = require("./urlBlocklistAutomation");
const systemTasks = require("./systemTasks");
const {
  managedHosts,
  invalid,
  ruleInput,
  assertLayerCapability,
  validate,
  ruleIndex,
  assertWhitelist
} = require("./urlBlocklistRules");

module.exports = function createBulk({
  assertV2Write,
  authorizeTarget,
  ensureWriter,
  head,
  notify,
  snapshotCommit,
  tickAutomation,
  withPublishLock
}) {
  async function prepareBatch(user, current, input) {
    ensureWriter(user);
    const { action, ids, confirmedEdgeOnly } = input;
    if (
      !["enable", "disable", "remove", "layers", "expiration"].includes(action) ||
      !Array.isArray(ids) ||
      !ids.length ||
      ids.some(id => typeof id !== "string" || !/^(?:xmlrpc-example|[0-9a-f-]{36})$/i.test(id)) ||
      new Set(ids).size !== ids.length
    )
      invalid();
    const selected = new Set(ids);
    const before = current.rules.filter(rule => selected.has(rule.id));
    if (ids.length !== before.length) throw new AppError(404, "errors.not_found");
    const after =
      action === "remove"
        ? []
        : before.map(rule => ({
            ...ruleInput(
              {
                ...rule,
                expiresAt: rule.expiresAt?.toISOString(),
                ...(action === "enable" || action === "disable" ? { enabled: action === "enable" } : {}),
                ...(action === "layers" ? { layers: input.layers } : {}),
                ...(action === "expiration" ? { expiresAt: input.expiresAt } : {})
              },
              rule.id
            ),
            source: rule.source,
            reason: rule.reason
          }));
    if (
      (action === "layers" && !Array.isArray(input.layers)) ||
      (action === "expiration" && input.expiresAt === undefined)
    )
      invalid();
    const byId = new Map(after.map(rule => [rule.id, rule]));
    const rules = current.rules.flatMap(rule =>
      selected.has(rule.id) ? (byId.has(rule.id) ? [byId.get(rule.id)] : []) : [rule]
    );
    validate(rules, current.capacity);
    const exclusions = new Set(current.exclusions || []);
    const targets = new Map();
    let requiresEdgeConfirmation = false;
    for (const rule of [...before, ...after]) {
      if (!rule.enabled) continue;
      const settings = current.automation?.find(item => item.host === rule.host);
      if (rule.layers.includes("nginx")) {
        if (!settings?.nginx?.length) throw new AppError(409, "url_blocklist.configure_edge_first");
        for (const target of settings.nginx) targets.set("nginx:" + target, { layer: "nginx", target });
      }
      if (rule.layers.includes("cloudflare") && !settings?.zone)
        throw new AppError(409, "url_blocklist.configure_edge_first");
    }
    for (const rule of after) {
      if (rule.enabled && !rule.layers.includes("system")) requiresEdgeConfirmation = true;
    }
    for (const rule of before) {
      if (rule.source === "automatic" && !byId.get(rule.id)?.enabled) exclusions.add(automation.signature(rule));
    }
    if (exclusions.size > 1000) throw new AppError(409, "url_blocklist.exclusions_limit");
    for (const target of targets.values()) await authorizeTarget(user, target);
    const holds = automation.transitionHolds(current.rules, rules, current.holds, user._id);
    for (const rule of automation.effectiveRules(rules, holds)) assertLayerCapability(rule);
    return { rules, before, after, holds, exclusions: [...exclusions], requiresEdgeConfirmation, confirmedEdgeOnly };
  }

  async function batch(req, commit) {
    const input = req.body || {};
    const { revision } = input;
    if (!Number.isSafeInteger(revision) || revision < 0) invalid();
    const execute = async guard => {
      const current = await head();
      if (current._id !== revision) throw new AppError(409, "errors.conflict");
      const plan = await prepareBatch(req.user, current, input);
      if (!commit) {
        await assertV2Write(current, { ...plan, whitelist: current.whitelist, capacity: current.capacity });
        assertWhitelist(automation.effectiveRules(plan.rules, plan.holds), current.whitelist);
        return {
          revision,
          items: plan.before.map(rule => ({
            before: rule,
            after: plan.after.find(next => next.id === rule.id) || null
          })),
          requiresEdgeConfirmation: plan.requiresEdgeConfirmation
        };
      }
      if (input.confirmed !== true) invalid();
      if (plan.requiresEdgeConfirmation && plan.confirmedEdgeOnly !== true)
        throw new AppError(409, "url_blocklist.confirm_edge_only");
      const action = "security.url_blocklist_bulk_" + input.action;
      return snapshotCommit(
        req,
        current,
        { rules: plan.rules, holds: plan.holds, exclusions: plan.exclusions, action, automation: current.automation },
        {
          action,
          resource: "url-blocklist",
          target: "batch",
          before: plan.before,
          after: plan.after,
          metadata: { revision: revision + 1 }
        },
        guard
      );
    };
    if (!commit) return execute();
    const result = await systemTasks.observe(
      {
        kind: "security.url_blocklist.sync",
        title: "URL Blocklist",
        actor: req.user._id,
        metadata: { operation: "bulk", revision }
      },
      () => withPublishLock(execute)
    );
    notify(result.revision);
    void tickAutomation();
    return result;
  }

  async function importRules(req, commit) {
    ensureWriter(req.user);
    const input = req.body || {};
    const { revision } = input;
    if (!Number.isSafeInteger(revision) || revision < 0 || (commit && input.confirmed !== true)) invalid();
    const { rows, errors } = transfer.decode(input);
    const execute = async guard => {
      const current = await head();
      if (current._id !== revision) throw new AppError(409, "errors.conflict");
      const rules = [...current.rules];
      const hosts = managedHosts();
      const addToIndex = ruleIndex(hosts);
      rules.forEach(addToIndex);
      const limits = capacity.report(rules, current.capacity, hosts);
      const byHost = new Map(limits.hosts.map(row => [row.host, row]));
      const imported = [];
      const invalidRows = new Set(errors.map(item => item.row));
      const issues = [...errors];
      for (const { row, value } of rows) {
        if (invalidRows.has(row)) continue;
        try {
          const rule = ruleInput(value, commit ? crypto.randomUUID() : "import-" + row);
          const quota = byHost.get(rule.host);
          if (
            (limits.total.limit !== null && limits.total.used >= limits.total.limit) ||
            (quota.limit !== null && quota.used >= quota.limit)
          )
            throw new AppError(409, "url_blocklist.capacity_exhausted");
          if (rule.enabled) {
            const settings = current.automation?.find(item => item.host === rule.host);
            if (
              (rule.layers.includes("nginx") && !settings?.nginx?.length) ||
              (rule.layers.includes("cloudflare") && !settings?.zone)
            )
              throw new AppError(409, "url_blocklist.configure_edge_first");
            if (rule.layers.includes("nginx"))
              for (const target of settings.nginx) await authorizeTarget(req.user, { layer: "nginx", target });
          }
          addToIndex(rule);
          quota.used++;
          limits.total.used++;
          rules.push(rule);
          imported.push({ row, rule });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          issues.push({ row, error: error.i18nKey });
        }
      }
      const requiresEdgeConfirmation = imported.some(({ rule }) => rule.enabled && !rule.layers.includes("system"));
      if (!commit) {
        if (!issues.length) {
          assertWhitelist(automation.effectiveRules(rules, current.holds), current.whitelist);
          await assertV2Write(current, { rules, whitelist: current.whitelist, capacity: current.capacity });
        }
        return { revision, items: imported, errors: issues, requiresEdgeConfirmation };
      }
      if (issues.length) invalid();
      if (requiresEdgeConfirmation && input.confirmedEdgeOnly !== true)
        throw new AppError(409, "url_blocklist.confirm_edge_only");
      const action = "security.url_blocklist_import";
      return snapshotCommit(
        req,
        current,
        { rules, action, holds: current.holds, exclusions: current.exclusions, automation: current.automation },
        {
          action,
          resource: "url-blocklist",
          target: "import",
          after: imported.map(item => item.rule),
          metadata: { revision: revision + 1 }
        },
        guard
      );
    };
    if (!commit) return execute();
    const result = await systemTasks.observe(
      {
        kind: "security.url_blocklist.sync",
        title: "URL Blocklist",
        actor: req.user._id,
        metadata: { operation: "import", revision }
      },
      () => withPublishLock(execute)
    );
    notify(result.revision);
    void tickAutomation();
    return result;
  }

  async function exportRules(query) {
    const current = await head();
    if (query.revision !== undefined && query.revision !== String(current._id))
      throw new AppError(409, "errors.conflict");
    const filters = {
      host: query.host,
      layer: query.layer,
      state: query.state,
      q: query.q,
      sort: query.sort,
      direction: query.direction
    };
    const pages = [];
    for (let start = 0; start < Math.max(1, current.rules.length); start += 100)
      pages.push(...listing.list(current, { ...filters, start, limit: 100 }).data);
    const ids = query.ids === undefined ? null : typeof query.ids === "string" ? new Set(query.ids.split(",")) : null;
    if (query.ids !== undefined && !ids) invalid();
    return {
      revision: current._id,
      ...transfer.encode(query.format || "json", ids ? pages.filter(rule => ids.has(rule.id)) : pages)
    };
  }

  return { batch, exportRules, importRules };
};
