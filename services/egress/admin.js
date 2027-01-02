"use strict";
const policy = require("./policy");
const scopes = require("./scopes");
const Addon = require("../../models/Addon");
const i18n = require("../i18n");
const store = require("./store");
const catalog = require("./catalog");
const AppError = require("../appError");

const invalid = () => {
  throw new AppError(400, "egress.invalid");
};
const fold = value => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ", "d");
const matches = (term, ...parts) => !term || parts.some(value => value != null && fold(value).includes(term));
function pagination({ page = "1", limit = "50", q = "" }) {
  if (
    typeof q !== "string" ||
    q.length > 100 ||
    typeof page !== "string" ||
    typeof limit !== "string" ||
    !/^[1-9]\d*$/.test(page) ||
    !/^[1-9]\d*$/.test(limit) ||
    Number(limit) > 100 ||
    !Number.isSafeInteger(Number(page) * Number(limit))
  )
    invalid();
  return { term: fold(q.trim()), start: (Number(page) - 1) * Number(limit), size: Number(limit) };
}
async function serviceScopes(state) {
  const saved = Object.keys(state.rules).filter(scopes.service);
  return [...new Set([...policy.scopes, ...(await store.services()), ...saved])];
}
async function ruleRows(state, name) {
  const [services, addons] = await Promise.all([
    serviceScopes(state),
    Addon.find({ "manifest.permissions": "network:outbound" })
      .select("_id manifest.name presentation.name")
      .sort({ _id: 1 })
      .lean()
  ]);
  const labels = new Map(services.map(scope => [scope, scopes.label(scope)]));
  for (const doc of addons) {
    const scope = scopes.addonScope(doc._id);
    if (!scopes.addon(scope)) continue; // Website Crawler already has its own route.
    const title = doc.presentation?.name || doc.manifest?.name;
    labels.set(scope, typeof title === "string" ? title.trim().slice(0, 100) : undefined);
  }
  // Keep manual rules editable after an uninstall or permission change.
  for (const scope of Object.keys(state.rules).filter(scopes.addon).sort()) {
    if (!labels.has(scope)) labels.set(scope, undefined);
  }
  return Array.from(labels, ([scope, label]) => {
    const rule = state.rules[scope] || { target: "inherit", mode: "strict" };
    return { scope, label, ...rule, name: name(rule.target) };
  });
}
async function overview() {
  const { state, byId, byGroup } = await catalog.load();
  const preview = state.profiles.slice(0, 5);
  const [health, events, online, autoDisabled, services] = await Promise.all([
    store.statuses(preview),
    store.recent(),
    catalog.profiles().countDocuments({ enabled: true, "health.ok": true }),
    catalog.profiles().countDocuments({ enabled: false, "health.autoDisabled": true }),
    serviceScopes(state)
  ]);
  return {
    revision: state.revision,
    maxActiveVpn: state.maxActiveVpn,
    activeVpn: policy.activeVpn(state),
    total: state.profiles.length,
    enabled: state.profiles.filter(p => p.enabled).length,
    online,
    autoDisabled,
    profiles: preview.map(policy.publicProfile),
    health,
    events: events.map(e => ({
      ...e,
      label: scopes.label(e.scope),
      name: (byId.get(e.id) || byGroup.get(e.id))?.name
    })),
    scopes: services
  };
}
async function matchingHealth(term, status) {
  const filter = {
    online: { enabled: true, "health.ok": true },
    offline: { enabled: true, "health.ok": false },
    suspended: { enabled: false, "health.autoDisabled": true },
    pending: { enabled: true, health: { $exists: false } }
  };
  const byStatus = Object.hasOwn(filter, status);
  // Exit IPs are the only searchable field outside the encrypted catalogue.
  const ipSearch = !!term && /^[a-f\d.:]+$/.test(term);
  if (!byStatus && !ipSearch) return {};
  const ids = byStatus ? new Set() : null;
  const addresses = new Set();
  const cursor = catalog
    .profiles()
    .find(byStatus ? filter[status] : { "health.ip": { $exists: true } }, { projection: { "health.ip": 1 } });
  for await (const row of cursor) {
    ids?.add(row._id);
    if (ipSearch && row.health?.ip?.toLowerCase().includes(term)) addresses.add(row._id);
  }
  return { ids, addresses };
}
async function page(kind, query) {
  const { term, start, size } = pagination(query);
  const { state, byId, byGroup } = await catalog.load();
  const name = id => (byId.get(id) || byGroup.get(id))?.name;
  const result = (items, render) => ({
    items: items.slice(start, start + size).map(render),
    total: items.length,
    revision: state.revision
  });
  if (kind === "choices") {
    const items = query.members === "1" ? state.profiles : [...state.profiles, ...state.groups];
    return result(term ? items.filter(p => matches(term, p.name, p.host, p.type, p.id)) : items, ({ id, name }) => ({
      id,
      name
    }));
  }
  if (kind === "profiles") {
    const status = query.status || "all";
    if (!["all", "enabled", "disabled", "suspended", "online", "offline", "pending"].includes(status)) invalid();
    const { ids, addresses } = await matchingHealth(term, status);
    const items =
      !term && status === "all"
        ? state.profiles
        : state.profiles.filter(
            p =>
              (status !== "enabled" || p.enabled) &&
              (status !== "disabled" || !p.enabled) &&
              (!ids || ids.has(p.id)) &&
              (addresses?.has(p.id) || matches(term, p.name, p.type, p.host, p.port, p.id))
          );
    const health = await store.statuses(items.slice(start, start + size));
    return result(items, p => ({ ...policy.publicProfile(p), health: health[p.id] }));
  }
  if (kind === "groups") {
    const groups = term
      ? state.groups.filter(
          g => matches(term, g.name, g.strategy, g.id) || g.members.some(id => matches(term, name(id)))
        )
      : state.groups;
    return result(groups, ({ members, ...group }) => ({
      ...group,
      memberCount: members.length,
      memberNames: members.slice(0, 5).map(name)
    }));
  }
  if (kind === "rules") {
    const rules = await ruleRows(state, name);
    const vi = i18n.baseDictionary("vi").egress;
    const en = i18n.baseDictionary("en").egress;
    return result(
      rules.filter(
        r =>
          matches(term, r.scope, r.label, r.name, r.mode, r.target) ||
          (policy.scopes.includes(r.scope) && matches(term, vi[r.scope], en[r.scope]))
      ),
      r => r
    );
  }
  invalid();
}
async function group(id) {
  const { state, byId, byGroup } = await catalog.load();
  const item = byGroup.get(id);
  if (!item) throw new AppError(404, "errors.not_found");
  return {
    revision: state.revision,
    item: { ...item, memberNames: item.members.map(member => byId.get(member)?.name) }
  };
}
module.exports = { overview, page, group };
