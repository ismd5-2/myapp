"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");

const root=path.resolve(__dirname,"../..");
const script=path.join(root,"scripts/ci/production-immutable-compose-plan.py");
const example=path.join(root,"docs/examples/quangit-production-portable.review.json");
const candidate=path.join(root,"docs/examples/quangit-production-ghcr-immutable.review.json");

function execute(args){
  return spawnSync("python3",[script,...args],{encoding:"utf8",timeout:7000});
}
function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"qit356e2-immutable-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const inFile=path.join(dir,"blueprint.json");
  const outFile=path.join(dir,"review.json");
  fs.copyFileSync(example,inFile);
  return {dir,inFile,outFile};
}
test("OCI candidate is deterministic, pinned and has no production credentials",()=>{
  const base=JSON.parse(fs.readFileSync(example,"utf8"));
  const fixed=JSON.parse(fs.readFileSync(candidate,"utf8"));
  assert.deepEqual(Object.keys(fixed.services).sort(),["app","mongodb","redis","vps-manager"]);
  assert.deepEqual(fixed.volumes,base.volumes);
  for (const service of Object.keys(fixed.services)){
    assert.deepEqual(Object.keys(fixed.services[service]),Object.keys(base.services[service]));
    assert.deepEqual(fixed.services[service].profiles,base.services[service].profiles);
    assert.deepEqual(fixed.services[service].ports,base.services[service].ports);
    assert.deepEqual(fixed.services[service].environment,base.services[service].environment);
    assert.match(fixed.services[service].image,/^[a-z0-9][a-z0-9._:/-]+@sha256:[a-f0-9]{64}$/);
  }
  assert.equal(fixed.services.app.image,fixed.services["vps-manager"].image);
  assert.deepEqual(fixed.services.mongodb.ulimits.nofile,{soft:65536,hard:65536});
  assert.equal(fixed.services.mongodb.volumes[0],"mongodb_data:/data/db");
  assert.equal(fixed.services.mongodb.volumes[1],"mongo_config_data:/data/configdb");
  assert.ok(fixed.services.mongodb.volumes.some(x=>x.includes("${QUANGIT_APP_ROOT:?required}/deploy/mongo-init.js:/opt/app/mongo-init.js:ro")));
  const text=fs.readFileSync(candidate,"utf8");
  for (const bad of ["-----BEGIN","Bearer ","/root/quangit-migration-","103.173.226.136","54.251.95.15","mongodb://root:"]) {
    assert.ok(!text.includes(bad),bad);
  }
});
test("offline regeneration byte-identical and never overwrites a reviewed candidate",t=>{
  const a=temp(t);
  const first=execute(["--blueprint",a.inFile,"--create-review",a.outFile]);
  assert.equal(first.status,0,first.stderr);
  assert.deepEqual(fs.readFileSync(a.outFile),fs.readFileSync(candidate));
  const second=execute(["--blueprint",a.inFile,"--create-review",a.outFile]);
  assert.equal(second.status,2);
  assert.match(second.stderr,/refuse overwrite/);
  assert.deepEqual(fs.readFileSync(a.outFile),fs.readFileSync(candidate));
  const verified=execute(["--blueprint",a.inFile,"--verify-review",a.outFile]);
  assert.equal(verified.status,0,verified.stderr);
  assert.match(verified.stdout,/REVIEW ONLY/);
});
test("mutating any pinned image, profile, persistent mount or Mongo file fails closed",t=>{
  const a=temp(t);
  const source=JSON.parse(fs.readFileSync(example,"utf8"));
  const reviewed=JSON.parse(fs.readFileSync(candidate,"utf8"));
  const tests=[
    ["mutable image tag",s=>s.services.app.image="ghcr.io/ismd5/myapp:latest",true],
    ["Mongo data volume renamed",s=>s.services.mongodb.volumes[0]="unused:/data/db",true],
    ["Mongo nofile weakened",s=>s.services.mongodb.ulimits.nofile.hard=1024,true],
    ["public app port",s=>s.services.app.ports=["0.0.0.0:3000:3000"],true],
    ["missing worker",s=>delete s.services["vps-manager"],true],
    ["real secret inserted",s=>s.services.app.environment.JWT_SECRET="testing-not-allowed",true],
    ["extra database service",s=>s.services.postgres={image:"postgres"},true],
    ["staging Mongo init retained",s=>s.services.mongodb.volumes[2]="${QUANGIT_MONGO_INIT_FILE:?required}:/opt/app/mongo-init.js:ro",false],
    ["app image mismatch",s=>s.services.app.image="ghcr.io/other@sha256:"+"a".repeat(64),false],
    ["extra named volume",s=>s.volumes.orphaned={},false],
  ];
  for(const [label,change,changeBlueprint] of tests){
    if(changeBlueprint) {
      const bad=structuredClone(source);change(bad);
      fs.writeFileSync(a.inFile,JSON.stringify(bad));
      const result=execute(["--blueprint",a.inFile,"--create-review",a.outFile]);
      assert.equal(result.status,2,label);
      assert.match(result.stderr,/^BLOCKED:/);
      assert.equal(fs.existsSync(a.outFile),false,label);
      fs.writeFileSync(a.inFile,JSON.stringify(source));
    } else {
      const bad=structuredClone(reviewed);change(bad);
      fs.writeFileSync(a.outFile,JSON.stringify(bad));
      const result=execute(["--blueprint",a.inFile,"--verify-review",a.outFile]);
      assert.equal(result.status,2,label);
      assert.match(result.stderr,/^BLOCKED:/);
      fs.rmSync(a.outFile);
    }
  }
});
test("immutable plan helper and review file have no production write/deploy control",()=>{
  const src=fs.readFileSync(script,"utf8");
  for(const forbidden of [
    "docker compose up","docker compose down","docker restart","systemctl restart",
    "docker volume rm","git reset","docker push","Cloudflare","Server SSH Secret"
  ]) assert.equal(src.includes(forbidden),false,forbidden);
  assert.match(src,/data-plane migration\/change not certified/);
  assert.match(src,/MongoDB\/Redis/);
  assert.match(src,/MONGO_INIT_SHA256/);
});
