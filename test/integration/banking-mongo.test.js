const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const v = require("../../examples/addons/banking/services/validation");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:(?:27017|27018)\/app_ci$/.test(uri);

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
    const api = {
      stop() {
        blocked = true;
      },
      async call(settings, bank, operation, payload, key) {
        assert.equal(blocked, false);
        assert.equal(settings.enabled, true);
        calls.push({ bank, operation, payload, key });
        if (operation === "capabilities") return { operations: ["login", "balance", "transactions"] };
        if (operation === "login")
          return {
            state: "otp_required",
            session: { apiMode: "direct-v1", token: "ci-session" },
            challenge: { type: "captcha", id: "ci-challenge", prompt: "Enter CAPTCHA" }
          };
        if (operation === "login-otp" && payload.challenge.type === "captcha")
          return {
            state: "otp_required",
            session: { apiMode: "direct-v1", token: "ci-session" },
            challenge: { type: "otp", id: "ci-login-otp" }
          };
        if (["login-otp", "refresh"].includes(operation))
          return {
            state: "authenticated",
            session: { apiMode: "direct-v1", token: "ci-session" },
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
            session: { apiMode: "direct-v1", token: "ci-session" },
            challenge: { type: "otp", id: "ci-transfer-challenge" }
          };
        if (operation === "transfer-confirm") {
          if (failConfirm) throw new v.BankingError("api_failed", 502);
          return { state: "confirmed", receipt: "ci-receipt" };
        }
        if (operation === "transfer-status") throw new v.BankingError("manual_reconcile", 409);
        if (operation === "transfer-cancel") {
          if (failCancel) throw new v.BankingError("api_failed", 502);
          return { state: "cancelled" };
        }
        throw new Error("Unexpected api operation");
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
    const service = require("../../examples/addons/banking/services/banking")(host, models, api);
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all(Object.values(models).map(model => model.init()));
      const legacyOwner = new mongoose.Types.ObjectId();
      const legacy = await models.Account.create({
        owner: legacyOwner,
        bank: "tcb",
        name: "Legacy",
        username: "legacy",
        accountNumber: "654321",
        status: "connected",
        session: host.services.secrets.encrypt("legacy-api-session")
      });
      await models.Provider.collection.insertOne({
        _id: "tcb",
        enabled: true,
        url: "https://old.invalid",
        apiKey: "legacy-api-secret"
      });
      const legacyDraft = await models.Transfer.create({
        owner: legacyOwner,
        account: legacy._id,
        idempotencyKey: "legacy-id",
        details: { amount: "1000" },
        status: "awaiting_otp"
      });
      await models.Transaction.create({ owner: legacyOwner, account: legacy._id, transactionId: "legacy-history" });
      await service.migrate();
      assert.equal((await models.Account.findById(legacy._id)).status, "disconnected");
      assert.equal((await models.Transfer.findById(legacyDraft._id)).status, "cancelled");
      assert.equal(await models.Transaction.countDocuments({ account: legacy._id }), 1);
      assert.equal((await models.Provider.collection.findOne({ _id: "tcb" })).apiKey, undefined);
      await models.Account.updateOne({ _id: legacy._id }, { $set: { status: "connected" } });
      await service.migrate();
      assert.equal((await models.Account.findById(legacy._id)).status, "connected");
      const mbAccount = await service.create(owner, {
        bank: "mb",
        name: "MB",
        username: "ci",
        accountNumber: "123456",
        interval: 60
      });
      assert.equal(mbAccount.bank, "mb");
      const mbTransfers = await models.Transfer.countDocuments({ account: mbAccount.id });
      await assert.rejects(service.prepare(owner, mbAccount.id, {}), { code: "unsupported" });
      assert.equal(await models.Transfer.countDocuments({ account: mbAccount.id }), mbTransfers);
      await service.remove(owner, mbAccount.id);
      for (const bank of ["vcb"]) {
        await service.configure(bank, { enabled: true });
        await assert.rejects(service.configure(bank, { url: "https://old.invalid", enabled: true }), {
          code: "invalid"
        });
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
        let login = await service.login(owner, account.id);
        await assert.rejects(service.submitJob(other, login.job.id, { code: "123456" }), { code: "not_found" });
        login = await service.submitJob(owner, login.job.id, { code: "captcha" });
        assert.equal(login.job.type, "otp");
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
          code: "api_failed"
        });
        failConfirm = false;
        assert.equal((await service.transfers(owner))[0].status, "unknown");
        await assert.rejects(service.submitJob(owner, uncertain.job.id, { code: "123456", confirm: true }), {
          code: "expired"
        });
        await assert.rejects(service.reconcile(owner, uncertain.transfer.id), { code: "manual_reconcile" });
        await assert.rejects(
          service.manualReconcile(owner, uncertain.transfer.id, {
            status: "confirmed",
            note: "Checked bank",
            confirm: true
          }),
          { code: "invalid" }
        );
        await assert.rejects(
          service.manualReconcile(other, uncertain.transfer.id, {
            status: "confirmed",
            receipt: "manual",
            note: "Checked bank",
            confirm: true
          }),
          { code: "not_found" }
        );
        const manual = await service.manualReconcile(owner, uncertain.transfer.id, {
          status: "confirmed",
          receipt: "manual",
          note: "Checked bank",
          confirm: true
        });
        assert.equal(manual.status, "confirmed");
        assert.equal(manual.reconciliation, "manual");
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
        for (const secret of ["ci-session", "ci-bank-password", "ci-challenge", "ci-transfer-challenge"])
          assert.ok(!publicData.includes(secret));
        await service.remove(owner, account.id);
        assert.equal((await service.accounts(owner)).length, 0);
        assert.equal((await service.transactions(owner, { account: account.id })).items.length, 1);
      }
      const tcbAccount = await service.create(owner, {
        bank: "tcb",
        name: "TCB",
        username: "ci",
        accountNumber: "222333",
        password: "ci-bank-password",
        interval: 60
      });
      let tcbLogin = await service.login(owner, tcbAccount.id);
      tcbLogin = await service.submitJob(owner, tcbLogin.job.id, { code: "captcha" });
      await service.submitJob(owner, tcbLogin.job.id, { code: "otp" });
      const transferCount = await models.Transfer.countDocuments();
      await assert.rejects(
        service.prepare(owner, tcbAccount.id, {
          bankCode: "970436",
          accountNumber: "987654",
          accountName: "CI",
          amount: "1000",
          description: "CI"
        }),
        { code: "unsupported" }
      );
      assert.equal(await models.Transfer.countDocuments(), transferCount);
      await service.remove(owner, tcbAccount.id);
      await service.stop();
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
