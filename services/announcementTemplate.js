const editorPolicy = require("./adminEditorPolicy");
const { fork } = require("node:child_process");
const path = require("node:path");
const ejs = require("ejs");
const crypto = require("node:crypto");
const cache = require("./cache");
const NAMESPACE = "announcement-template";
cache.configure(NAMESPACE, { ttlMs: 15000, maxEntries: 20 });
const pending = new Map();
let active = 0;
const i18n = require("./i18n");
const AppError = require("./appError");
const MAX_CONTENT = 64000;
function validate(source) {
  if (typeof source !== "string" || source.length > editorPolicy.cap(MAX_CONTENT))
    throw new AppError(400, "admin.site_announcement_invalid");
  try {
    ejs.compile(source, { client: true });
  } catch {
    throw new AppError(400, "announcement_template.invalid");
  }
}
function render(source, lang = "vi") {
  validate(source);
  const messages = i18n.bundle(lang);
  const site = { name: String(globalThis.configs?.app_name || process.env.APP_NAME || "Application") };
  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify({ source, lang, messages, site, unlimited: editorPolicy.unlimited() }))
    .digest("hex");
  const cached = cache.get(NAMESPACE, key);
  if (cached) return Promise.resolve(cached);
  if (pending.has(key)) return pending.get(key);
  if (active >= 2) return Promise.reject(new AppError(503, "announcement_template.busy"));
  active++;
  const promise = new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, "announcementTemplateWorker.js"), [], {
      env: { NODE_ENV: "production" },
      execArgv: ["--max-old-space-size=64"],
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    let settled = false;
    const finish = (error, html) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.kill("SIGKILL");
      error ? reject(new AppError(400, "announcement_template.invalid")) : resolve(html);
    };
    const timeout = setTimeout(() => finish(true), 1500);
    child.on("error", () => finish(true));
    child.on("exit", () => finish(true));
    child.on("message", result => finish(result.error, result.html));
    child.send({ source, lang, messages, site, unlimited: editorPolicy.unlimited() });
  })
    .then(html => {
      cache.set(NAMESPACE, key, html);
      return html;
    })
    .finally(() => {
      active--;
      pending.delete(key);
    });
  pending.set(key, promise);
  return promise;
}
module.exports = { MAX_CONTENT, validate, render };
