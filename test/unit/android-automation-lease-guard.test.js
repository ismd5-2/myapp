"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Lease = require("../../models/AndroidAutomationLease");
const guard = require("../../services/androidAutomationLeaseGuard");

const deviceId = "507f191e810c19729de860ea";
const session = "507f1f77bcf86cd799439011";

test("active automation lease blocks manual commands, including same-session commands", async () => {
  const original = Lease.findOne;
  Lease.findOne = () => ({ select: () => ({ lean: async () => ({ token: "private-token", session }) }) });
  try {
    await assert.rejects(
      () => guard.assertDispatchAllowed({ body: { token: "private-token" } }, deviceId, session),
      /android_agent.locked|AppError/
    );
    await assert.rejects(
      () => guard.assertDispatchAllowed({ headers: { "x-automation-token": "private-token" } }, deviceId, session),
      /android_agent.locked|AppError/
    );
  } finally {
    Lease.findOne = original;
  }
});

test("only trusted internal request proof may dispatch during active lease", async () => {
  const original = Lease.findOne;
  Lease.findOne = () => ({ select: () => ({ lean: async () => ({ token: "private-token", session }) }) });
  try {
    const req = guard.attach({}, { deviceId, session, token: "private-token" });
    assert.equal(JSON.stringify(req), "{}");
    await guard.assertDispatchAllowed(req, deviceId, session);
    await assert.rejects(() => guard.assertDispatchAllowed(req, "507f191e810c19729de860eb", session));
    await assert.rejects(() => guard.assertDispatchAllowed(req, deviceId, "different-session"));
  } finally {
    Lease.findOne = original;
  }
});

test("expired or absent lease allows normal device control", async () => {
  const original = Lease.findOne;
  Lease.findOne = () => ({ select: () => ({ lean: async () => null }) });
  try {
    await guard.assertDispatchAllowed({ body: {} }, deviceId, session);
  } finally {
    Lease.findOne = original;
  }
});
