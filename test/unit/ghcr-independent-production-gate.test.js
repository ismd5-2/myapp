"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-independent-production-gate.sh");
const sha = "47cf95e7996e9b08a513004754a416d33af230de";
const digest = "sha256:" + "f".repeat(64);
const mockGh = String.raw`#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path");
const args=process.argv.slice(2),mode=process.env.MOCK_MODE||"pass";
const sha=process.env.MOCK_SHA,digest=process.env.MOCK_DIGEST;
const out=x=>process.stdout.write(JSON.stringify(x)+"\n");
if(args[0]==="api"){
  const target=args[1]||"";
  if(target.endsWith("/branches/main")){
    process.stdout.write(mode==="stale"?"0".repeat(40)+"\n":sha+"\n");
  }else if(target.includes("ghcr-release-evidence.yml/runs")){
    const count=Number(fs.readFileSync(process.env.MOCK_COUNTER_FILE,"utf8"));
    fs.writeFileSync(process.env.MOCK_COUNTER_FILE,String(count+1));
    const pending=(mode==="pendingonce"&&count===0)||mode==="pendingalways";
    out({workflow_runs:mode==="missing"?[]:[{
      id:99887,repository:{id:78102345,full_name:"example-dev/widget"},head_repository:{id:78102345},head_sha:mode==="wrongsha"?"a".repeat(40):sha,
      head_branch:mode==="wrongbranch"?"dev":"main",
      event:"workflow_dispatch",display_title:"GHCR Release Evidence Consumer",
      actor:{login:mode==="actor"?"stranger":"github-actions[bot]"},
      status:pending?"in_progress":"completed",
      conclusion:pending?null:(mode==="failed"?"failure":"success")
    }]});
  }else if(target.includes("/actions/runs/99887/jobs")){
    const step=name=>({name,conclusion:"success"});
    out({jobs:[{
      name:"Independently verify exact GHCR release artifact",
      status:"completed",conclusion:"success",
      steps:[
        step("Validate immutable triggering run identity"),
        step("Independently validate exact-main run and downloaded digest artifact"),
        ...(mode==="missingstep"?[]:[step("Export independently verified release certificate")]),
        step("Upload independent release certificate")
      ]
    }]});
  }else process.exit(72);
}else if(args[0]==="run"&&args[1]==="download"){
  if(mode==="missingartifact")process.exit(8);
  const dir=args[args.indexOf("--dir")+1];
  const obj={
    sha:mode==="badmanifestsha"?"0".repeat(40):sha,
    digest:mode==="baddigest"?"sha256:"+"c".repeat(64):digest,
    build_run_id:mode==="badbuilder"?12346:12345,
    consumer_run_id:mode==="badconsumer"?99888:99887
  };
  fs.writeFileSync(path.join(dir,"ismd5-ghcr-independent.json"),JSON.stringify(obj));
}else process.exit(73);
`;

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-e3b-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o755 });
  const output = path.join(dir, "outputs");
  const counter = path.join(dir, "counter");
  return {
    run(mode = "pass", overrides = {}) {
      fs.writeFileSync(output, "");
      fs.writeFileSync(counter, "0");
      const result = spawnSync("bash", [script], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: bin + path.delimiter + process.env.PATH,
          GH_TOKEN: "test-only",
          GITHUB_REPOSITORY: "example-dev/widget",
          GITHUB_REPOSITORY_ID: "78102345",
          TARGET_SHA: sha,
          GITHUB_OUTPUT: output,
          GHCR_VERIFIED_DIGEST: digest,
          GHCR_VERIFIED_BUILD_RUN_ID: "12345",
          MOCK_MODE: mode,
          MOCK_SHA: sha,
          MOCK_DIGEST: digest,
          GHCR_EXPECTED_CONSUMER_RUN_ID: "",
          GHCR_INDEPENDENT_POLL_ATTEMPTS: "1",
          GHCR_INDEPENDENT_POLL_INTERVAL_SEC: "0",
          MOCK_COUNTER_FILE: counter,
          ...overrides
        }
      });
      return { ...result, output: fs.readFileSync(output, "utf8") };
    }
  };
}

test("independent certificate gate is valid Bash and never contacts production", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
  const source = fs.readFileSync(script, "utf8");
  assert.match(source, /ghcr-release-evidence\.yml\/runs/);
  assert.match(source, /Independently validate exact-main run and downloaded digest artifact/);
  assert.match(source, /ismd5-ghcr-independent-\$sha/);
  assert.doesNotMatch(source, /docker |ssh |SERVER_SSH_KEY|packages: write|gh workflow run|gh api .*secrets/);
});

test("valid exact-source independent consumer and run-scoped artifact pass", t => {
  const r = fixture(t).run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /approved=true/);
  assert.match(r.output, /build_run_id=12345/);
  assert.match(r.output, /consumer_run_id=99887/);
  assert.match(r.output, /digest=sha256:/);
  assert.match(r.output, new RegExp("sha=" + sha));
});

test("stale main and untrusted consumer, missing steps or bad certificate fail closed", t => {
  const f = fixture(t);
  for (const mode of [
    "stale",
    "missing",
    "wrongsha",
    "wrongbranch",
    "actor",
    "failed",
    "missingstep",
    "missingartifact",
    "badmanifestsha",
    "baddigest",
    "badbuilder",
    "badconsumer"
  ]) {
    const r = f.run(mode);
    assert.notEqual(r.status, 0, mode);
    assert.doesNotMatch(r.output, /approved=true/, mode);
  }
});

test("dispatched preactivation waits for independent parent workflow completion", t => {
  const f = fixture(t);
  const pending = f.run("pendingonce", { GHCR_INDEPENDENT_POLL_ATTEMPTS: "3" });
  assert.equal(pending.status, 0, pending.stderr);
  assert.match(pending.output, /approved=true/);
  const blocked = f.run("pendingalways");
  assert.notEqual(blocked.status, 0);
  assert.doesNotMatch(blocked.output, /approved=true/);
});

test("wrong pinned consumer and malformed inputs always fail", t => {
  const f = fixture(t);
  for (const env of [
    { GHCR_EXPECTED_CONSUMER_RUN_ID: "99888" },
    { GHCR_EXPECTED_CONSUMER_RUN_ID: "not-a-run" },
    { GHCR_VERIFIED_BUILD_RUN_ID: "12346" },
    { GHCR_VERIFIED_BUILD_RUN_ID: "0" },
    { GHCR_VERIFIED_DIGEST: "sha256:invalid" },
    { TARGET_SHA: "1".repeat(40) },
    { GITHUB_REPOSITORY: "someone" },
    { GH_TOKEN: "" },
    { GHCR_INDEPENDENT_POLL_ATTEMPTS: "0" },
    { GHCR_INDEPENDENT_POLL_ATTEMPTS: "31" },
    { GHCR_INDEPENDENT_POLL_INTERVAL_SEC: "6" }
  ]) {
    const r = f.run("pass", env);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.output, /approved=true/);
  }
});
