/**
 * Real composite utilities.
 * Each id is one installable addon. Members are legacy addon ids used only to build
 * the composite package and migrate existing installations/data namespaces.
 */
const GROUPS = Object.freeze([
  {
    id: "domain-network",
    name: "Domain, DNS & Network",
    members: [
      "domain-dns",
      "ssl-checker",
      "ip-lookup",
      "ping-tcp",
      "http-status",
      "http-headers",
      "port-checker",
      "redirect-tester",
      "subnet-calculator"
    ]
  },
  {
    id: "website-monitor",
    name: "Website Monitor",
    members: ["uptime-monitor", "dns-ssl-monitor"]
  },
  {
    id: "developer-toolbox",
    name: "Developer Toolbox",
    members: [
      "url-codec",
      "json-tools",
      "base64-tools",
      "hash-generator",
      "uuid-generator",
      "password-generator",
      "jwt-decoder",
      "timestamp-converter",
      "cron-expression",
      "regex-tester",
      "code-formatter",
      "markdown-editor",
      "text-tools",
      "user-agent-parser"
    ]
  },
  {
    id: "media-studio",
    name: "Media & QR Studio",
    members: ["image-tools", "favicon-generator", "qr-studio"]
  },
  {
    id: "api-tools",
    name: "API & Email Tools",
    members: ["webhook-tester", "request-builder", "email-tools"]
  },
  {
    id: "website-inspector",
    name: "Website Inspector",
    members: ["meta-checker", "robots-sitemap", "technology-detector", "website-screenshot", "source-viewer"]
  },
  {
    id: "quick-share",
    name: "Quick Share",
    members: ["share-clipboard", "temporary-file-share", "pastebin"]
  }
]);

const BY_ID = new Map(GROUPS.map(group => [group.id, group]));
const BY_MEMBER = new Map(GROUPS.flatMap(group => group.members.map(member => [member, group])));

module.exports = {
  list: () => GROUPS,
  get: id => BY_ID.get(String(id || "")) || null,
  forAddon: id => BY_MEMBER.get(String(id || "")) || null,
  isMember: id => BY_MEMBER.has(String(id || "")),
  ids: () => GROUPS.flatMap(group => group.members)
};
