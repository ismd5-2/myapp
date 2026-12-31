"""Use the locked SDK. Replace both HTTP boundaries, never contact Facebook."""
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx
import pyotp
import signin
from fbchat_v2._core import _facebookLogin as sdk


def success(uid="12345"):
    return httpx.Response(200, json={
        "access_token": "not-for-storage",
        "session_cookies": [{"name": key, "value": value, "domain": ".facebook.com"}
                            for key, value in [("xs", "fictional"), ("c_user", uid),
                                               ("presence", "discard"), ("datr", "device"), ("fr", "extra")]]
    })


def challenge():
    return httpx.Response(400, json={"error": {
        "error_subcode": 1348162, "code": 406,
        "error_data": {"uid": "12345", "login_first_factor": "private"}
    }})


class SignInTests(unittest.IsolatedAsyncioTestCase):
    async def run_login(self, responses, code=None, uid=None, encrypted=False, issue=None):
        prompt = Mock(return_value=code)
        post = AsyncMock(side_effect=responses)
        identify = AsyncMock(return_value=(None, issue))
        data = dict(username="example@example.invalid", password="local fixture", e2ee=encrypted, account=uid)
        with patch.object(sdk, "post_async", post), patch.object(signin, "identify", identify):
            result = await signin.authenticate(data, prompt)
        self.assertNotIn("password", data)
        self.assertEqual(prompt.call_count, int(code is not None))
        return result, post, identify

    async def test_only_minimal_verified_cookies_leave_the_child(self):
        result, post, identify = await self.run_login([success()])
        self.assertEqual(result, {"account": "12345", "cookie": "c_user=12345; xs=fictional"})
        identify.assert_awaited_once_with("12345", result["cookie"])
        post.assert_awaited_once()
        result, _, identify = await self.run_login([success()], uid="12346")
        self.assertEqual(result, {"issue": "identity"})
        identify.assert_not_called()
        result, _, _ = await self.run_login([success()], issue="auth")
        self.assertEqual(result, {"issue": "auth"})

    async def test_challenge_otp_and_local_totp(self):
        for code in ("012345", pyotp.random_base32()):
            result, post, identify = await self.run_login([challenge(), success()], code=code, encrypted=True)
            self.assertEqual(result["cookie"], "c_user=12345; xs=fictional; datr=device; fr=extra")
            identify.assert_awaited_once_with("12345", result["cookie"])
            self.assertEqual(post.await_count, 2)
            factor = post.await_args.args[0]["data"]["twofactor_code"]
            if code.isdigit():
                self.assertEqual(factor, code)
            else:
                self.assertTrue(pyotp.TOTP(code).verify(factor, valid_window=1))
                self.assertNotIn(code, str(post.await_args_list))

    async def test_no_prompt_for_bad_or_incomplete_response(self):
        for response, issue in [
            (httpx.Response(400, json={"error": {"code": 401, "message": "private"}}), "rejected"),
            (httpx.Response(400, json={"error": {"code": 406, "error_subcode": 1348162}}), "auth"),
            (httpx.Response(429, text="private"), "limited"),
            (httpx.Response(200, json={}), "provider")
        ]:
            result, _, identify = await self.run_login([response])
            self.assertEqual(result, {"issue": issue})
            identify.assert_not_called()

    async def test_no_downgrade_or_untrusted_cookie(self):
        entries = [{"name": "c_user", "value": "12345"}, {"name": "xs", "value": "example"}]
        data = {"success": {"cookiesKey-ValueList": entries}}
        self.assertEqual(signin.extract_session(data, True), {"issue": "cookies"})
        entries[1]["domain"] = "facebook.com.invalid"
        self.assertEqual(signin.extract_session(data, False), {"issue": "session"})

    async def test_probe_uses_only_identify(self):
        for issue in (None, "auth", "network"):
            with patch.object(signin, "identify", AsyncMock(return_value=(None, issue))), \
                    patch.object(signin, "loginFacebook") as login:
                result = await signin.authenticate({"account": "12345", "cookie": "fixture"}, None)
            self.assertEqual(result, {"issue": issue} if issue else {"valid": True})
            login.assert_not_called()
