"use strict";
/** Informational metadata; authorization and the N2 response contract remain authoritative. */
module.exports = function navigation(doc) {
  const ranks = { user: 1, moderator: 2, admin: 3 };
  const role = Object.keys(ranks).find(
    key => ranks[key] === Math.max(ranks[doc.manifest.access] || 3, ranks[doc.access] || 0)
  );
  return {
    version: 1,
    revision: doc.digest,
    routes: [
      {
        path: "/addons/" + encodeURIComponent(doc._id),
        match: "exact",
        methods: ["GET"],
        scope: "appearance",
        layout: "metronic",
        fragment: "negotiated",
        mode: "auto",
        auth: true,
        permission: { minimumRole: role, policy: "addon-and-commerce" }
      },
      ...(doc.manifest.native?.routes || []).map(route => ({
        path: route.prefix,
        match: "prefix",
        methods: "handler",
        scope: "response",
        layout: "response",
        fragment: "response",
        mode: "auto",
        auth: !route.public,
        permission: {
          minimumRole: route.public ? null : role,
          policy: route.public ? "handler" : "addon-and-commerce-and-handler"
        }
      }))
    ]
  };
};

module.exports.changed = () =>
  require("../realtime").emitLocalRoles(["user", "moderator", "admin"], "addons:registry-changed", {});
