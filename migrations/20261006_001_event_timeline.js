module.exports = {
  id: "20261006_001_event_timeline",
  description: "Add indexed correlation, actor and resource fields to Core Events.",

  async up({ db }) {
    const events = db.collection("coreevents");
    await Promise.all([
      events.createIndex({ requestId: 1 }, { name: "requestId_1" }),
      events.createIndex({ correlationId: 1 }, { name: "correlationId_1" }),
      events.createIndex({ actor: 1 }, { name: "actor_1" }),
      events.createIndex({ source: 1, createdAt: -1 }, { name: "source_1_createdAt_-1" }),
      events.createIndex(
        { "resource.type": 1, "resource.id": 1, createdAt: -1 },
        { name: "resource.type_1_resource.id_1_createdAt_-1" }
      )
    ]);
  },

  async down({ db }) {
    const events = db.collection("coreevents");
    for (const name of [
      "requestId_1",
      "correlationId_1",
      "actor_1",
      "source_1_createdAt_-1",
      "resource.type_1_resource.id_1_createdAt_-1"
    ]) {
      await events.dropIndex(name).catch(() => {});
    }
  }
};
