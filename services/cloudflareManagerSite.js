const https = require("node:https");
const { Resolver } = require("node:dns").promises;
const { BlockList } = require("node:net");
const Nginx = require("./nginxManager");
const Op = require("../models/CloudflareManagerOperation");
const D = require("./cloudflareManagerDns");

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3]
])
  blocked.addSubnet(network, prefix, "ipv4");

async function preview(req, zone, record, input = {}) {
  if (!D.addresses.includes(record.type) || record.name === zone.name || D.hostname(record.name) !== record.name)
    throw D.fail();
  const { host, instance, upstream, tlsProfile } = input;
  if (![host, instance, upstream, tlsProfile].every(value => typeof value === "string" && value.length))
    throw D.fail("site_configuration");
  const info = await Nginx.config(req, host, instance);
  if (!info.ports?.includes(443) || !info.upstreams?.includes(upstream) || !info.tlsProfiles?.includes(tlsProfile))
    throw D.fail("site_configuration");
  const plan = await Nginx.preview(req, host, {
    instance,
    action: "config",
    params: {
      key: "cf-" + D.digest(record.name).slice(0, 28),
      domain: record.name,
      port: 443,
      upstream,
      tlsProfile,
      timeout: 60,
      maxBodyMiB: 32
    }
  });
  const candidate = plan.receipt?.preview?.candidate || "";
  const revision = candidate.match(/X-Nginx-Manager-Revision "([a-f0-9]{64})"/)?.[1];
  if (!revision || !candidate.includes("listen 443 ssl;")) throw D.fail("site_configuration");
  return { nginxOperation: plan.id, host, instance, upstream, tlsProfile, revision, hostname: record.name };
}

async function probe(hostname, revision, proxied, signal) {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const ips = await resolver.resolve4(hostname);
  if (!ips.length || ips.some(ip => blocked.check(ip, "ipv4"))) return false;
  const ip = ips[0];
  return new Promise(resolve => {
    const request = https.request(
      {
        hostname: ip,
        port: 443,
        method: "GET",
        path: "/",
        servername: hostname,
        headers: { Host: hostname },
        agent: false,
        signal
      },
      response => {
        const ok =
          response.statusCode >= 200 &&
          response.statusCode < 400 &&
          response.headers["x-nginx-manager-revision"] === revision &&
          (!proxied ||
            (typeof response.headers["cf-ray"] === "string" &&
              String(response.headers.server).toLowerCase() === "cloudflare"));
        response.destroy();
        resolve(ok);
      }
    );
    request.setTimeout(4500, () => request.destroy());
    request.on("error", () => resolve(false));
    request.end();
  });
}

function waiting(ctx, key, delay = 15000) {
  const error = D.fail(key, 409);
  if (ctx.attempt < ctx.maxAttempts) error.retryDelayMs = delay;
  return error;
}

async function run(row, zone, user, ctx, applyDns) {
  const req = { user };
  const detail = row.details;
  const progress = row.progress || {};
  let nginx = await Nginx.detail(req, detail.nginxOperation);
  ctx.assertLease();
  if (nginx.status === "preview") {
    await Nginx.execute(req, detail.nginxOperation, { confirmed: true });
    nginx = await Nginx.detail(req, detail.nginxOperation);
  }
  if (["queued", "running", "unknown"].includes(nginx.status)) throw waiting(ctx, "nginx_pending", 12000);
  if (nginx.status !== "success") throw D.fail("nginx_failed", 409);

  if (!progress.dnsSaved) {
    const result = await applyDns(zone, row);
    if (result.status !== "saved") {
      await Op.updateOne(
        { _id: row._id },
        { $set: { state: "unknown", error: "unknown", progress: { nginx: "saved" } } }
      );
      throw waiting(ctx, "unknown");
    }
    progress.dnsSaved = true;
    progress.nginx = "saved";
    await Op.updateOne({ _id: row._id }, { $set: { progress, after: result.after, state: "running" } });
  }
  ctx.assertLease();
  const seen = await probe(detail.hostname, detail.revision, row.desired[0].proxied, ctx.signal).catch(() => false);
  if (!seen) throw waiting(ctx, "https_pending", 30000);
  await Op.updateOne(
    { _id: row._id },
    { $set: { state: "ready", error: "", progress: { ...progress, https: "observed" } } }
  );
  return { state: "ready", hostname: detail.hostname };
}

module.exports = { preview, run };
