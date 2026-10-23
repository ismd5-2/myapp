"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const bridge = require("../../services/androidAutomationDeviceHost");
const devices = require("../../services/androidDevices");
const Device = require("../../models/AndroidDevice");
const Command = require("../../models/AndroidCommand");
const Session = require("../../models/AuthSession");
const User = require("../../models/User");
const Lease = require("../../models/AndroidAutomationLease");
const permissions = require("../../services/adminPermissions");

const deviceId = "507f191e810c19729de860ea";
const snapshotId = crypto.randomUUID();
const sessionId = "507f1f77bcf86cd799439011";
const userId = "507f1f77bcf86cd799439012";
const req = { user: { _id: userId }, authSessionId: sessionId };
const workflow = {
  formatVersion: 1,
  id: "test_workflow",
  title: "Inspect and tap",
  scopes: ["ui.read", "ui.control"],
  steps: [
    { type: "readText", selector: { resourceId: "abc.xyz:id/name" }, output: "name" },
    { type: "tapElement", selector: { resourceId: "abc.xyz:id/details" } }
  ]
};
const snapshot = {
  snapshotId,
  elements: [
    { id: "e1", resourceId: "abc.xyz:id/name", text: "Sample", bounds: [0, 0, 100, 100], enabled: true },
    {
      id: "e2",
      resourceId: "abc.xyz:id/details",
      text: "Details",
      bounds: [0, 100, 100, 200],
      enabled: true,
      clickable: true
    }
  ]
};
function mockModels() {
  const target = [
    [Lease, "findOneAndUpdate"],
    [Lease, "updateOne"],
    [Lease, "exists"],
    [Session, "exists"],
    [User, "findById"],
    [Device, "findOne"],
    [Device, "exists"],
    [Command, "findOne"],
    [permissions, "can"],
    [devices, "claim"],
    [devices, "dispatch"],
    [devices, "automationSnapshot"]
  ];
  const originals = target.map(([obj, key]) => obj[key]);
  let sent = [];
  let releases = 0;
  Lease.findOneAndUpdate = async (_filter, update) => ({ token: update.$set.token });
  Lease.updateOne = async () => {
    releases++;
    return { modifiedCount: 1 };
  };
  Lease.exists = async () => ({ _id: deviceId });
  Session.exists = async () => ({ _id: sessionId });
  User.findById = () => ({ select: () => ({ lean: async () => ({ _id: userId, active: true, role: "admin" }) }) });
  Device.findOne = () => ({
    select: () => ({
      lean: async () => ({
        connectionId: "conn-1",
        controller: sessionId,
        controllerUntil: new Date(Date.now() + 60000)
      })
    })
  });
  Device.exists = async () => ({ _id: deviceId });
  Command.findOne = () => ({
    select: () => ({
      lean: async () => ({
        state: "succeeded",
        connectionId: "conn-1"
      })
    })
  });
  permissions.can = () => true;
  devices.claim = async () => ({ claimed: true });
  devices.dispatch = async (_req, _id) => {
    sent.push(_req.body);
    return { requestId: _req.body.requestId, state: "running" };
  };
  devices.automationSnapshot = async () => snapshot;
  return {
    sent,
    get releases() {
      return releases;
    },
    restore() {
      target.forEach(([obj, key], index) => {
        obj[key] = originals[index];
      });
    }
  };
}

test("S2 device host awaits receipts and ties element tap to fresh snapshot", async () => {
  const mocks = mockModels();
  try {
    const result = await bridge.execute(req, deviceId, workflow);
    assert.equal(result.status, "completed");
    assert.equal(mocks.releases, 1, "confirmed workflow releases lease");
    assert.deepEqual(result.outputs, { name: "Sample" });
    assert.deepEqual(
      mocks.sent.map(c => c.name),
      ["automation_begin", "inspect", "inspect", "tap_element", "automation_end"]
    );
    assert.equal(mocks.sent[3].args.snapshotId, snapshotId);
    assert.equal(mocks.sent[3].args.elementId, "e2");
  } finally {
    mocks.restore();
  }
});

test("S2 fails closed when session revoked before execution", async () => {
  const mocks = mockModels();
  try {
    Session.exists = async () => null;
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /SESSION_REVOKED/);
    assert.equal(mocks.sent.length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 stops on unknown receipt without retrying a device operation", async () => {
  const mocks = mockModels();
  try {
    Command.findOne = () => ({
      select: () => ({
        lean: async () => ({
          state: "unknown",
          connectionId: "conn-1"
        })
      })
    });
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /OUTCOME_UNKNOWN/);
    assert.deepEqual(
      mocks.sent.map(c => c.name),
      ["automation_begin"]
    );
    assert.equal(mocks.releases, 0, "unknown outcome must retain Mongo lease until TTL");
  } finally {
    mocks.restore();
  }
});

test("S2 rejects concurrent leases and does not send commands", async () => {
  const mocks = mockModels();
  try {
    Lease.findOneAndUpdate = async () => {
      const error = new Error("duplicate");
      error.code = 11000;
      throw error;
    };
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /DEVICE_LOCKED/);
    assert.equal(mocks.sent.length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 checks auth session again before every step", async () => {
  const mocks = mockModels();
  try {
    let calls = 0;
    Session.exists = async () => (++calls <= 2 ? { _id: sessionId } : null);
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /SESSION_REVOKED|NOT_AUTHORIZED/);
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 rejects disconnection before claiming device", async () => {
  const mocks = mockModels();
  try {
    Device.findOne = () => ({
      select: () => ({
        lean: async () => ({
          connectionId: null,
          controller: sessionId
        })
      })
    });
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /DEVICE_OFFLINE/);
    assert.equal(mocks.sent.length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 stops dispatching when a script is disabled during execution", async () => {
  const mocks = mockModels();
  try {
    let checked = 0;
    await assert.rejects(
      () =>
        bridge.execute(req, deviceId, workflow, {
          assertActive: async () => ++checked <= 1
        }),
      /NOT_AUTHORIZED/
    );
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 1);
  } finally {
    mocks.restore();
  }
});

test("S2 never returns inspection text to a session revoked after dispatch", async () => {
  const mocks = mockModels();
  try {
    let checks = 0;
    Session.exists = async () => (++checks < 3 ? { _id: sessionId } : null);
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /SESSION_REVOKED|NOT_AUTHORIZED/);
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 withholds completed output if script becomes disabled before response", async () => {
  const mocks = mockModels();
  try {
    let activeChecks = 0;
    const result = bridge.execute(
      req,
      deviceId,
      {
        ...workflow,
        steps: [{ type: "readText", selector: { resourceId: "abc.xyz:id/name" }, output: "name" }]
      },
      { assertActive: async () => ++activeChecks === 1 }
    );
    await assert.rejects(result, /SESSION_REVOKED/);
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 1);
  } finally {
    mocks.restore();
  }
});

test("S2 screenshot operation loses access immediately when android.read is revoked", async () => {
  const mocks = mockModels();
  try {
    permissions.can = (_user, grant) => grant === "android.write";
    const capture = {
      formatVersion: 1,
      id: "capture_demo",
      title: "Take screenshot",
      scopes: ["screen.read"],
      steps: [{ type: "command", operation: "screen.capture", args: {} }]
    };
    await assert.rejects(() => bridge.execute(req, deviceId, capture), /NOT_AUTHORIZED/);
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 0);
  } finally {
    mocks.restore();
  }
});

test("S2 re-reads current user grants and disabled state instead of cached request permissions", async () => {
  const mocks = mockModels();
  try {
    let reads = 0;
    User.findById = () => ({
      select: () => ({ lean: async () => ({ _id: userId, active: true, role: ++reads >= 3 ? "user" : "admin" }) })
    });
    permissions.can = user => user.role === "admin" || user === req.user;
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /SESSION_REVOKED|NOT_AUTHORIZED/);
    assert.equal(mocks.sent.filter(c => !c.name.startsWith("automation_")).length, 0);
    assert.equal(mocks.releases, 1);
  } finally {
    mocks.restore();
  }
});

test("Admin workflow refuses remote lock failure without starting any UI action", async () => {
  const mocks = mockModels();
  try {
    Command.findOne = () => ({
      select: () => ({
        lean: async () => ({ state: "failed", errorCode: "AUTOMATION_BUSY", connectionId: "conn-1" })
      })
    });
    await assert.rejects(() => bridge.execute(req, deviceId, workflow), /DEVICE_COMMAND_FAILED/);
    assert.deepEqual(
      mocks.sent.map(c => c.name),
      ["automation_begin"]
    );
    assert.equal(mocks.releases, 1, "explicit denial releases server-side lease");
  } finally {
    mocks.restore();
  }
});
