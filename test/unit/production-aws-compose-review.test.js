"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/production-aws-compose-review.py");
const oldGuard = fs.readFileSync(path.join(root,"scripts/ci/production-target-compose-guard.py"),"utf8");
const blueprint = JSON.parse(fs.readFileSync(path.join(root,"docs/examples/quangit-production-portable.review.json"),"utf8"));

function placeholder(name) { return "$" + "{" + name + ":?required}"; }
function syntheticRuntime() {
  const s=structuredClone(blueprint);
  for (const [name,service] of Object.entries(s.services)) {
    service.image = (name==="app"||name==="vps-manager") ? "quangit-test-app:synthetic" : "quangit-test-"+name+":synthetic";
    for (const key of Object.keys(service.environment||{})) service.environment[key]="synthetic-never-a-production-secret";
    service.volumes = (service.volumes||[]).map(m=>m
      .replaceAll(placeholder("QUANGIT_APP_ROOT"),"/www/wwwroot/quangit.pro")
      .replaceAll(placeholder("QUANGIT_UPDATE_KEY_FILE"),"/www/server/app-update/id_ed25519")
      .replaceAll(placeholder("QUANGIT_MONGO_INIT_FILE"),"/tmp/qit356e-synthetic/deploy/mongo-init.js")
    );
  }
  return s;
}
function fixture(t, source) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"qit356e-dataplane-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"synthetic-compose.json");
  fs.writeFileSync(file,JSON.stringify(source),{mode:0o600});
  return spawnSync("python3",[script,"--blueprint",
    path.join(root,"docs/examples/quangit-production-portable.review.json"),
    "--fixture-runtime",file],{encoding:"utf8",timeout:6000});
}
test("isolated, secret-free synthetic Compose is consistent with review blueprint",t=>{
  const result=fixture(t,syntheticRuntime());
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/fixture only; NOT deployment-certified/);
});
test("fail-closed on changed names, database volumes, profiles, mounts, env keys and nofile",t=>{
  const scenarios=[
    ["incorrect project",s=>s.name="otherproject"],
    ["more services",s=>s.services.extra={image:"evil"}],
    ["missing worker",s=>delete s.services["vps-manager"]],
    ["weaken MongoDB ulimit",s=>s.services.mongodb.ulimits.nofile.soft=1024],
    ["changed MongoDB persistent volume",s=>s.services.mongodb.volumes[0]="other:/data/db"],
    ["extra named volume",s=>s.volumes.forgotten={}],
    ["missing named volume",s=>delete s.volumes.mongodb_data],
    ["unsafe update key source",s=>s.services.app.volumes[7]="/tmp/sshkey:/run/secrets/system_update_key:ro"],
    ["mismatched readonly mode",s=>s.services.app.volumes[7]="/www/server/app-update/id_ed25519:/run/secrets/system_update_key"],
    ["missing app env key",s=>delete s.services.app.environment.JWT_SECRET],
    ["worker image differs",s=>s.services["vps-manager"].image="quangit-test-worker:synthetic"],
    ["profile accidentally disabled",s=>s.services.app.profiles=[]],
    ["public port added",s=>s.services.app.ports=["0.0.0.0:3000:3000"]],
    ["mongod command changed",s=>s.services.mongodb.command=["echo","notmongod"]],
    ["change trusted Nginx error-page mount",s=>s.services.app.volumes[5]="/tmp/pages:/app/nginx-error-pages:ro"]
  ];
  for(const [label,change] of scenarios){
    const s=syntheticRuntime(); change(s);
    const r=fixture(t,s);
    assert.equal(r.status,2,label);
    assert.match(r.stderr,/^BLOCKED:/,label);
    assert.doesNotMatch(r.stdout+r.stderr,/synthetic-never-a-production-secret/);
  }
});
test("review inspector reads active cutover and worker profiles without touching services",()=>{
  assert.match(oldGuard,/compose", "--profile", "cutover", "--profile", "worker", "config"/);
  assert.match(oldGuard,/live_path, "--profile", "cutover", "--profile", "worker"/);
  const source = fs.readFileSync(script,"utf8");
  assert.match(source,/--profile","cutover","--profile","worker"/);
  assert.doesNotMatch(source,/docker.*up|docker.*down|docker.*restart|git reset|git checkout|docker volume rm/);
  assert.match(source,/NOT DEPLOYMENT-CERTIFIED/);
});
