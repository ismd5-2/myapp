"use strict";
const { Setup } = require("../../models/Facebook");
const User = require("../../models/User");
const accounts = require("./accounts");
const { assertAccess } = require("../accountControl");
const { eligible, kind } = require("./config");
const { id } = require("../zaloBot/common");
const access = require("../mcp/policy");
const writes = require("../backgroundWrites");
const signIn = require("./signIn");
const notification = require("../notification");
const logger = require("../logger");
const interval = 6 * 3600000;
const needsLogin = issue => issue === "auth" || issue === "identity";

async function allowed(owner) {
  const user = await User.findById(owner)
    .select("role permissions active status archivedAt accountControl emailVerification")
    .lean();
  if (!eligible(user)) return false;
  try {
    assertAccess(user);
    return true;
  } catch {
    return false;
  }
}

// Apply only after the caller has fenced the specific run or check ticket.
function health(previousIssue, issue, set, unset) {
  const now = Date.now();
  set.sessionCheckedAt = new Date(now);
  set.sessionNextAt = new Date(now + (issue ? 3600000 : interval));
  unset.sessionTicket = 1;
  if (!issue) {
    unset.sessionIssue = unset.sessionAlert = 1;
    return;
  }
  set.sessionIssue = issue;
  if (!needsLogin(issue)) return;
  if (!needsLogin(previousIssue)) set.sessionAlert = id();
  set.state = "failed";
  set.connectionIssue = issue;
  unset.goDiagnostic = 1;
  for (const name of ["run", "probe", "lease", "until"]) unset[name] = 1;
}

function due(saved, now) {
  if (!saved) return false;
  if (saved.sessionAlert) return true;
  if (!(saved.monitor ?? saved.run) || saved.probe || needsLogin(saved.sessionIssue)) return false;
  if (saved.run && saved.state !== "online") return false;
  return (saved.sessionNextAt?.getTime() ?? (saved.sessionCheckedAt ? +saved.sessionCheckedAt + interval : 0)) <= now;
}

async function inspect(row, slot, cfg, guard) {
  const saved = accounts.stored(row, slot);
  const prefix = accounts.path(slot) + ".";
  const fields = values => Object.fromEntries(Object.entries(values).map(([k, v]) => [prefix + k, v]));
  const base = { _id: row._id, owner: row.owner, [prefix + "version"]: saved.version };
  if (saved.sessionAlert) {
    const match = { ...base, [prefix + "sessionAlert"]: saved.sessionAlert };
    if (!(await Setup.exists(match))) return;
    guard.assertLease();
    await notification.create({
      userId: row.owner,
      category: "system",
      type: "warning",
      titleKey: "mcp.fbTitle",
      messageKey: "mcp.fbSessionAlert",
      params: { account: "••••" + (cfg.account.length > 4 ? cfg.account.slice(-4) : "") },
      data: { url: "/admin?tab=core&coreTab=facebook" },
      dedupeKey: "facebook-session:" + saved.sessionAlert
    });
    await Setup.updateOne(match, { $unset: fields({ sessionAlert: 1 }) });
    return;
  }
  const ticket = id();
  const claim = await Setup.updateOne(
    {
      ...base,
      revision: row.revision,
      ...fields({
        run: saved.run ?? null,
        state: saved.state ?? null,
        sessionNextAt: saved.sessionNextAt ?? null,
        sessionTicket: saved.sessionTicket ?? null,
        sessionIssue: saved.sessionIssue ?? null
      })
    },
    { $set: fields({ sessionTicket: ticket, sessionNextAt: new Date(Date.now() + 120000) }) }
  );
  if (!claim.matchedCount) return;
  guard.assertLease();
  const issue = await signIn.check(cfg.account, cfg.session.cookie, guard.signal).catch(() => "worker");
  guard.assertLease();
  if (accounts.external() || !(await allowed(row.owner))) return;
  const set = {},
    unset = {};
  health(saved.sessionIssue, issue, set, unset);
  const result = await Setup.updateOne(
    { ...base, [prefix + "sessionTicket"]: ticket },
    { $set: fields(set), $unset: fields(unset) }
  );
  if (result.matchedCount) access.changed(row.owner);
}

let cursor = 0;
async function scan() {
  const row = await accounts.read();
  if (!row.owner || row.host) return;
  const now = Date.now();
  const slots = accounts.slots(row);
  // An unavailable alert destination must not starve checks of other accounts.
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[cursor % slots.length];
    cursor = (cursor + 1) % slots.length;
    if (kind(slot) !== "personal" || !due(accounts.stored(row, slot), now)) continue;
    let cfg;
    try {
      cfg = accounts.resolve(row, slot);
    } catch {
      continue;
    }
    if (!cfg?.session) continue;
    if (!(await allowed(row.owner))) return;
    // One bounded read-only probe per pass, independent of the listener heartbeat.
    await writes.run(guard => inspect(row, slot, cfg, guard));
    return;
  }
}
let next = 0,
  pending;
function tick() {
  if (pending || Date.now() < next) return;
  next = Date.now() + 30000;
  pending = scan()
    .catch(() => logger.warn("facebook.session_check_failed"))
    .finally(() => {
      pending = null;
    });
}
module.exports = { allowed, health, needsLogin, tick, scan, drain: () => pending };
