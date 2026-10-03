"use strict";
const crypto = require("node:crypto");
const { BankingError } = require("../validation");
const ROOT = "https://online.mbbank.com.vn";
const headers = {
  "content-type": "application/json; charset=UTF-8",
  "user-agent": "MB%20Bank/2 CFNetwork/1331.0.3 Darwin/21.4.0",
  accept: "application/json",
  "accept-language": "vi-VN,vi;q=0.9",
  authorization: "Basic QURNSU46QURNSU4="
};
const pad = n => String(n).padStart(2, "0");
const ref = username => {
  const d = new Date(Date.now() + 7 * 3600000);
  return `${username}-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
};
const ok = data => data?.result?.responseCode === "00";
const fail = data => {
  if (!ok(data)) throw new BankingError("api_rejected", 400);
  return data;
};
const body = (username, deviceId, sessionId, extra = {}) => ({
  ...extra,
  sessionId: sessionId || "",
  refNo: ref(username),
  deviceIdCommon: deviceId
});
const number = value => String(value ?? "").replace(/[^0-9.-]/g, "") || "0";
const parseDate = value => {
  const raw = String(value || "");
  const m = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] || "00"}:${m[5] || "00"}:${m[6] || "00"}+07:00`) : new Date();
};
module.exports = request => {
  async function post(path, payload) {
    return (await request(ROOT + path, { method: "POST", headers, body: JSON.stringify(payload) })).data;
  }
  async function captcha(username, deviceId) {
    const data = await post("/retail-web-internetbankingms/getCaptchaImage", body(username, deviceId, ""));
    if (!data?.imageString) throw new BankingError("api_invalid", 502);
    return data.imageString;
  }
  async function login(payload, challenge) {
    const deviceId = challenge?.deviceId || crypto.randomUUID();
    if (!payload.captcha) {
      const image = await captcha(payload.username, deviceId);
      return {
        state: "otp_required",
        session: { apiMode: "direct-v1", deviceId },
        challenge: {
          type: "captcha",
          deviceId,
          prompt: "Nhập mã CAPTCHA MB Bank",
          image: `data:image/png;base64,${image}`,
          expiresIn: 180
        }
      };
    }
    const data = fail(
      await post("/retail_web/internetbanking/doLogin", {
        userId: payload.username,
        password: crypto.createHash("md5").update(payload.password).digest("hex"),
        refNo: ref(payload.username),
        deviceIdCommon: deviceId,
        captcha: payload.captcha
      })
    );
    return {
      state: "authenticated",
      accountNumber: payload.accountNumber,
      session: { apiMode: "direct-v1", deviceId, sessionId: data.sessionId, cust: data.cust || {} }
    };
  }
  function state(payload) {
    const s = payload.session || {};
    if (s.apiMode !== "direct-v1" || !s.sessionId || !s.deviceId) throw new BankingError("login_again", 409);
    return s;
  }
  async function balance(payload) {
    const s = state(payload);
    const data = fail(await post("/retail-web-accountms/getBalance", body(payload.username, s.deviceId, s.sessionId)));
    const accounts = data.acct_list || data.accountList || data.accounts || data.balanceList || [];
    const found = Array.isArray(accounts)
      ? accounts.find(x => String(x.accountNo || x.accountNumber || x.acctNo || "") === payload.accountNumber)
      : null;
    const value = found?.availableBalance ?? found?.balance ?? data.availableBalance ?? data.balance;
    if (value === undefined) throw new BankingError("api_invalid", 502);
    return { balance: number(value) };
  }
  async function transactions(payload) {
    const s = state(payload),
      fmt = iso => iso.split("-").reverse().join("/");
    const data = fail(
      await post(
        "/retail_web/common/getTransactionHistory",
        body(payload.username, s.deviceId, s.sessionId, {
          accountNo: payload.accountNumber,
          fromDate: fmt(payload.from),
          historyNumber: "",
          historyType: "DATE_RANGE",
          toDate: fmt(payload.to),
          type: "ACCOUNT"
        })
      )
    );
    const rows = data.transactionHistoryList || data.transactionList || data.transactions || data.history || [];
    if (!Array.isArray(rows)) throw new BankingError("api_invalid", 502);
    return {
      transactions: rows.map((x, i) => {
        const credit =
          x.creditAmount ??
          x.credit ??
          (String(x.creditDebitIndicator || x.type || "")
            .toUpperCase()
            .includes("CREDIT")
            ? x.amount
            : "");
        const debit =
          x.debitAmount ??
          x.debit ??
          (String(x.creditDebitIndicator || x.type || "")
            .toUpperCase()
            .includes("DEBIT")
            ? x.amount
            : "");
        return {
          transactionId: String(
            x.refNo ||
              x.reference ||
              x.transactionId ||
              x.traceId ||
              crypto
                .createHash("sha256")
                .update(JSON.stringify(x) + i)
                .digest("hex")
          ),
          amount: number(credit || debit || x.amount || x.transactionAmount),
          direction: credit ? "credit" : "debit",
          description: String(x.description || x.remark || x.content || x.transactionDesc || "").slice(0, 1000),
          occurredAt: parseDate(x.transactionDate || x.postingDate || x.date || x.transactionTime)
        };
      }),
      nextCursor: ""
    };
  }
  async function prepare(payload) {
    const s = state(payload),
      t = payload.transfer,
      type = t.bankCode === "970422" ? "INHOUSE" : "FAST";
    const inquiry = fail(
      await post(
        "/retail_web/transfer/inquiryAccountName",
        body(payload.username, s.deviceId, s.sessionId, {
          bankCode: t.bankCode,
          creditAccount: t.accountNumber,
          creditAccountType: "ACCOUNT",
          debitAccount: payload.accountNumber,
          remark: "",
          type
        })
      )
    );
    const name = String(inquiry.benName || "").trim();
    if (!name) throw new BankingError("api_invalid", 502);
    fail(
      await post(
        "/retail_web/transfer/verifyMakeTransfer",
        body(payload.username, s.deviceId, s.sessionId, {
          benBankCd: t.bankCode,
          benAccountNumber: t.accountNumber,
          benAccountName: name,
          destType: "ACCOUNT",
          srcAccountNumber: payload.accountNumber,
          message: t.description,
          amount: t.amount,
          transferType: type
        })
      )
    );
    const auth = fail(
      await post(
        "/retail_web/internetbanking/getAuthList",
        body(payload.username, s.deviceId, s.sessionId, {
          amount: t.amount,
          serviceCode: type === "INHOUSE" ? "GCM_FTR_IH_3RD" : "GCM_FTR_DOM_FAST"
        })
      )
    );
    const deviceOtp = auth.authList?.[0]?.code;
    if (!deviceOtp) throw new BankingError("api_invalid", 502);
    const created = fail(
      await post(
        "/retail_web/vtap/createTransactionAuthen",
        body(payload.username, s.deviceId, s.sessionId, {
          transactionAuthen: {
            refNo: ref(payload.username),
            custId: s.cust?.id,
            sourceAccount: payload.accountNumber,
            destAccount: t.accountNumber,
            amount: t.amount,
            transactionType: type === "INHOUSE" ? "GCM_FTR_IH_3RD" : "GCM_FTR_DOM_FAST",
            destAccountName: name
          }
        })
      )
    );
    const a = created.transactionAuthen;
    if (!a?.id || !a?.refNo) throw new BankingError("api_invalid", 502);
    return {
      state: "otp_required",
      reference: String(a.id),
      session: s,
      transfer: { ...t, accountName: name },
      challenge: {
        type: "otp",
        prompt: "Nhập Digital OTP từ ứng dụng MB Bank",
        expiresIn: 180,
        authenId: String(a.id),
        refNoAuthen: String(a.refNo),
        deviceOtp: String(deviceOtp),
        recipientName: name
      }
    };
  }
  async function completeTransfer(payload) {
    const s = state(payload),
      t = payload.transfer,
      c = payload.challenge;
    if (!c?.authenId || !c?.refNoAuthen || !c?.deviceOtp || !/^\d{4,12}$/.test(String(payload.code || "")))
      throw new BankingError("invalid", 400);
    const type = t.bankCode === "970422" ? "INHOUSE" : "FAST",
      otp = `ibr|${c.deviceOtp}||${payload.code}||${Math.floor(Date.now() / 1000)}|${c.authenId}|${c.refNoAuthen}`;
    const data = fail(
      await post(
        "/retail_web/transfer/makeTransfer",
        body(payload.username, s.deviceId, s.sessionId, {
          benBankCd: t.bankCode,
          benAccountNumber: t.accountNumber,
          benAccountName: t.accountName,
          destType: "ACCOUNT",
          srcAccountNumber: payload.accountNumber,
          message: t.description,
          amount: t.amount,
          transferType: type,
          otp
        })
      )
    );
    return {
      state: "confirmed",
      receipt: String(data.transactionId || data.refNo || data.reference || data.result?.transactionId || c.authenId)
    };
  }
  return {
    async call(settings, operation, payload = {}) {
      if (operation === "capabilities") return { operations: ["login", "balance", "transactions", "transfer"] };
      if (operation === "login") return login(payload);
      if (operation === "login-otp" && payload.challenge?.type === "captcha")
        return login({ ...payload, captcha: payload.code }, payload.challenge);
      if (operation === "refresh")
        return { state: "authenticated", accountNumber: payload.accountNumber, session: state(payload) };
      if (operation === "balance") return balance(payload);
      if (operation === "transactions") return transactions(payload);
      if (operation === "transfer-prepare") return prepare(payload);
      if (operation === "transfer-confirm") return completeTransfer(payload);
      if (operation === "transfer-status") throw new BankingError("manual_reconcile", 409);
      throw new BankingError("unsupported", 409);
    }
  };
};
