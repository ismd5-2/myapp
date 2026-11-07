"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const gate = path.join(root, "scripts/ci/ghcr-release-gate.sh");
const sha = "04cd53c5f35562cbe1e31ffc375c37abdd8ba50d";
const mockGh =
  '#!/usr/bin/env node\n"use strict";\nconst fs=require("node:fs");\nconst path=require("node:path");\nconst sha=process.env.MOCK_SHA;\nconst mode=process.env.MOCK_MODE||"pass";\nconst print=x=>process.stdout.write(JSON.stringify(x)+"\\n");\nconst args=process.argv.slice(2);\nif(args[0]==="run" && args[1]==="download"){\n  if(mode==="missingartifact")process.exit(3);\n  const dir=args[args.indexOf("--dir")+1];\n  const manifest={\n    sha:mode==="badmanifestsha"?"f".repeat(40):sha,\n    digest:mode==="baddigest"?"sha256:bad":"sha256:"+"a".repeat(64),\n    run_id:mode==="badmanifestid"?99999:12123\n  };\n  fs.writeFileSync(path.join(dir,"quangit-ghcr-release.json"),JSON.stringify(manifest));\n  process.exit(0);\n}\nconst call=args[1]||"";\nif(call.endsWith("/branches/main")){\n process.stdout.write((mode==="stale"?"0".repeat(40):sha)+"\\n");\n} else if(call.includes("/actions/workflows/portable-build-ghcr.yml/runs")){\n print({workflow_runs:[{\n  id:12123,head_sha:mode==="wrongsha"?"f".repeat(40):sha,\n  head_branch:"main",event:"workflow_dispatch",\n  display_title:"Build image for "+sha,\n  actor:{login:mode==="wrongactor"?"untrusted":"github-actions[bot]"},\n  status:"completed",conclusion:mode==="failed"?"failure":"success"\n }]});\n} else if(call.includes("/actions/runs/12123/jobs")){\n const step=name=>({name,conclusion:"success"});\n print({jobs:[\n  {name:"Verify exact main commit and VPS3 system tests",status:"completed",conclusion:"success",\n   steps:[step("Verify immutable release source and required gates")]},\n  {name:"Build signed-source image and portable registry cache",status:"completed",conclusion:"success",\n   steps:[step("Build and push immutable release image and portable cache"),\n          step("Confirm digest is published and accessible"),\n          ...(mode==="missingproof"?[]:[step("Verify private digest pull and clean-builder remote cache reuse")]),\n          ...(mode==="missinglab"?[]:[step("Certify isolated GHCR application and build-free rollback")]),\n          ...(mode==="missingpullproof"?[]:[step("Certify ephemeral GHCR private pull and no-build overlay")]),\n          ...(mode==="missingcrossproof"?[]:[step("Certify migration-safe cross-digest GHCR rollback")]),\n          ...(mode==="missingworkerproof"?[]:[step("Certify App and VPS Manager cross-digest rollback")]),\n          ...(mode==="missingsourceproof"?[]:[step("Certify source-style image-ID to GHCR recovery")]),\n          step("Export verified GHCR release manifest"),\n          step("Upload verified GHCR release manifest")]}\n ]});\n} else {\n process.stderr.write("Unexpected mock GH API:"+call+"\\n");process.exit(71);\n}\n';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-ghcr-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o755 });
  const output = path.join(dir, "output");
  return {
    run(mode = "pass", env = {}) {
      fs.writeFileSync(output, "");
      const result = spawnSync("bash", [gate], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: bin + path.delimiter + process.env.PATH,
          GH_TOKEN: "test-only",
          TARGET_SHA: sha,
          GITHUB_REPOSITORY: "ismd5/myapp",
          GITHUB_OUTPUT: output,
          GHCR_GATE_POLL_ATTEMPTS: "1",
          GHCR_GATE_POLL_INTERVAL_SEC: "0",
          MOCK_SHA: sha,
          MOCK_MODE: mode,
          ...env
        }
      });
      return { ...result, output: fs.readFileSync(output, "utf8") };
    }
  };
}

test("GHCR release gate has valid Bash and enforces exact-main evidence", () => {
  assert.equal(spawnSync("bash", ["-n", gate]).status, 0);
  const s = fs.readFileSync(gate, "utf8");
  assert.match(s, /Build and push immutable release image and portable cache/);
  assert.match(s, /Verify private digest pull and clean-builder remote cache reuse/);
  assert.match(s, /Certify migration-safe cross-digest GHCR rollback/);
  assert.match(s, /Certify App and VPS Manager cross-digest rollback/);
  assert.match(s, /Certify source-style image-ID to GHCR recovery/);
  assert.match(s, /head_branch == "main"/);
  assert.doesNotMatch(s, /docker compose up|docker pull|SERVER_SSH_KEY|git reset --hard/);
});

test("only exact-main fully certified GHCR run passes", t => {
  const r = fixture(t).run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /approved=true/);
  assert.match(r.output, /build_run_id=12123/);
  assert.match(r.output, /digest=sha256:[a]{64}/);
  assert.match(r.output, new RegExp("sha=" + sha));
});

test("stale main, failed run, missing cache proof and untrusted actor all fail closed", t => {
  const f = fixture(t);
  for (const mode of [
    "stale",
    "failed",
    "missingproof",
    "missinglab",
    "missingpullproof",
    "missingcrossproof",
    "missingworkerproof",
    "missingsourceproof",
    "wrongsha",
    "wrongactor",
    "missingartifact",
    "badmanifestsha",
    "badmanifestid",
    "baddigest"
  ]) {
    const r = f.run(mode);
    assert.notEqual(r.status, 0, mode);
    assert.doesNotMatch(r.output, /approved=true/, mode);
  }
});

test("invalid repository, SHA, bounds and missing GH token fail closed", t => {
  const f = fixture(t);
  for (const env of [
    { GITHUB_REPOSITORY: "other/repo" },
    { TARGET_SHA: "abcd" },
    { GHCR_GATE_POLL_ATTEMPTS: "1000" },
    { GHCR_GATE_POLL_INTERVAL_SEC: "50" },
    { GH_TOKEN: "" }
  ]) {
    const r = f.run("pass", env);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.output, /approved=true/);
  }
});

test("independent consumer must verify its exact triggering GHCR build run", t => {
  const f = fixture(t);
  const ok = f.run("pass", { GHCR_GATE_EXPECTED_RUN_ID: "12123" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.output, /build_run_id=12123/);
  for (const candidate of ["12124", "1", "0", "-123", "x12123", "123.0", "9".repeat(25)]) {
    const r = f.run("pass", { GHCR_GATE_EXPECTED_RUN_ID: candidate });
    assert.notEqual(r.status, 0, candidate);
    assert.doesNotMatch(r.output, /approved=true/, candidate);
  }
});

test("independent consumer rejects a different build even if it reports success", t => {
  const f = fixture(t);
  const r = f.run("pass", { GHCR_GATE_EXPECTED_RUN_ID: "77777" });
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.output, /digest=/);
});
