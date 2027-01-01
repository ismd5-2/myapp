const crypto = require("node:crypto");
const Delivery = require("../models/UrlBlocklistDelivery");
const AppError = require("./appError");
const matcher = require("./urlBlocklistMatcher");
const capacity = require("./urlBlocklistCapacity");
const automation = require("./urlBlocklistAutomation");
const { managedHosts, extract, invalid, assertWhitelist } = require("./urlBlocklistRules");

module.exports = function createPolicy({ ensureWriter, head, notify, snapshotCommit, withPublishLock }) {
  async function prepareWhitelist(current, input, id, remove) {
    if (!Number.isSafeInteger(input.revision) || input.revision < 0 || (remove && !id)) invalid();
    if (current._id !== input.revision) throw new AppError(409, "errors.conflict");
    const whitelist = [...(current.whitelist || [])];
    const index = whitelist.findIndex(item => item.id === id);
    if (id && index === -1) throw new AppError(404, "errors.not_found");
    const before = whitelist[index];
    let after;
    if (remove) whitelist.splice(index, 1);
    else {
      const { host, path } = extract(input.path, input.host);
      const method = input.method ?? "*";
      if (!matcher.methods.includes(method)) invalid();
      if (whitelist.some(item => item.id !== id && item.host === host && item.path === path && item.method === method))
        throw new AppError(409, "url_blocklist.overlap");
      after = { id: id || crypto.randomUUID(), host, path, method };
      if (index === -1) whitelist.push(after);
      else whitelist[index] = after;
    }
    if (whitelist.length > 250) invalid();
    if (after && (await Delivery.exists({ site: after.host })))
      throw new AppError(409, "url_blocklist.unsupported_edge_rule");
    assertWhitelist(automation.effectiveRules(current.rules, current.holds), whitelist);
    return { whitelist, before, after };
  }

  async function previewWhitelist(input) {
    if (input.remove !== undefined && typeof input.remove !== "boolean") invalid();
    const current = await head();
    const { whitelist, before, after } = await prepareWhitelist(current, input, input.id, input.remove);
    const rules = automation.effectiveRules(current.rules, current.holds);
    const oldMatcher = matcher.compile(rules, current.whitelist);
    const newMatcher = matcher.compile(rules, whitelist);
    const now = Date.now();
    const paths = [
      ...new Map([before, after].filter(Boolean).map(item => [item.host + ":" + item.path, item])).values()
    ];
    return {
      revision: current._id,
      changes: paths.map(({ host, path }) => {
        const methods = matcher.methods.filter(method => method !== "*");
        const evaluated = methods.map(method => ({
          method,
          wasBlocked: Boolean(matcher.findMatch(host, method, path, oldMatcher, now)),
          isBlocked: Boolean(matcher.findMatch(host, method, path, newMatcher, now))
        }));
        return {
          host,
          path,
          startsBlocking: evaluated.filter(item => item.isBlocked && !item.wasBlocked).map(item => item.method),
          stopsBlocking: evaluated.filter(item => item.wasBlocked && !item.isBlocked).map(item => item.method)
        };
      })
    };
  }

  async function updateWhitelist(req, id, remove = false) {
    ensureWriter(req.user);
    const result = await withPublishLock(async guard => {
      const current = await head();
      const { whitelist, before, after } = await prepareWhitelist(current, req.body || {}, id, remove);
      const action = "security.url_blocklist_whitelist";
      return snapshotCommit(
        req,
        current,
        {
          rules: current.rules,
          action,
          holds: current.holds,
          exclusions: current.exclusions,
          automation: current.automation,
          whitelist
        },
        {
          action,
          resource: "url-blocklist",
          target: (after || before).id,
          before,
          after,
          metadata: { revision: current._id + 1 }
        },
        guard
      );
    });
    notify(result.revision);
    return result;
  }

  async function updateCapacity(req) {
    ensureWriter(req.user);
    const input = req.body || {};
    if (!Number.isSafeInteger(input.revision) || input.revision < 0) invalid();
    const next = capacity.configure(input, managedHosts());
    const result = await withPublishLock(async guard => {
      const current = await head();
      if (current._id !== input.revision) throw new AppError(409, "errors.conflict");
      const action = "security.url_blocklist_capacity";
      return snapshotCommit(
        req,
        current,
        {
          rules: current.rules,
          action,
          holds: current.holds,
          exclusions: current.exclusions,
          automation: current.automation,
          capacity: next
        },
        {
          action,
          resource: "url-blocklist",
          target: "capacity",
          before: current.capacity,
          after: next,
          metadata: { revision: current._id + 1 }
        },
        guard
      );
    });
    notify(result.revision);
    return result;
  }

  return { previewWhitelist, updateWhitelist, updateCapacity };
};
