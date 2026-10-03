"use strict";
const crypto = require("node:crypto");
const wire = require("./vcb-crypto");
const v = require("../validation");
const { BankingError } = v;
const origin = "https://digiapp.vietcombank.com.vn";
const mode = "direct-v1";
function success(data) {
  if (!data || typeof data !== "object" || data.code === undefined) throw new BankingError("api_invalid", 502);
  if (String(data.code) !== "00") throw new BankingError("api_rejected", 400);
  return data;
}
function context(payload) {
  const session = payload.session;
  if (!session || session.apiMode !== mode || !session.keys?.privateKey) throw new BankingError("login_again", 409);
  return session;
}
function base(payload, session, mid) {
  const hash = crypto.createHash("md5").update(payload.username).digest("hex");
  return {
    DT: "Windows",
    OV: "10",
    PM: "Chrome",
    lang: "vi",
    mid,
    E: [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20)]
      .join("-")
      .toUpperCase(),
    browserId: hash,
    user: payload.username,
    cif: session.cif || "",
    clientId: session.clientId || "",
    mobileId: session.mobileId || "",
    sessionId: session.sessionId || ""
  };
}
function authenticated(data, session, payload) {
  success(data);
  if (!data.sessionId || !data.userInfo?.mobileId || !data.userInfo?.clientId || !data.userInfo?.cif)
    throw new BankingError("api_invalid", 502);
  return {
    state: "authenticated",
    accountNumber: payload.accountNumber,
    session: {
      ...session,
      apiMode: mode,
      accountNumber: payload.accountNumber,
      sessionId: data.sessionId,
      mobileId: data.userInfo.mobileId,
      clientId: data.userInfo.clientId,
      cif: data.userInfo.cif
    }
  };
}
function cash(value) {
  return v.amount(String(value ?? "").replace(/,/g, ""), true);
}
function transaction(row) {
  if (!["+", "-"].includes(row.CD)) throw new BankingError("api_invalid", 502);
  const [day, month, year] = String(row.TransactionDate || "").split("/");
  const time = String(row.PostingTime || "").padStart(6, "0");
  if (!/^\d{6}$/.test(time)) throw new BankingError("api_invalid", 502);
  const date = v.date(year + "-" + month?.padStart(2, "0") + "-" + day?.padStart(2, "0"));
  return v.transaction({
    transactionId: row.Reference,
    amount: cash(row.Amount),
    direction: row.CD === "+" ? "credit" : "debit",
    description: row.Description || row.Remark || "",
    occurredAt: date + "T" + time.slice(0, 2) + ":" + time.slice(2, 4) + ":" + time.slice(4) + "+07:00"
  });
}
module.exports = request => {
  async function post(settings, payload, session, path, mid, extra = {}) {
    const body = wire.encrypt(
      { ...base(payload, session, mid), ...extra },
      session.keys,
      settings.publicKey || wire.defaultPublicKey
    );
    const response = await request(origin + path, {
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        "accept-language": "vi",
        origin: "https://vcbdigibank.vietcombank.com.vn",
        referer: "https://vcbdigibank.vietcombank.com.vn/",
        "x-channel": "Web",
        "x-request-id": Date.now() + crypto.randomBytes(8).toString("hex"),
        "x-lim-id": crypto
          .createHash("sha256")
          .update(payload.username + "6q93-@u9")
          .digest("hex")
      }
    });
    return wire.decrypt(response.data, session.keys);
  }
  async function call(settings, operation, payload) {
    if (operation === "capabilities")
      return {
        operations: ["login", "login-otp", "balance", "transactions", "transfer-prepare", "transfer-confirm"],
        mode,
        liveTest: false
      };
    if (operation === "login") {
      const token = crypto.randomUUID().replace(/-/g, "");
      const response = await request(origin + "/utility-service/v1/captcha/" + token, { binary: true });
      const mime = String(response.headers["content-type"] || "").split(";")[0];
      if (!["image/png", "image/jpeg"].includes(mime) || response.data.length > 80 * 1024)
        throw new BankingError("api_invalid", 502);
      return {
        state: "otp_required",
        session: {
          apiMode: mode,
          keys: wire.pair(),
          captchaToken: token
        },
        challenge: {
          type: "captcha",
          prompt: "Nhập CAPTCHA để đăng nhập Vietcombank.",
          image: "data:" + mime + ";base64," + response.data.toString("base64")
        }
      };
    }
    if (operation === "transfer-status") throw new BankingError("manual_reconcile", 409);
    if (operation === "transfer-cancel") return { state: "cancelled" };
    const session = context(payload);
    if (session.accountNumber && session.accountNumber !== payload.accountNumber)
      throw new BankingError("api_invalid", 502);
    if (operation === "login-otp") {
      if (payload.challenge?.type === "captcha") {
        const result = await post(settings, payload, session, "/authen-service/v1/login", 6, {
          captchaToken: session.captchaToken,
          captchaValue: payload.code,
          checkAcctPkg: "1",
          password: payload.password
        });
        if (String(result?.code) === "20231" && Number(result.mid) === 6 && result.browserToken) {
          const check = success(
            await post(settings, payload, session, "/authen-service/v1/api-3008", 3008, {
              browserToken: result.browserToken
            })
          );
          const tranId = v.text(check.transaction?.tranId, 200);
          const otp = success(
            await post(settings, payload, session, "/authen-service/v1/api-3010", 3010, {
              browserToken: result.browserToken,
              tranId,
              type: 5
            })
          );
          return {
            state: "otp_required",
            session,
            challenge: {
              type: "otp",
              browserToken: result.browserToken,
              tranId: v.text(otp.tranId || tranId, 200),
              value: v.text(otp.challenge || "", 500, false),
              prompt: "Nhập Smart OTP Vietcombank. Mã thử thách: " + (otp.challenge || "")
            }
          };
        }
        return authenticated(result, session, payload);
      }
      if (payload.challenge?.type !== "otp") throw new BankingError("login_again", 409);
      const result = await post(settings, payload, session, "/authen-service/v1/api-3011", 3011, {
        browserToken: payload.challenge.browserToken,
        tranId: payload.challenge.tranId,
        challenge: payload.challenge.value,
        otp: payload.code
      });
      const connected = authenticated(result, session, payload);
      success(
        await post(settings, payload, connected.session, "/authen-service/v1/api-3009", 3009, {
          browserName: "QuangIT"
        })
      );
      return connected;
    }
    if (operation === "balance" || operation === "refresh") {
      const result = success(
        await post(settings, payload, session, "/bank-service/v1/get-account-detail", 13, {
          accountNo: payload.accountNumber,
          accountType: "D"
        })
      );
      // A successful detail request validates the current VCB session; no invented refresh API.
      const number = result.accountDetail?.accountNo;
      if (number && number !== payload.accountNumber) throw new BankingError("api_invalid", 502);
      const balance = cash(result.accountDetail?.availBalance);
      return operation === "refresh"
        ? { state: "authenticated", session, accountNumber: payload.accountNumber, balance }
        : { balance };
    }
    if (operation === "transactions") {
      const page = payload.cursor ? Number(payload.cursor) : 0;
      if (!Number.isSafeInteger(page) || page < 0 || page > 10000) throw new BankingError();
      const format = value => v.date(value).split("-").reverse().join("/");
      const result = success(
        await post(settings, payload, session, "/bank-service/v1/transaction-history", 14, {
          accountNo: payload.accountNumber,
          accountType: "D",
          fromDate: format(payload.from),
          toDate: format(payload.to),
          pageIndex: page,
          lengthInPage: 20,
          stmtDate: "",
          stmtType: ""
        })
      );
      if (!Array.isArray(result.transactions) || result.transactions.length > 20)
        throw new BankingError("api_invalid", 502);
      return {
        transactions: result.transactions.map(transaction),
        nextCursor: result.transactions.length === 20 ? String(page + 1) : ""
      };
    }
    if (operation === "transfer-prepare") {
      const details = v.transfer(payload.transfer);
      const internal = details.bankCode === "970436";
      const result = success(
        await post(
          settings,
          payload,
          session,
          internal
            ? "/transfer-service/v1/init-internal-transfer"
            : "/napas-service/v1/init-fast-transfer-via-accountno",
          internal ? 16 : 62,
          {
            debitAccountNo: payload.accountNumber,
            creditAccountNo: details.accountNumber,
            creditBankCode: details.bankCode,
            amount: details.amount,
            feeType: "1",
            content: details.description,
            ccyType: "1",
            ...(internal ? { activeTouch: 0 } : {})
          }
        )
      );
      const reference = v.text(result.transaction?.tranId, 200);
      // Require bank-returned recipient details before exposing an OTP confirmation.
      const bankDetails = result.transaction;
      const name = bankDetails.creditAccountName || bankDetails.creditName;
      if (
        !name ||
        bankDetails.creditAccountNo !== details.accountNumber ||
        (bankDetails.creditBankCode && String(bankDetails.creditBankCode) !== details.bankCode) ||
        cash(bankDetails.amount) !== details.amount ||
        name.trim().toLocaleUpperCase("vi") !== details.accountName.trim().toLocaleUpperCase("vi")
      )
        throw new BankingError("recipient_mismatch", 409);
      const otp = success(
        await post(
          settings,
          payload,
          session,
          internal ? "/transfer-service/v1/transfer-gen-otp" : "/napas-service/v1/transfer-gen-otp",
          17,
          { tranId: reference, type: 5 }
        )
      );
      const confirmId = v.text(otp.tranxId || otp.tranId || reference, 200);
      return {
        state: "otp_required",
        reference,
        transfer: details,
        session,
        challenge: {
          type: "otp",
          reference,
          confirmId,
          internal,
          value: v.text(otp.challenge || "", 500, false),
          prompt: "Smart OTP Vietcombank. Mã thử thách: " + (otp.challenge || "")
        }
      };
    }
    if (operation === "transfer-confirm") {
      if (!payload.challenge?.confirmId || payload.challenge.reference !== payload.reference)
        throw new BankingError("api_invalid", 502);
      let result;
      try {
        result = success(
          await post(
            settings,
            payload,
            session,
            payload.challenge.internal
              ? "/transfer-service/v1/transfer-confirm-otp"
              : "/napas-service/v1/transfer-confirm-otp",
            18,
            { tranId: payload.challenge.confirmId, otp: payload.code, challenge: payload.challenge.value }
          )
        );
      } catch {
        throw new BankingError("api_failed", 502);
      }
      const tx = result.transaction;
      if (!tx?.tellerId || !tx?.traceId) throw new BankingError("api_invalid", 502);
      return { state: "confirmed", receipt: v.text(String(tx.tellerId) + " - " + String(tx.traceId), 200) };
    }
    throw new BankingError("unsupported", 409);
  }
  return { call };
};
module.exports.transaction = transaction;
module.exports.success = success;
