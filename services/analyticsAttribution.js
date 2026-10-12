const Account = require("../models/AffiliateAccount"),
  User = require("../models/User");
const text = (v, n = 160) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const kinds = ["affiliate", "google", "facebook", "zalo", "direct", "other", "internal", "unknown"];
const domains = {
  google: [
    "google.com",
    "google.com.vn",
    "google.co.uk",
    "google.com.au",
    "google.co.jp",
    "google.de",
    "google.fr",
    "google.ca",
    "google.co.in",
    "google.co.kr",
    "google.com.sg"
  ],
  facebook: ["facebook.com", "fb.com", "fb.me"],
  zalo: ["zalo.me", "zaloapp.com"]
};
function url(value) {
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) ? u : null;
  } catch {
    return null;
  }
}
function sanitizeReferer(value) {
  const u = url(value);
  return u ? (u.origin + u.pathname).slice(0, 600) : "";
}
function hostKind(host) {
  for (const [kind, roots] of Object.entries(domains))
    if (roots.some(root => host === root || host.endsWith("." + root))) return kind;
  return "other";
}
function classify(
  { referer = "", host = "", protocol = "https", query = {}, path = "/", fetchSite = "" } = {},
  legacy = false
) {
  const observedAt = new Date(),
    ref = url(referer),
    own = url(protocol + "://" + host);
  const source = text(query.utm_source, 100).toLowerCase(),
    medium = text(query.utm_medium, 100),
    campaign = text(query.utm_campaign, 160);
  const common = { observedAt, entryPath: text(path, 500), host: "", medium, campaign };
  if (source)
    return {
      ...common,
      kind: ["google", "facebook", "zalo"].includes(source) ? source : source === "fb" ? "facebook" : "other",
      campaignSource: source,
      evidence: "campaign"
    };
  if (text(query.gclid, 500) || text(query.fbclid, 500))
    return { ...common, kind: text(query.gclid, 500) ? "google" : "facebook", evidence: "click_id" };
  if (ref) {
    if (own && ref.origin === own.origin)
      return { ...common, kind: "internal", evidence: legacy ? "legacy" : "internal", host: ref.hostname };
    return {
      ...common,
      kind: hostKind(ref.hostname.toLowerCase()),
      evidence: "referer",
      host: ref.hostname.toLowerCase()
    };
  }
  if (referer) return { ...common, kind: "unknown", evidence: "invalid_referer" };
  return {
    ...common,
    kind: legacy ? "unknown" : "direct",
    evidence: legacy ? "legacy" : fetchSite === "none" ? "navigation_without_referer" : "no_referer"
  };
}
async function resolve(input) {
  const match = /^\/r\/([a-f0-9]{24})$/.exec(input.path || "");
  if (match) {
    const account = await Account.findOne({ code: match[1] }).select("user code").lean();
    if (account) {
      const user = await User.findById(account.user).select("name username").lean();
      if (user)
        return {
          kind: "affiliate",
          evidence: "affiliate_link",
          host: "",
          affiliateUserId: String(account.user),
          affiliateCode: account.code,
          affiliateName: text(user.name || user.username),
          observedAt: new Date(),
          entryPath: input.path,
          medium: "",
          campaign: ""
        };
    }
  }
  return classify(input);
}
function acquire(candidate, previous, input) {
  if (
    previous?.kind === "affiliate" &&
    input.path === "/auth/register" &&
    new Date(candidate.observedAt || Date.now()).getTime() - new Date(previous.observedAt).getTime() < 10000
  )
    return previous;
  if (candidate.kind === "internal" || (candidate.kind === "direct" && input.fetchSite !== "none"))
    return previous || { ...candidate, kind: candidate.kind === "internal" ? "unknown" : "direct" };
  return candidate;
}
function historical(visit) {
  if (visit.source?.kind && kinds.includes(visit.source.kind)) return visit.source;
  const value = classify(
    {
      referer: visit.referer || "",
      host: visit.host || "",
      protocol: visit.protocol || "https",
      path: visit.path || "/"
    },
    true
  );
  if (value.kind === "internal") value.kind = "unknown";
  return value;
}
module.exports = { kinds, classify, resolve, acquire, historical, sanitizeReferer };
