"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const php = file => file.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
const { phpAvailable, skipMessage } = require("../helpers/php");

test(
  "host worker capacity lease is atomic across processes, owner scoped and idempotent",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quangit-capacity-test-"));
    const state = path.join(dir, "state"),
      config = path.join(dir, "config.json");
    await fs.writeFile(config, JSON.stringify({ diskReserveBytes: 1073741824, memoryReserveBytes: 268435456 }));
    const header =
      "define('AO_STATE_DIR','" +
      php(state) +
      "');define('AO_CONFIG_FILE','" +
      php(config) +
      "');require '" +
      php(path.join(root, "scripts/admin-operations-agent.php")) +
      "';";
    const body =
      header +
      "try{echo json_encode(aoDispatch($argv[1],json_decode(file_get_contents('php://stdin'),true)));}catch(Throwable $e){echo json_encode(['error'=>$e->getMessage()]);exit(1);}";
    const run = (action, input) =>
      new Promise(resolve => {
        const child = spawn("php", ["-r", body, action]);
        let out = "";
        child.stdout.on("data", chunk => (out += chunk));
        child.on("close", code => resolve({ code, data: JSON.parse(out) }));
        child.stdin.end(JSON.stringify(input));
      });
    try {
      const available = Number(
        execFileSync("php", ["-r", header + "echo aoMount('/')['availableBytes'];"], { encoding: "utf8" })
      );
      const owner = "b".repeat(32),
        budget = 1073741824;
      await fs.writeFile(
        config,
        JSON.stringify({
          diskReserveBytes: Math.max(1073741824, available - budget - 268435456),
          memoryReserveBytes: 268435456
        })
      );
      const request = id => ({
        id: id.repeat(32),
        owner,
        purpose: "build",
        diskBytes: budget,
        memoryBytes: 0,
        ttlSeconds: 60
      });
      const results = await Promise.all(["a", "c", "d", "e", "f", "1"].map(id => run("capacity-reserve", request(id))));
      assert.equal(results.filter(result => result.code === 0).length, 1);
      assert.deepEqual(
        [...new Set(results.filter(result => result.code !== 0).map(result => result.data.error))],
        ["insufficient_capacity"]
      );
      const id = results.find(result => result.code === 0).data.id;
      const repeated = await run("capacity-reserve", { ...request("a"), id });
      assert.equal(repeated.code, 0);
      assert.equal(repeated.data.id, id);
      assert.equal((await run("capacity-release", { id, owner: "d".repeat(32) })).data.error, "lease_owner");
      assert.equal((await run("capacity-release", { id, owner })).code, 0);
      assert.equal(
        (await run("capacity-reserve", { ...request("a"), id: "../etc/passwd" })).data.error,
        "invalid_token"
      );
      assert.equal((await run("capacity-reserve", { ...request("a"), memoryBytes: -1 })).data.error, "invalid_budget");
      const leases = JSON.parse(await fs.readFile(path.join(state, "leases.json")));
      assert.deepEqual(leases, []);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);

test(
  "Git comparison keeps exact newlines and rejects symlinks, traversal and invalid SHA",
  { skip: !phpAvailable && skipMessage },
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quangit-git-compare-test-"));
    const repo = path.join(dir, "repo");
    await fs.mkdir(repo);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    await fs.writeFile(path.join(repo, "file.js"), "base\n\n");
    git("add", "file.js");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    await fs.writeFile(path.join(repo, "file.js"), "theirs\n\n");
    await fs.symlink("/etc/passwd", path.join(repo, "link.js"));
    git("add", ".");
    git("commit", "-qm", "theirs");
    const target = git("rev-parse", "HEAD"),
      config = path.join(dir, "config.json");
    await fs.writeFile(config, JSON.stringify({ repository: repo }));
    const header =
      "define('AO_STATE_DIR','" +
      php(path.join(dir, "state")) +
      "');define('AO_CONFIG_FILE','" +
      php(config) +
      "');require '" +
      php(path.join(root, "scripts/admin-operations-agent.php")) +
      "';require '" +
      php(path.join(root, "scripts/admin-operations-source.php")) +
      "';";
    try {
      assert.equal(
        execFileSync("php", ["-r", header + "echo aoStageOrigin();"], { encoding: "utf8" }),
        "http://localhost:3000"
      );
      await fs.writeFile(config, JSON.stringify({ repository: repo, stagingOrigin: "http://localhost:33071" }));
      assert.equal(
        execFileSync("php", ["-r", header + "echo aoStageOrigin();"], { encoding: "utf8" }),
        "http://localhost:33071"
      );
      await fs.writeFile(config, JSON.stringify({ repository: repo, stagingOrigin: "https://example.invalid" }));
      assert.throws(() => execFileSync("php", ["-r", header + "aoStageOrigin();"], { stdio: "pipe" }));
      await fs.writeFile(config, JSON.stringify({ repository: repo }));
      const result = JSON.parse(
        execFileSync(
          "php",
          [
            "-r",
            header + "echo json_encode(aoSourceDispatch('compare',json_decode(file_get_contents('php://stdin'),true)));"
          ],
          { input: JSON.stringify({ baseSha: base, targetSha: target, path: "file.js" }), encoding: "utf8" }
        )
      );
      assert.equal(
        JSON.parse(
          execFileSync("php", ["-r", header + "echo json_encode(aoGitFile($argv[1],'file.js',true));", base], {
            encoding: "utf8"
          })
        ).content,
        "base\n\n"
      );
      assert.equal(result.base.content, "base\n\n");
      assert.equal(result.theirs.content, "theirs\n\n");
      const lock = {
        name: "fixture",
        version: "1.0.0",
        lockfileVersion: 3,
        packages: { "": { version: "1.0.0" }, "node_modules/example": { version: "2.0.0", integrity: "fixture-one" } }
      };
      const pin = value =>
        execFileSync("php", ["-r", header + "echo aoLockDigest(file_get_contents('php://stdin'));"], {
          input: JSON.stringify(value),
          encoding: "utf8"
        });
      const updated = structuredClone(lock);
      updated.version = "1.1.0";
      updated.packages[""].version = "1.1.0";
      assert.equal(pin(lock), pin(updated), "release-only version changes keep the dependency pin");
      updated.packages["node_modules/example"].integrity = "fixture-two";
      assert.notEqual(pin(lock), pin(updated), "dependency integrity changes require another trusted runtime");
      for (const name of ["../etc/passwd", "/etc/passwd", "x/../../file.js", ".git/config"])
        assert.throws(() => execFileSync("php", ["-r", header + "aoPath($argv[1]);", name], { stdio: "pipe" }));
      assert.throws(() =>
        execFileSync("php", ["-r", header + "aoGitFile($argv[1],'link.js');", target], { stdio: "pipe" })
      );
      assert.throws(() => execFileSync("php", ["-r", header + "aoSha('--upload-pack=evil');"], { stdio: "pipe" }));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);
