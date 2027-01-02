"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const imageName = process.env.ISMD5_PREVIEW_TEST_IMAGE;

test(
  "private staging applies frontend and backend revisions and removes its resources",
  {
    skip: !imageName && "requires a local staging image on a Docker lab host",
    timeout: 480000
  },
  t => {
    const execute = (command, args, options = {}) =>
      execFileSync(command, args, {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 235000,
        ...options
      }).trim();
    const root = path.resolve(__dirname, "../..");
    const sha = execute("git", ["-C", root, "rev-parse", "HEAD"]);
    const dir = mkdtempSync(path.join(tmpdir(), "ismd5-preview-test-"));
    const id = randomBytes(16).toString("hex");
    const owner = randomBytes(16).toString("hex");
    const account = randomBytes(12).toString("hex");
    const stageName = "ismd5-stage-" + id + "-app";
    const origin = "https://preview.example.com";
    const sha256 = value => createHash("sha256").update(value).digest("hex");
    const defines = {
      APP_DIR: root,
      RUNTIME_DIR: path.join(root, "scripts"),
      STATE_DIR: path.join(dir, "state"),
      AO_CONFIG_FILE: path.join(dir, "operations.json"),
      AO_STATE_DIR: path.join(dir, "state"),
      AO_STAGING_DIR: path.join(dir, "staging")
    };
    const php = path.join(dir, "call.php");
    mkdirSync(defines.AO_STATE_DIR);
    writeFileSync(
      php,
      "<?php\n" +
        Object.entries(defines)
          .map(([name, value]) => "define('" + name + "', " + JSON.stringify(value) + ");")
          .join("\n") +
        '\nrequire APP_DIR . "/scripts/code-editor-preview.php";\n' +
        'if ($argv[1] === "lock") { echo aoLockDigest(stream_get_contents(STDIN)); exit; }\n' +
        "$request=json_decode(stream_get_contents(STDIN),true,512,JSON_THROW_ON_ERROR);" +
        'try { echo json_encode(editorPreview($request["id"], $argv[1], $request["input"]), JSON_THROW_ON_ERROR); }' +
        "catch(Throwable $e) { fwrite(STDERR, $e->getMessage()); exit(1); }\n"
    );
    const image = execute("docker", ["image", "inspect", imageName, "--format", "{{.Id}}"]);
    const lock = execute("docker", [
      "run",
      "--rm",
      "--pull=never",
      "--network=none",
      "--entrypoint",
      "cat",
      image,
      "/app/package-lock.json"
    ]);
    const lockSha = execute("php", [php, "lock"], { input: lock });
    assert.equal(execute("php", [php, "lock"], { input: readFileSync(path.join(root, "package-lock.json")) }), lockSha);
    writeFileSync(
      defines.AO_CONFIG_FILE,
      JSON.stringify({
        repository: root,
        editorPreviewEnabled: true,
        editorPreviewOrigin: origin,
        editorPreviewAccounts: [account],
        stagingImage: image,
        stagingLockSha256: lockSha
      })
    );
    let started = false;
    const callHost = (action, input = {}) =>
      JSON.parse(
        execute("php", [php, action], {
          input: JSON.stringify({ id, input: { account, owner, ...input } })
        })
      );
    const host = (action, input = {}) => {
      const began = Date.now();
      const result = callHost(action, input);
      t.diagnostic(action + ": " + (Date.now() - began) + " ms");
      return result;
    };
    t.after(() => {
      if (started) {
        try {
          const diagnostic = execute("sh", ["-c", 'docker logs --tail 18 "$1" 2>&1', "sh", stageName]);
          if (diagnostic) t.diagnostic(diagnostic);
        } catch {}
        host("stop");
      }
      rmSync(dir, { recursive: true, force: true });
    });
    const start = files => ({ baseSha: sha, runtimeSha: sha, revision: sha256(JSON.stringify(files)), files });
    const encoder = (file, content) => ({
      path: file,
      beforeHash: null,
      base64: Buffer.from(content).toString("base64")
    });
    const modify = (file, callback) => {
      const base = readFileSync(path.join(root, file));
      return {
        path: file,
        beforeHash: sha256(base),
        base64: Buffer.from(callback(base.toString())).toString("base64")
      };
    };
    const request = (record, pathname) =>
      execute("curl", ["--noproxy", "*", "-fsS", "--max-time", "5", "http://" + record.address + ":3000" + pathname]);
    const pid = record => JSON.parse(request(record, "/api/system/ready")).preview.pid;
    started = true;
    const initial = host("start", start([]));
    assert.equal(initial.status, "ready");
    // Readiness can succeed even if MongoDB rejected other connections during startup.
    const mongoLog = execute("docker", ["logs", "ismd5-stage-" + id + "-mongo"], { maxBuffer: 2 * 1024 * 1024 });
    assert.ok(!/Thread creation failed|pthread_create failed/i.test(mongoLog), "MongoDB ran out of worker threads");
    assert.equal(execute("docker", ["port", stageName]), "");
    assert.equal(
      execute("docker", ["network", "inspect", "ismd5-stage-" + id + "-net", "--format", "{{.Internal}}"]),
      "true"
    );
    assert.throws(() => host("state", { owner: "0".repeat(32) }), /staging_owner/);
    const pidBefore = pid(initial);
    const containerPid = execute("docker", ["inspect", stageName, "--format", "{{.State.Pid}}"]);
    const marker = "ismd5-preview-" + id;
    const frontend = [
      encoder("public/css/preview-fixture.css", "." + marker + " { color: red }"),
      encoder("public/js/preview-fixture.js", "console.log('" + marker + "');"),
      modify("views/themes/default/setup/content.ejs", source => source + "\n<!-- " + marker + " -->")
    ];
    const changed = host("sync", start(frontend));
    assert.equal(changed.revision, start(frontend).revision);
    assert.match(request(changed, "/css/preview-fixture.css"), /color: red/);
    assert.ok(request(changed, "/js/preview-fixture.js").includes(marker));
    assert.ok(request(changed, "/setup").includes(marker));
    assert.equal(pid(changed), pidBefore);
    const backend = [
      ...frontend,
      modify("routers/setup.js", source =>
        source.replace(
          'router.get("/setup", async (req, res, next) => {',
          'router.get("/setup", async (req, res, next) => { res.set("X-Preview-Fixture", "' + marker + '");'
        )
      )
    ];
    const serverChanged = host("sync", start(backend));
    assert.equal(serverChanged.revision, start(backend).revision);
    assert.notEqual(pid(serverChanged), pidBefore);
    assert.equal(execute("docker", ["inspect", stageName, "--format", "{{.State.Pid}}"]), containerPid);
    assert.ok(
      execute("curl", [
        "--noproxy",
        "*",
        "-fsS",
        "-D",
        "-",
        "-o",
        "/dev/null",
        "http://" + serverChanged.address + ":3000/setup"
      ]).includes(marker)
    );
    const invalid = [...frontend, modify("routers/setup.js", source => source + "\nconst = ;")];
    assert.throws(() => host("sync", start(invalid)), /preview_previous_restored/);
    assert.equal(host("state").revision, serverChanged.revision);
    assert.equal(host("stop").status, "stopped");
    started = false;
    assert.equal(execute("docker", ["ps", "-aq", "--filter", "label=ismd5.operations.stage=" + id]), "");
    assert.equal(execute("docker", ["network", "ls", "-q", "--filter", "label=ismd5.operations.stage=" + id]), "");
  }
);
