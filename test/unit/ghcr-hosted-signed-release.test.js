"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,"../..");
const workflow=fs.readFileSync(path.join(root,".github/workflows/portable-build-ghcr.yml"),"utf8");
const signed=fs.readFileSync(path.join(root,"scripts/ci/ghcr-signed-provenance-gate.sh"),"utf8");
const signScript=path.join(root,"scripts/ci/ghcr-signed-provenance-gate.sh");
const run=extra=>spawnSync("bash",[signScript],{
  encoding:"utf8",timeout:6000,env:{PATH:process.env.PATH,HOME:process.env.HOME||"/tmp",...extra}
});

test("release remains manual main-only and old build quality gates remain prerequisite",()=>{
  assert.match(workflow,/workflow_dispatch:/);
  assert.doesNotMatch(workflow,/on:\s*\n\s*push:/);
  assert.match(workflow,/github.ref == 'refs\/heads\/main'/);
  assert.match(workflow,/needs.verify-release.outputs.verified == 'true'/);
  assert.match(workflow,/needs.build.result == 'success'/);
  assert.match(workflow,/Certify App and VPS Manager cross-digest rollback/);
  assert.match(workflow,/Export verified GHCR release manifest/);
});
test("self-hosted builder cannot sign or dispatch; exact OCI digest is passed to hosted signer",()=>{
  assert.match(workflow,/runs-on: \[self-hosted, Linux, X64, quangit-builder\]/);
  assert.match(workflow,/digest: \$\{\{ steps.publish.outputs.digest \}\}/);
  const build=workflow.slice(workflow.indexOf("  build:"),workflow.indexOf("  sign-release:"));
  const signer=workflow.slice(workflow.indexOf("  sign-release:"),workflow.indexOf("  dispatch-independent-evidence:"));
  assert.doesNotMatch(build,/attestations: write|id-token: write|actions\/attest@/);
  assert.match(signer,/runs-on: ubuntu-latest/);
  assert.match(signer,/attestations: write/);
  assert.match(signer,/id-token: write/);
  assert.match(signer,/packages: write/);
  assert.match(signer,/uses: actions\/attest@v4/);
  assert.match(signer,/subject-name: ghcr.io\/ismd5\/myapp/);
  assert.match(signer,/subject-digest: \$\{\{ needs.build.outputs.digest \}\}/);
  assert.match(signer,/push-to-registry: true/);
  assert.match(signer,/EXACT_GHCR_MANIFEST_VERIFIED_BEFORE_SIGNING/);
  assert.match(signer,/bash scripts\/ci\/ghcr-signed-provenance-gate.sh/);
});
test("independent release evidence dispatch is gated on VERIFIED attestation signature",()=>{
  const dispatch=workflow.slice(workflow.indexOf("  dispatch-independent-evidence:"));
  assert.match(dispatch,/needs: \[verify-release, build, sign-release\]/);
  assert.match(dispatch,/needs.sign-release.result == 'success'/);
  assert.match(dispatch,/runs-on: ubuntu-latest/);
  assert.match(dispatch,/gh workflow run ghcr-release-evidence.yml/);
  assert.doesNotMatch(dispatch,/id-token: write|packages: write|attestations: write/);
});
test("dynamic attestation digest and SHA must be supplied together and strict sha256",()=>{
  const missing=run({TARGET_SHA:"a".repeat(40)});
  assert.equal(missing.status,2);
  assert.match(missing.stderr,/both exact CI release SHA and OCI index digest/);
  const bad=run({TARGET_SHA:"short",IMAGE_DIGEST:"sha256:"+"a".repeat(64)});
  assert.equal(bad.status,2);
  assert.match(bad.stderr,/invalid exact SHA or OCI manifest digest/);
  const bad2=run({TARGET_SHA:"a".repeat(40),IMAGE_DIGEST:"ghcr.io/example:latest"});
  assert.equal(bad2.status,2);
  assert.match(bad2.stderr,/invalid exact SHA or OCI manifest digest/);
  assert.match(signed,/--source-digest "\$sha"/);
  assert.match(signed,/--source-ref refs\/heads\/main/);
  assert.match(signed,/--deny-self-hosted-runners/);
  assert.match(signed,/--signer-workflow "\$workflow"/);
  assert.match(signed,/GHCR_SIGNED_PROVENANCE_ATTESTATION_PASS/);
});
test("attestation verification never signs, redeploys, pulls layers or discloses secrets",()=>{
  assert.equal(spawnSync("bash",["-n",signScript]).status,0);
  for(const forbidden of ["docker pull","docker push","docker compose up","gh attestation attest",
    "actions/upload-artifact","SERVER_SSH_KEY","cloudflare_dns_token"])
    assert.ok(!signed.includes(forbidden),forbidden);
});
