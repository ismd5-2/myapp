const crypto = require("node:crypto");
const Endpoint = require("../models/WebhookEndpoint");
const Delivery = require("../models/WebhookDelivery");
const CoreEvent = require("../models/CoreEvent");
const queue = require("./jobQueue");
const http = require("./cronHttp");
const secrets = require("./secretCrypto");
const logger = require("./logger");
const realtime = require("./realtime");
const AppError = require("./appError");
const validation = require("./validation");
const tablePresentation = require("./tablePresentation");
const active = { _trash: { $exists: false } };
let timer = null;
let recovering = false;
const MAX_BODY_BYTES = 8192;

function normalize(source = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new AppError(400, "errors.validation");
  const name = validation.text(source.name, { min: 1, max: 100 });
  const url = http.validateUrl(source.url).toString();
  // Credentials belong in the signed headers, never in a callback query string.
  if (new URL(url).search) throw new AppError(400, "errors.validation");
  const events = Array.isArray(source.events) ? [...new Set(source.events)] : [];
  const timeoutSeconds = Number(source.timeoutSeconds ?? 10);
  const maxAttempts = Number(source.maxAttempts ?? 5);
  if (
    !name ||
    !events.length ||
    events.length > 50 ||
    events.some(event => typeof event !== "string" || !/^[a-z][a-z0-9_.:-]{2,140}$/i.test(event)) ||
    !Number.isInteger(timeoutSeconds) ||
    timeoutSeconds < 1 ||
    timeoutSeconds > 30 ||
    !Number.isInteger(maxAttempts) ||
    maxAttempts < 1 ||
    maxAttempts > 10 ||
    (source.enabled !== undefined && typeof source.enabled !== "boolean")
  )
    throw new AppError(400, "errors.validation");
  return { name, url, events, timeoutSeconds, maxAttempts, enabled: source.enabled !== false };
}
function publish(endpoints = false) {
  realtime.emitLocalPermission?.("webhooks.read", "core:webhooks", { endpoints });
}
function headers(secret, id, timestamp, body) {
  return {
    "Content-Type": "application/json",
    "X-Webhook-Delivery": id,
    "X-Webhook-Timestamp": String(timestamp),
    "X-Webhook-Signature":
      "sha256=" +
      crypto
        .createHmac("sha256", secret)
        .update(timestamp + "." + body)
        .digest("hex")
  };
}
function safeResponse(value) {
  try {
    return JSON.stringify(logger.clean(JSON.parse(value))).slice(0, 4000);
  } catch {
    return logger.clean(String(value || "")).slice(0, 4000);
  }
}
function publicEndpoint(item) {
  const output = item.toObject ? item.toObject() : { ...item };
  delete output.secretEncrypted;
  delete output.deliveryGeneration;
  return output;
}
async function eventNames() {
  const events = await CoreEvent.distinct("name");
  return { events: [...new Set(["webhook.test", ...events])].sort() };
}
async function list(query = {}) {
  // Preserve the old combined response for integrations not using pagination.
  if (["limit", "cursor", "page", "q"].every(field => query[field] === undefined)) {
    const [items, meta] = await Promise.all([Endpoint.find(active).sort({ createdAt: -1 }).lean(), eventNames()]);
    return { items: items.map(publicEndpoint), events: meta.events };
  }
  const limit = query.limit === undefined ? 10 : validation.integer(query.limit, { min: 1, max: 100 });
  if (limit === null) throw new AppError(400, "errors.validation");
  const cursor = query.cursor === undefined ? null : validation.objectId(query.cursor);
  const filter = { ...active, ...(cursor ? { _id: { $lt: cursor } } : {}) };
  const search = tablePresentation.pattern(query.q);
  if (search) filter.$or = [{ name: search }, { url: search }];
  return tablePresentation.mongoPage(Endpoint, filter, query, { limit, serialize: publicEndpoint });
}
async function options(query = {}) {
  const search = query.search === undefined ? "" : validation.text(query.search, { max: 100 });
  const limit = query.limit === undefined ? 20 : validation.integer(query.limit, { min: 1, max: 30 });
  if (search === null || limit === null) throw new AppError(400, "errors.validation");
  // Return only labels and IDs for the searchable filter: no URLs, signing keys or configuration.
  const filter = search ? { name: { $regex: "^" + validation.escapeRegex(search), $options: "i" } } : {};
  const items = await Endpoint.find({ ...active, ...filter })
    .sort({ name: 1, _id: 1 })
    .limit(limit)
    .select("_id name")
    .lean();
  return { items: items.map(item => ({ _id: String(item._id), name: item.name })) };
}
async function create(source, actor) {
  const data = normalize(source);
  const secret = crypto.randomBytes(32).toString("hex");
  const item = await Endpoint.create({ ...data, createdBy: actor, secretEncrypted: secrets.encrypt(secret) });
  publish(true);
  return { endpoint: publicEndpoint(item), secret };
}
async function update(id, source) {
  const item = await Endpoint.findOne({ _id: id, ...active });
  if (!item) throw new AppError(404, "errors.not_found");
  const data = normalize({ ...publicEndpoint(item), ...source });
  const changed = await Endpoint.findOneAndUpdate(
    { _id: id, ...active, updatedAt: item.updatedAt },
    { $set: data },
    { returnDocument: "after", runValidators: true }
  );
  if (!changed) throw new AppError(409, "errors.validation");
  publish(true);
  return publicEndpoint(changed);
}
async function rotate(id) {
  const secret = crypto.randomBytes(32).toString("hex");
  const item = await Endpoint.findOneAndUpdate(
    { _id: id, ...active },
    { secretEncrypted: secrets.encrypt(secret) },
    { returnDocument: "after" }
  );
  if (!item) throw new AppError(404, "errors.not_found");
  publish(true);
  return { secret };
}
async function remove(id, req) {
  return require("./trash").discard("core.webhooks", { _id: new (require("mongoose").Types.ObjectId)(id) }, req);
}
async function enqueue(delivery) {
  if (delivery.status !== "queued" || delivery.jobId) return delivery;
  const job = await queue.enqueue(
    "webhook.deliver",
    { deliveryId: String(delivery._id) },
    {
      maxAttempts: delivery.maxAttempts,
      dedupeKey: "webhook:" + delivery._id
    }
  );
  await Delivery.updateOne({ _id: delivery._id, jobId: null }, { $set: { jobId: job._id } });
  return delivery;
}
async function makeDelivery(endpoint, entry, dedupeKey) {
  const envelope = {
    id: String(entry._id),
    event: entry.name,
    createdAt: new Date(entry.createdAt).toISOString(),
    source: entry.source || "core",
    data: entry.payload || {}
  };
  const body = JSON.stringify(envelope);
  const oversized = Buffer.byteLength(body) > MAX_BODY_BYTES;
  const data = {
    endpoint: endpoint._id,
    endpointName: endpoint.name,
    deliveryGeneration: endpoint.deliveryGeneration || 0,
    dedupeKey,
    eventId: envelope.id,
    event: envelope.event,
    url: endpoint.url,
    body: oversized ? JSON.stringify({ ...envelope, data: null }) : body,
    timeoutSeconds: endpoint.timeoutSeconds,
    maxAttempts: endpoint.maxAttempts,
    status: oversized ? "failed" : "queued",
    lastError: oversized ? "Webhook payload exceeds 8 KiB" : "",
    finishedAt: oversized ? new Date() : null
  };
  let delivery;
  try {
    delivery = await Delivery.findOneAndUpdate(
      { dedupeKey },
      { $setOnInsert: data },
      { returnDocument: "after", upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    delivery = await Delivery.findOne({ dedupeKey });
  }
  await enqueue(delivery);
  publish();
  return delivery;
}
async function dispatch(entry) {
  const endpoints = await Endpoint.find({ ...active, enabled: true, events: entry.name }).lean();
  for (const endpoint of endpoints) await makeDelivery(endpoint, entry, endpoint._id + ":" + entry._id);
  await CoreEvent.updateOne({ _id: entry._id }, { $set: { webhookPending: false } });
}
async function testEndpoint(id, actor) {
  const endpoint = await Endpoint.findOne({ _id: id, ...active }).lean();
  if (!endpoint) throw new AppError(404, "errors.not_found");
  if (!endpoint.enabled) throw new AppError(409, "errors.validation");
  // Persist the example through the existing Event Bus, without broadcasting the test to other endpoints.
  const event = await require("./eventBus").emit(
    "webhook.test",
    { message: "Webhook delivery test", actor: String(actor) },
    { source: "admin", webhooks: false }
  );
  const entry = await CoreEvent.findById(event.id).lean();
  return makeDelivery(endpoint, entry, "test:" + crypto.randomUUID());
}
async function deliver(payload, context) {
  await require("./recoveryDispatch").assertReleased();
  const delivery = await Delivery.findById(payload.deliveryId).lean();
  if (!delivery || ["delivered", "cancelled"].includes(delivery.status)) return { skipped: true };
  const endpoint = await Endpoint.findById(delivery.endpoint).select("+secretEncrypted").lean();
  if (!endpoint || !endpoint.enabled || (endpoint.deliveryGeneration || 0) !== (delivery.deliveryGeneration || 0)) {
    await Delivery.updateOne(
      { _id: delivery._id },
      { $set: { status: "cancelled", lastError: "Endpoint disabled or deleted", finishedAt: new Date() } }
    );
    publish();
    return { cancelled: true };
  }
  // Recovered leases may execute a second attempt after a crash. Fencing by the
  // monotonic job attempt prevents parallel workers from sending the SAME attempt.
  // External delivery remains at-least-once: receivers dedupe X-Webhook-Delivery.
  context.assertLease?.();
  const attempt = Number(context.attempt);
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new AppError(400, "errors.validation");
  const claimed = await Delivery.findOneAndUpdate(
    { _id: delivery._id, status: { $in: ["queued", "retry", "running"] }, attempts: { $lt: attempt } },
    { $set: { status: "running", attempts: attempt } },
    { returnDocument: "after" }
  );
  if (!claimed) return { skipped: true };
  const started = Date.now();
  publish();
  let result;
  let failure;
  try {
    result = await http.runHttp(
      {
        url: delivery.url,
        method: "POST",
        body: delivery.body,
        headers: headers(
          secrets.decrypt(endpoint.secretEncrypted),
          String(delivery._id),
          Math.floor(Date.now() / 1000),
          delivery.body
        ),
        timeoutSeconds: delivery.timeoutSeconds,
        saveResponse: true,
        redirectSuccess: false
      },
      { scope: "webhook", signal: context.signal }
    );
  } catch (error) {
    failure = error;
  }
  context.assertLease?.();
  const terminal = !failure || context.attempt >= context.maxAttempts;
  const status = failure ? (terminal ? "failed" : "retry") : "delivered";
  const history = {
    attempt: context.attempt,
    at: new Date(),
    statusCode: result?.statusCode || failure?.statusCode || 0,
    durationMs: Date.now() - started,
    error: failure ? logger.clean(String(failure.message)).slice(0, 500) : "",
    response: safeResponse(result?.response || failure?.responseBody || "")
  };
  require("./sloCapacity").recordWebhook(history.durationMs, !failure, history.statusCode);
  const updated = await Delivery.updateOne(
    { _id: delivery._id, status: "running", attempts: attempt },
    {
      $set: {
        status,
        attempts: attempt,
        statusCode: history.statusCode,
        durationMs: history.durationMs,
        lastError: history.error,
        finishedAt: terminal ? new Date() : null
      },
      $push: { history: { $each: [history], $slice: -10 } }
    }
  );
  if (updated.matchedCount !== 1) return { skipped: true };
  publish();
  if (failure) throw new Error(history.error);
  return { deliveryId: String(delivery._id), statusCode: history.statusCode };
}
async function logs(query = {}) {
  const filter = {};
  if (query.endpoint) filter.endpoint = validation.objectId(query.endpoint);
  if (query.status) {
    if (!["queued", "running", "retry", "delivered", "failed", "cancelled"].includes(query.status))
      throw new AppError(400, "errors.validation");
    filter.status = query.status;
  }
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError(400, "errors.validation");
  const pattern = tablePresentation.pattern(query.q);
  if (pattern) filter.$and = [{ $or: ["event", "endpointName"].map(field => ({ [field]: pattern })) }];
  if (query.page !== undefined && query.cursor !== undefined) throw new AppError(400, "errors.validation");
  const paged = query.page === undefined && (query.paged === "1" || query.cursor !== undefined);
  if (paged) {
    let after = null;
    if (query.cursor !== undefined) {
      try {
        if (typeof query.cursor !== "string" || !/^[a-zA-Z0-9_-]{1,512}$/.test(query.cursor))
          throw new Error("Invalid cursor");
        after = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
        if (!after || typeof after.at !== "string" || typeof after.id !== "string") throw new Error("Invalid cursor");
        validation.objectId(after.id);
        const date = new Date(after.at);
        if (!Number.isFinite(date.valueOf()) || date.toISOString() !== after.at) throw new Error("Invalid cursor");
        after.at = date;
      } catch (_) {
        throw new AppError(400, "errors.validation");
      }
    }
    if (after) filter.$or = [{ createdAt: { $lt: after.at } }, { createdAt: after.at, _id: { $lt: after.id } }];
    const rows = await Delivery.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .select("-body -history -dedupeKey")
      .lean();
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items,
      limit,
      nextCursor:
        rows.length > limit && last
          ? Buffer.from(JSON.stringify({ at: new Date(last.createdAt).toISOString(), id: String(last._id) })).toString(
              "base64url"
            )
          : null
    };
  }
  // Keep legacy offset paging unchanged for existing integrations.
  const page = query.page === undefined ? 1 : Number(query.page);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new AppError(400, "errors.validation");
  const [items, total] = await Promise.all([
    Delivery.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-body -history -dedupeKey")
      .lean(),
    Delivery.countDocuments(filter)
  ]);
  return { items, total, page, limit };
}
async function detail(id) {
  const delivery = await Delivery.findById(id).select("-dedupeKey").lean();
  if (!delivery) throw new AppError(404, "errors.not_found");
  return delivery;
}
async function retry(id) {
  const previous = await detail(id);
  if (!["failed", "cancelled"].includes(previous.status) || previous.lastError === "Webhook payload exceeds 8 KiB")
    throw new AppError(409, "errors.validation");
  const endpoint = await Endpoint.findOne({ _id: previous.endpoint, ...active }).lean();
  if (!endpoint) throw new AppError(404, "errors.not_found");
  if (!endpoint.enabled || (endpoint.deliveryGeneration || 0) !== (previous.deliveryGeneration || 0))
    throw new AppError(409, "errors.validation");
  const envelope = JSON.parse(previous.body);
  return makeDelivery(
    endpoint,
    {
      _id: envelope.id,
      name: envelope.event,
      createdAt: envelope.createdAt,
      source: envelope.source,
      payload: envelope.data
    },
    "replay:" + crypto.randomUUID()
  );
}
async function recover() {
  if (recovering || (await require("./recoveryDispatch").held())) return;
  recovering = true;
  try {
    const entries = await CoreEvent.find({ webhookPending: true }).sort({ createdAt: 1 }).limit(50).lean();
    for (const entry of entries) await dispatch(entry);
    const pending = await Delivery.find({ status: "queued", jobId: null }).limit(50);
    for (const delivery of pending) await enqueue(delivery);
  } finally {
    recovering = false;
  }
}
async function init() {
  stop();
  await Promise.all([Endpoint.init(), Delivery.init()]);
  queue.register("webhook.deliver", deliver);
  await recover();
  timer = setInterval(() => recover().catch(error => logger.error("webhook.recovery_failed", { error })), 5000);
  timer.unref?.();
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}
module.exports = {
  normalize,
  headers,
  list,
  eventNames,
  options,
  create,
  update,
  rotate,
  remove,
  dispatch,
  testEndpoint,
  deliver,
  logs,
  detail,
  retry,
  init,
  stop,
  recover
};
