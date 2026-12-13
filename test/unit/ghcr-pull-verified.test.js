"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-pull-verified.sh");
const sha = "04cd53c5f35562cbe1e31ffc375c37abdd8ba50d";
const digest = "sha256:f479e144d6da6a53727c486fe2d695e657eab7e94707d981241d36687eccfc90";
const token = "test-only-sentinel-DO-NOT-LOG";
const mockDocker =
  '#!/usr/bin/env node\n"use strict";\nconst fs=require("node:fs");\nconst path=require("node:path");\nlet args=process.argv.slice(2);\nlet config="";\nif(args[0]==="--config"){config=args[1];args=args.slice(2);}\nconst cmd=args[0];\nif(cmd==="login"){\n  const received=fs.readFileSync(0,"utf8").trim();\n  if(received!==process.env.MOCK_TOKEN || process.env.MOCK_FAIL_LOGIN)process.exit(12);\n  fs.writeFileSync(process.env.MOCK_CONFIG_CAPTURE,config);\n  fs.writeFileSync(path.join(config,"config.json"),"fake test credentials");\n  process.exit(0);\n}\nif(cmd==="pull"){if(process.env.MOCK_FAIL_PULL)process.exit(13);process.exit(0);}\nif(cmd==="image"&&args[1]==="inspect"){\n const f=args[args.indexOf("--format")+1]||"";\n if(f.includes("image.revision")){process.stdout.write((process.env.MOCK_BAD_REV?"a".repeat(40):process.env.MOCK_SHA)+"\\n");process.exit(0);}\n if(f.includes("image.source")){process.stdout.write((process.env.MOCK_BAD_SOURCE?"https://evil.invalid":"https://github.com/example-dev/widget")+"\\n");process.exit(0);}\n if(f.includes(".Os")){process.stdout.write((process.env.MOCK_BAD_ARCH?"linux/arm64":"linux/amd64")+"\\n");process.exit(0);}\n process.exit(process.env.MOCK_IMAGE_ABSENT?14:0);\n}\nprocess.stderr.write("Unexpected mock docker subcommand\\n");\nprocess.exit(16);\n';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-ghcr-private-pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "docker"), mockDocker, { mode: 0o755 });
  const output = path.join(dir, "overlay.yml");
  const capture = path.join(dir, "auth-directory");
  return {
    output,
    capture,
    run(overrides = {}, input = token + "\n", argv = undefined) {
      return spawnSync(
        "bash",
        [
          script,
          ...(argv || ["--sha", sha, "--digest", digest, "--username", "github-actions[bot]", "--output", output])
        ],
        {
          encoding: "utf8",
          input,
          env: {
            ...process.env,
            PATH: bin + path.delimiter + process.env.PATH,
            MOCK_SHA: sha,
            MOCK_TOKEN: token,
            MOCK_CONFIG_CAPTURE: capture,
            GITHUB_REPOSITORY: "example-dev/widget",
            ...overrides
          }
        }
      );
    },
    assertClean() {
      if (!fs.existsSync(capture)) return;
      const configDir = fs.readFileSync(capture, "utf8");
      assert.ok(configDir.startsWith("/tmp/ismd5-ghcr-auth."));
      assert.equal(fs.existsSync(configDir), false, "temporary Docker credentials must be removed");
    }
  };
}

test("GHCR preflight is syntax valid and never deploys/uses permanent credentials", () => {
  const run = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const s = fs.readFileSync(script, "utf8");
  assert.match(s, /--password-stdin/);
  assert.match(s, /mktemp -d \/tmp\/ismd5-ghcr-auth/);
  assert.match(s, /--platform linux\/amd64/);
  assert.match(s, /--verify-local/);
  assert.doesNotMatch(s, /docker compose up|docker build|git reset --hard|SERVER_SSH_KEY/);
});

test("private pull verifies SHA/source/platform and removes auth directory", t => {
  const f = fixture(t);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no-build overlay prepared/);
  assert.equal(fs.statSync(f.output).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(f.output, "utf8"), /build: !reset null/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(token));
  f.assertClean();
});

test("untrusted image revision/source/platform blocks overlay and removes credentials", t => {
  for (const key of ["MOCK_BAD_REV", "MOCK_BAD_SOURCE", "MOCK_BAD_ARCH"]) {
    const f = fixture(t);
    const r = f.run({ [key]: "1" });
    assert.notEqual(r.status, 0, key);
    assert.equal(fs.existsSync(f.output), false, key);
    f.assertClean();
  }
});

test("auth errors, pull failures and missing stdin fail closed without credential leaks", t => {
  for (const [env, input] of [
    [{ MOCK_FAIL_LOGIN: "1" }, token + "\n"],
    [{ MOCK_FAIL_PULL: "1" }, token + "\n"],
    [{}, ""]
  ]) {
    const f = fixture(t);
    const r = f.run(env, input);
    assert.notEqual(r.status, 0);
    assert.equal(fs.existsSync(f.output), false);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(token));
    f.assertClean();
  }
});

test("invalid parameters and existing output cannot start GHCR auth", t => {
  const f = fixture(t);
  for (const argv of [
    ["--sha", "abc", "--digest", digest, "--username", "bot", "--output", f.output],
    ["--sha", sha, "--digest", "sha256:nope", "--username", "bot", "--output", f.output],
    ["--sha", sha, "--digest", digest, "--username", "bad login", "--output", f.output],
    ["--sha", sha, "--digest", digest, "--username", "bot", "--output", "relative.yml"]
  ]) {
    assert.notEqual(f.run({}, token + "\n", argv).status, 0);
  }
  assert.equal(fs.existsSync(f.capture), false);
  fs.writeFileSync(f.output, "preserve this");
  assert.notEqual(f.run().status, 0);
  assert.equal(fs.readFileSync(f.output, "utf8"), "preserve this");
  assert.equal(fs.existsSync(f.capture), false);
});
