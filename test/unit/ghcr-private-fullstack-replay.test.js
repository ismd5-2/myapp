"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const root = path.resolve(__dirname,"../..");
const wrapper=fs.readFileSync(path.join(root,"scripts/ci/ghcr-private-fullstack-replay.sh"),"utf8");
const workflow=fs.readFileSync(path.join(root,".github/workflows/ghcr-private-fullstack-replay.yml"),"utf8");
const isolated=fs.readFileSync(path.join(root,"scripts/ci/isolated-fullstack-rollout-lab.sh"),"utf8");

test("rehearsal scripts pass Bash syntax and never require production credentials", () => {
 for (const file of ["scripts/ci/ghcr-private-fullstack-replay.sh","scripts/ci/isolated-fullstack-rollout-lab.sh"]) {
  const result=spawnSync("bash",["-n",path.join(root,file)],{encoding:"utf8",timeout:6000});
  assert.equal(result.status,0,result.stderr);
 }
 for(const forbidden of [
  "SERVER_SSH_KEY","ssh -i","CLOUDFLARE_TOKEN","/www/wwwroot/quangit.pro",
  "docker system prune","docker compose down -v","curl https://quangit.pro",
  "packages: write","docker buildx build","docker build -t","docker push"
 ]) assert.equal((wrapper+"\n"+workflow).includes(forbidden),false,forbidden);
});

test("direct execution outside a GitHub-hosted PR fails closed before any Docker command",()=>{
 const r=spawnSync("bash",[path.join(root,"scripts/ci/ghcr-private-fullstack-replay.sh")],{
  env:{PATH:process.env.PATH,HOME:process.env.HOME||"/tmp"},encoding:"utf8",timeout:5000
 });
 assert.equal(r.status,2,r.stdout);
 assert.match(r.stderr,/only authorized same-repo GitHub-hosted pull request/);
 assert.doesNotMatch(r.stdout+r.stderr,/docker pull|DockerRootDir/);
});

test("candidate and baseline GHCR refs are distinct immutable digests and tied to releases",()=>{
 assert.match(wrapper,/base_sha=b851379fa3f09b6f9eca0d05b477e61dd34b7aea/);
 assert.match(wrapper,/candidate_sha=6a204aa0a300935c694afb286788cbf0982087e5/);
 assert.match(wrapper,/sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660/);
 assert.match(wrapper,/sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9/);
 assert.match(wrapper,/docker\.io\/library\/mongo@sha256:8bb4442761a6/);
 assert.match(wrapper,/docker\.io\/library\/redis@sha256:21090af93f83/);
 assert.match(wrapper,/org\.opencontainers\.image\.revision/);
 assert.match(wrapper,/REGISTRY_RAW_MANIFEST_SHA256_PASS/);
 assert.match(wrapper,/PINNED_PRIVATE_GHCR_PULL_AND_PROVENANCE_PASS/);
 assert.match(wrapper,/GHCR_PRIVATE_FULLSTACK_ROLLOUT_ROLLBACK_PASS/);
});

test("dedicated runner and Compose use isolated ephemeral namespace and no public ports",()=>{
 assert.match(wrapper,/RUNNER_ENVIRONMENT:-\}" == github-hosted/);
 assert.match(wrapper,/GITHUB_EVENT_NAME:-\}" == pull_request/);
 assert.match(wrapper,/QIT_LAB_OUTPUT_DIR="\/tmp\/qit356c-lab-\$project"/);
 assert.match(wrapper,/QIT_LAB_EXPECT_HOST="\$\(hostname\)"/);
 assert.match(isolated,/\( "\$dir" == \/srv\/qit356c-lab-\* \|\| "\$dir" == \/tmp\/qit356c-lab-\* \)/);
 assert.match(isolated,/"internal":True/);
 assert.match(isolated,/INTERNAL_NETWORK_NO_PUBLISHED_PORTS_PASS/);
 assert.match(isolated,/SYNTHETIC_DB_REDIS_PERSISTENCE_PASS/);
 assert.match(isolated,/SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS/);
 assert.match(isolated,/ISOLATED_STACK_CLEANUP_PASS/);
});

test("GitHub runner job has only read permissions; no hosted artifact upload or deployment",()=>{
 assert.match(workflow,/runs-on: ubuntu-latest/g);
 assert.doesNotMatch(workflow,/self-hosted|actions\/upload-artifact|actions\/checkout@v3|workflow_dispatch|production_ssh|aws-actions/);
 assert.match(workflow,/packages: read/);
 assert.doesNotMatch(workflow,/packages: write/);
 assert.match(workflow,/persist-credentials: false/g);
 assert.match(wrapper,/GITHUB_STEP_SUMMARY/); // proof retained in job summary, not uploaded
});
