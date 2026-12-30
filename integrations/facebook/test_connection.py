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
        for reason, code in (("auth_required", "auth"), ("device_state_lost", "device"), ("network", "network")):
            fake.connection_status["reason"] = reason
            self.assertEqual(managed.listener_issue(fake, True), code)
