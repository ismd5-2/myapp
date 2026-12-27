"use strict";
const { brand } = require("./common");
const { check, commands } = require("./common");
const { can } = require("../adminPermissions");
const observations = require("../mcp/observations");
const mapping = {
  status: "system_overview",
  vps: "vps_health",
  ci: "github_ci_status",
  tasks: "task_summary",
  deploy: "deployment_status",
  backup: "backup_health",
  errors: "task_failures"
};
function allowed(user, bot, name) {
  if (!commands.includes(name) || !bot.actions.includes(name)) return false;
  if (name === "help") return true;
  if (name === "security" || name === "stats")
    return can(user, name === "security" ? "security.read" : "analytics.read");
  return observations.allowed(user, mapping[name]);
}
// Only local intent selection. The question is never sent to an AI provider.
function intent(query, bot) {
  if (/^\/[a-z]+$/.test(query)) return query.slice(1);
  if (!bot.ask || !/^\/ask [^/\n]{1,180}$/.test(query)) return;
  const q = query.toLowerCase().slice(5);
  const choices = [
    ["vps", /vps|máy chủ/],
    ["backup", /backup|sao lưu/],
    ["deploy", /deploy|triển khai/],
    ["ci", /\bci\b|kiểm thử/],
    ["security", /security|phòng thủ|bảo mật/],
    ["errors", /errors?|lỗi/],
    ["tasks", /tasks?|tác vụ/],
    ["stats", /stats|thống kê|trực tuyến/],
    ["status", /status|hệ thống|tình trạng/]
  ];
  return choices.find(([, p]) => p.test(q))?.[0] || "help";
}
async function answer(user, bot, name) {
  check(allowed(user, bot, name));
  const vi = bot.language === "vi",
    prefix = brand() + " · /" + name + "\n";
  if (name === "help")
    return (
      prefix +
      commands
        .filter(k => allowed(user, bot, k))
        .map(k => "/" + k)
        .join(" ")
    );
  if (name === "security") return prefix + require("../securityDefense").snapshot().state.level;
  if (name === "stats")
    return prefix + (vi ? "Đang trực tuyến " : "Online ") + require("../analytics").onlineSnapshot().visitors;
  const spec = observations.tools[mapping[name]];
  const result = spec.outputSchema.parse(await spec.read(user, spec.inputSchema.parse({}), Date.now()));
  const labels = vi
    ? {
        ready: "Sẵn sàng",
        stale: "Dữ liệu cũ",
        active: "Đang hoạt động",
        total: "Tổng",
        failed: "Lỗi",
        failed24h: "Lỗi 24 giờ",
        olderThan24h: "Quá 24 giờ",
        latest: "Gần nhất"
      }
    : {
        ready: "Ready",
        stale: "Stale",
        active: "Active",
        total: "Total",
        failed: "Failed",
        failed24h: "Failed in 24 hours",
        olderThan24h: "Older than 24 hours",
        latest: "Latest"
      };
  if (result.items) {
    if (name === "errors")
      return prefix + (vi ? "Số lỗi gần đây " : "Recent failures ") + result.items.length + (result.limited ? "+" : "");
    const row = result.items[0];
    return prefix + (row ? row.status + (row.stale ? " · " + labels.stale : "") : vi ? "Chưa có dữ liệu" : "No data");
  }
  return (
    prefix +
    Object.entries(labels)
      .filter(([key]) => result[key] != null)
      .map(([key, label]) => {
        const v = result[key];
        return label + " " + (typeof v === "boolean" ? (v ? (vi ? "Có" : "Yes") : vi ? "Không" : "No") : String(v));
      })
      .join(" · ")
  );
}
module.exports = { intent, allowed, answer };
