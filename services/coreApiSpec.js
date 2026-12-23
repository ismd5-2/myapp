const paths = {};
for (const [path, method, scope, description] of [
  ["/me", "get", "profile.read", "Read your own profile"],
  ["/me", "patch", "profile.write", "Update your own display name"],
  ["/notifyvn", "post", "notifyvn.send", "Send a text notification to your own inbox"],
  ["/notifyvn/fcm", "get", "notifyvn.read", "Get NotifyVN Android client settings"],
  ["/notifyvn/fcm", "put", "notifyvn.read", "Register the current device with its own read key"],
  ["/notifyvn/fcm", "delete", "notifyvn.read", "Remove this device registration"],
  ["/notifyvn/snapshot", "get", "notifyvn.read", "Synchronize after a Firebase signal"],
  ["/notifyvn/events", "get", "notifyvn.read", "Receive recent announcements as server-sent events"],
  ["/notifications", "get", "notifications.read", "Read your own notifications"],
  ["/notifications/{id}/read", "patch", "notifications.write", "Mark your own notification as read"],
  ["/config", "get", "config.read", "Read public website configuration"],
  ["/health", "get", "health.read", "Read system health (requires system.read administration grant)"],
  ["/backups", "get", "backups.read", "List backups (requires backups.read administration grant)"],
  ["/users", "get", "users.read", "List users (requires users.read administration grant)"]
]) {
  paths[path] ||= {};
  paths[path][method] = {
    summary: description,
    "x-required-scope": scope,
    parameters: path.includes("{id}") ? [{ in: "path", name: "id", required: true, schema: { type: "string" } }] : [],
    responses: {
      200: { description: "JSON API envelope: status, code, message, data" },
      401: { description: "Invalid, revoked or expired key" },
      403: { description: "Missing scope or administration grant" },
      429: { description: "Per-key minute quota or global IP limit exceeded; Retry-After and RateLimit headers" },
      503: { description: "Shared quota store unavailable" }
    }
  };
}
for (const operation of [paths["/notifyvn/fcm"].put, paths["/notifyvn/fcm"].delete, paths["/notifyvn/snapshot"].get]) {
  operation.parameters.push({
    in: "header",
    name: "X-NotifyVN-Binding",
    required: true,
    schema: { type: "string", format: "uuid" }
  });
  operation.responses[409] = { description: "Pairing inactive or project changed" };
}
paths["/notifyvn/fcm"].put.requestBody = {
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["projectId", "token"],
        properties: {
          projectId: { type: "string", maxLength: 30 },
          token: { type: "string", minLength: 20, maxLength: 4096, writeOnly: true }
        }
      }
    }
  }
};
paths["/notifyvn"].post.requestBody = {
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["eventId", "message"],
        properties: {
          eventId: {
            type: "string",
            pattern: "^[a-zA-Z0-9._-]{1,80}$",
            description: "Unique per sender, reuse on retry"
          },
          title: { type: "string", minLength: 1, maxLength: 80 },
          message: { type: "string", minLength: 1, maxLength: 350 }
        }
      }
    }
  }
};
paths["/notifyvn"].post.responses[200].description = "Saved to your inbox. data.id is not a playback receipt.";
paths["/notifyvn"].post.responses[400] = { description: "Invalid or sensitive text" };
paths["/notifyvn"].post.responses[409] = { description: "Event ID already used with different text" };
for (const endpoint of ["/notifyvn/events", "/notifyvn/snapshot"]) {
  paths[endpoint].get.parameters.push({
    in: "header",
    name: "Last-Event-ID",
    description: "Use init for pairing, recent for migration, or createdAtMs:objectId to resume.",
    schema: { type: "string", pattern: "^(init|recent|[1-9][0-9]{0,14}:[a-f0-9]{24})$" }
  });
  paths[endpoint].get.responses[400] = { description: "Invalid resume position" };
}
paths["/notifyvn/snapshot"].get.responses[200].description =
  "When resuming, repeat with the returned cursor while more is true. Test items do not advance the cursor.";
paths["/notifyvn/events"].get.responses[200] = {
  description:
    "SSE frames with now and items (id, at, title, message). Unix ms. Last-Event-ID enables id, cursor and more.",
  content: { "text/event-stream": { schema: { type: "string" } } }
};
// Describe the query contract used by the versioned users endpoint.
paths["/users"].get.parameters = [
  { in: "query", name: "page", schema: { type: "integer", minimum: 1, maximum: 100000, default: 1 } },
  { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
  { in: "query", name: "cursor", schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" } },
  {
    in: "query",
    name: "mode",
    schema: { type: "string", enum: ["cursor"] },
    description: "Use mode=cursor to request the first cursor page"
  },
  { in: "query", name: "sort", schema: { type: "string", enum: ["oldest", "newest"], default: "oldest" } },
  { in: "query", name: "q", schema: { type: "string", maxLength: 100 }, description: "Username/name/email prefix" },
  { in: "query", name: "fields", schema: { type: "string" }, description: "Allowlisted comma-separated user fields" },
  {
    in: "query",
    name: "includeTotal",
    schema: { type: "boolean", default: true },
    description: "Cursor mode only: false omits the exact count; legacy pages always include total"
  }
];
paths["/users"].get.responses[400] = { description: "Invalid pagination, filter, fields or includeTotal" };
paths["/me"].patch.requestBody = {
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { name: { type: "string", minLength: 1, maxLength: 200 } },
        required: ["name"]
      }
    }
  }
};
for (const [route, method, summary] of [
  ["/addons", "get", "List enabled addons"],
  ["/addons/{id}/run", "post", "Run an enabled addon worker"],
  ["/addons/ai-voice-studio/voices", "get", "List Kokoro Vietnamese voices"],
  ["/addons/ai-voice-studio/speech", "post", "Generate speech as MP3 or WAV"],
  ["/addons/ai-voice-studio/jobs", "post", "Queue long speech (202); no usage quota, resource admission applies"],
  ["/addons/ai-voice-studio/jobs", "get", "List your retained speech jobs"],
  ["/addons/ai-voice-studio/jobs/{id}", "get", "Read your speech job progress"],
  ["/addons/ai-voice-studio/jobs/{id}/audio", "get", "Stream your completed audio"],
  ["/addons/ai-voice-studio/jobs/{id}/cancel", "post", "Cancel your job between chunks"],
  ["/addons/ai-voice-studio/jobs/{id}/resume", "post", "Resume your retained checkpoint"]
]) {
  paths[route] ||= {};
  paths[route][method] = {
    summary,
    "x-required-scope": "addons.invoke",
    parameters: route.includes("{id}") ? [{ in: "path", name: "id", required: true, schema: { type: "string" } }] : [],
    responses: {
      200: { description: "JSON response or audio/mpeg or audio/wav" },
      401: { description: "Invalid API key" },
      403: { description: "Scope, role or user addon permission denied" },
      404: { description: "Addon not available" },
      503: { description: "TTS service unavailable" }
    }
  };
}
paths["/addons/ai-voice-studio/speech"].post.requestBody = {
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        required: ["input"],
        properties: {
          input: { type: "string", minLength: 1, maxLength: 20000 },
          voice: { type: "string", default: "diem_trinh" },
          speed: { type: "number", default: 1 },
          response_format: { type: "string", enum: ["mp3", "wav"], default: "mp3" }
        }
      }
    }
  }
};
paths["/addons/ai-voice-studio/jobs"].post.requestBody = JSON.parse(
  JSON.stringify(paths["/addons/ai-voice-studio/speech"].post.requestBody)
);
paths["/addons/ai-voice-studio/jobs"].post.requestBody.content["application/json"].schema.properties.input.maxLength =
  200000;
paths["/addons/ai-voice-studio/jobs"].post.responses[202] = { description: "Accepted; data.id identifies your job" };
// Shared OpenAPI response definitions describe the existing envelope without changing runtime JSON.
const envelope = {
  type: "object",
  required: ["status", "code", "message", "data"],
  properties: {
    status: { type: "boolean", enum: [true] },
    code: { type: "integer", enum: [200] },
    message: { type: "string" },
    data: { type: "object", additionalProperties: true }
  }
};
const schemas = {
  SuccessEnvelope: envelope,
  ErrorEnvelope: {
    type: "object",
    required: ["status", "code", "message", "data"],
    properties: {
      status: { type: "boolean", enum: [false] },
      code: { type: "integer", minimum: 400, maximum: 599 },
      message: { type: "string" },
      messageKey: { type: "string", nullable: true },
      data: { type: "object", nullable: true, enum: [null] }
    }
  },
  AcceptedJobEnvelope: {
    allOf: [
      { ...envelope, properties: { ...envelope.properties, code: { type: "integer", enum: [202] } } },
      {
        properties: {
          data: { type: "object", required: ["id"], properties: { id: { type: "string" }, status: { type: "string" } } }
        }
      }
    ]
  },
  UsersPageEnvelope: {
    allOf: [
      envelope,
      {
        properties: {
          data: {
            type: "object",
            required: ["page", "limit", "items"],
            properties: {
              page: { type: "integer", minimum: 1 },
              limit: { type: "integer", minimum: 1, maximum: 100 },
              total: { type: "integer", minimum: 0 },
              nextCursor: { type: "string", nullable: true },
              hasMore: { type: "boolean" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    _id: { type: "string" },
                    name: { type: "string" },
                    username: { type: "string" },
                    email: { type: "string" },
                    role: { type: "string" },
                    status: { type: "string" },
                    active: { type: "boolean" },
                    permissions: { type: "object", additionalProperties: true }
                  }
                }
              }
            }
          }
        }
      }
    ]
  }
};
paths["/users"].get.responses[200].content = {
  "application/json": { schema: { $ref: "#/components/schemas/UsersPageEnvelope" } }
};
paths["/users"].get["x-required-grant"] = "users.read";
paths["/health"].get["x-required-grant"] = "system.read";
paths["/backups"].get["x-required-grant"] = "backups.read";
paths["/notifications"].get.parameters = [
  { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } },
  {
    in: "query",
    name: "before",
    schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
    description: "Legacy alias for cursor; both must agree if supplied"
  },
  { in: "query", name: "cursor", schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" } },
  {
    in: "query",
    name: "category",
    schema: { type: "string", enum: ["security", "account", "system", "messages", "addons"] }
  }
];
paths["/notifications"].get.responses[400] = { description: "Invalid pagination or category" };
paths["/addons/ai-voice-studio/jobs"].post.responses[202].content = {
  "application/json": { schema: { $ref: "#/components/schemas/AcceptedJobEnvelope" } }
};
for (const [route, methods] of Object.entries(paths)) {
  for (const operation of Object.values(methods)) {
    for (const [status, response] of Object.entries(operation.responses)) {
      if (Number(status) < 400) continue;
      response.content = { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } };
      if (status === "429") {
        response.headers = {
          "Retry-After": { schema: { type: "integer", minimum: 1 } },
          "RateLimit-Limit": { schema: { type: "integer", minimum: 1 } },
          "RateLimit-Remaining": { schema: { type: "integer", minimum: 0 } },
          "RateLimit-Reset": { schema: { type: "integer", minimum: 0 } }
        };
      }
    }
    if (route.startsWith("/addons/") || route === "/addons") operation["x-key-quota-exempt"] = true;
  }
}
module.exports = {
  openapi: "3.0.3",
  info: {
    title: "Core API",
    version: require("../package.json").version,
    description:
      "Versioned Core API, not a specification for all /api routes. Header-only API keys; select scopes and expiry in your security profile. Users pagination: page 1..100000, limit 1..100. Never put keys in URLs."
  },
  servers: [{ url: "/api/core/v1" }],
  components: { securitySchemes: { ApiKey: { type: "apiKey", in: "header", name: "X-API-Key" } }, schemas },
  security: [{ ApiKey: [] }],
  paths
};
