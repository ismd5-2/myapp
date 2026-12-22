/** Disposable LB-A fixture only; never accepts the production database. */
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const services = require("../../services");
const User = require("../../models/User");
async function main() {
  assert.equal(process.env.APP_NAME, "R8 Staging");
  assert.equal(process.env.MONGO_URI, "mongodb://mongo:27017/app_lb_a");
  await mongoose.connect(process.env.MONGO_URI);
  await services.cache.init();
  await services.realtimeCluster.init();
  await services.config.load();
  const action = process.argv[2];
  let result;
  if (action === "seed") {
    await services.config.setMany([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "security_defense_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" }
    ]);
    const admin =
      (await User.findOne({ email: "lb-admin@example.invalid" })) ||
      (await User.create({
        name: "LB admin",
        email: "lb-admin@example.invalid",
        passwordHash: await require("bcrypt").hash("r8-test-password", 10),
        role: "admin",
        settings: { loginAlerts: false }
      }));
    const peer =
      (await User.findOne({ email: "lb-peer@example.invalid" })) ||
      (await User.create({
        name: "LB peer",
        email: "lb-peer@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      }));
    const req = { ip: "127.0.0.1", get: () => "lb-a-test" };
    const session = await services.auth.createSession(admin, req);
    const other = await services.auth.createSession(peer, req);
    const buffer = await require("../../services/addons/example")("url-shortener");
    const pkg = require("../../services/addons/package");
    const parsed = await pkg.inspect(buffer);
    await require("../../services/addons/governance").approve(parsed, null, { allowNative: true });
    const manager = require("../../services/addons/manager");
    const policy = await manager.inspect(buffer.toString("base64"));
    if (!(await require("../../models/Addon").exists({ _id: "url-shortener" })))
      await manager.install(
        {
          archive: buffer.toString("base64"),
          digest: parsed.digest,
          capabilityApproval: policy.capabilityDiff.fingerprint
        },
        null
      );
    await manager.enabled("url-shortener", true);
    result = { adminId: String(admin._id), peerId: String(peer._id), token: session.token, peerToken: other.token };
  } else if (action === "emit") {
    // This isolated CLI has no server. Wait for its publish, not a guess at Redis latency.
    const before = services.realtimeCluster.stats().published;
    services.realtime.emitLocalUser(process.argv[3], "r8:probe", { value: "only_owner" });
    const deadline = AbortSignal.timeout(5000);
    while (services.realtimeCluster.stats().published === before) {
      if (deadline.aborted) throw new Error("private_event_publish_timeout");
      await delay(20);
    }
    result = { emitted: true };
  } else if (action === "revoke") {
    const user = process.argv[3];
    await require("../../models/AuthSession").updateMany({ user: user }, { $set: { revokedAt: new Date() } });
    services.realtime.invalidateUserSessions(user);
    result = { revoked: true };
  } else if (action === "queue") {
    const actor = await User.findById(process.argv[3]);
    const plan = await require("../../services/storageLifecycle").prepare(
      { user: actor, ip: "", get: () => "" },
      { kind: "scan", version: require("../../services/storageS3").settings().version }
    );
    const job = await require("../../services/storageLifecycle").enqueue(
      { user: actor, ip: "", get: () => "" },
      plan.id
    );
    result = { jobId: String(job._id), planId: plan.id };
  } else if (action === "queue-result") {
    const job = await require("../../models/CoreJob").findById(process.argv[3]).lean();
    result = { status: job.status, attempts: job.attempts };
  } else if (action === "missing-addon") {
    const addon = await require("../../models/Addon").findById("url-shortener").lean();
    result = { digest: addon.digest };
    await require("../../models/Addon").updateOne({ _id: addon._id }, { $set: { digest: "0".repeat(64) } });
  } else if (action === "restore-addon") {
    await require("../../models/Addon").updateOne({ _id: "url-shortener" }, { $set: { digest: process.argv[3] } });
    result = { restored: true };
  } else throw new Error("unknown_fixture_action");
  console.log("R8_RESULT=" + JSON.stringify(result));
  await services.addons.stop();
  await services.realtimeCluster.stop();
  await services.cache.stop();
  await mongoose.disconnect();
}
main()
  .then(() => process.exit(0))
  .catch(e => {
    console.error(e.stack);
    process.exit(1);
  });
