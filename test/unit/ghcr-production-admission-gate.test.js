"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-production-admission-gate.sh");
const sha = "46b2a7ca631feb43c1a91fd45a91c589438c6024";
const digest = "sha256:" + "a".repeat(64);
const mockGh = String.raw`#!/usr/bin/env node
"use strict";
const fs=require("node:fs"),path=require("node:path");
const args=process.argv.slice(2), mode=process.env.MOCK_MODE||"pass";
const sha=process.env.MOCK_SHA,digest=process.env.MOCK_DIGEST;
const out=x=>process.stdout.write(JSON.stringify(x)+"\n");
if(args[0]==="api"){
 const target=args[1]||"";
 if(target.endsWith("/branches/main")){
  process.stdout.write((mode==="stale"?"0".repeat(40):sha)+"\n");
 }else if(target.includes("ghcr-production-certificate.yml/runs")){
  const counter=Number(fs.readFileSync(process.env.MOCK_COUNTER,"utf8"));
  fs.writeFileSync(process.env.MOCK_COUNTER,String(counter+1));
  const pending=(mode==="pendingonce"&&counter===0)||mode==="pendingalways";
  out({workflow_runs:mode==="missing"?[]:[{
   id:889900,repository:{id:78102345,full_name:"example-dev/widget"},head_repository:{id:78102345},head_sha:mode==="wrongsha"?"f".repeat(40):sha,
   head_branch:mode==="wrongbranch"?"feature":"main",
   event:"workflow_dispatch",display_title:"GHCR Production Certificate Preflight",
   actor:{login:mode==="actor"?"untrusted":"github-actions[bot]"},
   status:pending?"in_progress":"completed",
   conclusion:pending?null:(mode==="failed"?"failure":"success")
  }]});
 }else if(target.includes("/actions/runs/889900/jobs")){
  const step=name=>({name,conclusion:"success"});
  out({jobs:[{
   name:"Verify immutable GHCR builder and independent consumer evidence",
   status:"completed",conclusion:"success",
   steps:[step("Validate immutable source and build certificate"),
    step("Validate matching independent consumer certificate"),
    ...(mode==="missingstep"?[]:[step("Export read-only preactivation evidence")]),
    step("Upload preactivation certificate only")]
  }]});
 }else process.exit(71);
}else if(args[0]==="run"&&args[1]==="download"){
 if(mode==="missingartifact")process.exit(2);
 const dir=args[args.indexOf("--dir")+1];
 const file=path.join(dir,"ghcr-preactivation-proof.json");
 const data={
  sha:mode==="badsha"?"0".repeat(40):sha,
  digest:mode==="baddigest"?"sha256:"+"f".repeat(64):digest,
  build_run_id:mode==="badbuilder"?12346:12345,
  consumer_run_id:mode==="badconsumer"?99222:99221,
  preflight_run_id:mode==="badpreflight"?889901:889900,
  production_activated:mode==="activated"?true:false
 };
 fs.writeFileSync(file,JSON.stringify(data));
}else process.exit(72);
`;

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-e3b4b-admission-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), mockGh, { mode: 0o755 });
  const output = path.join(dir, "output");
  const counter = path.join(dir, "counter");
  return {
    run(mode = "pass", override = {}) {
      fs.writeFileSync(output, "");
      fs.writeFileSync(counter, "0");
      const r = spawnSync("bash", [script], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: bin + path.delimiter + process.env.PATH,
          GITHUB_REPOSITORY: "example-dev/widget",
          GITHUB_REPOSITORY_ID: "78102345",
          TARGET_SHA: sha,
          GHCR_VERIFIED_DIGEST: digest,
          GHCR_VERIFIED_BUILD_RUN_ID: "12345",
          GHCR_VERIFIED_CONSUMER_RUN_ID: "99221",
          GHCR_ADMISSION_EXPECTED_CERT_RUN_ID: "889900",
          GHCR_ADMISSION_POLL_ATTEMPTS: "1",
          GHCR_ADMISSION_POLL_INTERVAL_SEC: "0",
          GH_TOKEN: "dummy-only",
          GITHUB_OUTPUT: output,
          MOCK_MODE: mode,
          MOCK_SHA: sha,
          MOCK_DIGEST: digest,
          MOCK_COUNTER: counter,
          ...override
        }
      });
      return { ...r, output: fs.readFileSync(output, "utf8") };
    }
  };
}

test("E3B4B admission syntax and run-id proof never touches production resources", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
  const source = fs.readFileSync(script, "utf8");
  assert.match(source, /ghcr-production-certificate\.yml\/runs/);
  assert.match(source, /ismd5-ghcr-preactivation-\$sha/);
  assert.match(source, /production_activated == false/);
  assert.match(source, /activation_authorized=false/);
  assert.doesNotMatch(
    source,
    /SERVER_SSH_KEY|ssh-action|docker (?:pull|build|compose)|deploy\.sh|capacity-reserve|--release begin/
  );
});

test("exact SHA/digest/build/consumer/preflight run admission is read-only", t => {
  const r = fixture(t).run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /admitted=true/);
  assert.match(r.output, /activation_authorized=false/);
  assert.match(r.output, /preflight_run_id=889900/);
  assert.match(r.output, /consumer_run_id=99221/);
});

test("invalid, stale or untrusted proofs and activations fail closed", t => {
  const f = fixture(t);
  for (const mode of [
    "stale",
    "wrongsha",
    "wrongbranch",
    "actor",
    "failed",
    "missing",
    "missingstep",
    "missingartifact",
    "badsha",
    "baddigest",
    "badbuilder",
    "badconsumer",
    "badpreflight",
    "activated",
    "pendingalways"
  ]) {
    const r = f.run(mode);
    assert.notEqual(r.status, 0, mode);
    assert.doesNotMatch(r.output, /admitted=true/, mode);
  }
});

test("certificate dispatcher completion race polls boundedly, never accepts pending", t => {
  const f = fixture(t);
  const r = f.run("pendingonce", { GHCR_ADMISSION_POLL_ATTEMPTS: "3" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /admitted=true/);
  assert.notEqual(f.run("pendingalways").status, 0);
});

test("bad input, wrong cert ID and exceeded polling limits reject", t => {
  const f = fixture(t);
  for (const env of [
    { GITHUB_REPOSITORY: "someone" },
    { TARGET_SHA: "1".repeat(40) },
    { GHCR_VERIFIED_DIGEST: "sha256:bad" },
    { GHCR_VERIFIED_BUILD_RUN_ID: "0" },
    { GHCR_VERIFIED_CONSUMER_RUN_ID: "wrong" },
    { GHCR_ADMISSION_EXPECTED_CERT_RUN_ID: "889901" },
    { GHCR_ADMISSION_EXPECTED_CERT_RUN_ID: "-5" },
    { GHCR_ADMISSION_EXPECTED_CERT_RUN_ID: "" },
    { GHCR_ADMISSION_POLL_ATTEMPTS: "0" },
    { GHCR_ADMISSION_POLL_ATTEMPTS: "31" },
    { GHCR_ADMISSION_POLL_INTERVAL_SEC: "6" },
    { GH_TOKEN: "" }
  ]) {
    const r = f.run("pass", env);
    assert.notEqual(r.status, 0, JSON.stringify(env));
    assert.doesNotMatch(r.output, /admitted=true/);
  }
});

test("hosted workflow cannot deploy and certificate write permission stays isolated", () => {
  const admission = fs.readFileSync(path.join(root, ".github/workflows/ghcr-production-admission.yml"), "utf8");
  const cert = fs.readFileSync(path.join(root, ".github/workflows/ghcr-production-certificate.yml"), "utf8");
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  assert.match(admission, /inputs\.sha == github\.sha/);
  assert.match(admission, /GHCR_ADMISSION_EXPECTED_CERT_RUN_ID:/);
  assert.match(admission, /production_activated:false/);
  assert.match(admission, /activation_authorized:false/);
  assert.match(admission, /bash scripts\/ci\/ghcr-production-admission-gate\.sh/);
  assert.doesNotMatch(
    admission,
    /actions: write|packages: write|SERVER_SSH_KEY|appleboy\/ssh-action|docker (?:pull|build|compose)|deploy\.sh/
  );
  const verify = cert.split("\n  verify-independent-production-certificate:")[1]?.split("\n  retain-evidence:")[0];
  assert.ok(verify);
  assert.doesNotMatch(verify, /actions: write|packages: write|contents: write/);
  const dispatch = cert.split("\n  dispatch-read-only-admission:")[1];
  assert.ok(dispatch);
  assert.match(dispatch, /needs: \[verify-independent-production-certificate, retain-evidence\]/);
  assert.match(dispatch, /actions: write/);
  assert.match(dispatch, /gh workflow run ghcr-production-admission\.yml/);
  assert.match(dispatch, /certificate_run_id="\$CERTIFICATE_RUN_ID"/);
  assert.doesNotMatch(dispatch, /SERVER_SSH_KEY|appleboy\/ssh-action|docker (?:pull|build|compose)/);
  assert.doesNotMatch(
    deploy,
    /bash scripts\/ci\/ghcr-production-admission-gate\.sh|gh workflow run ghcr-production-admission\.yml/
  );
});
