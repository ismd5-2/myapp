const MAX_FINGERPRINTS = 200;
const reports = new Map();

function cleanText(value, max = 220) {
  return String(value || "")
    .replace(/[\r\n\t]/g, " ")
    .trim()
    .slice(0, max);
}

function safeUrl(value) {
  const raw = cleanText(value, 500);
  if (!raw) return "";
  if (["inline", "eval", "data", "blob"].includes(raw)) return raw;
  try {
    const url = new URL(raw, "http://local.invalid");
    if (url.origin === "http://local.invalid") return url.pathname;
    return `${url.origin}${url.pathname}`;
  } catch {
    return raw.split(/[?#]/)[0].slice(0, 220);
  }
}

function normalizeOne(input = {}) {
  const report = input["csp-report"] || input.body || input;
  if (!report || typeof report !== "object") return null;

  const item = {
    document: safeUrl(report["document-uri"] || report.documentURL || report.documentUri),
    directive: cleanText(report["effective-directive"] || report.effectiveDirective || report["violated-directive"]),
    blocked: safeUrl(report["blocked-uri"] || report.blockedURL || report.blockedUri),
    source: safeUrl(report["source-file"] || report.sourceFile),
    disposition: cleanText(report.disposition || "enforce", 32),
    statusCode: Number(report["status-code"] || report.statusCode || 0) || 0,
    line: Number(report["line-number"] || report.lineNumber || 0) || 0,
    column: Number(report["column-number"] || report.columnNumber || 0) || 0
  };

  if (!item.directive) item.directive = "unknown";
  return item;
}

function normalizeMany(payload) {
  const values = Array.isArray(payload) ? payload : [payload];
  return values.map(normalizeOne).filter(Boolean).slice(0, 20);
}

function fingerprint(item) {
  return [item.disposition, item.directive, item.blocked, item.document].join("|");
}

function evictOldest() {
  if (reports.size < MAX_FINGERPRINTS) return;
  let oldestKey = "";
  let oldest = Infinity;
  for (const [key, item] of reports) {
    const value = new Date(item.lastSeenAt).getTime();
    if (value < oldest) {
      oldest = value;
      oldestKey = key;
    }
  }
  if (oldestKey) reports.delete(oldestKey);
}

function record(payload) {
  const now = new Date().toISOString();
  const accepted = [];

  for (const item of normalizeMany(payload)) {
    const key = fingerprint(item);
    const current = reports.get(key);
    if (!current) evictOldest();

    const next = current
      ? { ...current, count: current.count + 1, lastSeenAt: now }
      : { ...item, count: 1, firstSeenAt: now, lastSeenAt: now };

    reports.set(key, next);
    accepted.push({
      ...next,
      shouldLog: next.count === 1 || (next.count & (next.count - 1)) === 0
    });
  }

  return accepted;
}

function snapshot() {
  const items = [...reports.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return String(b.lastSeenAt).localeCompare(String(a.lastSeenAt));
  });

  return {
    fingerprints: items.length,
    violations: items.reduce((sum, item) => sum + item.count, 0),
    items: items.slice(0, 50)
  };
}

function clear() {
  reports.clear();
}

module.exports = { record, snapshot, clear, normalizeMany, safeUrl };
