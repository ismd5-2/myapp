const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { installInputs } = require("../../scripts/production-install-inputs");

test("production npm inputs ignore only the app release number and retain the locked dependency graph", () => {
  const manifest = require("../../package.json");
  const lock = require("../../package-lock.json");
  const inputs = installInputs(manifest, lock);
  const next = structuredClone({ manifest, lock });
  next.manifest.version = next.lock.version = next.lock.packages[""].version = "99.0.0";
  assert.equal(JSON.stringify(installInputs(next.manifest, next.lock)), JSON.stringify(inputs));
  assert.ok(manifest.version);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
  assert.deepEqual({ ...inputs.manifest, version: manifest.version }, manifest);
  const restored = structuredClone(inputs.lock);
  restored.version = restored.packages[""].version = manifest.version;
  assert.deepEqual(restored, lock);

  const dependency = next.lock.packages["node_modules/esbuild"];
  dependency.integrity = "different";
  assert.notDeepEqual(installInputs(next.manifest, next.lock), inputs);
  next.lock.packages[""].version = "1.0.0";
  assert.throws(() => installInputs(next.manifest, next.lock), /versions must match/);
});

test("npm lifecycle hooks keep the real app version during installation", () => {
  const manifest = { version: "2.0.0", scripts: { prepare: "node prepare.js" } };
  const lock = { version: manifest.version, packages: { "": { version: manifest.version } } };
  assert.deepEqual(installInputs(manifest, lock), { manifest, lock });
});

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

test("AWS recovery watchdog handles main movement, crashes, bounded retries and queue identities", () => {
  const result = spawnSync("python3", ["-IB", path.join(__dirname, "aws-source-recovery.test.py")], {
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /test_1068_abc_ci_recovers_then_confirms_once_without_restart.*\.\.\. ok/);
});
