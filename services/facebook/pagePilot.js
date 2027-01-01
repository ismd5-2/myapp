"use strict";
const { Message, Work } = require("../../models/Facebook");
const { has, sources, check, hours } = require("./agentPolicy");
const { unwrap } = require("../zaloBot/common");
const history = require("./pageHistory");
const graph = require("./pageGraph");
const inbox = require("./inbox");
const transport = require("../egress/transport");

const normalized = text => text.trim().normalize("NFC").toLowerCase();
function answer(policy, ref) {
  const eligible = sources(policy);
  const source = eligible.find(s => s.sourceRef === ref);
  check(source && eligible.filter(s => normalized(s.title) === normalized(source.title)).length === 1);
  return source;
}

function exact(row, source) {
  if (
    !row?.body ||
    row.recovered ||
    row.removed ||
    row.acknowledged ||
    row.intent === "human" ||
    row.redactionReason ||
    row.quotePresent
  )
    return false;
  const question = unwrap(row.body);
  return typeof question === "string" && normalized(question) === normalized(source.title);
}

async function allowed(cfg, client, p, chat, row, sourceRef, text) {
  check(has(client, "pageFaq") && has(client, "sources") && cfg.appId && p.mode === "auto" && hours(p));
  const source = answer(p, sourceRef);
  check(
    exact(row, source) && text === source.text && !chat.human && !chat.pagePartial && chat.latest === row.messageRef
  );
  check(
    !(await Work.exists({
      ...inbox.live(client),
      contact: row.contact,
      kind: "reply",
      stage: { $in: ["pending", "executing"] }
    }))
  );
  // A single matching phrase must not answer a longer or unresolved customer turn.
  check(
    !(await Message.exists({
      ...inbox.live(client),
      contact: row.contact,
      since: chat.since,
      removed: { $ne: true },
      _id: { $ne: row._id },
      sentAt: { $gt: chat.answeredThrough || chat.since },
      state: { $ne: "sent" }
    }))
  );
}

async function current(cfg, client, row, guard, limit, faq = false) {
  const page = await history.read(cfg, client, { conversationRef: row.contact.slice(0, 24), limit }, guard, {
    messageRef: row.messageRef,
    revision: row.revision,
    faq
  });
  const latest = page.messages.at(-1);
  check(
    !page.partial &&
      latest?.direction === "inbound" &&
      latest.messageRef === row.messageRef &&
      latest.revision === row.revision
  );
  if (faq) {
    const chat = await inbox.history(client, row.contact.slice(0, 24));
    const floor = +(chat.answeredThrough || chat.since);
    check(!page.messages.slice(0, -1).some(m => m.direction === "inbound" && Date.parse(m.sentAt) > floor));
  }
  return page.effectiveLimit;
}

async function typing(cfg, client, p, { messageRef, enabled }, guard) {
  check(cfg.channel === "page" && has(client, "pageTyping") && client.facebookReply && p.mode !== "read");
  const row = await inbox.one(client, messageRef);
  check(row.mode === "page" && row.target && !row.recovered && !row.requestId);
  const { peer } = unwrap(row.target);
  check(inbox.contactId(client, peer, "page") === row.contact);
  check(await history.findThread(graph.reader(cfg, guard), cfg.account, peer, true));
  const signal = AbortSignal.timeout(6000);
  const agent = await transport.agent("facebook", true, signal);
  const chat = await inbox.history(client, row.contact.slice(0, 24));
  check(
    (!enabled || (!chat.human && chat.latest === row.messageRef && !(chat.answeredThrough >= row.sentAt))) &&
      (await guard())
  );
  const response = await transport.fetchJSON(
    new URL("https://graph.facebook.com/v27.0/" + cfg.account + "/messages"),
    {
      method: "POST",
      signal,
      headers: { Authorization: "Bearer " + cfg.token, "content-type": "application/json" },
      body: Buffer.from(
        JSON.stringify({ recipient: { id: peer }, sender_action: enabled ? "typing_on" : "typing_off" })
      )
    },
    agent
  );
  const data = await response.json();
  check(response.ok && !data?.error && data?.recipient_id === peer);
  return { accepted: true, enabled };
}

module.exports = { answer, exact, allowed, current, typing };
