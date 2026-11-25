"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-compose-override.sh");
const sha = "04cd53c5f35562cbe1e31ffc375c37abdd8ba50d";
const digest = "sha256:f479e144d6da6a53727c486fe2d695e657eab7e94707d981241d36687eccfc90";
const image = "ghcr.io/isbase64/myapp@" + digest;

const run = args =>
  spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_REPOSITORY: "isbase64/myapp" }
  });
const goodArgs = out => ["--sha", sha, "--digest", digest, "--output", out];

function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-ghcr-overlay-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("GHCR override script has valid shell syntax and cannot call deploy/build", () => {
  const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  const content = fs.readFileSync(script, "utf8");
  assert.match(content, /!reset null/g);
  assert.doesNotMatch(content, /docker (?:build|pull|login)|docker compose (?:up|build)|git reset --hard/);
  assert.doesNotMatch(content, /GITHUB_TOKEN|SERVER_SSH_KEY|MONGO_URI/);
});

test("override pins exactly three application services to the same digest", () =>
  withTemp(dir => {
    const file = path.join(dir, "override.yml");
    const result = run(goodArgs(file));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const yaml = fs.readFileSync(file, "utf8");
    assert.equal((yaml.match(/build: !reset null/g) || []).length, 2);
    assert.equal((yaml.match(/    image: ghcr\.io\/isbase64\/myapp@sha256:/g) || []).length, 3);
    assert.match(yaml, new RegExp(sha));
    assert.match(yaml, /addon-permissions:/);
    assert.match(yaml, /app:/);
    assert.match(yaml, /vps-manager:/);
    assert.equal((yaml.match(/    image:/g) || []).length, 3);
    assert.ok(yaml.includes(image));
  }));

test("refuses invalid or untrusted release identifiers and existing output", () =>
  withTemp(dir => {
    const file = path.join(dir, "override.yml");
    for (const invalid of [
      ["--sha", "abc", "--digest", digest, "--output", file],
      ["--sha", sha, "--digest", "sha256:bad", "--output", file],
      ["--sha", sha, "--digest", digest + "\nservices: {}", "--output", file],
      ["--sha", sha, "--digest", digest, "--output", "relative.yml"]
    ]) {
      assert.notEqual(run(invalid).status, 0);
    }
    assert.equal(fs.existsSync(file), false);
    assert.equal(run(goodArgs(file)).status, 0);
    const original = fs.readFileSync(file, "utf8");
    assert.notEqual(run(goodArgs(file)).status, 0, "never overwrite existing file");
    assert.equal(fs.readFileSync(file, "utf8"), original);
  }));

test("local provenance check fails closed if requested digest is absent", () =>
  withTemp(dir => {
    const file = path.join(dir, "override.yml");
    const missingDigest = "sha256:" + "0".repeat(64);
    const result = run(["--sha", sha, "--digest", missingDigest, "--output", file, "--verify-local"]);
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(file), false);
  }));

test("Docker Compose resolves registry overlay without ANY local build context", t =>
  withTemp(dir => {
    const version = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
    if (version.status !== 0) {
      t.skip("Docker Compose is not installed in this test environment");
      return;
    }
    const base = path.join(dir, "base.yml");
    const overlay = path.join(dir, "override.yml");
    fs.writeFileSync(
      base,
      [
        "services:",
        "  addon-permissions:",
        "    build: .",
        "  app:",
        "    build:",
        "      context: .",
        "      args:",
        "        RELEASE_SHA: unknown",
        "    image: quangitpro-app",
        "  vps-manager:",
        "    image: quangitpro-app",
        ""
      ].join("\n")
    );
    assert.equal(run(goodArgs(overlay)).status, 0);
    const conf = spawnSync("docker", ["compose", "-f", base, "-f", overlay, "config", "--format", "json"], {
      encoding: "utf8"
    });
    assert.equal(conf.status, 0, conf.stderr);
    const services = JSON.parse(conf.stdout).services;
    for (const name of ["app", "addon-permissions", "vps-manager"]) {
      assert.equal(services[name].image, image);
      assert.equal("build" in services[name], false, name + " must never build locally");
    }
  }));

test("GHCR-only helper does not trigger a production rebuild", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const match = workflow.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(match, "production file-scope filter is mandatory");
  const ignored = new RegExp(match[1]);
  for (const file of [
    ".github/workflows/deploy.yml",
    "docs/GHCR_PRODUCTION_MIGRATION.md",
    "test/unit/ghcr-compose-override.test.js",
    "scripts/ci/ghcr-compose-override.sh",
    "scripts/ci/ghcr-pull-verified.sh",
    "scripts/ci/ghcr-release-gate.sh"
  ]) {
    assert.equal(ignored.test(file), true, file + " should not rebuild production");
  }
  for (const file of ["deploy.sh", "app.js", "docker-compose.yml", "package-lock.json"]) {
    assert.equal(ignored.test(file), false, file + " must remain production-relevant");
  }
});
