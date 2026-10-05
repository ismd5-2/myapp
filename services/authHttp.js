const AppError = require("./appError");
// Only callers with fixed provider endpoints use this helper. Never expose provider bodies or URLs.
async function json(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, { ...options, redirect: "error", signal: controller.signal });
    if (!response.ok) throw new Error("provider");
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 65536) {
        await reader.cancel();
        throw new Error("size");
      }
      chunks.push(Buffer.from(value));
    }
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("shape");
    return data;
  } catch {
    throw new AppError(503, "login_methods.provider_unavailable");
  } finally {
    clearTimeout(timer);
  }
}
module.exports = { json };
