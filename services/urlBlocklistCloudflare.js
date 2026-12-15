const { randomBytes } = require("node:crypto");
const Delivery = require("../models/UrlBlocklistDelivery");
const provider = require("./cloudflareDefense");
const edge = require("./urlBlocklistEdge");
const expiry = require("./urlBlocklistExpiry");
const AppError = require("./appError");

const rulePhase = "http_request_firewall_custom";
const ids = /^[a-f0-9]{32}$/i;
const same = (rule, spec) =>
  rule.ref === spec.ref && rule.action === "block" && rule.enabled !== false && rule.expression === spec.expression;

function fail(code, status = 409) {
  return new AppError(status, "url_blocklist." + code);
}

function describe(error) {
  if ([401, 403].includes(error.providerStatus)) return "zone_permission_denied";
  if (error.providerStatus === 429) return "zone_rate_limited";
  if (error.i18nKey?.startsWith("url_blocklist.")) return error.i18nKey.slice("url_blocklist.".length);
  return "edge_outcome_unknown";
}

function desiredRules(owner, site, rules) {
  return edge.expressions(site, rules).map((item, index) => ({
    ...item,
    ref: owner + "_" + String(index + 1),
    description: "URL Blocklist " + site + " (" + (index + 1) + ")",
    enabled: true
  }));
}

function changes(entry, owner, known, desired, recovery = []) {
  const intents = [...known, ...recovery];
  const managed = new Map();
  const refs = new Map(desired.map(rule => [rule.ref, rule]));
  for (const rule of entry.rules) {
    const identity = known.find(item => item.id === rule.id);
    if (identity && identity.ref !== rule.ref) throw fail("edge_drift");
    if (typeof rule.ref !== "string" || !rule.ref.startsWith(owner + "_")) continue;
    if (!ids.test(rule.id || "") || managed.has(rule.ref)) throw fail("edge_drift");
    // A provider response can be lost after creating a rule. Adopt its ID only
    // if the exact reference and expression were saved in our intent first.
    if (!identity && !intents.some(item => same(rule, item))) throw fail("edge_drift");
    managed.set(rule.ref, rule);
  }
  const update = desired
    .filter(rule => managed.has(rule.ref) && !same(managed.get(rule.ref), rule))
    .map(rule => [managed.get(rule.ref).id, rule]);
  return {
    managed: [...managed.values()],
    create: desired.filter(rule => !managed.has(rule.ref)),
    update,
    remove: [...managed.values()].filter(rule => !refs.has(rule.ref))
  };
}

function checkCapacity(entry, plan, quota, desiredCount) {
  if (!desiredCount) return;
  if (!Number.isSafeInteger(quota)) throw fail("zone_quota_unknown");
  if (entry.rules.length - plan.remove.length + plan.create.length > quota) throw fail("zone_quota_exceeded");
  // Skip rules are evaluated in order. Their filters may cover this site,
  // so require the zone owner to resolve any active Skip before applying.
  if (entry.rules.some(rule => rule.action === "skip" && rule.enabled !== false)) throw fail("zone_skip_active");
}

async function entrypoint(zone) {
  const url = "/zones/" + zone + "/rulesets";
  try {
    const entry = await provider.request(url + "/phases/" + rulePhase + "/entrypoint");
    if (!ids.test(entry?.id || "") || !Array.isArray(entry.rules ?? [])) throw fail("edge_outcome_unknown", 502);
    return { id: entry.id, rules: entry.rules || [] };
  } catch (error) {
    if (error.providerStatus !== 404) throw error;
    return { id: null, rules: [] };
  }
}

async function runChanges(zone, entry, plan, quota, guard) {
  const root = "/zones/" + zone + "/rulesets";
  if (!entry.id) {
    if (plan.create.length) {
      guard.assert();
      await provider.request(root, {
        method: "POST",
        body: { name: "Zone custom firewall", kind: "zone", phase: rulePhase, rules: plan.create }
      });
    }
    return;
  }
  const route = root + "/" + entry.id + "/rules";
  // Preserve existing blocks until replacement rules can fit or the provider
  // requires a slot to be released. Each call is limited to an owned rule.
  const remove = [...plan.remove];
  let available = (quota ?? entry.rules.length) - entry.rules.length;
  async function removeRule(rule) {
    guard.assert();
    await provider.request(route + "/" + rule.id, { method: "DELETE" });
  }
  for (const [id, rule] of plan.update) {
    guard.assert();
    await provider.request(route + "/" + id, { method: "PATCH", body: rule });
  }
  for (const rule of plan.create) {
    while (available <= 0 && remove.length) {
      await removeRule(remove.shift());
      available++;
    }
    guard.assert();
    await provider.request(route, { method: "POST", body: rule });
    available--;
  }
  for (const rule of remove) await removeRule(rule);
}

function specs(rules) {
  return rules.map(({ id, ref, expression, description }) => ({
    id,
    ref,
    expression,
    description,
    action: "block",
    enabled: true
  }));
}

function observedRules(row, managed, checkedAt) {
  const rules = specs(managed);
  const identity = items => items.map(rule => [rule.id, rule.ref, rule.expression]).sort();
  const unchanged =
    row.state === "configured" &&
    !row.pending &&
    JSON.stringify(identity(row.observed?.rules || [])) === JSON.stringify(identity(rules));
  return { rules, analyticsSince: (unchanged && row.observed?.analyticsSince) || checkedAt };
}

function converged(plan) {
  return !plan.create.length && !plan.update.length && !plan.remove.length;
}

async function readPlan(site, zone, row, snapshot, guard) {
  const capability = await edge.inspectZone(site, zone, guard);
  const { entry, quota } = capability;
  const rules = snapshot.rules.filter(rule => rule.enabled && rule.host === site && rule.layers.includes("cloudflare"));
  if (!entry || (!capability.proxied && rules.length)) throw fail(capability.error || "hostname_not_proxied");
  if (entry.id !== null && (!ids.test(entry.id || "") || !Array.isArray(entry.rules)))
    throw fail("edge_outcome_unknown", 502);
  const desired = desiredRules(row.owner, site, rules);
  const known = [...(row.observed?.rules || []), ...(row.pending?.observed || [])];
  const plan = changes(entry, row.owner, known, desired, row.pending?.desired);
  checkCapacity(entry, plan, quota, desired.length);
  return { entry, quota, desired, known, plan };
}

async function observe(site, snapshot, apply, task, expectedZone) {
  if (apply && expiry.pendingForTarget(snapshot.rules, site, "cloudflare")) throw fail("edge_expiry_pending");
  return provider.withZoneLock(async guard => {
    const { zoneId, enabled, hasToken } = provider.settings();
    if (!enabled || !hasToken || !ids.test(zoneId || "")) throw fail("zone_not_configured");
    if (expectedZone && expectedZone !== zoneId) throw fail("zone_changed");
    const id = "cloudflare:" + site;
    let row = await Delivery.findById(id).lean();
    if (row && row.target !== zoneId && (row.pending || row.observed?.rules?.length)) throw fail("zone_changed");
    if (!row || row.target !== zoneId) {
      if (!apply) return null;
      const owner = "qit_url_" + randomBytes(12).toString("hex");
      row = await Delivery.findOneAndUpdate(
        { _id: id },
        {
          $set: { layer: "cloudflare", site, target: zoneId, owner, state: "pending", verified: null },
          $unset: { observed: 1 }
        },
        { upsert: true, returnDocument: "after" }
      ).lean();
    }
    if (row.retryAt && new Date(row.retryAt).getTime() > Date.now()) {
      const error = fail("zone_rate_limited", 429);
      error.retryDelayMs = new Date(row.retryAt).getTime() - Date.now();
      throw error;
    }
    const persist = values => Delivery.updateOne({ _id: id, owner: row.owner }, values);
    const stamp = () => ({ checkedAt: new Date(), desired: snapshot._id, ...(task && { taskId: task.id }) });
    let started = false;
    try {
      const { entry, quota, desired, known, plan } = await readPlan(site, zoneId, row, snapshot, guard);
      if (!converged(plan) && !apply) {
        await persist({
          $set: {
            ...stamp(),
            state: row.verified === snapshot._id ? "drift" : "pending",
            error: row.verified === snapshot._id ? "edge_drift" : ""
          }
        });
        return Delivery.findById(id).lean();
      }
      // Persist the exact intent before any provider write. This keeps retries
      // idempotent across network timeouts and worker interruption.
      if (!converged(plan)) {
        if (expiry.pendingForTarget(snapshot.rules, site, "cloudflare")) throw fail("edge_expiry_pending");
        const replacement = specs(plan.managed);
        const intent = {
          desired,
          previous: row.pending?.previous || replacement,
          observed: replacement,
          revision: snapshot._id
        };
        await persist({
          $set: { ...stamp(), state: "applying", error: "", pending: intent }
        });
        started = true;
        const guarded = {
          assert() {
            guard.assert();
            task?.assertLease();
          }
        };
        try {
          await runChanges(zoneId, entry, plan, quota, guarded);
        } catch (error) {
          // Do not replay after timeout, rate limiting or a lost lease.
          // A definite provider rejection after some writes can be compensated
          // when the previous owned rules and IDs are still observable.
          if ([400, 409, 422].includes(error.providerStatus)) {
            try {
              const live = await entrypoint(zoneId);
              const reverse = changes(live, row.owner, known, intent.previous, desired);
              await runChanges(zoneId, live, reverse, quota, guarded);
              const restored = changes(await entrypoint(zoneId), row.owner, known, intent.previous, intent.previous);
              if (!converged(restored)) throw fail("edge_outcome_unknown");
              await persist({
                $set: {
                  ...stamp(),
                  state: "rolled_back",
                  error: "edge_provider_rejected",
                  observed: { rules: specs(restored.managed) }
                },
                $unset: { pending: 1 }
              });
              return Delivery.findById(id).lean();
            } catch {
              // Keep the journal for a fresh readback.
            }
          }
          throw error;
        }
      }
      const verified = started
        ? changes(await entrypoint(zoneId), row.owner, known, desired, [...desired, ...(row.pending?.desired || [])])
        : plan;
      if (!converged(verified)) throw fail("edge_outcome_unknown", 502);
      const checked = stamp();
      await persist({
        $set: {
          ...checked,
          state: "configured",
          error: "",
          verified: snapshot._id,
          observed: observedRules(row, verified.managed, checked.checkedAt)
        },
        $unset: { pending: 1, retryAt: 1 }
      });
      return Delivery.findById(id).lean();
    } catch (error) {
      const code = describe(error);
      const state =
        started || row.pending || code === "edge_outcome_unknown"
          ? "unknown"
          : code === "edge_drift"
            ? "drift"
            : "failed";
      await persist({
        $set: {
          ...stamp(),
          state,
          error: code,
          ...(code === "zone_rate_limited" && { retryAt: new Date(Date.now() + (error.retryAfterMs || 60000)) })
        }
      });
      return Delivery.findById(id).lean();
    }
  });
}

const recentEvidence = new Map();

function ownedRulesForEvidence(row, rule) {
  const expression = edge.expressions(rule.host, [rule])[0].expression;
  const list = expression.indexOf("{") + 1;
  const prefix = expression.slice(0, list);
  const path = JSON.stringify(rule.path);
  if (!row.owner) return [];
  return (row.observed?.rules || [])
    .filter(
      item =>
        ids.test(item.id) &&
        item.ref?.startsWith(row.owner + "_") &&
        item.enabled !== false &&
        item.action === "block" &&
        item.expression?.startsWith(prefix) &&
        item.expression.endsWith("})") &&
        item.expression.slice(list, -2).split(" ").includes(path)
    )
    .map(item => item.id);
}

async function evidence(intent, rule, since) {
  const key = JSON.stringify([intent.host, intent.target, intent.revision, rule.path, rule.method]);
  const previous = recentEvidence.get(key);
  if (previous && previous.until > Date.now()) return previous.result;
  if (recentEvidence.size >= 500) recentEvidence.delete(recentEvidence.keys().next().value);
  const result = (state, observedAt = null) => ({ state, observedAt, checkedAt: new Date() });
  recentEvidence.set(key, { until: Date.now() + 60000, result: result("checking") });
  let report;
  try {
    report = await provider.withZoneLock(async guard => {
      if (provider.settings().zoneId !== intent.target) return result("unavailable");
      const state = await Delivery.findById("cloudflare:" + intent.host).lean();
      if (
        state?.target !== intent.target ||
        state.verified !== intent.revision ||
        state.state !== "configured" ||
        state.pending
      )
        return result("awaiting_configuration");
      const ruleIds = ownedRulesForEvidence(state, rule);
      if (!ruleIds.length) return result("awaiting_configuration");
      const now = Date.now();
      const start = new Date(Math.max(new Date(since || 0).getTime() || 0, now - 3600000)).toISOString();
      const body = {
        query:
          'query Evidence($zone: string, $start: Time, $host: string, $path: string) { viewer { zones(filter: {zoneTag: $zone}) { firewallEventsAdaptive(limit: 10, orderBy: [datetime_DESC], filter: {datetime_geq: $start, clientRequestHTTPHost: $host, clientRequestPath: $path, action: "block"}) { datetime ruleId action clientRequestHTTPHost clientRequestPath clientRequestHTTPMethodName } } } }',
        variables: { zone: intent.target, start, host: rule.host, path: rule.path }
      };
      guard.assert();
      const data = await provider.request("/graphql", { method: "POST", body });
      const events = data.viewer?.zones?.[0]?.firewallEventsAdaptive;
      if (data.errors?.length || !Array.isArray(events)) return result("unavailable");
      const found = events.find(
        event =>
          event.action === "block" &&
          ruleIds.includes(event.ruleId) &&
          event.clientRequestHTTPHost === rule.host &&
          event.clientRequestPath === rule.path &&
          Date.parse(event.datetime) >= Date.parse(start) &&
          Date.parse(event.datetime) <= now &&
          (rule.method === "*" || event.clientRequestHTTPMethodName === rule.method)
      );
      return found ? result("event_observed", found.datetime) : result("awaiting_event");
    });
  } catch {
    // Missing Analytics access or sampled events leave the previous block in place.
    report = result("unavailable");
  }
  recentEvidence.set(key, { until: Date.now() + 60000, result: report });
  return report;
}

async function hasEvidence(intent, rule, since) {
  return (await evidence(intent, rule, since)).state === "event_observed";
}

module.exports = { changes, checkCapacity, desiredRules, evidence, hasEvidence, observe, runChanges };
