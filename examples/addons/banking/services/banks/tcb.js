"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const v = require("../validation");
const { BankingError } = v;
const origin = "https://onlinebanking.techcombank.com.vn";
const mode = "direct-v1";
function browserUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (url.hostname === "techcombank.com.vn" || url.hostname.endsWith(".techcombank.com.vn"))
    );
  } catch {
    return false;
  }
}
function safeToken(value) {
  if (typeof value !== "string" || !value || value.length > 16000 || /[\r\n;]/.test(value))
    throw new BankingError("api_invalid", 502);
  return value;
}
function choose(rows, accountNumber) {
  if (!Array.isArray(rows)) throw new BankingError("api_invalid", 502);
  const found = rows.filter(row =>
    [row.BBAN, row.bban, row.accountNumber, row.IBAN, row.iban].some(value => value === accountNumber)
  );
  if (found.length !== 1 || !found[0].id) throw new BankingError("account_mismatch", 409);
  return found[0];
}
function transaction(row, arrangementId) {
  if (row.arrangementId !== arrangementId || !["CRDT", "DBIT"].includes(row.creditDebitIndicator))
    throw new BankingError("account_mismatch", 409);
  return v.transaction({
    transactionId: row.reference || row.id,
    amount: row.transactionAmountCurrency?.amount,
    direction: row.creditDebitIndicator === "CRDT" ? "credit" : "debit",
    description: row.description || "",
    occurredAt: row.creationTime || row.bookingDate
  });
}
module.exports = (request, options = {}) => {
  const sessions = new Map();
  let stopped = false,
    starting = 0;
  const executablePath = process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser";
  async function close(key) {
    const item = sessions.get(key);
    if (!item) return;
    sessions.delete(key);
    clearTimeout(item.timer);
    await item.browser.close().catch(() => {});
  }
  async function cancel(accountId) {
    for (const [key, item] of sessions) if (item.accountId === accountId) await close(key);
  }
  async function capture(item) {
    if (!browserUrl(item.page.url()) || !item.page.url().startsWith(origin + "/")) return null;
    const data = await item.page.evaluate(() => ({
      accessToken: sessionStorage.getItem("access_token"),
      refreshToken: sessionStorage.getItem("refresh_token")
    }));
    if (!data.accessToken) return null;
    const cookies = await item.page.browserContext().cookies();
    const cookie = cookies
      .filter(row => browserUrl("https://" + row.domain.replace(/^\./, "")))
      .map(row => row.name + "=" + row.value)
      .join("; ");
    if (/[\r\n]/.test(cookie) || cookie.length > 16000) throw new BankingError("api_invalid", 502);
    return {
      apiMode: mode,
      accountNumber: item.accountNumber,
      accessToken: safeToken(data.accessToken),
      refreshToken: data.refreshToken ? safeToken(data.refreshToken) : "",
      cookie
    };
  }
  async function poll(key, payload) {
    const item = sessions.get(key);
    if (!item || item.accountId !== payload.accountId || item.ownerId !== payload.ownerId)
      throw new BankingError("expired", 409);
    if (item.expiresAt < Date.now()) {
      await close(key);
      throw new BankingError("expired", 409);
    }
    for (let i = 0; i < 10; i++) {
      if (stopped || !sessions.has(key)) throw new BankingError("expired", 409);
      const session = await capture(item);
      if (session) {
        await close(key);
        return { state: "authenticated", session, accountNumber: payload.accountNumber };
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return {
      state: "otp_required",
      session: { apiMode: mode },
      challenge: {
        type: "approval",
        id: key,
        expiresIn: Math.max(1, Math.ceil((item.expiresAt - Date.now()) / 1000)),
        prompt: "Xác nhận đăng nhập trên ứng dụng Techcombank, rồi bấm Tôi đã xác nhận."
      }
    };
  }
  function session(payload) {
    if (payload.session?.apiMode !== mode || payload.session.accountNumber !== payload.accountNumber)
      throw new BankingError("login_again", 409);
    safeToken(payload.session.accessToken);
    return payload.session;
  }
  async function get(path, state) {
    return request(origin + path, {
      headers: {
        cookie: "Authorization=" + safeToken(state.accessToken),
        referer: origin + "/"
      }
    });
  }
  async function summary(payload, state) {
    const response = await get(
      "/api/arrangement-manager/client-api/v2/productsummary/context/arrangements?" +
        "businessFunction=Product%20Summary&resourceName=Product%20Summary&privilege=view&productKindName=Current%20Account&size=200",
      state
    );
    return choose(response.data, payload.accountNumber);
  }
  async function call(settings, operation, payload) {
    if (operation === "capabilities") {
      if (!options.launch) {
        try {
          await fs.access(executablePath, fs.constants.X_OK);
        } catch {
          throw new BankingError("browser_required", 409);
        }
      }
      return { operations: ["login", "login-otp", "refresh", "balance", "transactions"], mode, liveTest: false };
    }
    if (operation === "login") {
      await cancel(payload.accountId);
      if (stopped) throw new BankingError("disabled", 503);
      if (sessions.size + starting >= 3) throw new BankingError("busy", 409);
      if (!payload.password) throw new BankingError("password_required", 400);
      starting++;
      let browser, key;
      try {
        const launch = options.launch || (await import("puppeteer-core")).launch;
        browser = await launch({
          executablePath,
          headless: true,
          timeout: 30000,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
        });
        if (stopped) throw new BankingError("disabled", 503);
        const page = await browser.newPage();
        page.setDefaultTimeout(30000);
        page.setDefaultNavigationTimeout(30000);
        await page.setRequestInterception(true);
        page.on("request", req => {
          const allowed = browserUrl(req.url()) || /^(data:|about:blank)/.test(req.url());
          (allowed ? req.continue() : req.abort()).catch(() => {});
        });
        key = crypto.randomUUID();
        const item = {
          browser,
          page,
          accountId: payload.accountId,
          ownerId: payload.ownerId,
          accountNumber: payload.accountNumber,
          expiresAt: Date.now() + 180000
        };
        sessions.set(key, item);
        item.timer = setTimeout(() => close(key), 180000);
        item.timer.unref?.();
        await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#username");
        await page.type("#username", payload.username);
        await page.type("#password", payload.password);
        await page.click("#kc-login");
        return await poll(key, payload);
      } catch (error) {
        if (key) await close(key);
        else await browser?.close().catch(() => {});
        throw error instanceof BankingError ? error : new BankingError("browser_login_failed", 502);
      } finally {
        starting--;
      }
    }
    if (operation === "login-otp") {
      if (payload.challenge?.type !== "approval") throw new BankingError("login_again", 409);
      return poll(payload.challenge.id, payload);
    }
    const state = session(payload);
    if (operation === "refresh") {
      if (!state.refreshToken) throw new BankingError("login_again", 409);
      const response = await request(
        "https://identity-tcb.techcombank.com.vn/auth/realms/backbase/protocol/openid-connect/token",
        {
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: safeToken(state.refreshToken),
            client_id: "tcb-web-client"
          }).toString(),
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin,
            referer: origin + "/",
            ...(state.cookie ? { cookie: state.cookie } : {})
          }
        }
      );
      const next = {
        ...state,
        accessToken: safeToken(response.data.access_token),
        refreshToken: safeToken(response.data.refresh_token),
        cookie: ""
      };
      return { state: "authenticated", session: next, accountNumber: payload.accountNumber };
    }
    if (operation === "balance") {
      const account = await summary(payload, state);
      const detail = await get(
        "/api/arrangement-manager/client-api/v2/arrangements/" +
          encodeURIComponent(account.id) +
          "?maskIndicator=false&isPullLatestBalance=true",
        state
      );
      return { balance: v.amount(detail.data.availableBalance, true) };
    }
    if (operation === "transactions") {
      const account = await summary(payload, state);
      const detail = await get(
        "/api/arrangement-manager/client-api/v2/arrangements/" +
          encodeURIComponent(account.id) +
          "?maskIndicator=false&isPullLatestBalance=true",
        state
      );
      const cookies = detail.headers["set-cookie"] || [];
      const xsrf = cookies
        .find(row => row.startsWith("XSRF-TOKEN="))
        ?.split(";")[0]
        .slice(11);
      if (!xsrf || /[\r\n;]/.test(xsrf)) throw new BankingError("api_invalid", 502);
      await request(origin + "/api/sync-dis/client-api/v1/transactions/refresh/arrangements", {
        body: JSON.stringify({ externalArrangementIds: [payload.accountNumber] }),
        headers: {
          "content-type": "application/json",
          origin,
          referer: origin + "/",
          cookie: "XSRF-TOKEN=" + xsrf + ";Authorization=" + safeToken(state.accessToken),
          "x-xsrf-token": xsrf
        }
      });
      const offset = payload.cursor ? Number(payload.cursor) : 0;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) throw new BankingError();
      const query = new URLSearchParams({
        arrangementId: account.id,
        bookingDateGreaterThan: v.date(payload.from),
        bookingDateLessThan: v.date(payload.to),
        from: String(offset),
        size: "200"
      });
      const response = await get("/api/transaction-manager/client-api/v2/transactions?" + query, state);
      if (!Array.isArray(response.data) || response.data.length > 200) throw new BankingError("api_invalid", 502);
      const rows = response.data.filter(row => row.state === "COMPLETED");
      return {
        transactions: rows.map(row => transaction(row, account.id)),
        nextCursor: response.data.length === 200 ? String(offset + 200) : ""
      };
    }
    throw new BankingError("unsupported", 409);
  }
  return {
    call,
    cancel,
    async stop() {
      stopped = true;
      await Promise.all([...sessions.keys()].map(close));
    }
  };
};
module.exports.browserUrl = browserUrl;
module.exports.choose = choose;
module.exports.transaction = transaction;
