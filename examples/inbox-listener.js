"use strict";
// Use one provider function per OAuth registration, shared with the MCP SDK.
// It must persist both rotated tokens atomically before resolving a refresh.
const timers = require("node:timers/promises");
const providers = new WeakMap();
const backoff = [2, 5, 10, 30, 60];

function tokenManager(provider) {
  if (providers.has(provider)) return providers.get(provider);
  let pending, current, expiresAt;
  async function read(refresh) {
    const result = await provider({ refresh });
    const token = typeof result === "string" ? result : result?.access_token;
    if (!token) throw Error("Missing OAuth token");
    if (token !== current || refresh) {
      current = token;
      expiresAt = Number(result.expiresAt) || Date.now() + Number(result.expires_in ?? 300) * 1000;
    }
    return token;
  }
  async function token(rejected) {
    if (pending) {
      const shared = await pending;
      if (!rejected || rejected !== shared) return shared;
    }
    if (rejected && current && current !== rejected) return current;
    if (!pending) {
      const refresh = !!rejected || expiresAt <= Date.now() + 30000;
      pending = read(refresh)
        .then(value => (!refresh && expiresAt <= Date.now() + 30000 ? read(true) : value))
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  }
  providers.set(provider, token);
  return token;
}

function retryDelay(attempt, header) {
  const seconds = Number(header);
  const requested = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Math.max(backoff[Math.min(attempt, backoff.length - 1)] * 1000, requested || 0);
}

function invalidGrant(error) {
  return error?.code === "invalid_grant" || error?.message === "invalid_grant";
}

function httpStatus(error) {
  if (invalidGrant(error) || error?.name === "UnauthorizedError") return 401;
  const status = error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.code;
  if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
}

function listener(
  channel,
  kind,
  { origin, getAccessToken, signal = new AbortController().signal, onError = () => {} }
) {
  const url = new URL("/mcp/" + channel + "/events/wait", origin);
  if (url.protocol !== "https:" || url.username || url.password) throw Error("Expected a trusted HTTPS origin");
  const heartbeat = new URL("/mcp/" + channel + "/inbox/status?kind=" + kind, url);
  const token = tokenManager(getAccessToken);
  let attempts = 0;
  let lastBearer;

  async function request(target, stop, processing = false) {
    let rejected;
    for (;;) {
      const bearer = await token(rejected);
      lastBearer = bearer;
      stop.throwIfAborted();
      const headers = { Authorization: "Bearer " + bearer, Accept: "application/json" };
      if (processing) headers["X-MCP-Processing"] = "1";
      const response = await fetch(target, { headers, redirect: "error", signal: stop });
      if (response.ok) return { status: response.status, page: await response.json() };
      await response.body?.cancel();
      if (response.status !== 401 || rejected)
        return { status: response.status, retryAfter: response.headers.get("retry-after") };
      rejected = bearer;
    }
  }

  async function retry(error, header) {
    await onError(error);
    try {
      await timers.setTimeout(retryDelay(attempts++, header), undefined, { signal });
    } catch (failure) {
      if (!signal.aborted) throw failure;
    }
  }

  async function wait(deadlineMs, reconcileOnTimeout = false) {
    let interrupted = false;
    for (;;) {
      if (signal.aborted) return { stopped: true };
      const deadline = AbortSignal.timeout(deadlineMs);
      let result;
      try {
        result = await request(url, AbortSignal.any([signal, deadline]));
      } catch (error) {
        if (signal.aborted) return { stopped: true };
        if (httpStatus(error) === 401) return { status: 401 };
        if (deadline.aborted && reconcileOnTimeout) return { timedOut: true, interrupted };
        interrupted = true;
        await retry(error);
        continue;
      }
      if (result.status !== 429 && result.status < 500) {
        attempts = 0;
        return { ...result, interrupted };
      }
      interrupted = true;
      await retry(Error("Inbox wait HTTP " + result.status), result.retryAfter);
    }
  }

  async function processPage(work) {
    const controller = new AbortController();
    const stop = AbortSignal.any([signal, controller.signal]);
    let timer;
    async function beat() {
      let next = 30000;
      try {
        const result = await request(heartbeat, AbortSignal.any([stop, AbortSignal.timeout(5000)]), true);
        if ([401, 403].includes(result.status))
          controller.abort(Object.assign(Error("Inbox authorization lost"), { status: result.status }));
        if (result.retryAfter) next = Math.max(next, retryDelay(0, result.retryAfter));
      } catch (error) {
        if ([401, 403].includes(httpStatus(error))) controller.abort(error);
        else if (!stop.aborted) await onError(error);
      } finally {
        if (!stop.aborted) timer = setTimeout(beat, next);
      }
    }
    timer = setTimeout(beat, 30000);
    const watchdog = setTimeout(() => {
      const error = Error("Inbox processing timed out");
      error.retryable = true;
      controller.abort(error);
    }, 300000);
    const cancelled = Promise.withResolvers();
    const abort = () => cancelled.reject(stop.reason);
    try {
      stop.throwIfAborted();
      stop.addEventListener("abort", abort, { once: true });
      await Promise.race([work(stop), cancelled.promise]);
      stop.throwIfAborted();
    } finally {
      stop.removeEventListener("abort", abort);
      clearTimeout(timer);
      clearTimeout(watchdog);
      controller.abort();
    }
  }

  // Only retry idempotent operations. The provider's send path has its own receipts.
  async function safeCall(operation, stop) {
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      stop.throwIfAborted();
      const rejected = lastBearer;
      try {
        return await operation();
      } catch (error) {
        const status = httpStatus(error);
        if (status === 401 && !invalidGrant(error) && !renewed && rejected) {
          renewed = true;
          lastBearer = await token(rejected);
          continue;
        }
        if (status === 401 || status === 403) throw error;
        const network = ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_SOCKET"].includes(
          error.cause?.code || error.code
        );
        if (!network && !error.retryable && status !== 429 && !(status >= 500)) throw error;
        await onError(error);
        const retryAfter = error.retryAfter ?? (error.headers ?? error.response?.headers)?.get?.("retry-after");
        await timers.setTimeout(retryDelay(attempt, retryAfter), undefined, { signal: stop });
      }
    }
  }
  return { url, wait, retry, processPage, safeCall, signal };
}

module.exports = { listener, tokenManager, retryDelay, httpStatus };
