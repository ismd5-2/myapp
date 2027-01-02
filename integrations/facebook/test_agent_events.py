import unittest
from unittest.mock import AsyncMock
from agent_events import AgentEvents
from bridge import deliver, millis


class AgentStream(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.stream = AgentEvents("123", {"456"})
        self.now = millis()

    def parse(self, kind, **data):
        return self.stream.parse({"type": kind, "data": data, "timestamp": self.now}, True, self.now)

    def test_mixed_transport_quotes_and_group_isolation(self):
        msg = dict(id="one", senderId="456", threadId=456, text="Hello", timestampMs=self.now,
                   replyTo={"messageId": "quoted", "text": "must not be copied"})
        plain, = self.parse("message", **msg)
        self.assertEqual((plain["mode"], plain["quote"]), ("standard", "quoted"))
        self.assertNotIn("must not be copied", str(plain))
        encrypted, = self.parse("e2eeMessage", chatJid="456@msgr", **msg)
        self.assertEqual(encrypted["mode"], "e2ee")
        self.assertFalse(self.parse("e2eeMessage", chatJid="987@msgr", **msg))
        group = {**msg, "threadId": 888, "text": "/gia"}
        self.assertFalse(self.parse("message", **group))
        self.stream.groups.add("888")
        self.assertTrue(self.parse("message", **group)[0]["addressed"])
        self.assertFalse(self.parse("message", **{**group, "text": "unrelated"}))
        self.assertTrue(self.parse("message", **{**group, "text": "hello", "mentions": [{"userId": "123"}]}))

    def test_mutations_and_receipts(self):
        edited, = self.parse("messageEdit", senderId="456", threadId=456, messageId="A", newText="Updated")
        self.assertEqual((edited["kind"], edited["text"]), ("edit", "Updated"))
        removed, = self.parse("messageUnsend", threadId=456, messageId="A")
        self.assertEqual(removed["kind"], "unsend")
        receipt = dict(messageIds=["A", "B"], sender="456@msgr", chat="456@msgr")
        self.assertFalse(self.parse("e2eeReceipt", type="read-self", **receipt))
        self.assertEqual([r["mid"] for r in self.parse("e2eeReceipt", type="read", **receipt)], ["A", "B"])

    async def test_reply_uses_incoming_transport(self):
        listener = AsyncMock()
        listener.connection_state = "connected"
        listener.send_message.return_value = dict(messageId="out", deliveryStatus="acknowledged")
        job = dict(mid="M", peer="456", mode="standard", deadline=self.now+60000, text="Yes")
        state, info = await deliver(job, "e2ee", {"456"}, listener, {}, set())
        self.assertEqual((state, info["providerId"]), ("sent", "out"))
        listener.send_message.assert_awaited_once_with(456, "Yes", "M")
        state, _ = await deliver(dict(job, mode="e2ee"), "standard", {"456"}, listener, {}, set())
        self.assertEqual(state, "failed")
        listener.send_e2ee_message.assert_not_awaited()
