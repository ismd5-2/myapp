"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  cp = require("node:child_process"),
  crypto = require("node:crypto");
const enabled = process.env.VPS_TEST_DOCKER_HELPER === "1";
test(
  "helper-only images contain the exact approved source files and reject source/receipt drift",
  { skip: !enabled, timeout: 180000 },
  () => {
    const root = path.resolve(__dirname, "../.."),
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-helper-derived-"));
    const suffix = crypto.randomBytes(6).toString("hex"),
      parent = "ismd5-helper-parent-test-" + suffix,
      extracted = "ismd5-helper-extract-test-" + suffix,
      sha = crypto.randomBytes(20).toString("hex"),
      tag = "ismd5-fleet-helper:" + sha;
    const docker = args =>
      cp.execFileSync("docker", args, { encoding: "utf8", timeout: 90000, maxBuffer: 1048576 }).trim();
    let parentId, mini;
    const quote = value => value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    try {
      const helpers = [
        "vps-host-common.php",
        "vps-node-agent.php",
        "admin-operations-agent.php",
        "nginx-manager-host.py"
      ];
      const base = process.env.VPS_HELPER_TEST_BASE || "node:22-alpine";
      docker(["image", "inspect", base, "--format", "{{.Id}}"]);
      for (const name of helpers) fs.copyFileSync(path.join(root, "scripts", name), path.join(dir, name));
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: "1.69.2" }));
      fs.writeFileSync(
        path.join(dir, "Dockerfile"),
        "ARG TEST_BASE=node:22-alpine\nFROM ${TEST_BASE}\nWORKDIR /app\nENV RELEASE_SHA=" +
          sha +
          "\nLABEL ismd5.test=vps-helper-artifact\nCOPY package.json ./\nCOPY " +
          helpers.join(" ") +
          " ./scripts/\n"
      );
      docker(["build", "--build-arg", "TEST_BASE=" + base, "--tag", parent + ":fixture", dir]);
      parentId = docker(["image", "inspect", parent + ":fixture", "--format", "{{.Id}}"]);
      docker([
        "run",
        "-d",
        "--name",
        parent,
        "--network=none",
        "--memory=64m",
        "--cpus=0.25",
        "--label",
        "ismd5.test=vps-helper-artifact",
        "--entrypoint=node",
        parentId,
        "-e",
        "setInterval(()=>{},1000)"
      ]);
      const config = path.join(dir, "config.json");
      fs.writeFileSync(
        config,
        JSON.stringify({ root: path.join(dir, "state"), container: parent, environment: "test" })
      );
      const header =
        "define('VF_PRIMARY_CONFIG_FILE','" +
        quote(config) +
        "');require '" +
        quote(path.join(root, "scripts/vps-primary-agent.php")) +
        "';";
      const operation = crypto.randomBytes(12).toString("hex");
      const invoke = release =>
        JSON.parse(
          cp.execFileSync(
            "php",
            [
              "-r",
              header +
                "try{echo json_encode(vpHelperArtifact(['sha'=>'" +
                release +
                "','operation'=>'" +
                operation +
                "']));}catch(Throwable $e){echo json_encode(['error'=>$e->getMessage()]);}"
            ],
            { encoding: "utf8", timeout: 90000 }
          )
        );
      mini = invoke(sha);
      assert.equal(mini.error, undefined);
      assert.equal(mini.helperOnly, true);
      assert.equal(mini.sourceImage, parentId);
      assert.equal(mini.sha, sha);
      const imageConfig = JSON.parse(docker(["image", "inspect", mini.image]))[0].Config;
      assert.equal(imageConfig.User, "0:0");
      assert.equal(imageConfig.WorkingDir, "/app");
      assert.deepEqual(Object.keys(mini.files).sort(), [...helpers].sort());
      assert.ok(mini.sizeBytes < 200000);
      assert.deepEqual(invoke(sha), mini, "reuse must preserve the immutable image identity");
      assert.equal(invoke("e".repeat(40)).error, "helper_source_release_changed");
      const receipt = path.join(dir, "state", "helper-artifacts", sha + ".json");
      fs.unlinkSync(receipt);
      docker([
        "create",
        "--name",
        "ismd5-fleet-helper-export-" + operation,
        "--network=none",
        "--label",
        "ismd5.fleet.helper-export=true",
        "--entrypoint=/bin/true",
        parentId
      ]);
      mini = invoke(sha);
      assert.equal(mini.error, undefined, "an interrupted owned build can regenerate its missing receipt");
      assert.equal(mini.sourceImage, parentId);
      docker([
        "create",
        "--name",
        extracted,
        "--network=none",
        "--label",
        "ismd5.test=vps-helper-artifact",
        "--entrypoint=/bin/true",
        mini.image
      ]);
      for (const name of helpers) {
        const file = path.join(dir, "extracted-" + name);
        docker(["cp", extracted + ":/app/scripts/" + name, file]);
        const expected = fs.readFileSync(path.join(root, "scripts", name));
        assert.deepEqual(fs.readFileSync(file), expected);
        assert.equal(mini.files[name], crypto.createHash("sha256").update(expected).digest("hex"));
      }
      assert.notEqual(
        cp.spawnSync("docker", ["cp", extracted + ":/app/package.json", path.join(dir, "unexpected.json")], {
          stdio: "ignore"
        }).status,
        0,
        "the helper image must not include app files"
      );
      docker(["save", "--output", path.join(dir, "mini.tar"), mini.image]);
      assert.ok(fs.statSync(path.join(dir, "mini.tar")).size < 262144);
      fs.writeFileSync(receipt, JSON.stringify({ ...mini, sourceImage: "sha256:" + "0".repeat(64) }));
      assert.equal(invoke(sha).error, "helper_artifact_changed");
    } finally {
      for (const name of [extracted, parent]) {
        const owner = cp.spawnSync("docker", ["inspect", name, "--format", '{{index .Config.Labels "ismd5.test"}}'], {
          encoding: "utf8"
        });
        if (owner.status === 0 && owner.stdout.trim() === "vps-helper-artifact")
          cp.spawnSync("docker", ["rm", "--force", name], { stdio: "ignore" });
      }
      if (parentId) {
        const owner = cp.spawnSync(
          "docker",
          ["image", "inspect", tag, "--format", '{{index .Config.Labels "ismd5.fleet.source-image"}}'],
          { encoding: "utf8" }
        );
        if (owner.status === 0 && owner.stdout.trim() === parentId)
          cp.spawnSync("docker", ["image", "rm", tag], { stdio: "ignore" });
        cp.spawnSync("docker", ["image", "rm", parent + ":fixture"], { stdio: "ignore" });
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
