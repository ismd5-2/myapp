const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const https = require("node:https");
const { EventEmitter } = require("node:events");
const http = require("../../examples/addons/banking/services/http");
const wire = require("../../examples/addons/banking/services/banks/vcb-crypto");
const vcb = require("../../examples/addons/banking/services/banks/vcb");
const tcb = require("../../examples/addons/banking/services/banks/tcb");
const v = require("../../examples/addons/banking/services/validation");
const details = {
  bankCode: "970422",
  accountNumber: "987654",
  accountName: "CI Recipient",
  amount: "1000",
  description: "CI transfer"
};
test("banking validates immutable amounts and dates", () => {
  for (const amount of ["0", "-1", "1.5", "1e3", "1000000000000000", NaN])
    assert.throws(() => v.transfer({ ...details, amount }), v.BankingError);
  assert.throws(() => v.range({ from: "2026-02-30", to: "2026-10-02" }));
  assert.throws(() => v.account({ name: "CI", interval: 1 }));
});
test("bank transport rejects alternate origins and never follows redirects or retries", async t => {
  for (const url of [
    "http://onlinebanking.techcombank.com.vn",
    "https://connector.invalid",
    "https://digiapp.vietcombank.com.vn.evil.invalid",
    "https://user:pass@digiapp.vietcombank.com.vn"
  ])
    assert.throws(() => http.target(url), v.BankingError);
  const previous = https.request;
  let count = 0,
    hold = false;
  https.request = (url, options, callback) => {
    count++;
    const req = new EventEmitter();
    req.destroy = error => req.emit("error", error);
    options.signal.addEventListener("abort", () => req.destroy(new Error("aborted")));
    req.end = () =>
      process.nextTick(() => {
        if (hold) return;
        const res = new EventEmitter();
        res.statusCode = 302;
        res.headers = { location: "https://evil.invalid" };
        callback(res);
        res.emit("end");
      });
    return req;
  };
  t.after(() => {
    https.request = previous;
  });
  const client = http();
  await assert.rejects(client.request("https://digiapp.vietcombank.com.vn/test"), { code: "api_failed" });
  assert.equal(count, 1);
  hold = true;
  const pending = client.request("https://digiapp.vietcombank.com.vn/test");
  client.stop();
  await assert.rejects(pending, { code: "api_failed" });
  await assert.rejects(client.request("https://digiapp.vietcombank.com.vn/test"), { code: "disabled" });
});
function fixture() {
  const bank = wire.pair();
  const bankPem = crypto.createPublicKey(bank.privateKey).export({ type: "spki", format: "pem" });
  const calls = [];
  let mismatch = false,
    noReceipt = false;
  const driver = vcb(async (url, options) => {
    assert.equal(new URL(url).origin, "https://digiapp.vietcombank.com.vn");
    if (url.includes("/captcha/"))
      return { data: Buffer.from("fixture-image"), headers: { "content-type": "image/png" } };
    const input = wire.decrypt(JSON.parse(options.body), bank);
    calls.push({ url, input });
    const session = {
      code: "00",
      sessionId: "ci-session",
      userInfo: { mobileId: "mobile", clientId: "client", cif: "cif" }
    };
    let response;
    switch (input.mid) {
      case 6:
        response = { code: "20231", mid: 6, browserToken: "ci-browser" };
        break;
      case 3008:
        response = { code: "00", transaction: { tranId: "login-ref" } };
        break;
      case 3010:
        response = { code: "00", tranId: "login-ref", challenge: "login-challenge" };
        break;
      case 3011:
        response = session;
        break;
      case 3009:
        response = { code: "00" };
        break;
      case 13:
        response = { code: "00", accountDetail: { accountNo: "123456", availBalance: "2,500" } };
        break;
      case 14:
        response = {
          code: "00",
          transactions: [
            {
              CD: "+",
              Reference: "ref-1",
              Amount: "1,000",
              Description: "Deposit",
              TransactionDate: "03/10/2026",
              PostingTime: "123045"
            }
          ]
        };
        break;
      case 16:
      case 62:
        response = {
          code: "00",
          transaction: {
            tranId: "draft-ref",
            amount: input.amount,
            creditAccountNo: mismatch ? "attacker" : input.creditAccountNo,
            creditAccountName: "CI Recipient",
            creditBankCode: input.creditBankCode
          }
        };
        break;
      case 17:
        response = { code: "00", tranxId: "confirm-ref", challenge: "transfer-challenge" };
        break;
      case 18:
        response = { code: "00", transaction: noReceipt ? {} : { tellerId: "teller", traceId: "trace" } };
        break;
      default:
        throw new Error("Unexpected bank operation: " + input.mid);
    }
    const clientPem = crypto
      .createPublicKey({ key: Buffer.from(input.clientPubKey, "base64"), type: "spki", format: "der" })
      .export({ type: "spki", format: "pem" });
    return { data: wire.encrypt(response, bank, clientPem), headers: {} };
  });
  return {
    driver,
    calls,
    settings: { enabled: true, publicKey: bankPem },
    mismatch: () => {
      mismatch = true;
    },
    noReceipt: () => {
      noReceipt = true;
    }
  };
}
test("VCB generates new keys, rejects private-key input, and encrypts requests and responses", () => {
  const a = wire.pair(),
    b = wire.pair();
  assert.notEqual(a.privateKey, b.privateKey);
  assert.throws(() => wire.publicKey(a.privateKey), { code: "public_key_invalid" });
  const pem = crypto.createPublicKey(a.privateKey).export({ type: "spki", format: "pem" });
  const payload = wire.encrypt({ secret: "ci-password" }, b, pem);
  assert.ok(!JSON.stringify(payload).includes("ci-password"));
  assert.equal(wire.decrypt(payload, a).secret, "ci-password");
  assert.throws(() => wire.decrypt({ k: "broken", d: "broken" }, a), { code: "api_invalid" });
});
test("VCB direct API chains CAPTCHA and Smart OTP, normalizes balance and UTC+7 history", async () => {
  const f = fixture();
  const payload = { username: "ci-user", password: "ci-password", accountNumber: "123456" };
  const captcha = await f.driver.call(f.settings, "login", payload);
  assert.equal(captcha.challenge.type, "captcha");
  const otp = await f.driver.call(f.settings, "login-otp", {
    ...payload,
    session: captcha.session,
    challenge: captcha.challenge,
    code: "captcha-value"
  });
  assert.equal(otp.challenge.type, "otp");
  const signed = await f.driver.call(f.settings, "login-otp", {
    ...payload,
    session: otp.session,
    challenge: otp.challenge,
    code: "123456"
  });
  assert.equal(signed.session.apiMode, "direct-v1");
  const state = { ...payload, session: signed.session };
  assert.equal((await f.driver.call(f.settings, "balance", state)).balance, "2500");
  const result = await f.driver.call(f.settings, "transactions", { ...state, from: "2026-10-01", to: "2026-10-03" });
  assert.equal(result.transactions[0].occurredAt.toISOString(), "2026-10-03T05:30:45.000Z");
  assert.deepEqual(
    f.calls.slice(0, 5).map(call => call.input.mid),
    [6, 3008, 3010, 3011, 3009]
  );
  await assert.rejects(f.driver.call(f.settings, "balance", { ...payload, session: { token: "connector-token" } }), {
    code: "login_again"
  });
});
test("VCB transfer uses bank-resolved details and distinct confirmation ID, no invented status API", async () => {
  const f = fixture();
  const payload = {
    username: "ci-user",
    accountNumber: "123456",
    session: {
      apiMode: "direct-v1",
      accountNumber: "123456",
      keys: wire.pair(),
      sessionId: "session",
      mobileId: "mobile",
      cif: "cif",
      clientId: "client"
    },
    transfer: details
  };
  const draft = await f.driver.call(f.settings, "transfer-prepare", payload);
  assert.equal(draft.reference, "draft-ref");
  assert.equal(draft.challenge.confirmId, "confirm-ref");
  const confirmed = await f.driver.call(f.settings, "transfer-confirm", {
    ...payload,
    session: draft.session,
    challenge: draft.challenge,
    reference: draft.reference,
    code: "123456"
  });
  assert.equal(confirmed.receipt, "teller - trace");
  assert.equal(f.calls.find(call => call.input.mid === 18).input.tranId, "confirm-ref");
  const before = f.calls.length;
  await assert.rejects(f.driver.call(f.settings, "transfer-status", payload), { code: "manual_reconcile" });
  assert.equal(f.calls.length, before);
  f.mismatch();
  await assert.rejects(f.driver.call(f.settings, "transfer-prepare", payload), { code: "recipient_mismatch" });
  assert.equal(f.calls.filter(call => call.input.mid === 18).length, 1);
  f.noReceipt();
  await assert.rejects(
    f.driver.call(f.settings, "transfer-confirm", {
      ...payload,
      session: draft.session,
      challenge: draft.challenge,
      reference: draft.reference,
      code: "123456"
    }),
    { code: "api_invalid" }
  );
});
test("TCB selects the exact account and rejects transactions for another arrangement", () => {
  assert.equal(
    tcb.choose(
      [
        { id: "other", BBAN: "654321" },
        { id: "selected", BBAN: "123456" }
      ],
      "123456"
    ).id,
    "selected"
  );
  assert.throws(() => tcb.choose([{ id: "other", BBAN: "654321" }], "123456"), { code: "account_mismatch" });
  assert.throws(() => tcb.transaction({ arrangementId: "other", creditDebitIndicator: "CRDT" }, "selected"), {
    code: "account_mismatch"
  });
  assert.equal(tcb.browserUrl("https://identity-tcb.techcombank.com.vn/login"), true);
  assert.equal(tcb.browserUrl("https://techcombank.com.vn.evil.invalid/"), false);
});
test("TCB browser authenticates using an isolated browser, returns encrypted-ready session and closes it", async () => {
  let closed = 0;
  const urls = [],
    typed = [];
  const page = {
    url: () => "https://onlinebanking.techcombank.com.vn/",
    evaluate: async () => ({ accessToken: "token", refreshToken: "refresh" }),
    browserContext: () => ({
      cookies: async () => [{ domain: "onlinebanking.techcombank.com.vn", name: "a", value: "b" }]
    }),
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    async setRequestInterception() {},
    on() {},
    async goto(url) {
      urls.push(url);
    },
    async waitForSelector() {},
    async type(selector, value) {
      typed.push([selector, value]);
    },
    async click() {}
  };
  const client = tcb(
    async () => {
      throw new Error("unexpected HTTP");
    },
    {
      launch: async () => ({
        newPage: async () => page,
        close: async () => {
          closed++;
        }
      })
    }
  );
  const result = await client.call({}, "login", {
    username: "ci-user",
    password: "ci-pass",
    accountId: "a",
    ownerId: "owner",
    accountNumber: "123456"
  });
  assert.equal(result.session.accessToken, "token");
  assert.equal(result.session.apiMode, "direct-v1");
  assert.deepEqual(urls, ["https://onlinebanking.techcombank.com.vn/"]);
  assert.deepEqual(typed, [
    ["#username", "ci-user"],
    ["#password", "ci-pass"]
  ]);
  assert.equal(closed, 1);
  await client.stop();
});
test("direct dispatcher supports MB and rejects disabled banks before any bank request", async () => {
  const client = require("../../examples/addons/banking/services/api")({
    http: {
      request: async () => {
        throw new Error("unexpected request");
      },
      stop() {}
    },
    tcb: { launch: async () => {} }
  });
  assert.deepEqual(await client.call({ enabled: true }, "mb", "capabilities"), {
    operations: ["login", "balance", "transactions", "transfer"]
  });
  await assert.rejects(client.call({ enabled: false }, "vcb", "login"), { code: "api_disabled" });
  await client.stop();
});
