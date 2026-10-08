module.exports = host => ({
  async api(request) {
    if (request.method === "POST") await host.storage.set("message", String(request.body.message || "").slice(0, 100));
    return { message: await host.storage.get("message"), process: true };
  }
});
