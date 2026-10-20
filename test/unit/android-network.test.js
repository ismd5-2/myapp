const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const protocol = require("../../services/androidProtocol");
function batch() {
  return {
    sessionId: crypto.randomUUID(),
    seq: 1,
    state: "running",
    packageName: "com.example.target",
    flows: [
      {
        flowId: crypto.randomUUID(),
        packageName: "com.example.target",
        ip: "2001:db8::1",
        port: 443,
        transport: "TCP",
        hostname: "api.example.com",
        hostnameSource: "sni",
        tlsOffered: "TLS1.3",
        tlsSelected: "TLS1.3",
        handshake: "server_hello",
        state: "open",
        sentBytes: 100,
        receivedBytes: 200,
        startedAt: Date.now(),
        updatedAt: Date.now(),
        requestId: "",
        body: "secret",
        authorization: "secret"
      }
    ]
  };
}
test("network metadata accepts IPv6/TLS observations and strips payload/credential fields", () => {
  const result = protocol.network(batch());
  assert.equal(result.flows[0].ip, "2001:db8::1");
  assert.equal(JSON.stringify(result).includes("secret"), false);
  assert.equal(
    protocol.command({ requestId: crypto.randomUUID(), name: "network_stop", args: { shell: "forbidden" } }).name,
    "network_stop"
  );
});
test("network metadata rejects malformed, oversized and mismatched observations", () => {
  for (const change of [
    b => (b.flows[0].ip = "hostname"),
    b => (b.flows[0].port = 0),
    b => (b.flows[0].sentBytes = -1),
    b => (b.flows[0].packageName = "com.other.app"),
    b => (b.flows[0].hostname = "<script>"),
    b => (b.seq = 0),
    b => (b.flows[0].requestId = "invalid"),
    b => (b.flows = Array(41).fill(b.flows[0])),
    b => (b.flows[0].tlsSelected = "decrypted"),
    b => (b.flows[0].handshake = "certificate_verified")
  ]) {
    const value = batch();
    change(value);
    assert.throws(() => protocol.network(value), /invalid/);
  }
});

test("multi-app flow metadata identifies a group, never attributes to the first app", () => {
  const b = batch();
  b.packageNames = ["com.one.app", "com.two.app"];
  b.packageName = "";
  b.flows[0].packageName = "";
  const result = protocol.network(b);
  assert.equal(result.flows[0].packageName, "");
  assert.deepEqual(result.flows[0].packageNames, b.packageNames);
  b.packageName = "com.one.app";
  assert.throws(() => protocol.network(b), /invalid/);
});
