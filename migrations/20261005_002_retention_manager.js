module.exports = {
  id: "20261005_002_retention_manager",
  description: "Move historical data expiry from fixed Mongo TTL indexes to the configurable Retention Manager.",

  async up({ db }) {
    for (const collectionName of ["coreevents", "securitydefenseevents", "useractivities"]) {
      const collection = db.collection(collectionName);
      let indexes = [];
      try {
        indexes = await collection.indexes();
      } catch (error) {
        if (error.codeName === "NamespaceNotFound") continue;
        throw error;
      }
      const ttl = indexes.find(
        item =>
          item.key?.createdAt === 1 && Object.keys(item.key || {}).length === 1 && item.expireAfterSeconds !== undefined
      );
      if (ttl) await collection.dropIndex(ttl.name);
      const current = (await collection.indexes()).find(
        item => item.key?.createdAt === 1 && Object.keys(item.key || {}).length === 1
      );
      if (!current) await collection.createIndex({ createdAt: 1 }, { name: "createdAt_1" });
    }
  },

  async down({ db }) {
    const ttlSeconds = {
      coreevents: 30 * 86400,
      securitydefenseevents: 30 * 86400,
      useractivities: 90 * 86400
    };
    for (const [collectionName, seconds] of Object.entries(ttlSeconds)) {
      const collection = db.collection(collectionName);
      let indexes = [];
      try {
        indexes = await collection.indexes();
      } catch (error) {
        if (error.codeName === "NamespaceNotFound") continue;
        throw error;
      }
      const current = indexes.find(item => item.key?.createdAt === 1 && Object.keys(item.key || {}).length === 1);
      if (current) await collection.dropIndex(current.name);
      await collection.createIndex({ createdAt: 1 }, { name: "createdAt_1", expireAfterSeconds: seconds });
    }
  }
};
