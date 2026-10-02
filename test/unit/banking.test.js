const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const connector = require("../../examples/addons/banking/services/connector");
const v = require("../../examples/addons/banking/services/validation");

test("banking validates immutable VND transfer inputs and bounded history periods", () => {
  const input = {
    bankCode: "970422",
    accountNumber: "123456",
    accountName: "CI Recipient",
    amount: "1000",
    description: "CI transfer"
  };
  assert.equal(v.transfer(input).amount, "1000");
  for (const amount of ["0", "-1", "1.5", "1e3", "1000000000000000", NaN])
    assert.throws(() => v.transfer({ ...input, amount }), v.BankingError);
  for (const from of ["2026-02-30", "2026-99-99", "2025-01-01"])
    assert.throws(() => v.range({ from, to: "2026-10-02" }), v.BankingError);
  assert.throws(() => v.range({ from: "2026-10-03", to: "2026-10-02" }), v.BankingError);
  assert.throws(() => v.account({ name: "CI", interval: 1 }), v.BankingError);
  assert.equal(v.account({ name: "CI", password: "", interval: 60 }).password, "");
});

test("banking connector blocks private targets, unsafe URLs and unknown operations", async () => {
  for (const value of [
    "127.0.0.1",
    "10.1.2.3",
    "169.254.169.254",
    "172.16.1.1",
    "192.168.1.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1"
  ])
    assert.equal(connector.publicIp(value), false);
  assert.equal(connector.publicIp("8.8.8.8"), true);
  for (const value of [
    "http://example.invalid",
    "https://user:pass@example.invalid",
    "https://example.invalid?token=secret",
    "file:///tmp/bank"
  ])
    assert.throws(() => connector.url(value), v.BankingError);
  const client = connector();
  await assert.rejects(client.call({ enabled: true, url: "https://127.0.0.1", apiKey: "ci-key" }, "mb", "balance"), {
    code: "forbidden"
  });
  await assert.rejects(
    client.call({ enabled: true, url: "https://example.invalid", apiKey: "ci-key" }, "other", "balance"),
    { code: "invalid" }
  );
  client.stop();
});

test("banking connector sends fixed operations, never follows redirects and aborts on stop", async t => {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    calls.push({ path: req.url, key: req.headers["idempotency-key"], authorization: req.headers.authorization });
    if (req.url.endsWith("/balance")) {
      res.writeHead(302, { location: "/leak" });
      res.end(JSON.stringify({ ok: false }));
    } else if (req.url.endsWith("/transactions")) res.end("broken payload");
    else if (req.url.endsWith("/refresh")) {
      /* pending until client stops */
    } else res.end(JSON.stringify({ ok: true, data: { operations: ["login"] } }));
  });
  server.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const previous = process.env.BANKING_CONNECTOR_ORIGINS;
  process.env.BANKING_CONNECTOR_ORIGINS = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.BANKING_CONNECTOR_ORIGINS;
    else process.env.BANKING_CONNECTOR_ORIGINS = previous;
    server.closeAllConnections();
    server.close();
  });
  const settings = { enabled: true, url: origin + "/connector", apiKey: "ci-key" };
  const client = connector();
  for (const bank of ["tcb", "mb", "vcb"]) await client.call(settings, bank, "capabilities", {}, "ci-idempotency");
  assert.equal(calls[2].path, "/connector/v1/banking/vcb/capabilities");
  assert.equal(calls[0].key, "ci-idempotency");
  assert.equal(calls[0].authorization, "Bearer ci-key");
  await assert.rejects(client.call(settings, "mb", "balance"), { code: "connector_failed" });
  assert.ok(!calls.some(item => item.path === "/leak"));
  await assert.rejects(client.call(settings, "mb", "transactions"), { code: "connector_invalid" });
  const pending = client.call(settings, "mb", "refresh");
  await new Promise(resolve => setTimeout(resolve, 30));
  client.stop();
  await assert.rejects(pending, { code: "connector_failed" });
  await assert.rejects(client.call(settings, "mb", "capabilities"), { code: "disabled" });
});
