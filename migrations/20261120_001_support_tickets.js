module.exports = {
  id: "20261120_001_support_tickets",
  description: "Create indexes for support tickets, private image storage and verified guest sessions",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up() {
    for (const name of ["SupportTicket", "SupportAttachment", "SupportAccess"]) {
      await require("../models/" + name).createIndexes();
    }
  },
  async down() {
    // Rollback preserves support records and indexes.
  }
};
