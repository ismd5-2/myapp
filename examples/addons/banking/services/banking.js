"use strict";
const crypto = require("node:crypto");
const connectorUrl = require("./connector").url;
const v = require("./validation");
const { BankingError } = v;
const liveTransfers = ["preparing", "awaiting_otp", "confirming", "unknown"];
module.exports = (host, models, connector) => {
  const { Account, Transaction, Transfer, Job, Provider } = models;
  const secrets = host.services.secrets;
  const seal = value => secrets.encrypt(typeof value === "string" ? value : JSON.stringify(value));
  const open = value => (value ? secrets.decrypt(value) : "");
  const parse = value => (value ? JSON.parse(open(value)) : {});
  const id = value => {
    host.services.validation.objectId(value);
    return value;
  };
  let closing = false;
  const accountView = item => ({
    id: String(item._id),
    bank: item.bank,
    name: item.name,
    username: item.username,
    accountNumber: item.accountNumber,
    balance: item.balance,
    currency: item.currency,
    status: item.status,
    autoRefresh: item.autoRefresh,
    autoSync: item.autoSync,
    interval: item.interval,
    lastSyncAt: item.lastSyncAt,
    lastError: item.lastError || "",
    hasPassword: Boolean(item.password)
  });
  const transferView = item => ({
    id: String(item._id),
    account: String(item.account),
    details: item.details,
    status: item.status,
    reference: item.reference || "",
    receipt: item.receipt || "",
    createdAt: item.createdAt,
    lastError: item.lastError || ""
  });
  const jobView = item => ({
    id: String(item._id),
    account: String(item.account),
    transfer: item.transfer ? String(item.transfer) : null,
    kind: item.kind,
    type: item.type,
    prompt: item.prompt,
    image: item.image || "",
    state: item.state,
    expiresAt: item.expiresAt
  });
  async function provider(bank) {
    const item = await Provider.findById(bank).select("+apiKey").lean();
    return item ? { ...item, apiKey: open(item.apiKey) } : null;
  }
  async function call(item, operation, payload = {}, key = "") {
    return connector.call(
      await provider(item.bank),
      item.bank,
      operation,
      {
        accountId: String(item._id),
        ownerId: String(item.owner),
        accountNumber: item.accountNumber,
        username: item.username,
        ...payload
      },
      key
    );
  }
  async function pendingTransfer(item) {
    if (await Transfer.exists({ account: item._id, owner: item.owner, status: { $in: liveTransfers } }))
      throw new BankingError("pending_transfer", 409);
  }
  async function withAccount(owner, accountId, action) {
    if (closing) throw new BankingError("disabled", 503);
    const token = crypto.randomUUID();
    const now = new Date();
    const item = await Account.findOneAndUpdate(
      { _id: id(accountId), owner, archived: false, leaseUntil: { $lte: now } },
      { $set: { leaseUntil: new Date(Date.now() + 120000), leaseToken: token } },
      { new: true }
    )
      .select("+password +session +syncCursor +leaseToken")
      .lean();
    if (!item) {
      if (await Account.exists({ _id: accountId, owner, archived: false })) throw new BankingError("busy", 409);
      throw new BankingError("not_found", 404);
    }
    try {
      return await action(item);
    } finally {
      await Account.updateOne(
        { _id: item._id, owner, leaseToken: token },
        { $set: { leaseUntil: new Date(0) }, $unset: { leaseToken: 1 } }
      );
    }
  }
  async function set(item, values) {
    await Account.updateOne({ _id: item._id, owner: item.owner, leaseToken: item.leaseToken }, { $set: values });
    Object.assign(item, values);
  }
  async function challenge(item, data, kind, transfer) {
    if (
      !data.challenge ||
      typeof data.challenge !== "object" ||
      !["otp", "captcha", "approval"].includes(data.challenge.type)
    )
      throw new BankingError("connector_invalid", 502);
    const context = { challenge: data.challenge, session: data.session || {} };
    if (Buffer.byteLength(JSON.stringify(context)) > 64 * 1024) throw new BankingError("connector_invalid", 502);
    let image = "";
    if (
      typeof data.challenge.image === "string" &&
      data.challenge.image.length <= 128 * 1024 &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data.challenge.image)
    )
      image = data.challenge.image;
    const prompt = typeof data.challenge.prompt === "string" ? data.challenge.prompt.slice(0, 500) : "";
    const job = await Job.create({
      owner: item.owner,
      account: item._id,
      kind,
      transfer,
      type: data.challenge.type,
      prompt,
      image,
      context: seal(context),
      expiresAt: new Date(Date.now() + 5 * 60000)
    });
    return jobView(job);
  }
  async function connected(item, data) {
    if (
      data.state !== "authenticated" ||
      !data.session ||
      typeof data.session !== "object" ||
      Array.isArray(data.session) ||
      Buffer.byteLength(JSON.stringify(data.session)) > 64 * 1024 ||
      (data.accountNumber && data.accountNumber !== item.accountNumber)
    )
      throw new BankingError("connector_invalid", 502);
    const values = { session: seal(data.session), status: "connected", lastError: "" };
    if (data.balance !== undefined) values.balance = v.amount(data.balance, true);
    await set(item, values);
  }
  async function login(owner, accountId, input = {}) {
    return withAccount(owner, accountId, async item => {
      await pendingTransfer(item);
      await Job.updateMany(
        { owner, account: item._id, kind: "login", state: "pending" },
        { $set: { state: "cancelled" }, $unset: { context: 1 } }
      );
      const result = await call(item, "login", {
        password: open(item.password),
        captcha: input.captcha ? v.text(input.captcha, 128) : ""
      });
      if (result.state === "otp_required") {
        const job = await challenge(item, result, "login");
        await set(item, { status: "verification_required", session: "" });
        return { account: accountView(item), job };
      }
      await connected(item, result);
      return { account: accountView(item) };
    });
  }
  function session(item) {
    if (item.status !== "connected" || !item.session) throw new BankingError("not_connected", 409);
    return parse(item.session);
  }
  async function refresh(item) {
    const result = await call(item, "refresh", { session: session(item) });
    await connected(item, result);
  }
  async function balance(item) {
    const result = await call(item, "balance", { session: session(item) });
    await set(item, { balance: v.amount(result.balance, true), lastError: "" });
  }
  async function sync(item, input = {}) {
    const period = v.range(input);
    const saved = parse(item.syncCursor);
    const cursor = saved.from === period.from && saved.to === period.to ? saved.cursor || "" : "";
    const result = await call(item, "transactions", { session: session(item), ...period, cursor, limit: 200 });
    if (!Array.isArray(result.transactions) || result.transactions.length > 500)
      throw new BankingError("connector_invalid", 502);
    const rows = result.transactions.map(v.transaction);
    const next = result.nextCursor ? v.text(result.nextCursor, 512) : "";
    if (rows.length)
      await Transaction.bulkWrite(
        rows.map(row => ({
          updateOne: {
            filter: { account: item._id, transactionId: row.transactionId },
            update: { $setOnInsert: { owner: item.owner, account: item._id, bank: item.bank, ...row } },
            upsert: true
          }
        }))
      );
    await set(item, {
      syncCursor: next ? seal({ ...period, cursor: next }) : "",
      lastSyncAt: new Date(),
      lastError: ""
    });
    return { count: rows.length, hasMore: Boolean(next), ...period };
  }
  async function prepare(owner, accountId, input) {
    return withAccount(owner, accountId, async item => {
      await pendingTransfer(item);
      const currentSession = session(item);
      const details = v.transfer(input);
      const transfer = await Transfer.create({
        owner,
        account: item._id,
        idempotencyKey: crypto.randomUUID(),
        details,
        status: "preparing"
      });
      try {
        const result = await call(
          item,
          "transfer-prepare",
          { session: currentSession, transfer: details },
          transfer.idempotencyKey
        );
        if (result.state !== "otp_required" || !result.reference) throw new BankingError("connector_invalid", 502);
        // Connector must echo the bank-resolved recipient and immutable transfer details.
        const confirmed = v.transfer(result.transfer || {});
        if (JSON.stringify(confirmed) !== JSON.stringify(details)) throw new BankingError("connector_invalid", 502);
        const job = await challenge(item, result, "transfer", transfer._id);
        await Transfer.updateOne(
          { _id: transfer._id, status: "preparing" },
          { $set: { reference: v.text(result.reference, 100), status: "awaiting_otp" } }
        );
        return {
          transfer: transferView({ ...transfer.toObject(), reference: result.reference, status: "awaiting_otp" }),
          job
        };
      } catch (error) {
        await Transfer.updateOne(
          { _id: transfer._id },
          {
            $set: {
              status: error.code === "connector_rejected" ? "failed" : "unknown",
              lastError: error.code || "connector_failed"
            }
          }
        );
        throw error;
      }
    });
  }
  async function submitJob(owner, jobId, input) {
    const existing = await Job.findOne({ _id: id(jobId), owner }).lean();
    if (!existing) throw new BankingError("not_found", 404);
    const code = v.text(input.code || "", 128, existing.type !== "approval");
    if (existing.kind === "transfer" && input.confirm !== true) throw new BankingError("confirm_required", 400);
    return withAccount(owner, existing.account, async item => {
      const job = await Job.findOneAndUpdate(
        { _id: existing._id, owner, state: "pending", expiresAt: { $gt: new Date() } },
        { $set: { state: "submitting" } },
        { new: true }
      )
        .select("+context")
        .lean();
      if (!job) throw new BankingError("expired", 409);
      let transfer;
      try {
        if (job.kind === "transfer") {
          transfer = await Transfer.findOneAndUpdate(
            { _id: job.transfer, owner, account: item._id, status: "awaiting_otp" },
            { $set: { status: "confirming" } },
            { new: true }
          ).lean();
          if (!transfer) throw new BankingError("expired", 409);
        }
        const result = await call(
          item,
          job.kind === "login" ? "login-otp" : "transfer-confirm",
          {
            ...parse(job.context),
            code,
            ...(transfer
              ? { reference: transfer.reference, transfer: transfer.details }
              : { password: open(item.password) })
          },
          transfer?.idempotencyKey
        );
        if (transfer) {
          if (result.state !== "confirmed" || !result.receipt) throw new BankingError("connector_invalid", 502);
          await Transfer.updateOne(
            { _id: transfer._id, status: "confirming" },
            { $set: { status: "confirmed", receipt: v.text(result.receipt, 200), lastError: "" } }
          );
        } else await connected(item, result);
        await Job.updateOne(
          { _id: job._id, state: "submitting" },
          { $set: { state: "completed" }, $unset: { context: 1 } }
        );
        return { state: "completed", account: accountView(item) };
      } catch (error) {
        const rejected = error.code === "connector_rejected";
        await Job.updateOne(
          { _id: job._id, state: "submitting" },
          { $set: { state: rejected ? "pending" : "unknown" } }
        );
        if (transfer)
          await Transfer.updateOne(
            { _id: transfer._id, status: "confirming" },
            { $set: { status: rejected ? "awaiting_otp" : "unknown", lastError: error.code || "connector_failed" } }
          );
        throw error;
      }
    });
  }
  async function cancelTransfer(owner, transferId) {
    const transfer = await Transfer.findOne({ _id: id(transferId), owner }).lean();
    if (!transfer) throw new BankingError("not_found", 404);
    if (transfer.status !== "awaiting_otp") throw new BankingError("pending_transfer", 409);
    return withAccount(owner, transfer.account, async item => {
      const current = await Transfer.findOne({ _id: transfer._id, owner }).lean();
      if (current.status !== "awaiting_otp") throw new BankingError("pending_transfer", 409);
      try {
        const result = await call(item, "transfer-cancel", { reference: current.reference }, current.idempotencyKey);
        if (result.state !== "cancelled") throw new BankingError("connector_invalid", 502);
      } catch (error) {
        if (error.code !== "connector_rejected") {
          await Transfer.updateOne(
            { _id: current._id, owner },
            { $set: { status: "unknown", lastError: error.code || "connector_failed" } }
          );
          await Job.updateMany({ transfer: current._id, owner, state: "pending" }, { $set: { state: "unknown" } });
        }
        throw error;
      }
      await Transfer.updateOne({ _id: current._id, owner, status: "awaiting_otp" }, { $set: { status: "cancelled" } });
      await Job.updateMany(
        { transfer: current._id, owner, state: "pending" },
        { $set: { state: "cancelled" }, $unset: { context: 1 } }
      );
      return transferView({ ...current, status: "cancelled" });
    });
  }
  async function reconcile(owner, transferId) {
    let transfer = await Transfer.findOne({ _id: id(transferId), owner }).lean();
    if (!transfer) throw new BankingError("not_found", 404);
    if (["confirmed", "failed", "cancelled"].includes(transfer.status)) return transferView(transfer);
    return withAccount(owner, transfer.account, async item => {
      transfer = await Transfer.findOne({ _id: transfer._id, owner }).lean();
      if (["confirmed", "failed", "cancelled"].includes(transfer.status)) return transferView(transfer);
      const result = await call(
        item,
        "transfer-status",
        { reference: transfer.reference || "", transfer: transfer.details },
        transfer.idempotencyKey
      );
      if (!["confirmed", "failed", "awaiting_otp", "unknown", "cancelled"].includes(result.state))
        throw new BankingError("connector_invalid", 502);
      if (result.state === "confirmed" && !result.receipt) throw new BankingError("connector_invalid", 502);
      if (result.state === "awaiting_otp" && transfer.status !== "awaiting_otp")
        throw new BankingError("connector_invalid", 502);
      const values = {
        status: result.state,
        receipt: result.receipt ? v.text(result.receipt, 200) : transfer.receipt || "",
        lastError: result.state === "unknown" ? "connector_failed" : ""
      };
      await Transfer.updateOne({ _id: transfer._id, owner }, { $set: values });
      if (["confirmed", "failed", "cancelled"].includes(result.state))
        await Job.updateMany(
          { transfer: transfer._id, owner },
          { $set: { state: result.state === "confirmed" ? "completed" : "cancelled" }, $unset: { context: 1 } }
        );
      return transferView({ ...transfer, ...values });
    });
  }
  const service = {
    models,
    async providers() {
      const rows = await Provider.find().select("+apiKey").lean();
      return Object.entries(v.banks).map(([bank, name]) => {
        const row = rows.find(item => item._id === bank) || {};
        return { bank, name, url: row.url || "", enabled: row.enabled === true, hasKey: Boolean(row.apiKey) };
      });
    },
    async configure(bank, input) {
      if (!Object.hasOwn(v.banks, bank)) throw new BankingError();
      const current = await provider(bank);
      const target = connectorUrl(v.text(input.url, 2000)).href.replace(/\/$/, "");
      const apiKey = input.apiKey ? v.text(input.apiKey, 2000) : "";
      if (/[\x00-\x1f\x7f]/.test(apiKey)) throw new BankingError();
      if (!apiKey && current?.url !== target) throw new BankingError("key_required", 400);
      await Provider.findOneAndUpdate(
        { _id: bank },
        { $set: { url: target, enabled: input.enabled === true, apiKey: seal(apiKey || current?.apiKey || "") } },
        { upsert: true, new: true }
      );
      return service.providers();
    },
    async test(bank) {
      if (!Object.hasOwn(v.banks, bank)) throw new BankingError();
      const result = await connector.call(await provider(bank), bank, "capabilities");
      return {
        bank,
        operations: Array.isArray(result.operations)
          ? result.operations.filter(op => typeof op === "string").slice(0, 20)
          : []
      };
    },
    async accounts(owner) {
      return (await Account.find({ owner, archived: false }).select("+password").sort({ createdAt: -1 }).lean()).map(
        accountView
      );
    },
    async create(owner, input) {
      const values = v.account(input, true);
      if ((await Account.countDocuments({ owner, archived: false })) >= 30) throw new BankingError();
      values.password = seal(values.password || "");
      return accountView(await Account.create({ owner, ...values }));
    },
    async update(owner, accountId, input) {
      return withAccount(owner, accountId, async item => {
        await pendingTransfer(item);
        const values = v.account(input);
        if (values.password) {
          values.password = seal(values.password);
          values.session = "";
          values.syncCursor = "";
          values.status = "disconnected";
          await Job.updateMany(
            { owner, account: item._id, state: "pending" },
            { $set: { state: "cancelled" }, $unset: { context: 1 } }
          );
        } else delete values.password;
        await set(item, values);
        return accountView(item);
      });
    },
    async remove(owner, accountId) {
      return withAccount(owner, accountId, async item => {
        await pendingTransfer(item);
        await set(item, {
          archived: true,
          password: "",
          session: "",
          syncCursor: "",
          autoSync: false,
          autoRefresh: false,
          status: "disconnected"
        });
        await Job.updateMany(
          { owner, account: item._id, state: "pending" },
          { $set: { state: "cancelled" }, $unset: { context: 1 } }
        );
        return { removed: true };
      });
    },
    login,
    async operate(owner, accountId, operation, input = {}) {
      return withAccount(owner, accountId, async item => {
        try {
          if (operation === "refresh") await refresh(item);
          else if (operation === "balance") await balance(item);
          else if (operation === "sync") return await sync(item, input);
          else throw new BankingError();
          return accountView(item);
        } catch (error) {
          await set(item, { lastError: error.code || "connector_failed" });
          throw error;
        }
      });
    },
    async transactions(owner, input = {}) {
      const query = { owner };
      if (input.account) query.account = id(input.account);
      if (input.before) query._id = { $lt: id(input.before) };
      if (input.from || input.to) {
        const period = v.range(input);
        query.occurredAt = { $gte: new Date(period.from), $lt: new Date(new Date(period.to).getTime() + 86400000) };
      }
      const rows = await Transaction.find(query).sort({ _id: -1 }).limit(51).lean();
      return {
        items: rows.slice(0, 50).map(row => ({
          id: String(row._id),
          account: String(row.account),
          bank: row.bank,
          transactionId: row.transactionId,
          amount: row.amount,
          direction: row.direction,
          description: row.description,
          currency: row.currency,
          occurredAt: row.occurredAt
        })),
        nextCursor: rows.length > 50 ? String(rows[49]._id) : null
      };
    },
    async jobs(owner) {
      await Job.updateMany(
        { owner, state: "pending", expiresAt: { $lte: new Date() } },
        { $set: { state: "expired" }, $unset: { context: 1 } }
      );
      const jobs = await Job.find({ owner, state: { $in: ["pending", "unknown", "submitting"] } })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      const transfers = await Transfer.find({
        owner,
        _id: { $in: jobs.filter(job => job.transfer).map(job => job.transfer) }
      }).lean();
      return jobs.map(job => ({
        ...jobView(job),
        transferDetails: transfers.find(item => String(item._id) === String(job.transfer))?.details || null
      }));
    },
    submitJob,
    prepare,
    reconcile,
    cancelTransfer,
    async transfers(owner) {
      return (await Transfer.find({ owner }).sort({ createdAt: -1 }).limit(100).lean()).map(transferView);
    },
    async cancelJob(owner, jobId) {
      const job = await Job.findOne({ _id: id(jobId), owner }).lean();
      if (!job) throw new BankingError("not_found", 404);
      return withAccount(owner, job.account, async () => {
        if (job.kind === "transfer") throw new BankingError("pending_transfer", 409);
        await Job.updateOne(
          { _id: job._id, owner, state: "pending" },
          { $set: { state: "cancelled" }, $unset: { context: 1 } }
        );
        return { cancelled: true };
      });
    },
    async tick() {
      if (closing) return;
      const now = new Date();
      const due = await Account.findOne({
        archived: false,
        nextRun: { $lte: now },
        leaseUntil: { $lte: now },
        $or: [{ autoRefresh: true }, { autoSync: true }]
      })
        .sort({ nextRun: 1 })
        .lean();
      if (!due) return;
      const user = await host.models.User.findById(due.owner).select("role status active").lean();
      const definition = await host.services.manager.get(host.id);
      if (
        !user ||
        user.status !== "active" ||
        user.active === false ||
        !host.services.manager.allowed(definition, user)
      ) {
        await Account.updateOne(
          { _id: due._id },
          { $set: { nextRun: new Date(Date.now() + 3600000), lastError: "forbidden" } }
        );
        return;
      }
      try {
        await withAccount(due.owner, due._id, async item => {
          await set(item, { nextRun: new Date(Date.now() + item.interval * 1000) });
          if (item.autoRefresh) await refresh(item);
          if (item.autoSync) {
            await balance(item);
            await sync(item);
          }
        });
      } catch (error) {
        if (error.code !== "busy")
          await Account.updateOne(
            { _id: due._id },
            {
              $set: { nextRun: new Date(Date.now() + due.interval * 1000), lastError: error.code || "connector_failed" }
            }
          );
      }
    },
    stop() {
      closing = true;
      connector.stop();
    },
    async removeData() {
      await Promise.all(Object.values(models).map(model => model.deleteMany({})));
    }
  };
  return service;
};
