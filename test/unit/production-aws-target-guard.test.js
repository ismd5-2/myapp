"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const root = path.resolve(__dirname,"../..");
const guard = path.join(root,"scripts/ci/production-aws-target-guard.py");
const production = fs.readFileSync(path.join(root,".github/workflows/deploy.yml"),"utf8");
const preflight = fs.readFileSync(path.join(root,".github/workflows/production-aws-readonly-attestation.yml"),"utf8");

const valid = {
  SERVER_HOST: "54.251.95.15",
  SERVER_PORT: "22",
  SERVER_USER: "root",
  QUANGIT_EXPECTED_DEPLOY_HOSTNAME: "ip-172-31-31-107",
  QUANGIT_PRODUCTION_APP_DIR: "/www/wwwroot/quangit.pro",
  QUANGIT_AWS_SSH_FINGERPRINT: "SHA256:jl5QElCaBfumLRgMnVauzSCGnFaLsQfJQ66YyRLGFNI",
};

function runFixture(t, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"qit356e-target-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,"config.json");
  fs.writeFileSync(file,JSON.stringify(config));
  return spawnSync("python3",[guard,"--fixture",file],{encoding:"utf8",timeout:5000});
}
function runEnv(env) {
  return spawnSync("python3",[guard,"--from-env"],{
    env:{PATH:process.env.PATH,...env},encoding:"utf8",timeout:5000
  });
}
test("explicit approved AWS target and pinned host fingerprint pass without connecting", t=>{
  const r = runFixture(t,valid);
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/TARGET_GATE_ONLY/);
  assert.equal(runEnv(valid).status,0);
});
test("VPS1 fallback, bad ports, host keys, checkout, user and missing settings all fail-closed",t=>{
  const modifications=[
    ["old VPS1",x=>x.SERVER_HOST="103.173.226.136"],
    ["hostname fallback",x=>x.QUANGIT_EXPECTED_DEPLOY_HOSTNAME="interdata.1701093923"],
    ["wrong VPS",x=>x.SERVER_HOST="1.2.3.4"],
    ["unverified SSH key",x=>x.QUANGIT_AWS_SSH_FINGERPRINT="SHA256:"+"A".repeat(43)],
    ["port replaced",x=>x.SERVER_PORT="2222"],
    ["username replaced",x=>x.SERVER_USER="ubuntu"],
    ["checkout path changed",x=>x.QUANGIT_PRODUCTION_APP_DIR="/srv/other"],
    ["missing secret",x=>delete x.SERVER_HOST],
    ["missing variable",x=>delete x.QUANGIT_PRODUCTION_APP_DIR],
    ["unknown setting",x=>x.UNVERIFIED="foo"],
  ];
  for(const [label,change] of modifications){
    const c={...valid};change(c);
    const r=runFixture(t,c);
    assert.equal(r.status,2,label);
    assert.match(r.stderr,/^BLOCKED:/);
    // Never echo GitHub-secret values to workflow logs.
    assert.doesNotMatch(r.stderr+r.stdout,/103\.173\.226\.136|1\.2\.3\.4|interdata\.1701093923/);
  }
  assert.equal(runEnv({SERVER_HOST:"103.173.226.136"}).status,2);
});
test("production workflow validates explicit AWS identity BEFORE the SSH deploy step",()=>{
  const pre=production.indexOf("python3 scripts/ci/production-aws-target-guard.py --from-env");
  const remote=production.indexOf("name: Deploy verified commit");
  assert.ok(pre>0 && remote>pre);
  assert.match(production,/ref: \$\{\{ needs\.release-gate\.outputs\.sha \}\}/);
  assert.match(production,/fingerprint: SHA256:jl5QElCaBfumLRgMnVauzSCGnFaLsQfJQ66YyRLGFNI/);
  assert.doesNotMatch(production,/interdata\.1701093923|expected_hostname="\$\{QUANGIT_EXPECTED_DEPLOY_HOSTNAME:-/);
  assert.match(production,/QUANGIT_EXPECTED_DEPLOY_HOSTNAME:\?/);
  assert.match(production,/QUANGIT_PRODUCTION_APP_DIR:\?/);
  assert.match(production,/git show.*production-target-compose-guard\.py/);
});
test("manual SSH attestation never runs on PR, never updates Docker or checkout",()=>{
  assert.match(preflight,/github\.event_name == 'workflow_dispatch'/);
  assert.match(preflight,/github\.ref == 'refs\/heads\/main'/);
  assert.match(preflight,/fingerprint: SHA256:jl5QElCaBfumLRgMnVauzSCGnFaLsQfJQ66YyRLGFNI/);
  assert.match(preflight,/READONLY_AWS_IDENTITY_VERIFIED/);
  for(const forbidden of ["docker compose up","docker push","git fetch","git reset","git checkout","systemctl restart","apt install","cloudflare_dns_token","docker volume rm"]) {
    assert.equal(preflight.includes(forbidden),false,forbidden);
  }
});
