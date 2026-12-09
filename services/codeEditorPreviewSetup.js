"use strict";

const { randomUUID } = require("node:crypto");
const { Resolver } = require("node:dns").promises;
const AppError = require("./appError");
const config = require("./codeEditorPreviewConfig");
const permissions = require("./adminPermissions");
const zones = require("./cloudflareManagerZones");
const operations = require("./cloudflareManagerOperations");
const dnsRecords = require("./cloudflareManagerDns");
const updates = require("./systemUpdates");
const jobs = require("./jobQueue");
const Job = require("../models/CoreJob");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const Device = require("../models/AdminTrustedDevice");
const accountControl = require("./accountControl");

const jobName = "code-editor.preview-setup";
const domain = new URL(config.managedOrigin).hostname;
const zoneName = "quangit.pro";
const active = ["queued", "running", "retry"];

function permitted(user) {
  return (
    config.automatic() &&
    user?.role === "admin" &&
    ["layout.code", "capacity.write", "cloudflare.read", "cloudflare.dns.write"].every(grant =>
      permissions.can(user, grant)
    )
  );
}

const findZone = async user =>
  (await zones.list(user)).find(entry => entry.name === zoneName && entry.dnsEnabled && entry.hasDnsToken);
const findJob = user => Job.findOne({ name: jobName, createdBy: user._id }).sort({ createdAt: -1 }).lean();

async function status(user) {
  if (!permitted(user)) return { automatic: false };
  const [zone, job] = await Promise.all([findZone(user), findJob(user)]);
  const error = /^code_editor\.(preview_setup_(?:dns|dns_pending|conflict|https|nginx|runtime|host))$/.exec(
    job?.lastError || ""
  );
  return {
    automatic: Boolean(zone),
    status: job?.status,
    error: job?.status === "failed" ? error?.[1] || "preview_setup_host" : undefined
  };
}

async function start(user, session) {
  if (!permitted(user)) throw new AppError(403, "code_editor.preview_forbidden");
  const zone = await findZone(user);
  if (!zone) throw new AppError(409, "code_editor.preview_setup_dns");
  const previous = await findJob(user);
  if (active.includes(previous?.status)) return { automatic: true, status: previous.status };
  const job = await jobs.enqueue(
    jobName,
    { zoneId: zone.id, account: String(user._id), session: String(session) },
    {
      createdBy: user._id,
      maxAttempts: 4,
      dedupeKey: jobName + ":" + user._id + ":" + (previous?._id || "initial")
    }
  );
  return { automatic: true, status: job.status };
}

function setupError(kind, delay = 0) {
  const error = new AppError(409, "code_editor.preview_setup_" + kind);
  error.retryDelayMs = delay;
  return error;
}

function desiredRecord(apex, siblings) {
  const types = ["A", "AAAA", "CNAME"];
  const addresses = apex.filter(record => types.includes(record.type));
  if (
    !addresses.length ||
    addresses.some(record => typeof record.proxied !== "boolean" || record.proxied !== addresses[0].proxied)
  )
    throw setupError("dns");
  const proxied = addresses[0].proxied;
  const record = { name: domain, type: "CNAME", content: zoneName, proxied, ttl: proxied ? 1 : 300 };
  if (siblings.length && (siblings.length !== 1 || !dnsRecords.comparable(siblings[0], record)))
    throw setupError("conflict");
  return { record, existing: siblings.length > 0 };
}

async function provision({ zoneId, account, session }, ctx) {
  if (!/^[a-f0-9]{24}$/.test(session) || !/^[a-f0-9]{24}$/.test(account)) throw setupError("host");
  const [user, login] = await Promise.all([
    User.findById(account).lean(),
    AuthSession.findOne({
      _id: session,
      user: account,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      adminDevice: { $ne: null }
    })
      .select("adminDevice")
      .lean()
  ]);
  if (!permitted(user) || !login) throw setupError("host");
  if (
    !(await Device.exists({
      _id: login.adminDevice,
      user: account,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      verificationVersion: 1
    }))
  )
    throw setupError("host");
  accountControl.assertAccess(user);
  const zone = await zones.get(zoneId);
  if (zone.name !== zoneName || !zone.dnsEnabled || !zone.dnsToken) throw setupError("dns");
  const requestHost = action =>
    updates.run(
      "editor-preview " + randomUUID().replaceAll("-", "") + " " + action,
      JSON.stringify({ account, origin: config.managedOrigin })
    );
  try {
    if (!(await requestHost("provision-check"))?.ready) throw setupError("host");
  } catch (error) {
    const reason = /^(?:code_editor\.)?preview_setup_(conflict|host|runtime)$/.exec(error.message);
    throw setupError(reason?.[1] || "host");
  }
  const [apex, siblings] = await Promise.all([zones.siblings(zone, zoneName), zones.siblings(zone, domain)]);
  const { existing, record } = desiredRecord(apex, siblings);
  ctx.assertLease();
  if (!existing) {
    const req = { user };
    const plan = await operations.preview(req, zoneId, { action: "create", record });
    ctx.assertLease();
    const applied = await operations.confirm(req, zoneId, plan.id, { confirmed: true });
    if (applied.state !== "saved") throw setupError("dns_pending", 15000);
  }
  const resolved = await new Resolver({ timeout: 2000, tries: 1 }).resolve4(domain).catch(() => []);
  if (!resolved.length) throw setupError("dns_pending", 20000);
  ctx.assertLease();
  try {
    if (!(await requestHost("provision"))?.ready) throw setupError("host");
  } catch (error) {
    const reason = /^(?:code_editor\.)?preview_setup_(https|conflict|nginx|runtime|host)$/.exec(error.message);
    throw setupError(reason?.[1] || "host", 20000);
  }
  return { origin: config.managedOrigin };
}

function register() {
  jobs.register(jobName, provision);
}

module.exports = { desiredRecord, status, start, register };
