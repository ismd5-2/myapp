const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const v = require("../../examples/addons/banking/services/validation");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

test(
  "banking Mongo workflows isolate owners, encrypt secrets, deduplicate history and reconcile transfers",
  { skip: !isolated && "requires disposable CI MongoDB" },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_banking", serverSelectionTimeoutMS: 15000 });
    const previousKey = process.env.TOTP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY = "01".repeat(32);
    const owner = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const calls = [];
    let missingReceipt = false,
      failConfirm = false,
      failCancel = false,
      transferStatus = "confirmed",
      blocked = false;
    const connector = {
      stop() {
        blocked = true;
      },
      async call(settings, bank, operation, payload, key) {
        assert.equal(blocked, false);
        assert.equal(settings.apiKey, "ci-connector-key");
        calls.push({ bank, operation, payload, key });
        if (operation === "capabilities") return { operations: ["login", "balance", "transactions"] };
        if (operation === "login")
          return {
            state: "otp_required",
            session: { token: "ci-session" },
            challenge: { type: "otp", id: "ci-challenge", prompt: "Enter OTP" }
          };
        if (["login-otp", "refresh"].includes(operation))
          return {
            state: "authenticated",
            session: { token: "ci-session" },
            balance: "2000",
            accountNumber: payload.accountNumber
          };
        if (operation === "balance") return { balance: "2500" };
        if (operation === "transactions")
          return {
            transactions: [
              {
                transactionId: "ci-transaction",
                amount: "500",
                direction: "credit",
                description: "CI deposit",
                occurredAt: "2026-10-02T01:00:00Z"
              }
            ],
            nextCursor: ""
          };
        if (operation === "transfer-prepare")
          return {
            state: "otp_required",
            transfer: payload.transfer,
            reference: "ci-reference",
            challenge: { type: "otp", id: "ci-transfer-challenge" }
          };
        if (operation === "transfer-confirm") {
          if (failConfirm) throw new v.BankingError("connector_failed", 502);
          return { state: "confirmed", receipt: "ci-receipt" };
        }
        if (operation === "transfer-status")
          return { state: transferStatus, receipt: missingReceipt ? "" : "ci-receipt" };
        if (operation === "transfer-cancel") {
          if (failCancel) throw new v.BankingError("connector_failed", 502);
          return { state: "cancelled" };
        }
        throw new Error("Unexpected connector operation");
      }
    };
    const host = {
      id: "banking",
      mongoose,
      model: (name, schema) => mongoose.model("banking:" + name, schema, "addon_banking_" + name.toLowerCase()),
      models: {
        User: { findById: () => ({ select: () => ({ lean: async () => ({ status: "active", role: "user" }) }) }) }
      },
      services: {
        secrets: require("../../services/secretCrypto"),
        validation: {
          objectId: value => {
            if (!mongoose.isValidObjectId(value)) throw new v.BankingError();
          }
        },
        manager: { get: async () => ({ enabled: true }), allowed: () => true }
      }
    };
    const models = require("../../examples/addons/banking/models")(host);
    const service = require("../../examples/addons/banking/services/banking")(host, models, connector);
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all(Object.values(models).map(model => model.init()));
      for (const bank of ["tcb", "mb", "vcb"]) {
        await service.configure(bank, {
          url: "https://connector.example.invalid",
          apiKey: "ci-connector-key",
          enabled: true
        });
        await assert.rejects(
          service.configure(bank, { url: "https://changed.example.invalid", apiKey: "", enabled: true }),
          { code: "key_required" }
        );
        assert.deepEqual((await service.test(bank)).operations, ["login", "balance", "transactions"]);
        const account = await service.create(owner, {
          bank,
          name: "CI " + bank,
          username: "ci-user",
          accountNumber: "123456",
          password: "ci-bank-password",
          interval: 60
        });
        const stored = await models.Account.findById(account.id).select("+password").lean();
        assert.notEqual(stored.password, "ci-bank-password");
        assert.equal(host.services.secrets.decrypt(stored.password), "ci-bank-password");
        assert.deepEqual(await service.accounts(other), []);
        await assert.rejects(service.login(other, account.id), { code: "not_found" });
        const login = await service.login(owner, account.id);
        await assert.rejects(service.submitJob(other, login.job.id, { code: "123456" }), { code: "not_found" });
        await service.submitJob(owner, login.job.id, { code: "123456" });
        await assert.rejects(service.submitJob(owner, login.job.id, { code: "123456" }), { code: "expired" });
        await service.operate(owner, account.id, "balance");
        await service.operate(owner, account.id, "sync", { from: "2026-10-01", to: "2026-10-02" });
        await service.operate(owner, account.id, "sync", { from: "2026-10-01", to: "2026-10-02" });
        assert.equal((await service.transactions(owner, { account: account.id })).items.length, 1);
        assert.equal((await service.transactions(other, { account: account.id })).items.length, 0);
        const details = {
          bankCode: "970422",
          accountNumber: "987654",
          accountName: "CI Recipient",
          amount: "1000",
          description: "CI transfer"
        };
        const draft = await service.prepare(owner, account.id, details);
        assert.equal((await service.jobs(owner))[0].transferDetails.amount, "1000");
        await assert.rejects(service.prepare(owner, account.id, details), { code: "pending_transfer" });
        await assert.rejects(service.remove(owner, account.id), { code: "pending_transfer" });
        const before = calls.length;
        await assert.rejects(service.submitJob(owner, draft.job.id, { code: "123456" }), { code: "confirm_required" });
        assert.equal(calls.length, before);
        await service.submitJob(owner, draft.job.id, {
          code: "123456",
          confirm: true,
          amount: "1",
          accountNumber: "attacker"
        });
        const confirm = calls.findLast(call => call.operation === "transfer-confirm");
        assert.equal(confirm.payload.transfer.amount, "1000");
        assert.equal(confirm.payload.transfer.accountNumber, "987654");
        assert.equal(confirm.key, calls.findLast(call => call.operation === "transfer-prepare").key);
        await assert.rejects(service.submitJob(owner, draft.job.id, { code: "123456", confirm: true }), {
          code: "expired"
        });
        assert.equal((await service.reconcile(owner, draft.transfer.id)).status, "confirmed");
        const uncertain = await service.prepare(owner, account.id, details);
        failConfirm = true;
        await assert.rejects(service.submitJob(owner, uncertain.job.id, { code: "123456", confirm: true }), {
          code: "connector_failed"
        });
        failConfirm = false;
        assert.equal((await service.transfers(owner))[0].status, "unknown");
        await assert.rejects(service.submitJob(owner, uncertain.job.id, { code: "123456", confirm: true }), {
          code: "expired"
        });
        missingReceipt = true;
        await assert.rejects(service.reconcile(owner, uncertain.transfer.id), { code: "connector_invalid" });
        assert.equal((await service.transfers(owner))[0].status, "unknown");
        missingReceipt = false;
        assert.equal((await service.reconcile(owner, uncertain.transfer.id)).status, "confirmed");
        const expired = await service.prepare(owner, account.id, details);
        await models.Job.updateOne({ _id: expired.job.id }, { $set: { expiresAt: new Date(0) } });
        const expiryStart = calls.length;
        await assert.rejects(service.submitJob(owner, expired.job.id, { code: "123456", confirm: true }), {
          code: "expired"
        });
        assert.equal(calls.length, expiryStart);
        await service.cancelTransfer(owner, expired.transfer.id);
        const cancelled = await service.prepare(owner, account.id, details);
        assert.equal((await service.cancelTransfer(owner, cancelled.transfer.id)).status, "cancelled");
        const cancelUncertain = await service.prepare(owner, account.id, details);
        failCancel = true;
        await assert.rejects(service.cancelTransfer(owner, cancelUncertain.transfer.id), { code: "connector_failed" });
        failCancel = false;
        transferStatus = "cancelled";
        assert.equal((await service.reconcile(owner, cancelUncertain.transfer.id)).status, "cancelled");
        transferStatus = "confirmed";
        await service.update(owner, account.id, {
          name: "CI auto",
          password: "",
          autoSync: true,
          autoRefresh: true,
          interval: 60
        });
        await models.Account.updateOne({ _id: account.id }, { $set: { nextRun: new Date(0) } });
        const tickStart = calls.length;
        await service.tick();
        assert.deepEqual(
          calls.slice(tickStart).map(call => call.operation),
          ["refresh", "balance", "transactions"]
        );
        const publicData = JSON.stringify([
          await service.accounts(owner),
          await service.jobs(owner),
          await service.providers(),
          await service.transfers(owner)
        ]);
        for (const secret of [
          "ci-session",
          "ci-bank-password",
          "ci-connector-key",
          "ci-challenge",
          "ci-transfer-challenge"
        ])
          assert.ok(!publicData.includes(secret));
        await service.remove(owner, account.id);
        assert.equal((await service.accounts(owner)).length, 0);
        assert.equal((await service.transactions(owner, { account: account.id })).items.length, 1);
      }
      service.stop();
      await assert.rejects(service.operate(owner, new mongoose.Types.ObjectId(), "balance"), { code: "disabled" });
      await service.removeData();
      for (const model of Object.values(models)) assert.equal(await model.countDocuments(), 0);
    } finally {
      service.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
      else process.env.TOTP_ENCRYPTION_KEY = previousKey;
    }
  }
);
