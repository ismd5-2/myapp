// Idempotent single-node bootstrap used by the Compose healthcheck.
// Never rewrite an existing replica-set configuration.
const admin = db.getSiblingDB("admin");
try {
  const hello = admin.hello();
  if (hello.setName && hello.setName !== "app-rs") quit(1);
  try {
    const status = admin.runCommand({ replSetGetStatus: 1 });
    if (!status.ok && status.code === 94) rs.initiate({ _id: "app-rs", members: [{ _id: 0, host: "mongodb:27017" }] });
    else if (!status.ok) quit(1);
  } catch (error) {
    if (error.code !== 94) throw error;
    rs.initiate({ _id: "app-rs", members: [{ _id: 0, host: "mongodb:27017" }] });
  }
  quit(admin.hello().isWritablePrimary ? 0 : 1);
} catch (error) {
  print(error.codeName || error.message);
  quit(1);
}
