"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const ldr = require("../../services/labDisasterRecovery");
const pair = generateKeyPairSync("ed25519");
const key = pair.publicKey.export({format:"der", type:"spki"}).toString("base64");
const now = Date.parse("2026-11-27T12:00:00.000Z");
const at = new Date(now - 1000).toISOString();
function envelope(value, privateKey = pair.privateKey) {
  const payload = Buffer.from(JSON.stringify(value));
  return Buffer.from(JSON.stringify({schema:1,payload:payload.toString("base64"),signature:sign(null,payload,privateKey).toString("base64")}));
}
function report(changes = {}) {
  return {schema:1, repositoryId:1414460988, generatedAt:at, labStatus:"offline", points:[], tasks:[], ...changes};
}
function task(changes = {}) {
  return {id:"drill-1",operation:"drill",attempt:1,status:"running",stage:"verify",updatedAt:at,progress:50,code:"none",result:"unverified",...changes};
}
const read = value => ldr.verifyReport(envelope(value),key,now);
test("signed offline observation remains visible without lab availability", () => {
  const result = ldr.healthFrom(read(report()));
  assert.equal(result.status,"warning"); assert.equal(result.labStatus,"offline"); assert.equal(result.readinessAuthorized,false);
});
test("wrong signature, stale report, wrong repository are blocked", () => {
  const other = generateKeyPairSync("ed25519");
  assert.throws(()=>ldr.verifyReport(envelope(report(),other.privateKey),key,now),/signature/);
  assert.throws(()=>read(report({generatedAt:new Date(now-3600000).toISOString()})),/stale/);
  assert.throws(()=>read(report({repositoryId:1})),/invalid/);
});
test("unknown fields and duplicate tasks rejected rather than exposing raw metadata", () => {
  assert.throws(()=>read(report({tasks:[task({rawLog:"sensitive"})]})),/records/);
  assert.throws(()=>read(report({tasks:[task(),task()]})),/records/);
});
test("success requires operation-specific evidence result; no fake 100 percent", () => {
  assert.throws(()=>read(report({tasks:[task({status:"success",stage:"complete",progress:100})]})),/records/);
  assert.throws(()=>read(report({tasks:[task({progress:100})]})),/records/);
  const success=task({status:"success",stage:"complete",progress:100,result:"independent-drill-verified"});
  const result=ldr.map(read(report({tasks:[success]})).tasks[0]);
  assert.equal(result.status,"success"); assert.equal(result.metadata.readinessAuthorized,false);
  assert.equal(result.capabilities.retry,false);
});
test("task idempotency and progress projection are stable and bounded", () => {
  const item=read(report({tasks:[task()]})).tasks[0];
  const a=ldr.map(item), b=ldr.map(item);
  assert.deepEqual(a,b); assert.equal(a.sourceId,"1414460988:drill-1:1");
  assert.deepEqual(a.progress,{mode:"determinate",completed:50,total:100});
});
test("observer disabled or inaccessible is not an optimistic health result", async () => {
  assert.equal((await ldr.health({})).status,"unchecked");
  assert.equal((await ldr.health({LDR_OBSERVER_ENABLED:"true"},now)).status,"unknown");
});
