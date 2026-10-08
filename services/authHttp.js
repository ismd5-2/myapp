const AppError = require("./appError");

// Fixed provider targets only. The deadline includes headers and every streamed body chunk.
async function requestJson(url, options = {}, { timeoutMs = 5000, maxBytes = 65536 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader;
  try {
    const response = await fetch(url, { ...options, redirect: "error", signal: controller.signal });
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error("provider_response_too_large");
    reader = response.body?.getReader();
    const chunks = [];
    let length = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maxBytes) throw new Error("provider_response_too_large");
        chunks.push(Buffer.from(value));
      }
    }
    const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, length));
    let data;
    try {
      data = body ? JSON.parse(body) : {};
    } catch {
      throw new Error("provider_invalid_json");
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("provider_invalid_shape");
    return { status: response.status, ok: response.ok, data };
  } catch (error) {
    controller.abort();
    reader?.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function json(url, options = {}) {
  try {
    const result = await requestJson(url, options);
    if (!result.ok) throw new Error("provider");
    return result.data;
  } catch {
    throw new AppError(503, "login_methods.provider_unavailable");
  }
}

module.exports = { json, requestJson };
