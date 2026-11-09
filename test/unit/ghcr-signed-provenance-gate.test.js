"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,"../..");
const file=path.join(root,"scripts/ci/ghcr-signed-provenance-gate.sh");
const source=fs.readFileSync(file,"utf8");

test("signed provenance gate passes Bash syntax and refuses execution outside approved hosted runner",()=>{
  const lint=spawnSync("bash",["-n",file],{encoding:"utf8",timeout:5000});
  assert.equal(lint.status,0,lint.stderr);
  const result=spawnSync("bash",[file],{
    env:{PATH:process.env.PATH,HOME:process.env.HOME||"/tmp"},encoding:"utf8",timeout:5000
  });
  assert.equal(result.status,2);
  assert.match(result.stderr,/^BLOCKED: signed GHCR provenance not verified/);
  assert.doesNotMatch(result.stdout,/PROVENANCE_ATTESTATION_PASS/);
});
test("signature policy binds exact OCI subject, issuer, repository, signer workflow and main SHA",()=>{
  assert.match(source,/sha=6a204aa0a300935c694afb286788cbf0982087e5/);
  assert.match(source,/sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9/);
  assert.match(source,/--source-ref refs\/heads\/main/);
  assert.match(source,/--source-digest "\$sha"/);
  assert.match(source,/--signer-workflow "\$workflow"/);
  assert.match(source,/--cert-oidc-issuer https:\/\/token.actions.githubusercontent.com/);
  assert.match(source,/--deny-self-hosted-runners/);
  assert.match(source,/SLSA predicate mismatch/);
  assert.match(source,/GHCR_SIGNED_PROVENANCE_ATTESTATION_PASS/);
});
test("signature validation cannot deploy, pull, publish or overwrite existing proof",()=>{
  for(const bad of [
    "docker compose up","docker push","docker pull","systemctl restart",
    "gh workflow run","git reset","SERVER_SSH_KEY","cloudflare_dns_token",
    "actions/upload-artifact","docker volume rm"
  ]) assert.ok(!source.includes(bad),bad);
  assert.match(source,/test ! -e "\$proof"/);
  assert.match(source,/gh attestation verify/);
  assert.doesNotMatch(source,/\s--owner\s/);
});
