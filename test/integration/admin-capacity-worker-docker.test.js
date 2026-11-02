"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
test(
  "Capacity worker cleanup protects new consumers, pinned images, leases and expired/replayed previews",
  { skip: process.env.AD_CAPACITY_DOCKER_ACCEPTANCE !== "1", timeout: 60000 },
  async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "app-capacity-cleanup-"));
    const id = crypto.randomBytes(16).toString("hex"),
      state = path.join(dir, "state"),
      config = path.join(dir, "config.json"),
      container = "app-ad-cleanup-" + id;
    const docker = (...args) =>
      execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const quote = value => value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    const header =
      "define('AO_STATE_DIR','" +
      quote(state) +
      "');define('AO_CONFIG_FILE','" +
      quote(config) +
      "');require '" +
      quote(path.resolve("scripts/admin-operations-agent.php")) +
      "';";
    const call = (action, input) =>
      JSON.parse(
        execFileSync(
          "php",
          [
            "-r",
            header +
              "try{echo json_encode(aoDispatch($argv[1],json_decode(file_get_contents('php://stdin'),true)));}catch(Throwable $e){echo json_encode(['error'=>$e->getMessage()]);}",
            action
          ],
          { input: JSON.stringify(input), encoding: "utf8" }
        )
      );
    let image;
    try {
      await fs.writeFile(config, "{}");
      await fs.writeFile(path.join(dir, "fixture"), "owned-capacity-fixture");
      await fs.writeFile(path.join(dir, "Dockerfile"), "FROM scratch\nCOPY fixture /fixture\n");
      image = docker(
        "build",
        "--quiet",
        "--label",
        "quangit.operations.managed=true",
        "--label",
        "quangit.operations.fixture=" + id,
        dir
      );
      assert.match(image, /^sha256:[a-f0-9]{64}$/);
      const owner = "b".repeat(32),
        request = { owner },
        preview = () => call("cleanup-preview", request);
      docker("create", "--name", container, image, "/fixture");
      let plan = preview();
      assert.equal(plan.items.find(item => item.id === image).protected, true);
      assert.equal(
        call("cleanup-execute", { owner, id: plan.id, objects: [image] }).error,
        "object_changed_or_protected"
      );
      docker("rm", container);
      await fs.writeFile(config, JSON.stringify({ protectedImages: [image] }));
      plan = preview();
      assert.equal(plan.items.find(item => item.id === image).protected, true);
      await fs.writeFile(config, "{}");
      plan = preview();
      assert.equal(plan.items.find(item => item.id === image).protected, false);
      docker("create", "--name", container, image, "/fixture");
      assert.equal(
        call("cleanup-execute", { owner, id: plan.id, objects: [image] }).error,
        "object_changed_or_protected"
      );
      docker("rm", container);
      const file = path.join(state, "cleanup-" + plan.id + ".json"),
        stale = JSON.parse(await fs.readFile(file));
      stale.expiresAtUnix = 1;
      await fs.writeFile(file, JSON.stringify(stale));
      assert.equal(call("cleanup-execute", { owner, id: plan.id, objects: [image] }).error, "preview_expired_or_used");
      plan = preview();
      assert.equal(
        call("cleanup-execute", { owner: "c".repeat(32), id: plan.id, objects: [image] }).error,
        "preview_expired_or_used"
      );
      const lease = { id, owner, purpose: "build", diskBytes: 0, memoryBytes: 0, ttlSeconds: 60 };
      assert.equal(call("capacity-reserve", lease).id, id);
      assert.equal(call("cleanup-execute", { owner, id: plan.id, objects: [image] }).error, "capacity_lease_active");
      call("capacity-release", { id, owner });
      const result = call("cleanup-execute", { owner, id: plan.id, objects: [image] });
      assert.equal(result.items.find(item => item.id === image).state, "available");
      assert.equal(call("cleanup-execute", { owner, id: plan.id, objects: [image] }).error, "preview_expired_or_used");
      assert.throws(() => docker("image", "inspect", image));
      image = null;
    } finally {
      try {
        docker("rm", container);
      } catch {}
      if (image)
        try {
          docker("image", "rm", image);
        } catch {}
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);
