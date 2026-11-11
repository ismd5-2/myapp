"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-source-to-digest-cutover-lab.sh");
const source = fs.readFileSync(script, "utf8");

test("source-style cutover lab uses exact local Docker ID for old app and worker", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
  assert.match(source, /old_registry_ref="\$old"/);
  assert.match(source, /old="\$\(docker image inspect "\$old_registry_ref" --format '\{\{\.Id\}\}'\)"/);
  assert.match(source, /sha256:\[0-9a-f\]\{64\}/);
  assert.match(source, /vps-manager:\s*\n\s+image: \$old/);
  assert.match(source, /app:\s*\n\s+image: \$old/);
  assert.match(source, /Previous source-style App and VPS Manager image IDs READY/);
  assert.match(source, /New GHCR App and VPS Manager digest READY/);
  assert.match(source, /STAGE_E3B3_LOCAL_IMAGE_TO_GHCR_ROLLBACK_PASS/);
  assert.match(source, /ghcr-transition-model\.cjs/);
  assert.match(source, /transition_step begin/);
  assert.match(source, /transition_step candidate/);
  assert.match(source, /transition_step incompatible/);
  assert.match(source, /transition_step failed/);
  assert.match(source, /transition_step recovered/);
  assert.match(source, /STAGE_E3B4B_FAIL_CLOSED_TRANSITION_MARKER_PASS/);
});

test("source style lab contains isolated disposable resources and no production mutation", () => {
  assert.match(source, /mktemp -d \/tmp\/qit-ghcr-src/);
  assert.match(source, /internal: true/);
  assert.match(source, /tmpfs: \["\/data\/db:/);
  assert.match(source, /VPS_FLEET_PRIMARY=false/);
  assert.match(source, /BACKUP_OFFSITE_ENABLED=false/);
  assert.match(source, /down --volumes --timeout 12/);
  assert.match(source, /check-migration-rollback\.js/);
  assert.match(source, /INCOMPATIBLE_SCHEMA_BLOCKED/);
  assert.match(source, /Injected failed VPS Manager unexpectedly healthy/);
  assert.match(source, /no-new-privileges:true/);
  assert.match(source, /--no-build --pull never/);
  assert.doesNotMatch(source, /SERVER_SSH_KEY|\/www\/wwwroot|quangit\.pro\/\.env|--privileged/);
  assert.doesNotMatch(
    source,
    /docker system prune|docker image prune|docker volume prune|docker compose build|docker buildx build/
  );
});

test("malformed or equal prior and candidate digest pairs are rejected", () => {
  const sha = "a".repeat(40);
  const digest = "sha256:" + "a".repeat(64);
  for (const args of [
    [],
    ["--old-sha", sha, "--old-digest", digest, "--new-sha", sha, "--new-digest", digest],
    ["--old-sha", "abc", "--old-digest", digest, "--new-sha", sha, "--new-digest", digest]
  ]) {
    const r = spawnSync("bash", [script, ...args], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
  }
});

test("old image ID and new digest each produce no-build isolated real Compose plan", t => {
  if (spawnSync("docker", ["compose", "version"], { encoding: "utf8" }).status !== 0) {
    t.skip("Docker Compose unavailable");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ghcr-source-plan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const match = source.match(/cat > "\$compose" <<EOF\n([\s\S]*?)\nEOF/);
  assert.ok(match, "Expected isolated Compose template");
  const old = "sha256:" + "a".repeat(64);
  const newer = "ghcr.io/isbase64/myapp@sha256:" + "b".repeat(64);
  fs.writeFileSync(path.join(dir, "compose.yml"), match[1].replaceAll("$old", old));
  fs.writeFileSync(
    path.join(dir, "new.yml"),
    [
      "services:",
      "  app:",
      "    image: " + newer,
      "    pull_policy: never",
      "  vps-manager:",
      "    image: " + newer,
      "    pull_policy: never",
      ""
    ].join("\n")
  );
  fs.writeFileSync(path.join(dir, "lab.env"), "JWT_SECRET=ci-only\n");
  fs.writeFileSync(path.join(dir, "mongo-init.js"), "// disposable only\n");
  for (const variant of ["old", "new"]) {
    const args = ["compose", "-f", path.join(dir, "compose.yml")];
    if (variant === "new") args.push("-f", path.join(dir, "new.yml"));
    const run = spawnSync("docker", [...args, "config", "--format", "json"], {
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024
    });
    assert.equal(run.status, 0, run.stderr);
    const plan = JSON.parse(run.stdout);
    const expected = variant === "old" ? old : newer;
    for (const svc of ["app", "vps-manager"]) {
      assert.equal(plan.services[svc].image, expected);
      assert.equal("build" in plan.services[svc], false);
      assert.equal("ports" in plan.services[svc], false);
    }
    assert.ok(Object.values(plan.networks).every(x => x.internal));
  }
});

test("source-mode transition proof is required BEFORE GHCR release certificate", () => {
  const wf = fs.readFileSync(path.join(root, ".github/workflows/portable-build-ghcr.yml"), "utf8");
  const gate = fs.readFileSync(path.join(root, "scripts/ci/ghcr-release-gate.sh"), "utf8");
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const before = wf.indexOf("Certify App and VPS Manager cross-digest rollback");
  const transition = wf.indexOf("Certify source-style image-ID to GHCR recovery");
  const after = wf.indexOf("Export verified GHCR release manifest");
  assert.ok(before >= 0 && transition > before && after > transition);
  assert.match(wf, /bash scripts\/ci\/ghcr-source-to-digest-cutover-lab\.sh/);
  assert.match(gate, /Certify source-style image-ID to GHCR recovery/);
  const classifier = deploy.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(classifier);
  assert.equal(new RegExp(classifier[1]).test("scripts/ci/ghcr-source-to-digest-cutover-lab.sh"), true);
  assert.equal(new RegExp(classifier[1]).test("server.js"), false);
});
