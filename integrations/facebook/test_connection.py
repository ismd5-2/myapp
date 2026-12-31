"""No live provider. Run the pinned SDK with only its HTTP boundary replaced."""
import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import bridge
import managed


class ConnectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_sdk_classifies_without_exposing_provider_data(self):
        request = httpx.Request("GET", "https://example.invalid/")
        cases = [
            (httpx.ConnectError("private", request=request), "network"),
            (httpx.ReadTimeout("private", request=request), "network"),
            (httpx.Response(302, headers={"location": "https://www.facebook.com/checkpoint/"}, request=request), "auth"),
            (httpx.Response(401, request=request), "auth"),
            (httpx.Response(429, request=request), "limited"),
            (httpx.Response(502, request=request), "provider"),
            (httpx.Response(200, text="<html>private</html>", request=request), "session")
        ]
        for outcome, code in cases:
            with self.subTest(code=code):
                get = AsyncMock()
                if isinstance(outcome, Exception):
                    get.side_effect = outcome
                else:
                    get.return_value = outcome
                with patch.object(httpx.AsyncClient, "get", get):
                    self.assertEqual(await bridge.identify("555", "c_user=555; xs=fixture"), (None, code))
                get.assert_awaited_once()

    async def test_account_binding_and_timeout(self):
        with patch.object(bridge, "dataGetHome", AsyncMock(side_effect=[
                {"FacebookID": "444"}, {"FacebookID": "555"}, asyncio.TimeoutError()])):
            self.assertEqual(await bridge.identify("555", "fixture"), (None, "identity"))
            self.assertEqual(await bridge.identify("555", "fixture"), ({"FacebookID": "555"}, None))
            self.assertEqual(await bridge.identify("555", "fixture"), (None, "network"))

    async def test_listener_terminal_before_poll(self):
        fake = SimpleNamespace(connection_state="starting", connection_status={"state": "fatal", "reason": "private"},
                               connect_mqtt=AsyncMock(side_effect=RuntimeError("private")))
        with patch.object(bridge, "listeningEvent", return_value=fake):
            rpc = AsyncMock()
            issue = await managed.connect({"account": "555", "peers": []}, {}, rpc)
            self.assertEqual(issue, "messenger")
            rpc.assert_not_called()
        self.assertEqual(managed.listener_issue(fake, True), "e2ee")
        for reason, code in (("auth_required", "goAuth"), ("device_state_lost", "device"), ("network", "network")):
            fake.connection_status["reason"] = reason
            self.assertEqual(managed.listener_issue(fake, True), code)

    async def test_go_probe_uses_pinned_budget_and_never_claims_on_failed_handshake(self):
        import os
        import sys
        import threading
        from fbchat_v2._messaging import _listening_e2ee as sdk
        from fbchat_v2._messaging._bridge_errors import BridgeStartupError

        # Run the SDK's actual listener and readiness logic. Only the transport is offline.
        class OfflineGo:
            startup_timeout = staticmethod(sdk._BridgeProcess.startup_timeout)

            def __init__(self, *args, **kwargs):
                self.closed = threading.Event()

            def connect_client(self, cfg, *, enable_e2ee, **kwargs):
                if not enable_e2ee or not cfg["e2eeMemoryOnly"]:
                    raise AssertionError("wrong listener mode")
                if phase:
                    raise BridgeStartupError(phase, RuntimeError("private"))

            def start_watchdog(self, **kwargs):
                pass

            def close(self):
                self.closed.set()

        def poll(_, handle):
            handle.closed.wait(5)

        session = {"FacebookID": "555", "cookieFacebook": "c_user=555; xs=fixture; datr=fixture; fr=fixture"}
        settings = {"account": "555", "allPeers": True, "probe": True, "e2ee": True}
        env = {"FBCHAT_E2EE_BIN": sys.executable, "FBCHAT_E2EE_SHA256": "0" * 64}
        with patch.dict(os.environ, env), patch.object(sdk, "_BridgeProcess", OfflineGo), \
                patch.object(sdk.listeningE2EEEvent, "_poll_loop", poll):
            for phase, expected in [(None, None), ("new client", "goInit"), ("regular connect", "goMessenger"),
                                    ("regular ready", "goMessenger"), ("E2EE connect", "e2ee"), ("E2EE ready", "e2ee")]:
                with self.subTest(phase=phase):
                    rpc = AsyncMock(return_value=None)
                    result = await asyncio.wait_for(managed.connect(settings, session, rpc), 4)
                    self.assertEqual(result, expected)
                    calls = rpc.await_args_list
                    self.assertEqual(calls[0].args, ("goStartup",))
                    self.assertEqual(calls[0].kwargs, {"seconds": 395})
                    self.assertEqual(len(calls), 1 if phase else 2)
                    if not phase:
                        self.assertEqual(calls[1].args, ("claim",))
                        self.assertEqual(calls[1].kwargs["mode"], "e2ee")
