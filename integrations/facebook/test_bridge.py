import hmac
import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
import bridge


class PersonalMessenger(unittest.IsolatedAsyncioTestCase):
    def test_only_allowlisted_direct_messages(self):
        direct = dict(type="user", userID="234", replyToID="234", body="Chào", timestamp=bridge.millis(),
                      messageID="mid.a")
        self.assertEqual(bridge.incoming(direct, "standard", {"234"})["peer"], "234")
        self.assertIsNone(bridge.incoming(direct, "standard", {"111"}))
        self.assertIsNone(bridge.incoming({**direct, "type": "thread"}, "standard", {"234"}))
        data = dict(id="id", timestampMs=bridge.millis(), senderId="234", chatJid="234@msgr", text="Hi")
        event = dict(type="e2eeMessage", data=data)
        self.assertEqual(bridge.incoming(event, "e2ee", {"234"})["mid"], "id")
        data["chatJid"] = "567@g.us"
        self.assertIsNone(bridge.incoming(event, "e2ee", {"234"}))

    def test_configuration_boundaries(self):
        values = dict(FB_CORE_ORIGIN="https://example.com", FB_PERSONAL_ID="123", FB_ALLOWED_PEERS="456",
                      FB_MODE="standard", FB_PERSONAL_BRIDGE_SECRET="a" * 43)
        with patch.dict(os.environ, values, clear=True):
            self.assertEqual(bridge.settings()[2], {"456"})
            for bad in ("http://example.com", "https://user@example.com", "https://example.com/redirect"):
                os.environ["FB_CORE_ORIGIN"] = bad
                with self.assertRaises(ValueError):
                    bridge.settings()

    async def test_signs_exact_bytes_and_never_shares_session(self):
        def handle(request):
            expected = "sha256=" + hmac.digest(b"x" * 32, request.content, "sha256").hex()
            self.assertEqual(request.headers["X-Bridge-Signature-256"], expected)
            self.assertEqual(set(json.loads(request.content)), {"nonce", "at", "account", "action", "mode"})
            return httpx.Response(200, json={"job": None})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            await bridge.post(http, "https://example.com", b"x" * 32, "123", "claim", mode="standard")

    async def test_one_send_and_unknown_outcome(self):
        listener = AsyncMock()
        listener.connection_state = "connected"
        job = dict(peer="234", mid="initial", text="Hello", deadline=bridge.millis()+60000, mode="e2ee")
        listener.send_e2ee_message.return_value = {"deliveryStatus": "unknown"}
        self.assertEqual(await bridge.send(job, "e2ee", {"234"}, listener, {}), "unknown")
        listener.send_e2ee_message.assert_awaited_once_with("234@msgr", "Hello", reply_to_id="initial",
                                                           reply_to_sender_jid="234@msgr")
        self.assertEqual(await bridge.send(job, "e2ee", set(), listener, {}), "failed")
        job["mode"] = "standard"
        with patch.object(bridge.SendAPI, "send", new_callable=AsyncMock) as send:
            send.return_value = {"success": 1, "payload": {"messageID": "delivered"}}
            self.assertEqual(await bridge.send(job, "standard", {"234"}, listener, {}), "sent")
            send.assert_awaited_once_with({}, "Hello", "234", typeChat="user", replyMessage=True, messageID="initial")


if __name__ == "__main__":
    unittest.main()
