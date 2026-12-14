"use strict";

const { createHmac, timingSafeEqual } = require("node:crypto");
const config = require("./config");
const GithubWebhookDelivery = require("../models/GithubWebhookDelivery");

const repositories = require("./githubRepository");
const eventNames = new Set(["push", "pull_request", "workflow_run", "release", "issues", "issue_comment"]);
const secretSetting = "github_webhook_secret";
const deliveryId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const signatureHash = /^sha256=([0-9a-f]{64})$/;
const ttl = 14 * 24 * 60 * 60 * 1000;

function secret() {
  return config.get(secretSetting, process.env.GITHUB_WEBHOOK_SECRET || "");
}

function signed(raw, signature, value) {
  const supplied = signatureHash.exec(signature || "");
  if (!Buffer.isBuffer(raw) || !supplied || typeof value !== "string" || !value.length) return false;
  return timingSafeEqual(createHmac("sha256", value).update(raw).digest(), Buffer.from(supplied[1], "hex"));
}

async function receive(req) {
  const value = secret();
  if (typeof value !== "string" || !value.length) return { status: 404 };
  if (!signed(req.rawBody, req.get("x-hub-signature-256"), value)) return { status: 401 };
  const id = req.get("x-github-delivery");
  const event = req.get("x-github-event");
  const body = req.body;
  if (!deliveryId.test(id || "") || !body || typeof body !== "object") return { status: 400 };
  const source = await repositories.current();
  if (event !== "ping" || body.repository != null) {
    if (
      !source ||
      body.repository?.id !== source.repositoryId ||
      (source.ownerId && body.repository.owner?.id !== source.ownerId) ||
      (source.installationId && body.installation && body.installation.id !== source.installationId) ||
      (source.visibility && body.repository.private !== (source.visibility === "private"))
    )
      return { status: 403 };
  }
  if (event !== "ping" && !eventNames.has(event)) return { status: 202, ignored: true };
  const action = typeof body.action === "string" && /^[a-z0-9_]{1,48}$/.test(body.action) ? body.action : "";
  const item = body.pull_request?.number ?? body.issue?.number ?? body.workflow_run?.id ?? body.release?.id;
  const number = Number.isSafeInteger(item) && item > 0 ? item : null;
  const receivedAt = new Date();
  try {
    await GithubWebhookDelivery.create({
      _id: id.toLowerCase(),
      repositoryId: source?.repositoryId ?? null,
      event,
      action,
      number,
      receivedAt,
      expiresAt: new Date(receivedAt.getTime() + ttl)
    });
  } catch (error) {
    if (error.code === 11000) return { status: 202, duplicate: true };
    throw error;
  }
  return { status: 202, duplicate: false };
}

async function status() {
  const source = await repositories.current();
  if (!source) return { configured: Boolean(secret()), deliveries: [] };
  const deliveries = await GithubWebhookDelivery.find({ repositoryId: source.repositoryId })
    .sort({ receivedAt: -1 })
    .limit(15)
    .select("-_id event action number receivedAt")
    .lean();
  return { configured: Boolean(secret()), deliveries };
}

module.exports = { receive, status, signed, secretSetting };
