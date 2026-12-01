/**
 * Các tác vụ dọn dẹp dữ liệu cũ (log, email, analytics, backup).
 */
const AuditLog = require("../models/AuditLog");
const EmailLog = require("../models/EmailLog");
const SystemLog = require("../models/SystemLog");
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const backup = require("./backup");

function retentionDays(value, fallback = 30) {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : fallback;
}

function cutoff(days) {
  return new Date(Date.now() - retentionDays(days) * 24 * 60 * 60 * 1000);
}

async function backups(days = 30) {
  return backup.removeOlderThan(retentionDays(days));
}

async function audit(days = 90) {
  const before = cutoff(days);
  const result = await AuditLog.deleteMany(require("./retention").journalFilter("createdAt", before));
  return { deleted: result.deletedCount || 0, before };
}

async function analytics(days = 90) {
  const before = cutoff(days);
  const [visits, sessions, visitors] = await Promise.all([
    Visit.deleteMany({ createdAt: { $lt: before } }),
    Session.deleteMany({ lastActivity: { $lt: before } }),
    Visitor.deleteMany({ lastSeen: { $lt: before } })
  ]);
  return {
    deleted: {
      visits: visits.deletedCount || 0,
      sessions: sessions.deletedCount || 0,
      visitors: visitors.deletedCount || 0
    },
    before
  };
}

async function emails(days = 90) {
  const before = cutoff(days);
  const result = await EmailLog.deleteMany({ createdAt: { $lt: before } });
  const sharedContentDeleted = await require("./emailContent").cleanup(before);
  return { deleted: result.deletedCount || 0, sharedContentDeleted, before };
}
async function systemLogs(days = 90) {
  const before = cutoff(days);
  const result = await SystemLog.deleteMany(require("./retention").journalFilter("time", before));
  return { deleted: result.deletedCount || 0, before };
}
module.exports = { retentionDays, cutoff, backups, audit, analytics, emails, systemLogs };
