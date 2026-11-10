"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const root=path.resolve(__dirname,"../..");
const script=path.join(root,"scripts/ci/production-app-only-oci-scope.py");
const sourcePath=path.join(root,"docs/examples/quangit-production-portable.review.json");
const reviewPath=path.join(root,"docs/examples/quangit-production-app-only-oci.review.json");
const source=JSON.parse(fs.readFileSync(sourcePath,"utf8"));
const review=JSON.parse(fs.readFileSync(reviewPath,"utf8"));
const referenceImage="ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9";
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"qit356e3-app-scope-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir,base:path.join(dir,"source.json"),candidate:path.join(dir,"candidate.json")};
}
function run(args) {
  return spawnSync("python3",[script,...args],{encoding:"utf8",timeout:6500});
}
test("review changes ONLY App/Worker image, never MongoDB, Redis, volume declarations or mount layout",()=>{
  assert.deepEqual(Object.keys(review.services).sort(),["app","mongodb","redis","vps-manager"]);
  assert.deepEqual(review.volumes,source.volumes);
  for(const service of ["mongodb","redis"]) {
    assert.deepEqual(review.services[service],source.services[service],service);
  }
  for(const service of ["app","vps-manager"]) {
    assert.equal(review.services[service].image,referenceImage);
    assert.deepEqual(Object.keys(review.services[service]),Object.keys(source.services[service]));
    for(const [key,value] of Object.entries(source.services[service])) {
      if(key!=="image")assert.deepEqual(review.services[service][key],value,service+"."+key);
    }
  }
  assert.equal((fs.readFileSync(reviewPath,"utf8").match(/:\?required\}/g)||[]).length>0,true);
  assert.ok(!fs.readFileSync(reviewPath,"utf8").includes("-----BEGIN"));
});
test("app-only plan is generated deterministically and refuses overwrite",t=>{
  const f=fixture(t);
  fs.writeFileSync(f.base,JSON.stringify(source));
  const result=run(["--blueprint",f.base,"--create-review",f.candidate]);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(fs.readFileSync(f.candidate),fs.readFileSync(reviewPath));
  assert.equal(run(["--blueprint",f.base,"--verify-review",f.candidate]).status,0);
  assert.equal(run(["--blueprint",f.base,"--create-review",f.candidate]).status,2);
  assert.deepEqual(fs.readFileSync(f.candidate),fs.readFileSync(reviewPath));
});
test("reject database image, persistent volume, init mount, MongoDB nofile and DB command drift",t=>{
  const f=fixture(t);
  fs.writeFileSync(f.base,JSON.stringify(source));
  const mutations=[
    ["mongo image",x=>x.services.mongodb.image="mongo:8"],
    ["mongo data volume",x=>x.services.mongodb.volumes[0]="other:/data/db"],
    ["mongo init file",x=>x.services.mongodb.volumes[2]="/tmp/init.js:/opt/app/mongo-init.js:ro"],
    ["mongo nofile",x=>x.services.mongodb.ulimits.nofile.soft=1024],
    ["redis image",x=>x.services.redis.image="redis:latest"],
    ["redis command",x=>x.services.redis.command=["redis-server"]],
    ["redis persistence",x=>x.services.redis.volumes=["test:/data"]],
    ["project volumes",x=>x.volumes.mongodb_data={external:true}],
    ["new DB service",x=>x.services.postgresql={image:"postgres"}],
    ["missing worker",x=>delete x.services["vps-manager"]],
    ["worker secret change",x=>x.services["vps-manager"].environment.JWT_SECRET="secret"],
    ["app publicly open",x=>x.services.app.ports=["0.0.0.0:3000:3000"]],
    ["wrong worker digest",x=>x.services["vps-manager"].image="ghcr.io/other@sha256:"+"a".repeat(64)]
  ];
  for(const [label,change] of mutations) {
    const bad=structuredClone(review);
    change(bad);
    fs.writeFileSync(f.candidate,JSON.stringify(bad));
    const result=run(["--blueprint",f.base,"--verify-review",f.candidate]);
    assert.equal(result.status,2,label);
    assert.match(result.stderr,/^BLOCKED:/);
  }
});
test("requires exact audited source fingerprint, not arbitrary structurally plausible Compose",t=>{
  const f=fixture(t);
  const mutated=structuredClone(source);
  mutated.services.redis.command=["redis-server","--appendonly","no"];
  fs.writeFileSync(f.base,JSON.stringify(mutated));
  const result=run(["--blueprint",f.base,"--create-review",f.candidate]);
  assert.equal(result.status,2);
  assert.match(result.stderr,/fingerprint mismatch/);
  assert.equal(fs.existsSync(f.candidate),false);
});
test("production mode is always blocked until a separate signed, SSH-attested release gate",()=>{
  const sourceCode=fs.readFileSync(script,"utf8");
  assert.match(sourceCode,/production App-only activation not certified/);
  assert.match(sourceCode,/REVIEW_ONLY/);
  for(const bad of ["docker compose up","docker compose down","docker restart","docker volume rm",
    "systemctl restart","git fetch","ssh -i","docker push"])assert.equal(sourceCode.includes(bad),false,bad);
  assert.doesNotMatch(sourceCode,/GITHUB_TOKEN|SERVER_SSH_KEY|CLOUDFLARE_TOKEN/);
});
