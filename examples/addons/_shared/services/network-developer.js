/** Shared native services for Webhook Tester, Request Builder and Email Tools. */
module.exports = host => {
  const crypto = require("node:crypto");
  const dns = require("node:dns/promises");
  const http = require("node:http");
  const https = require("node:https");
  const net = require("node:net");
  const { AppError } = host.services;

  const limitMaxRequestBody = () => host.limits?.upper("requestBodyBytes", 262144) ?? 262144;
  const limitMaxResponseBody = () => host.limits?.upper("remoteResponseBytes", 524288) ?? 524288;
  const limitMaxWebhookBody = () => host.limits?.upper("webhookBodyBytes", 65536) ?? 65536;
  const REQUEST_TIMEOUT_MS = 10000;

  function fail(key = "errors.validation", status = 400) {
    throw new AppError(status, key);
  }

  function cleanText(value, max = 1000, { required = true } = {}) {
    if (value === undefined || value === null) {
      if (!required) return "";
      fail();
    }
    const result = String(value).trim();
    if ((required && !result) || result.length > max) fail();
    return result;
  }

  function normalizeSlug(value) {
    const raw = cleanText(value, 120);
    const slug = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
      .replace(/^-+|-+$/g, "");
    if (slug.length < 3 || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug)) fail();
    return slug;
  }

  function publicIpv4(ip) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
    const [a, b, c] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    )
      return false;
    return true;
  }

  function publicIpv6(ip) {
    const value = ip.toLowerCase();
    if (
      value === "::" ||
      value === "::1" ||
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      /^fe[89ab]/.test(value) ||
      value.startsWith("ff") ||
      value.startsWith("2001:db8:")
    )
      return false;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    return mapped ? publicIpv4(mapped[1]) : true;
  }

  function publicIp(ip) {
    const version = net.isIP(ip);
    return version === 4 ? publicIpv4(ip) : version === 6 ? publicIpv6(ip) : false;
  }

  async function resolvePublicHost(hostname) {
    if (net.isIP(hostname)) {
      if (!publicIp(hostname)) fail("internet_tools.private_target", 403);
      return [{ address: hostname, family: net.isIP(hostname) }];
    }
    const lower = hostname.toLowerCase();
    if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local"))
      fail("internet_tools.private_target", 403);
    let addresses;
    try {
      addresses = await dns.lookup(lower, { all: true, verbatim: true });
    } catch {
      throw new AppError(502, "internet_tools.resolve_failed");
    }
    if (!addresses.length) throw new AppError(502, "internet_tools.resolve_failed");
    if (addresses.some(item => !publicIp(item.address))) fail("internet_tools.private_target", 403);
    return addresses;
  }

  function safeUrl(value) {
    let parsed;
    try {
      parsed = new URL(cleanText(value, 3000));
    } catch {
      fail("internet_tools.invalid_url");
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      fail("internet_tools.invalid_url");
    parsed.hash = "";
    return parsed;
  }

  function requestHeaders(input) {
    if (input === undefined || input === null || input === "") return {};
    if (!input || typeof input !== "object" || Array.isArray(input)) fail();
    const blocked = new Set([
      "host",
      "content-length",
      "transfer-encoding",
      "connection",
      "proxy-connection",
      "upgrade",
      "cookie",
      "set-cookie"
    ]);
    const output = {};
    for (const [name, value] of Object.entries(input)) {
      const key = String(name).trim().toLowerCase();
      if (!/^[a-z0-9!#$%&'*+.^_\x60|~-]{1,80}$/.test(key) || blocked.has(key)) continue;
      const text = String(value ?? "");
      if (text.length > 4000) fail();
      output[key] = text;
      if (Object.keys(output).length >= 40) break;
    }
    return output;
  }

  async function request(value, options = {}) {
    let current = safeUrl(value);
    const method = String(options.method || "GET").toUpperCase();
    if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) fail();

    const headers = requestHeaders(options.headers);
    let body = options.body === undefined || options.body === null ? "" : String(options.body);
    if (Buffer.byteLength(body) > limitMaxRequestBody()) fail("errors.payload_too_large", 413);
    if (["GET", "HEAD"].includes(method)) body = "";

    const redirects = [];
    const startedTotal = process.hrtime.bigint();

    for (let redirectCount = 0; redirectCount <= 5; redirectCount++) {
      const addresses = await resolvePublicHost(current.hostname);
      const target = addresses[0];
      const port = Number(current.port || (current.protocol === "https:" ? 443 : 80));
      if (!Number.isInteger(port) || port < 1 || port > 65535) fail("internet_tools.invalid_port");
      const transport = current.protocol === "https:" ? https : http;
      const started = process.hrtime.bigint();

      const response = await new Promise((resolve, reject) => {
        const req = transport.request(
          {
            protocol: current.protocol,
            hostname: target.address,
            family: target.family,
            port,
            servername: current.protocol === "https:" ? current.hostname : undefined,
            rejectUnauthorized: true,
            method,
            path: current.pathname + current.search,
            headers: {
              ...headers,
              host: current.host,
              accept: headers.accept || "*/*",
              "user-agent": headers["user-agent"] || "RequestBuilder/1.0"
            }
          },
          res => {
            const chunks = [];
            let bytes = 0;
            let truncated = false;
            res.on("data", chunk => {
              if (bytes >= limitMaxResponseBody()) {
                truncated = true;
                return;
              }
              const remaining = limitMaxResponseBody() - bytes;
              const piece = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
              bytes += piece.length;
              if (piece.length < chunk.length) truncated = true;
              chunks.push(piece);
            });
            res.on("end", () => {
              resolve({
                statusCode: res.statusCode || 0,
                statusMessage: res.statusMessage || "",
                headers: Object.fromEntries(
                  Object.entries(res.headers)
                    .filter(([, item]) => typeof item === "string" || Array.isArray(item))
                    .slice(0, 80)
                    .map(([key, item]) => [key, Array.isArray(item) ? item.join(", ") : item])
                ),
                body: Buffer.concat(chunks).toString("utf8"),
                truncated,
                resolvedAddress: target.address
              });
            });
          }
        );
        req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new AppError(504, "internet_tools.timeout")));
        req.once("error", reject);
        if (body) req.write(body);
        req.end();
      });

      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      const location = response.headers.location;
      if (response.statusCode >= 300 && response.statusCode < 400 && location && redirectCount < 5) {
        const next = safeUrl(new URL(location, current).toString());
        redirects.push({
          from: current.toString(),
          statusCode: response.statusCode,
          to: next.toString()
        });
        current = next;
        continue;
      }

      return {
        requestedUrl: safeUrl(value).toString(),
        finalUrl: current.toString(),
        method,
        redirects,
        ...response,
        durationMs: Math.round(elapsedMs * 10) / 10,
        totalDurationMs: Math.round((Number(process.hrtime.bigint() - startedTotal) / 1e6) * 10) / 10
      };
    }

    throw new AppError(508, "internet_tools.too_many_redirects");
  }

  async function emailCheck(value) {
    const email = cleanText(value, 320).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail();
    const domain = email.split("@").pop();

    const safeDns = async task => {
      try {
        return await task();
      } catch (error) {
        if (["ENODATA", "ENOTFOUND", "ENOENT", "ESERVFAIL", "ETIMEOUT", "ECONNREFUSED"].includes(error?.code))
          return [];
        throw error;
      }
    };

    const [mx, txt, dmarc, mtaSts] = await Promise.all([
      safeDns(() => dns.resolveMx(domain)),
      safeDns(() => dns.resolveTxt(domain)),
      safeDns(() => dns.resolveTxt("_dmarc." + domain)),
      safeDns(() => dns.resolveTxt("_mta-sts." + domain))
    ]);

    const flattened = rows => rows.map(parts => parts.join(""));
    const rootTxt = flattened(txt);
    return {
      email,
      domain,
      syntaxValid: true,
      mx: mx.sort((a, b) => a.priority - b.priority),
      spf: rootTxt.filter(item => /^v=spf1\b/i.test(item)),
      dmarc: flattened(dmarc).filter(item => /^v=DMARC1\b/i.test(item)),
      mtaSts: flattened(mtaSts).filter(item => /^v=STSv1\b/i.test(item)),
      hasMailExchange: mx.length > 0
    };
  }

  function webhookModels() {
    if (host.id !== "webhook-tester") return {};
    const { Schema } = host.mongoose;
    const boxSchema = new Schema(
      {
        owner: { type: Schema.Types.ObjectId, required: true, index: true },
        name: { type: String, required: true, trim: true, maxlength: 120 },
        slug: { type: String, required: true, unique: true, index: true, maxlength: 64 },
        active: { type: Boolean, default: true },
        expiresAt: { type: Date, required: true }
      },
      { timestamps: true, versionKey: false }
    );
    boxSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

    const eventSchema = new Schema(
      {
        owner: { type: Schema.Types.ObjectId, required: true, index: true },
        box: { type: Schema.Types.ObjectId, required: true, index: true },
        method: { type: String, required: true, maxlength: 10 },
        path: { type: String, default: "", maxlength: 2000 },
        query: { type: Schema.Types.Mixed, default: {} },
        headers: { type: Schema.Types.Mixed, default: {} },
        body: { type: String, default: "", maxlength: limitMaxWebhookBody() },
        ip: { type: String, default: "", maxlength: 128 },
        expiresAt: { type: Date, required: true }
      },
      { timestamps: true, versionKey: false }
    );
    eventSchema.index({ box: 1, createdAt: -1 });
    eventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

    return {
      Box: host.model("WebhookBox", boxSchema),
      Event: host.model("WebhookEvent", eventSchema)
    };
  }

  const models = webhookModels();

  async function listBoxes(owner) {
    if (!models.Box) return [];
    const boxes = await models.Box.find({ owner }).sort({ createdAt: -1 }).limit(20).lean();
    const counts = await models.Event.aggregate([
      { $match: { owner } },
      { $group: { _id: "$box", count: { $sum: 1 }, lastAt: { $max: "$createdAt" } } }
    ]);
    const map = new Map(counts.map(item => [String(item._id), item]));
    return boxes.map(item => ({
      id: String(item._id),
      name: item.name,
      slug: item.slug,
      active: item.active,
      expiresAt: item.expiresAt,
      createdAt: item.createdAt,
      eventCount: map.get(String(item._id))?.count || 0,
      lastEventAt: map.get(String(item._id))?.lastAt || null
    }));
  }

  function webhookChanged(owner, id) {
    host.services.realtime?.emitLocalUser(owner, "webhook:changed", { id: String(id) });
  }
  async function createBox(owner, input = {}) {
    if (!models.Box) fail();
    if ((await models.Box.countDocuments({ owner })) >= (host.limits?.upper("webhookBoxes", 10) ?? 10))
      throw new AppError(409, "errors.validation");
    const name = cleanText(input.name, 120);
    const days = Number(input.days || 7);
    if (![1, 7, 30].includes(days)) fail();
    const slug = input.slug ? normalizeSlug(input.slug) : "hook-" + crypto.randomBytes(8).toString("hex");
    try {
      const item = await models.Box.create({
        owner,
        name,
        slug,
        active: true,
        expiresAt: new Date(Date.now() + days * 86400000)
      });
      webhookChanged(owner, item._id);
      return {
        id: String(item._id),
        name: item.name,
        slug: item.slug,
        active: item.active,
        expiresAt: item.expiresAt,
        createdAt: item.createdAt,
        eventCount: 0,
        lastEventAt: null
      };
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, "errors.duplicate_data");
      throw error;
    }
  }

  async function box(owner, id) {
    if (!models.Box || !/^[a-f0-9]{24}$/i.test(String(id || ""))) fail();
    const item = await models.Box.findOne({ _id: id, owner });
    if (!item) throw new AppError(404, "errors.page_not_found");
    return item;
  }

  async function updateBox(owner, id, input = {}) {
    const item = await box(owner, id);
    if (input.name !== undefined) item.name = cleanText(input.name, 120);
    if (typeof input.active === "boolean") item.active = input.active;
    if (input.days !== undefined) {
      const days = Number(input.days);
      if (![1, 7, 30].includes(days)) fail();
      item.expiresAt = new Date(Date.now() + days * 86400000);
    }
    if (input.slug !== undefined && input.slug !== item.slug) item.slug = normalizeSlug(input.slug);
    try {
      await item.save();
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, "errors.duplicate_data");
      throw error;
    }
    webhookChanged(owner, item._id);
    return (await listBoxes(owner)).find(row => row.id === String(item._id));
  }

  async function removeBox(owner, id) {
    const item = await box(owner, id);
    await Promise.all([
      models.Box.deleteOne({ _id: item._id, owner }),
      models.Event.deleteMany({ box: item._id, owner })
    ]);
    webhookChanged(owner, item._id);
    return { deleted: true, id: String(item._id) };
  }

  async function clearEvents(owner, id) {
    const item = await box(owner, id);
    await models.Event.deleteMany({ box: item._id, owner });
    webhookChanged(owner, item._id);
    return { cleared: true, id: String(item._id) };
  }

  async function listEvents(owner, id) {
    const item = await box(owner, id);
    const events = await models.Event.find({ box: item._id, owner }).sort({ createdAt: -1 }).limit(100).lean();
    return events.map(event => ({
      id: String(event._id),
      method: event.method,
      path: event.path,
      query: event.query,
      headers: event.headers,
      body: event.body,
      ip: event.ip,
      createdAt: event.createdAt
    }));
  }

  function safeHeaders(headers = {}) {
    const output = {};
    for (const [name, value] of Object.entries(headers)) {
      const key = String(name).toLowerCase();
      if (["cookie", "proxy-authorization"].includes(key)) continue;
      const textValue = Array.isArray(value) ? value.join(", ") : String(value ?? "");
      output[key] = key === "authorization" ? "[redacted]" : textValue.slice(0, 4000);
      if (Object.keys(output).length >= 60) break;
    }
    return output;
  }

  function bodyText(value) {
    if (value === undefined || value === null) return "";
    let result;
    if (Buffer.isBuffer(value)) result = value.toString("utf8");
    else if (typeof value === "string") result = value;
    else {
      try {
        result = JSON.stringify(value, null, 2);
      } catch {
        result = String(value);
      }
    }
    return result.slice(0, limitMaxWebhookBody());
  }

  async function captureWebhook(slug, req) {
    if (!models.Box) fail();
    const item = await models.Box.findOne({
      slug: normalizeSlug(slug),
      active: true,
      expiresAt: { $gt: new Date() }
    }).lean();
    if (!item) throw new AppError(404, "errors.page_not_found");

    const event = await models.Event.create({
      owner: item.owner,
      box: item._id,
      method: req.method,
      path: String(req.url || "/").slice(0, 2000),
      query: req.query || {},
      headers: safeHeaders(req.headers),
      body: bodyText(req.body),
      ip: String(req.ip || "").slice(0, 128),
      expiresAt: item.expiresAt
    });

    const stale = await models.Event.find({ box: item._id }).sort({ createdAt: -1 }).skip(100).select("_id").lean();
    if (stale.length) await models.Event.deleteMany({ _id: { $in: stale.map(row => row._id) } });

    webhookChanged(item.owner, item._id);
    return { id: String(event._id), receivedAt: event.createdAt };
  }

  async function removeData() {
    if (!models.Box) return true;
    await Promise.all([models.Box.deleteMany({}), models.Event.deleteMany({})]);
    return true;
  }

  return {
    get MAX_REQUEST_BODY() {
      return limitMaxRequestBody();
    },
    get MAX_RESPONSE_BODY() {
      return limitMaxResponseBody();
    },
    safeUrl,
    request,
    emailCheck,
    listBoxes,
    createBox,
    updateBox,
    removeBox,
    clearEvents,
    listEvents,
    captureWebhook,
    removeData
  };
};
