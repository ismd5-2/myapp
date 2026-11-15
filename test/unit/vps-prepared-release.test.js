"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  cp = require("node:child_process");
const { phpAvailable, skipMessage } = require("../helpers/php");
test(
  "end hook refreshes a prepared release only after matching readiness without activating ingress",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-prepared-release-"));
    const config = path.join(dir, "config.json"),
      ready = path.join(dir, "ready.json"),
      profile = path.join(dir, "profile.json"),
      sha = "b".repeat(40);
    try {
      fs.writeFileSync(config, JSON.stringify({ root: dir, environment: "test", container: "fixture-app" }));
      const original = {
        id: "kept-cluster",
        state: "prepared",
        release: { sha: "a".repeat(40) },
        nodes: { candidate: { excluded: true } },
        resources: { site: { source: "/fixture/site" } }
      };
      fs.writeFileSync(profile, JSON.stringify(original));
      fs.writeFileSync(
        ready,
        JSON.stringify({ ready: true, release: { releaseSha: sha }, checks: { addons: "ready" } })
      );
      const image = {
        Id: "sha256:" + "d".repeat(64),
        Config: { Env: ["RELEASE_SHA=" + sha] },
        RootFS: { Layers: ["sha256:" + "e".repeat(64)] },
        Size: 123,
        Architecture: "amd64"
      };
      const app = {
        Image: image.Id,
        Config: { Env: ["RELEASE_SHA=" + sha, "PORT=39080"] },
        NetworkSettings: { Ports: {} }
      };
      fs.writeFileSync(
        path.join(dir, "docker"),
        "#!/usr/bin/env node\nconst a=process.argv.slice(2);if(a[0]==='inspect')console.log(" +
          JSON.stringify(JSON.stringify([app])) +
          ");else if(a[0]==='image'&&a[1]==='inspect')console.log(" +
          JSON.stringify(JSON.stringify([image])) +
          ");else if(a[0]==='exec')console.log('1.69.6');else process.exit(65);\n",
        { mode: 0o755 }
      );
      fs.writeFileSync(
        path.join(dir, "curl"),
        "#!/usr/bin/env node\nprocess.stdout.write(require('fs').readFileSync(" + JSON.stringify(ready) + "));\n",
        { mode: 0o755 }
      );
      const quote = value => value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
      const header =
        "define('VF_PRIMARY_CONFIG_FILE','" +
        quote(config) +
        "');require '" +
        quote(path.resolve(__dirname, "../../scripts/vps-primary-agent.php")) +
        "';";
      const run = action =>
        JSON.parse(
          cp.execFileSync(
            "php",
            [
              "-r",
              header +
                "try{echo json_encode(vpRelease('" +
                action +
                "'));}catch(Throwable $e){echo json_encode(['error'=>$e->getMessage()]);}"
            ],
            { encoding: "utf8", env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH } }
          )
        );
      assert.equal(run("end").configured, false);
      const updated = JSON.parse(fs.readFileSync(profile));
      assert.equal(updated.release.sha, sha);
      assert.equal(updated.primarySha, sha);
      assert.deepEqual(updated.nodes, original.nodes);
      assert.deepEqual(updated.resources, original.resources);
      assert.equal(updated.state, "prepared");
      assert.ok(!updated.ingressActive);
      assert.ok(!fs.existsSync(path.join(dir, "nginx.conf")));
      fs.writeFileSync(profile, JSON.stringify(original));
      fs.writeFileSync(ready, JSON.stringify({ ready: false }));
      assert.equal(run("end").error, "node_not_ready");
      assert.deepEqual(JSON.parse(fs.readFileSync(profile)), original);
      assert.equal(run("begin").configured, false);
      fs.unlinkSync(profile);
      assert.equal(run("end").configured, false);
      assert.ok(!fs.existsSync(profile));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
