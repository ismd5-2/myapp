"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const script = path.resolve(__dirname, "../../scripts/ci/ghcr-readonly-oci-proof.py");
const expectedSha = "6a204aa0a300935c694afb286788cbf0982087e5";
const buildId = 42385565642;
const digest = "sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9";
const steps = [
  "Verify immutable release source and required gates",
  "Build and push immutable release image and portable cache",
  "Confirm digest is published and accessible",
  "Verify private digest pull and clean-builder remote cache reuse",
  "Certify isolated GHCR application and build-free rollback",
  "Certify migration-safe cross-digest GHCR rollback",
  "Certify App and VPS Manager cross-digest rollback",
  "Export verified GHCR release manifest",
  "Upload verified GHCR release manifest"
];

function source() {
  return {
    artifact: {sha:expectedSha,digest,run_id:buildId},
    workflow: {
      id:buildId,name:"Build image for "+expectedSha,
      head_branch:"main",head_sha:expectedSha,
      event:"workflow_dispatch",status:"completed",conclusion:"success",
      repository:{full_name:"ismd5/myapp"},actor:{login:"github-actions[bot]"}
    },
    jobs: {jobs: [
      {
        name:"Verify exact main commit and VPS3 system tests",
        status:"completed",conclusion:"success",
        steps:[{name:steps[0],conclusion:"success"}]
      },
      {
        name:"Build signed-source image and portable registry cache",
        status:"completed",conclusion:"success",
        steps:steps.slice(1).map(name=>({name,conclusion:"success"}))
      }
    ]}
  };
}
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"qit356d-proof-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function run(value=source(),extra=[]) {
    const art=path.join(dir,"artifact.json");
    const run=path.join(dir,"run.json");
    const jobs=path.join(dir,"jobs.json");
    fs.writeFileSync(art,JSON.stringify(value.artifact));
    fs.writeFileSync(run,JSON.stringify(value.workflow));
    fs.writeFileSync(jobs,JSON.stringify(value.jobs));
    return spawnSync("python3",[
      script,"--sha",expectedSha,"--run-id",String(buildId),"--expected-digest",digest,
      "--artifact",art,"--run-json",run,"--jobs-json",jobs,...extra
    ],{encoding:"utf8",timeout:5000});
  }
  return {run};
}
test("trusted exact release artifact and successful CI steps pass offline checks only", t=>{
  const result=fixture(t).run();
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/REGISTRY NOT VERIFIED/);
});
test("tampered artifacts, unexpected SHA or untrusted workflow actor are rejected",t=>{
  const changes=[
    x=>x.artifact.digest="sha256:"+"0".repeat(64),
    x=>x.artifact.sha="a".repeat(40),
    x=>x.artifact.run_id+=1,
    x=>x.workflow.head_sha="b".repeat(40),
    x=>x.workflow.conclusion="skipped",
    x=>x.workflow.head_branch="branch",
    x=>x.workflow.event="pull_request",
    x=>x.workflow.actor.login="attacker",
    x=>x.workflow.repository.full_name="other/myapp",
    x=>x.workflow.name="Unrelated build",
    x=>x.workflow.run_attempt=2
  ];
  const f=fixture(t);
  for(const change of changes) {
    const data=source();change(data);
    // Run attempt is extra metadata and permitted; other changes must block.
    const result=f.run(data);
    if(data.workflow.run_attempt===2) {
      assert.equal(result.status,0);
    } else {
      assert.equal(result.status,2,result.stdout);
      assert.match(result.stderr,/^BLOCKED:/);
    }
  }
});
test("all required jobs and publishing/rollback verification steps must pass",t=>{
  const f=fixture(t);
  const changes=[
    x=>x.jobs.jobs.pop(),
    x=>x.jobs.jobs[0].conclusion="skipped",
    x=>x.jobs.jobs[1].steps.pop(),
    x=>x.jobs.jobs[1].steps[0].conclusion="failure",
    x=>x.jobs.jobs[1].status="in_progress"
  ];
  for(const change of changes) {
    const data=source();change(data);
    const result=f.run(data);
    assert.equal(result.status,2,result.stdout);
    assert.match(result.stderr,/^BLOCKED:/);
  }
});
test("cannot generate a false registry certificate from only offline evidence",t=>{
  const f=fixture(t);
  const result=f.run(source(),["--output","/tmp/dont-write-oci-provenance.json"]);
  assert.equal(result.status,2);
  assert.match(result.stderr,/cannot export a certificate without registry verification/);
});
test("GHCR proof source cannot deploy, push, open ports or read production SSH credentials",()=>{
  const sourceText=fs.readFileSync(script,"utf8");
  const forbidden=[
    "docker push","docker compose up","docker login","docker pull",
    "systemctl","cloudflare_dns_token","SERVER_SSH_KEY","id_ed25519"
  ];
  for(const value of forbidden)assert.equal(sourceText.includes(value),false);
  assert.match(sourceText,/docker", "buildx", "imagetools"/);
});

test("GHCR read-only CI records proof without consuming Actions artifact storage quota", () => {
  const workflow=fs.readFileSync(path.resolve(__dirname,"../../.github/workflows/ghcr-readonly-oci-attestation.yml"),"utf8");
  assert.match(workflow,/GITHUB_STEP_SUMMARY/);
  assert.match(workflow,/GHCR_READONLY_PROOF_RECORDED_IN_JOB_SUMMARY/);
  assert.doesNotMatch(workflow,/actions\/upload-artifact@/);
  assert.doesNotMatch(workflow,/docker\/build-push-action|secrets\.SERVER_SSH_KEY|docker compose up|docker push/);
  assert.match(workflow,/packages: read/);
  assert.doesNotMatch(workflow,/packages: write/);
});
