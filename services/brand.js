"use strict";

// Keep administrators' custom display names intact. The former product
// default can still be present in a database or an existing .env file.
function displayName(value = "ISMD5") {
  return typeof value === "string" && /^quangit$/i.test(value.trim()) ? "ISMD5" : value;
}

module.exports = { displayName };
