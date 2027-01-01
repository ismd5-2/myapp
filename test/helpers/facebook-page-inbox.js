"use strict";
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { Message, Work } = require("../../models/Facebook");
const { Client } = require("../../models/Mcp");
const transport = require("../../services/egress/transport");
const policy = require("../../services/facebook/agentPolicy");
const delivery = require("../../services/facebook/delivery");
const inbox = require("../../services/facebook/inbox");
const access = require("../../services/mcp/policy");

module.exports = async function scenario(
  t,
  { page, peer, app, hook, cfg, start, sample, incoming, q, call, revision }
) {
  const client = await Client.findById(app.id).select("+grant +binding").lean();
  const accountRevision = (await q("mcp/facebook/accounts")).setup.revision;
  const agent = async (action, values, ref, expected) =>
    q("mcp/facebook/agent", { action, values, ref, revision: accountRevision, slot: "page" }, expected);
  const list = async (filter = "all") => (await agent("pageList", { filter })).conversations;
  const echo = (n, app_id = "26390203743090", metadata) => ({
    sender: { id: page },
    recipient: { id: peer },
    timestamp: start + n,
    message: { mid: "out_" + n, is_echo: true, app_id, metadata }
  });
  const event = (n, fields) => ({ sender: { id: peer }, recipient: { id: page }, timestamp: start + n, ...fields });
  const limits = [],
    posts = [];
  let owner = true,
    subscribed = true,
    data = [sample(20), { ...sample(18), tags: { data: [{ name: "read" }] } }];
  t.mock.method(transport, "agent", async name => {
    assert.equal(name, "facebook");
    return null;
  });
  t.mock.method(transport, "fetchJSON", async (url, options) => {
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(options.headers.Authorization, "Bearer " + cfg.token);
    const ok = value => ({ ok: true, json: async () => value });
    const path = url.pathname.slice(7);
    if (options.method === "POST") {
      assert.equal(path, page + "/messages");
      const body = JSON.parse(options.body.toString());
      assert.equal(body.recipient.id, peer);
      posts.push(body);
      if (body.message) throw Error("Response lost after sending");
      return ok({ recipient_id: peer, message_id: "outgoing" });
    }
    if (path === "me") return ok({ id: page });
    if (path === page + "/subscribed_apps")
      return ok({
        data: [{ id: cfg.appId, subscribed_fields: subscribed ? ["messages", "message_echoes"] : ["messages"] }]
      });
    if (path === page + "/conversations")
      return ok({ data: [{ id: "t_1", is_owner: owner, participants: { data: [{ id: page }, { id: peer }] } }] });
    assert.equal(path, "t_1/messages");
    const limit = Number(url.searchParams.get("limit"));
    limits.push(limit);
    return ok({ data: data.slice(0, limit) });
  });
  await hook([incoming(18)]);
  const sync = await call("page_inbox_sync");
  assert.equal(sync?.effectiveLimit, 10);
  assert.equal(sync.recovered, 1);
  assert.equal(sync.partial, false);
  assert.equal(limits[0], 10);
  data[0].tags = { data: [{ name: "read" }] };
  assert.equal((await agent("pageSync", { limit: 15 })).recovered, 0);
  assert.equal(limits.at(-1), 15);
  await hook([incoming(20)]);
  assert.equal(await Message.countDocuments(), 2);
  const [first] = (await call("page_conversations", { filter: "unread" })).conversations;
  assert.ok(first.unanswered && first.recovered && first.unread);
  assert.equal(first.metaRead, "read");
  assert.doesNotMatch(JSON.stringify(first), new RegExp([peer, page, cfg.token].join("|")));
  const { conversationRef: ref, latestMessageRef: recovered } = first;
  await agent("pageSeen", { messageRef: "0".repeat(24) }, ref, 409);
  await agent("pageSeen", { messageRef: recovered }, ref);
  assert.equal((await list("unread")).length, 0);
  await inbox.ack(client, [recovered]);
  assert.equal((await list("unanswered"))[0].acknowledged, true);
  const review = await policy.save(cfg, revision, { ...policy.defaults, mode: "review", delay: 0 });
  await hook([incoming(30)]);
  const [{ latestMessageRef: current }] = await list("metaUnknown");
  const draft = { replyToMessageRef: current, text: "Hello", eventId: "page-draft-one" };
  assert.equal((await call("reply_draft", draft)).status, "pending");
  assert.equal(await call("reply_draft", { ...draft, eventId: "page-draft-two" }), undefined);
  await hook([
    event(32, { message_edit: { mid: "m_30", num_edit: 2, text: "Updated" } }),
    event(33, { message_edit: { mid: "m_30", num_edit: 1, text: "Stale" } })
  ]);
  assert.equal((await inbox.one(client, current)).revision, 2);
  assert.equal(await Work.countDocuments({ stage: "pending" }), 0);
  assert.equal(await call("reply_draft", draft), undefined);
  await hook([echo(34, "1234")]);
  assert.ok((await list("unanswered")).length);
  await hook([incoming(40)]);
  data = [sample(40)];
  const [{ latestMessageRef: latest }] = await list("unread");
  owner = undefined;
  assert.equal(await call("page_typing", { messageRef: latest, enabled: true }), undefined);
  owner = true;
  for (const enabled of [true, false])
    assert.equal((await call("page_typing", { messageRef: latest, enabled })).accepted, true);
  assert.deepEqual(
    posts.map(x => x.sender_action),
    ["typing_on", "typing_off"]
  );
  const png = await sharp({ create: { width: 8, height: 12, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  const photo = await call("photo_upload", { replyToMessageRef: latest, base64: png.toString("base64") });
  const work = await call("reply_draft", {
    replyToMessageRef: latest,
    assetRef: photo.assetRef,
    limit: 3,
    eventId: "page-image-one"
  });
  const preview = await agent("pagePhoto", undefined, work.draftRef);
  assert.equal((await sharp(Buffer.from(preview.image, "base64")).metadata()).width, 8);
  await agent("approve", undefined, work.draftRef, 400);
  owner = false;
  await assert.rejects(
    delivery.enqueue(
      client,
      { replyToMessageRef: latest, assetRef: photo.assetRef, expectedRevision: 1, eventId: "no-owner" },
      () => true,
      true
    )
  );
  assert.equal(await Message.countDocuments({ state: "queued" }), 0);
  owner = true;
  await agent("approve", { proof: preview.proof }, work.draftRef);
  assert.equal(limits.at(-1), 3);
  assert.equal((await list("unanswered"))[0].state, "queued");
  await hook([echo(42)]);
  assert.equal((await list("human"))[0].state, "cancelled");
  assert.equal((await list("unanswered")).length, 0);
  await agent("resume", undefined, ref);
  await hook([echo(42)]);
  assert.equal((await list("human")).length, 0);
  await hook([incoming(50)]);
  await call("reply_draft", {
    ...draft,
    replyToMessageRef: (await list())[0].latestMessageRef,
    eventId: "staff-first"
  });
  assert.equal(await Work.countDocuments({ stage: "pending" }), 1);
  await hook([echo(51)]);
  assert.equal(await Work.countDocuments({ stage: "pending" }), 0);
  await agent("resume", undefined, ref);
  const settings = {
    ...policy.defaults,
    mode: "auto",
    delay: 0,
    sources: [{ title: "Message 60", text: "Open every day", until: new Date(Date.now() + 600000).toISOString() }]
  };
  const input = { settings, previous: review, wait: 25 };
  await agent("save", input, undefined, 400);
  subscribed = false;
  await agent("save", { ...input, pilotConfirmed: true }, undefined, 400);
  subscribed = true;
  const saved = await agent("save", { ...input, pilotConfirmed: true });
  assert.equal(saved.policy.mode, "auto");
  assert.equal((await policy.settings(cfg, { ...client, generation: "changed" })).mode, "review");
  await hook([incoming(60)]);
  const [{ latestMessageRef: question }] = await list();
  const sourceRef = policy.sources(saved.policy)[0].sourceRef;
  const args = { replyToMessageRef: question, sourceRef, expectedRevision: 1, eventId: "approved-faq", limit: 15 };
  assert.equal(
    await call("reply_send", { replyToMessageRef: question, text: "Made up", eventId: "freeform-answer" }),
    undefined
  );
  data = [sample(60)];
  owner = false;
  assert.equal(await call("page_faq_reply", args), undefined);
  owner = true;
  data.unshift(sample(61));
  assert.equal(await call("page_faq_reply", args), undefined);
  data.shift();
  const receipt = await call("page_faq_reply", args);
  assert.equal(receipt?.state, "queued");
  assert.deepEqual(await call("page_faq_reply", args), receipt);
  const job = await delivery.claim(access, cfg);
  assert.equal(job?.text, settings.sources[0].text);
  assert.equal(limits.at(-1), 15);
  const state = await delivery.sendPage(cfg, job, null, new AbortController().signal);
  assert.equal(state, "unknown");
  assert.deepEqual(posts.at(-1).message, { text: settings.sources[0].text, metadata: "qit." + job.requestId });
  await delivery.finish(cfg, job.requestId, state);
  assert.equal((await list("uncertain")).length, 1);
  assert.equal(await delivery.claim(access, cfg), null);
  await hook([echo(62, cfg.appId, "qit." + job.requestId), echo(62, cfg.appId, "qit." + job.requestId)]);
  assert.equal((await delivery.status(client, job.requestId)).state, "sent");
  assert.equal((await list("unanswered")).length, 0);
  await hook([
    event(64, { delivery: { watermark: start + 62, mids: ["out_62"] } }),
    event(66, { read: { watermark: start + 63 } })
  ]);
  const status = await delivery.status(client, job.requestId);
  assert.ok(status.deliveredAt && status.readAt);
  const [sent] = await list();
  assert.ok(sent.delivered && sent.readByCustomer && !sent.human);
  await hook([incoming(68)], 200, "standby");
  const standby = await inbox.history(client, ref);
  assert.ok(standby.human);
  assert.equal(standby.latest, question);
  await agent("resume", undefined, ref);
  await hook([incoming(70), event(72, { pass_thread_control: { new_owner_app_id: "87654" } })]);
  assert.equal((await list("human"))[0].unanswered, true);
  assert.equal(posts.length, 3);
  await agent("resume", undefined, ref);
  await hook([echo(74), incoming(80)]);
  await agent("resume", undefined, ref);
  data = [sample(80)];
  const question2 = (await list())[0].latestMessageRef;
  const draft2 = await call("reply_draft", {
    replyToMessageRef: question2,
    text: "Reply once",
    eventId: "disable-page"
  });
  await agent("approve", undefined, draft2.draftRef);
  await agent("save", { previous: saved.policy.revision, settings: { ...settings, mode: "read" }, wait: 25 });
  assert.equal((await list("unanswered"))[0].state, "cancelled");
  assert.equal(await delivery.claim(access, cfg), null);
  assert.equal((await policy.summary(cfg)).auto, 1);
  const stop = incoming(82);
  stop.message.text = "/ai off";
  await hook([stop]);
  assert.equal((await call("page_inbox_sync")).skipped, 1);
  assert.equal((await list()).length, 0);
};
