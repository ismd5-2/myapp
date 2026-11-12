module.exports = {
  id: "20261113_001_nginx_manager",
  description: "Add Nginx operation, private draft and bounded live collector indexes.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db.collection("nginxoperations").createIndex({ host: 1, _id: -1 });
    await db.collection("nginxoperations").createIndex({ status: 1, updatedAt: 1 });
    await db.collection("nginxoperations").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("nginxdrafts").createIndex({ actor: 1, host: 1, instance: 1, key: 1 }, { unique: true });
    await db.collection("nginxdrafts").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("nginxstreams").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  },
  async down() {
    /* Preserve audit and drafts through rollback. */
  }
};
