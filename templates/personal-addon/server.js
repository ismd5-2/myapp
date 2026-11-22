"use strict";

exports.handle = async request => {
  const { text, mode = "upper" } = request.body || {};
  if (typeof text !== "string" || text.length > 2000 || !["upper", "lower"].includes(mode)) {
    return { error: "INVALID_INPUT" };
  }
  return { text: mode === "upper" ? text.toUpperCase() : text.toLowerCase() };
};
