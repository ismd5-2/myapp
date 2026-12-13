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
const repositories = require("./githubRepository");
const jobs = require("./jobQueue");
const Job = require("../models/CoreJob");
const User = require("../models/User");
const AuthSession = require("../models/AuthSession");
const Device = require("../models/AdminTrustedDevice");
const accountControl = require("./accountControl");

const jobName = "code-editor.preview-setup";
const domain = new URL(config.managedOrigin).hostname;
const { zoneName } = config;
const active = ["queued", "running", "retry"];
const hostSteps = ["images", "certificate", "gateway", "https", "access"];
const jobSteps = ["account", "host", "dns", "resolution", ...hostSteps];
const knownErrors =
  /^code_editor\.(preview_setup_(?:auth|dns|dns_pending|conflict|https|nginx|runtime|host|images|certificate|gateway|access))$/;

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

function requestHost(action, account, job, attempt) {
  return updates.run(
    "editor-preview " + randomUUID().replaceAll("-", "") + " " + action,
    JSON.stringify({ account, origin: config.managedOrigin, job, attempt })
  );
}

async function status(user) {
  const source = await repositories.current();
  const guide = source?.repository ? { repository: source.repository } : {};
  if (!permitted(user)) return { automatic: false, ...guide };
  const [zone, job] = await Promise.all([findZone(user), findJob(user)]);
  let step = job?.progress?.step;
  const attempt = job?.attempts;
  if (["running", "retry", "failed"].includes(job?.status) && hostSteps.includes(step)) {
    const receipt = await requestHost("provision-status", String(user._id), String(job._id), attempt).catch(() => null);
    if (hostSteps.includes(receipt?.step)) step = receipt.step;
  }
  const error = knownErrors.exec(job?.lastError || "");
  return {
    ...guide,
    automatic: Boolean(zone),
    status: job?.status,
    step: jobSteps.includes(step) ? step : undefined,
    attempt: Number.isSafeInteger(attempt) ? attempt : undefined,
    error: ["retry", "failed"].includes(job?.status) ? error?.[1] || "preview_setup_host" : undefined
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
      maxAttempts: 6,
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
  async function report(step) {
    ctx.assertLease();
    const updated = await Job.updateOne(
      { _id: ctx.id, runToken: ctx.runToken, status: "running" },
      { $set: { progress: { step } } }
    );
    if (!updated.matchedCount) throw setupError("host");
  }
  await report("account");
  if (!/^[a-f0-9]{24}$/.test(session) || !/^[a-f0-9]{24}$/.test(account)) throw setupError("auth");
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
  if (!permitted(user) || !login) throw setupError("auth");
  if (
    !(await Device.exists({
      _id: login.adminDevice,
      user: account,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      verificationVersion: 1
    }))
  )
    throw setupError("auth");
  accountControl.assertAccess(user);
  await report("host");
  try {
    if (!(await requestHost("provision-check", account, ctx.id, ctx.attempt))?.ready) throw setupError("host");
  } catch (error) {
    const reason = /^(?:code_editor\.)?preview_setup_(conflict|host|runtime)$/.exec(error.message);
    throw setupError(reason?.[1] || "host");
  }
  await report("dns");
  const zone = await zones.get(zoneId);
  if (zone.name !== zoneName || !zone.dnsEnabled || !zone.dnsToken) throw setupError("dns");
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
  await report("resolution");
  const resolved = await new Resolver({ timeout: 2000, tries: 1 }).resolve4(domain).catch(() => []);
  if (!resolved.length) throw setupError("dns_pending", 30000);
  await report("images");
  try {
    if (!(await requestHost("provision", account, ctx.id, ctx.attempt))?.ready) throw setupError("host");
  } catch (error) {
    const reason = knownErrors.exec(
      error.message.startsWith("code_editor.") ? error.message : "code_editor." + error.message
    );
    const latest = await requestHost("provision-status", account, ctx.id, ctx.attempt).catch(() => null);
    if (hostSteps.includes(latest?.step)) await report(latest.step);
    const observed = knownErrors.exec("code_editor." + (latest?.error || ""));
    throw setupError((reason?.[1] || observed?.[1] || "preview_setup_host").slice("preview_setup_".length), 20000);
  }
  await report("access");
  return { origin: config.managedOrigin };
}

function register() {
  jobs.register(jobName, provision);
}

module.exports = { desiredRecord, status, start, register };
