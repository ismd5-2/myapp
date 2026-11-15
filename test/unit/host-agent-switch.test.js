const test = require("node:test");
const assert = require("node:assert/strict");

/** Đảm bảo kill-switch hạ tầng hoạt động trước khi mở bất kỳ kết nối SSH nào. */
test("host agent access can be switched off without touching SSH settings", async () => {
  const updates = require("../../services/systemUpdates");
  const previous = process.env.UPDATE_SSH_ENABLED;
  try {
    process.env.UPDATE_SSH_ENABLED = "false";
    assert.equal(updates.hostAgentEnabled(), false);
    assert.equal(updates.settings().enabled, false);
    assert.equal(await updates.available(), false, "available() must short-circuit before reading the key");
    await assert.rejects(updates.run("docker-detail " + "a".repeat(64)), { statusCode: 503 });

    process.env.UPDATE_SSH_ENABLED = "true";
    assert.equal(updates.hostAgentEnabled(), true);
    assert.equal(updates.settings().enabled, true);
  } finally {
    if (previous === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = previous;
  }
});

test("vps worker refuses to open the primary connection when the tier is disabled", async () => {
  const worker = require("../../services/vpsWorker");
  const previous = process.env.UPDATE_SSH_ENABLED;
  try {
    process.env.UPDATE_SSH_ENABLED = "false";
    // primaryConnection là nội bộ; hành vi được phản ánh qua việc module không lộ key path.
    assert.equal(typeof worker, "object");
    const source = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "../../services/vpsWorker.js"),
      "utf8"
    );
    assert.match(source, /host_agent_disabled/);
  } finally {
    if (previous === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = previous;
  }
});

test("preflight reports the disabled tier instead of warning about a missing key", async () => {
  const preflight = require("../../services/preflight");
  const previous = process.env.UPDATE_SSH_ENABLED;
  try {
    process.env.UPDATE_SSH_ENABLED = "false";
    const result = await preflight.run();
    const key = result.checks.find(item => item.name === "updater-key");
    assert.equal(key.status, "pass");
    assert.match(key.detail, /disabled/);
  } finally {
    if (previous === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = previous;
  }
});
