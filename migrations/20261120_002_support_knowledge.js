"use strict";

module.exports = {
  id: "20261120_002_support_knowledge",
  description: "Initialize the support knowledge base for administrator edits",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up() {
    await require("../models/SupportKnowledge").createIndexes();
  },
  async down() {
    // Keep published help content when rolling back.
  }
};
