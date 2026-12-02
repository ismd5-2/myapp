const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const { setup } = require("../helpers/crawler-fixture");
const { socketClient } = require("../helpers/core-client");
test(
  "Website Crawler real installation/Mongo/API: owner isolation, replay, encrypted secrets, queue, socket, cancel, download, cleanup and disable",
  { timeout: 90000 },
  async () => {
    const h = await setup("app_ci_crawler");
    let oneSocket, twoSocket;
    const p = "/api/addons/website-crawler/jobs";
    try {
      const [, one, two] = h.clients;
      oneSocket = await socketClient(h.base, h.sessions[1].token, require("../../services/realtime"));
      twoSocket = await socketClient(h.base, h.sessions[2].token, require("../../services/realtime"));
      const body = h.request();
      let created = await one.request(p, "POST", body);
      assert.equal(created.status, 202, JSON.stringify(created.payload));
      assert.equal(created.payload.data.engine, "http");
      const id = created.payload.data.id;
      assert.equal(created.payload.data.secret, undefined);
      assert.equal((await one.request(p, "POST", body)).payload.data.id, id);
      assert.equal((await one.request(p, "POST", { ...body, maxPages: 3 })).status, 409);
      assert.equal((await two.request(p + "/" + id)).status, 404);
      assert.equal((await two.request(p + "/" + id + "/cancel", "POST", {})).status, 404);
      const stored = await h.Job.findById(id).select("+secret").lean();
      assert.match(stored.secret, /^v1\./);
      assert.ok(!JSON.stringify(stored).includes("target-secret"));
      assert.ok(!JSON.stringify(stored).includes("password=private"));
      assert.equal((await one.request(p, "POST", h.request())).status, 429);
      const csrf = await fetch(h.base + p, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "auth_token=" + h.sessions[1].token },
        body: JSON.stringify(h.request())
      });
      assert.equal(csrf.status, 403);
      await h.queue.init();
      await h.until(
        async () => ["completed", "partial", "failed"].includes((await h.Job.findById(id).lean()).status),
        20000
      );
      const done = await h.Job.findById(id).select("+secret").lean();
      assert.equal(done.status, "completed");
      assert.equal(done.secret, "");
      assert.equal(done.active, false);
      assert.equal(done.pages, 2);
      assert.equal(done.assets, 1);
      await h.until(() =>
        oneSocket.events.some(
          x => x[0] === "addon:website-crawler:job" && x[1].id === id && x[1].status === "completed"
        )
      );
      assert.ok(!twoSocket.events.some(x => x[0] === "addon:website-crawler:job" && x[1].id === id));
      const download = await one.request(p + "/" + id + "/download");
      assert.equal(download.status, 200);
      assert.equal((await two.request(p + "/" + id + "/download")).status, 404);
      const zip = path.join(h.root, "native/website-crawler/crawls", id, "website.zip");
      assert.ok((await fs.stat(zip)).size > 0);
      const slow = { ...h.request(), url: h.target + "/slow" };
      const second = await one.request(p, "POST", slow);
      assert.equal(second.status, 202);
      const sid = second.payload.data.id;
      await h.until(async () => (await h.Job.findById(sid).lean()).status === "running", 10000);
      await require("../../services/addons/reconcile").tick();
      assert.equal((await h.Job.findById(sid).lean()).status, "running");
      await one.request(p + "/" + sid + "/cancel", "POST", {});
      await h.until(async () => (await h.Job.findById(sid).lean()).status === "cancelled", 10000);
      assert.equal((await h.Job.findById(sid).select("+secret").lean()).secret, "");
      assert.equal((await one.request(p + "/" + id, "DELETE")).status, 200);
      assert.equal(await h.Job.exists({ _id: id }), null);
      await assert.rejects(fs.stat(zip));
      const crawlerPath = "/api/addons/website-crawler";
      const setting = process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET;
      const pilot = process.env.WEBSITE_CRAWLER_CHROMIUM_USERS;
      try {
        process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET = path.join(h.root, "no-worker.sock");
        process.env.WEBSITE_CRAWLER_CHROMIUM_USERS = String(h.users[1]._id);
        const publicUrl = "https://crawler.fixture.invalid/";
        const chromium = { engine: "chromium", requestId: require("node:crypto").randomUUID(), url: publicUrl };
        assert.equal((await one.request(crawlerPath + "/capabilities")).payload.data.chromium, true);
        assert.equal((await two.request(crawlerPath + "/capabilities")).payload.data.chromium, false);
        assert.equal((await two.request(p, "POST", chromium)).status, 403);
        const invalid = await one.request(p, "POST", { ...chromium, method: "POST" });
        assert.equal(invalid.payload.data.crawlCode, "chromium_options");
        const waiting = await one.request(p, "POST", chromium);
        assert.equal(waiting.status, 202, JSON.stringify(waiting.payload));
        const browserId = waiting.payload.data.id;
        assert.equal(waiting.payload.data.phase, "waiting");
        assert.equal((await one.request(p, "POST", chromium)).payload.data.id, browserId);
        assert.equal((await two.request(p + "/" + browserId)).status, 404);
        assert.equal((await h.Job.findById(browserId).lean()).queueId, undefined);
        const halted = await one.request(p + "/" + browserId + "/cancel", "POST", {});
        assert.equal(halted.payload.data.status, "cancelled");
        assert.equal(halted.payload.data.phase, "");
        await h.until(() =>
          oneSocket.events.some(
            x => x[0] === "addon:website-crawler:job" && x[1].id === browserId && x[1].status === "cancelled"
          )
        );
        assert.ok(!twoSocket.events.some(x => x[0] === "addon:website-crawler:job" && x[1].id === browserId));
      } finally {
        if (setting === undefined) delete process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET;
        else process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET = setting;
        if (pilot === undefined) delete process.env.WEBSITE_CRAWLER_CHROMIUM_USERS;
        else process.env.WEBSITE_CRAWLER_CHROMIUM_USERS = pilot;
      }
      await h.manager.enabled("website-crawler", false);
      assert.equal((await one.request(p)).status, 404);
    } finally {
      oneSocket?.ws.close();
      twoSocket?.ws.close();
      await h.close();
    }
  }
);
