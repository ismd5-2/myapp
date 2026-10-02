/**
 * User-facing utility groups.
 * Component addons stay isolated/installable, while the UI exposes a smaller set of
 * grouped utilities so related tools can be used from one place.
 */
const GROUPS = Object.freeze([
  {
    id: "domain-network",
    name: "Domain, DNS & Network",
    description: "Tra cứu domain/DNS, SSL, IP, HTTP, redirect, TCP/port và subnet trong một nơi.",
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
    ],
    combined: "domain-scan"
  },
  {
    id: "website-monitor",
    name: "Website Monitor",
    description: "Theo dõi uptime, DNS và SSL, lịch sử thay đổi và cảnh báo.",
    members: ["uptime-monitor", "dns-ssl-monitor"]
  },
  {
    id: "developer-toolbox",
    name: "Developer Toolbox",
    description:
      "Bộ công cụ URL, JSON, Base64, hash, UUID, mật khẩu, JWT, thời gian, cron, regex, format code, Markdown, text và User-Agent.",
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
    description: "Xử lý ảnh, tạo favicon và tạo/quản lý QR trong cùng một tiện ích.",
    members: ["image-tools", "favicon-generator", "qr-studio"]
  },
  {
    id: "api-tools",
    name: "API & Email Tools",
    description: "Webhook Tester, Mini Postman/Request Builder và kiểm tra DNS email.",
    members: ["webhook-tester", "request-builder", "email-tools"]
  },
  {
    id: "website-inspector",
    name: "Website Inspector",
    description: "Kiểm tra Meta/OG, robots/sitemap, công nghệ, screenshot và source website.",
    members: ["meta-checker", "robots-sitemap", "technology-detector", "website-screenshot", "source-viewer"],
    combined: "website-scan"
  },
  {
    id: "quick-share",
    name: "Quick Share",
    description: "Chia sẻ clipboard, file tạm và paste/code với link tùy chỉnh, mật khẩu và thời hạn.",
    members: ["share-clipboard", "temporary-file-share", "pastebin"]
  },
  {
    id: "internet-dashboard",
    name: "Internet Toolbox",
    description: "Dashboard tìm kiếm, yêu thích và lịch sử sử dụng các tiện ích Internet.",
    members: ["internet-toolbox"]
  }
]);

const BY_ID = new Map(GROUPS.map(group => [group.id, group]));
const BY_MEMBER = new Map(GROUPS.flatMap(group => group.members.map(member => [member, group])));

function get(id) {
  return BY_ID.get(String(id || "")) || null;
}

function forAddon(id) {
  return BY_MEMBER.get(String(id || "")) || null;
}

function isMember(id) {
  return BY_MEMBER.has(String(id || ""));
}

function ids() {
  return GROUPS.flatMap(group => group.members);
}

module.exports = {
  list: () => GROUPS,
  get,
  forAddon,
  isMember,
  ids
};
