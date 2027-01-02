"""Contract tests against the pinned wheel. No live session or network."""
import json
import subprocess
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import AsyncMock, create_autospec, patch

import actions
import bridge
from fbchat_v2 import BridgeActions, listeningE2EEEvent
from monitor import Monitor


def example(field):
    values = {"members": ["111", "222"], "peer": "111", "thread": "111",
              "file": {"name": "sample.txt", "mime": "text/plain", "data": "YWJj"},
              "sender": "111"}
    if field["name"] in values:
        return values[field["name"]]
    if field["type"] == "select":
        return field["options"][0]
    return {"number": 1, "checkbox": False, "list": ["111"]}.get(field["type"], "123")


class OwnerOperations(unittest.IsolatedAsyncioTestCase):
    async def test_all_forms_bind_to_real_async_signatures(self):
        root = Path(__file__).resolve().parents[2]
        catalog = json.loads(subprocess.check_output(
            ["node", "-p", 'JSON.stringify(require("./services/facebook/catalog").catalog)'], cwd=root))
        self.assertEqual(len(catalog), len(actions.ACTIONS))
        self.assertEqual({op["name"] for op in catalog}, actions.ACTIONS)
        self.assertEqual(set(next(f["options"] for op in catalog for f in op["fields"]
                                  if f["name"] == "category")), set(actions._marketplace._CATEGORY_IDS))
        success = {"success": 1}
        with ExitStack() as stack:
            for name, (fn, keys) in actions.SIMPLE.items():
                stack.enter_context(patch.dict(actions.SIMPLE, {name: (create_autospec(fn, return_value=success), keys)}))

            def mock_fn(module, attr="func", output=success):
                return stack.enter_context(patch.object(module, attr, autospec=True, return_value=output))

            from httpx import Response
            mock_fn(actions._reactions, output=Response(200, json={"data": {"message_reaction_mutation": {}}}))
            for module in (actions._unsend, actions._blocking):
                mock_fn(module)
            mock_fn(actions._marketplace, "createItem")
            mock_fn(actions._attachments, output={"attachmentID": "112"})
            mock_fn(actions._all_thread_data, output={"dataGet": json.dumps({"o0": {"data": {"viewer": {"message_threads": {"nodes": []}}}}}), "dataAllThread": {
                "threadIDList": ["111"], "threadNameList": ["Example"]}})
            mock_fn(actions._all_thread_data, "features")
            send = mock_fn(actions.SendAPI, "send")
            listener = create_autospec(listeningE2EEEvent, instance=True)
            listener.connection_state = "connected"
            listener.actions = create_autospec(BridgeActions, instance=True)
            for obj in (listener, listener.actions):
                for key in dir(obj):
                    if not key.startswith("_") and isinstance(getattr(obj, key), AsyncMock):
                        getattr(obj, key).return_value = success
            monitor = Monitor("333", {"111", "222"}, True)
            monitor.download = AsyncMock(return_value=b"abc")
            for op in catalog:
                with self.subTest(operation=op["name"]):
                    args = {field["name"]: example(field) for field in op["fields"]}
                    output = await actions.execute(dict(name=op["name"], args=args, deadline=10000),
                                                   {}, listener, monitor, monitor.peers, 0)
                    if op["name"] == "download":
                        self.assertEqual(output, "YWJj")
                    else:
                        json.loads(output)
            self.assertEqual(send.await_count, 5)
            self.assertEqual(send.await_args.args[3], ["111", "222"])
            self.assertEqual(listener.send_e2ee_message.await_args.args[0], "111@msgr")

    async def test_recent_chats_only_expose_valid_metadata_and_search_across_private_and_group(self):
        peer = {"thread_key": {"other_user_id": "222", "thread_fbid": None}, "messages": ["private"],
                "all_participants": {"edges": [
                    {"node": {"messaging_actor": {"id": "111", "name": "Self"}}},
                    {"node": {"messaging_actor": {"id": 222, "name": "Linh"}}}
                ]}}
        group = {"thread_key": {"thread_fbid": 345}, "name": "Team", "last_message": "hidden"}
        nodes = [peer, group, peer, None, {}, {"thread_key": {"other_user_id": "111"}},
                 {"thread_key": {"other_user_id": "99", "thread_fbid": "444"}},
                 {"thread_key": {"other_user_id": "0"}}]
        raw = json.dumps({"o0": {"data": {"viewer": {"message_threads": {"nodes": nodes}}}}})
        result = actions.conversations(raw, "111", set(), "")
        self.assertEqual(result, [dict(thread="222", name="Linh", isGroup=False, allowed=False),
                                  dict(thread="345", name="Team", isGroup=True, allowed=True)])
        all_peers = bridge.AllPeers("111")
        self.assertEqual(actions.conversations(raw, "111", all_peers, "LINH"), [dict(result[0], allowed=True)])
        self.assertEqual(actions.conversations(raw, "111", all_peers, "345"), [result[1]])
        self.assertEqual(actions.conversations(raw, "111", all_peers, "missing"), [])
        monitor = Monitor("111", all_peers, False)
        monitor.control("watch", {"thread": "222", "isGroup": False})
        monitor.clear()
        with patch.object(actions.SendAPI, "send", return_value={"success": 1}) as send:
            async def execute(name, **args):
                return await actions.execute(dict(name=name, args=args, deadline=5000), {}, None, monitor, all_peers, 0)
            await execute("send", peer="222", text="test")
            await execute("createGroup", members=["222", "333"], text="test")
            with self.assertRaises(ValueError):
                await execute("send", peer="111", text="test")
            self.assertEqual(send.await_count, 2)

    async def test_group_send_cannot_address_an_unlisted_peer(self):
        query = {"dataAllThread": {"threadIDList": ["555"]}}
        with patch.object(actions._all_thread_data, "func", return_value=query), \
                patch.object(actions.SendAPI, "send") as send:
            job = dict(name="sendGroup", args={"thread": "666", "text": "example"}, deadline=5000)
            with self.assertRaises(ValueError):
                await actions.execute(job, {}, None, None, set(), 0)
            send.assert_not_called()

    async def test_monitor_has_an_explicit_target_and_finite_lifetime(self):
        m = Monitor("111", {"222"}, False)
        event = dict(type="user", userID="222", replyToID="222", body="example")
        m.capture(event)
        self.assertFalse(m.rows)
        with self.assertRaises(ValueError):
            m.control("watch", {"thread": "333", "isGroup": False})
        m.control("watch", {"thread": "222", "isGroup": False})
        m.capture(dict(event, type="thread"))
        m.capture(dict(event, replyToID="333"))
        self.assertFalse(m.rows)
        for i in range(60):
            m.capture(dict(event, messageID=str(i)))
        self.assertEqual(len(m.rows), 50)
        self.assertEqual(m.control("events", {"search": "EXAMPLE"})["events"][0]["message"], "59")
        m.control("stopWatch", {})
        self.assertFalse(m.rows)
        self.assertTrue(m.timer.cancelled())

    async def test_go_monitor_uses_only_received_files(self):
        m = Monitor("111", {"222"}, True)
        m.control("watch", {"thread": "222", "isGroup": False})
        m.capture({"type": "e2eeMessage", "data": {
            "chatJid": "222@msgr", "senderId": "222", "id": "m1", "text": "Hello",
            "attachments": [{"type": "image", "url": "https://example.invalid/file"}]}})
        item = m.control("events", {})["events"][0]
        self.assertEqual(item["text"], "Hello")
        self.assertNotIn("example.invalid", json.dumps(item))
        api = AsyncMock()
        with self.assertRaises(ValueError):
            await m.download(api, item["files"][0]["reference"])
        api.download_media.assert_not_called()
        m.clear()

    def test_filter_never_returns_session_or_provider_failures(self):
        secret = "test-session-private"
        result = actions.public_output({
            "data": [{"authToken": "hidden", "message": secret, "raw": "hidden"}],
            "cookieFacebook": "hidden"}, {"cookieFacebook": "xs=" + secret})
        self.assertNotIn("hidden", result)
        self.assertNotIn(secret, result)
        for failed in ({"error": 1}, {"status": "error"}, {"success": 0}, None):
            with self.assertRaises(ValueError):
                actions.public_output(failed, {})


class AttachmentLimit(unittest.TestCase):
    def test_managed_file_decoding_at_ten_mib(self):
        import base64
        for size in (1, 5, 10):
            data = b"x" * (size * 1024 * 1024)
            self.assertTrue(actions.file_bytes(dict(name="test.pdf", data=base64.b64encode(data))) == data)
        with self.assertRaises(ValueError):
            actions.file_bytes(dict(name="test.pdf", data=base64.b64encode(data + b"x")))
        with self.assertRaises(ValueError):
            actions.file_bytes(dict(name="test.pdf", data="***"))


if __name__ == "__main__":
    unittest.main()
