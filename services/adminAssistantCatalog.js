/** The model can propose these identifiers; it cannot execute them. */
const ids = Object.freeze(["cache_rebuild", "cache_reconnect", "restart_tts"]);
const tool = Object.freeze({
  type: "function",
  name: "propose_admin_action",
  description:
    "Propose one allowlisted operation for an administrator to preview and explicitly confirm. This does not execute anything.",
  strict: true,
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ids },
      reason: { type: "string", description: "Short explanation based on current evidence; do not include secrets." }
    },
    required: ["action", "reason"]
  }
});
module.exports = { ids, tool };
