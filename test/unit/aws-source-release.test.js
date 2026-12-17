const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

test("AWS source release preserves data-plane scope and fails closed across interrupted rollout", () => {
  const result = spawnSync("python3", [path.join(__dirname, "aws-source-release.test.py")], {
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /test_task_journal_overlay_requires_both_writers_and_exact_mounts.*\.\.\. ok/);
  assert.match(result.stderr, /test_crawler_pilot_preserves_the_fixed_readonly_socket_for_one_app_user.*\.\.\. ok/);
  assert.match(result.stderr, /test_public_source_stages_verified_ci_helper_under_release_cleanup.*\.\.\. ok/);
  assert.match(result.stderr, /test_mika_pilot_must_match_live_gateway_and_exact_runtime_flags.*\.\.\. ok/);
  assert.match(
    result.stderr,
    /test_mika_pilot_preserves_one_private_destination_and_rejects_unsafe_variants.*\.\.\. ok/
  );
  assert.match(result.stderr, /OK/);
});

test("production image explicitly includes every assistant runbook while other docs remain excluded", async () => {
  const root = path.resolve(__dirname, "../..");
  const builtin = require("../../services/adminAssistantBuiltin");
  const entries = await builtin.index(root);
  const dockerignore = fs.readFileSync(path.join(root, ".dockerignore"), "utf8");
  assert.match(dockerignore, /^docs\/\*\*$/m);
  assert.ok(builtin.docs.length > 0);
  assert.ok(
    entries.some(entry => entry.file === "docs/RECOVERY_CENTER.md" && entry.text.includes("review-before-dispatch-v1"))
  );
  for (const { file: document } of builtin.docs) {
    assert.ok(fs.existsSync(path.join(root, document)), document);
    assert.ok(
      entries.some(entry => entry.file === document),
      "Assistant runbook missing from index, check size and readability: " + document
    );
    if (document.startsWith("docs/")) assert.ok(dockerignore.split("\n").includes("!" + document), document);
  }
});
