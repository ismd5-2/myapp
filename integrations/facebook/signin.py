"""Single-use Facebook sign-in or read-only session check over the private parent socket."""
import asyncio
import hmac
import json
import re
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.extend(["/opt/fbchat", "/opt/quangit-facebook"])
from fbchat_v2._core._facebookLogin import loginFacebook
from bridge import identify


def extract_session(result, encrypted):
    # Discard the access token, unrelated cookies and all provider diagnostics.
    if "success" not in result:
        code = result.get("error", {}).get("error_code")
        if code in (4, 17, 32, 613, 429):
            return {"issue": "limited"}
        if code in (406, 459, 190, -3):
            return {"issue": "auth"}
        return {"issue": "provider" if code in (-1, None) else "rejected"}
    required = ("c_user", "xs", "datr", "fr") if encrypted else ("c_user", "xs")
    values = {}
    for item in result["success"]["cookiesKey-ValueList"]:
        name = item["name"]
        if name not in required:
            continue
        value = item["value"]
        if (name in values or not re.fullmatch(r'[!-~]+', value)
                or any(c in value for c in ';,"\\')
                or not re.fullmatch(r'\.?(?:(?:www|m|web)\.)?facebook\.com',
                                    item.get("domain", "facebook.com"), re.I)):
            return {"issue": "session"}
        values[name] = value
    if not re.fullmatch(r"[1-9][0-9]{0,24}", values.get("c_user", "")) or not values.get("xs"):
        return {"issue": "session"}
    if len(values) != len(required):
        return {"issue": "cookies"}
    cookie = "; ".join(f"{k}={values[k]}" for k in required)
    if len(cookie) > 8192:
        return {"issue": "session"}
    return {"account": values["c_user"], "cookie": cookie}


async def authenticate(data, prompt):
    if "username" in data:
        login = loginFacebook(data["username"], data.pop("password"))
        try:
            result = extract_session(await login.main(otp_prompt=prompt), data["e2ee"])
        finally:
            login.passwordFacebook = None
        if "issue" in result:
            return result
        if data.get("account") and result["account"] != data["account"]:
            return {"issue": "identity"}
    else:
        result = {"account": data["account"], "cookie": data["cookie"]}
    # Confirm the actor with the exact reduced cookie that the listener will use.
    _, issue = await identify(result["account"], result["cookie"])
    if issue:
        return {"issue": issue}
    return result if "username" in data else {"valid": True}


def main():
    with socket.socket(fileno=3) as sock, sock.makefile("rb") as reader:
        data = json.loads(reader.readline(32768))
        key = data.pop("key").encode()
        sequence = 0

        def send(value):
            nonlocal sequence
            sequence += 1
            raw = json.dumps(value, separators=(",", ":")).encode()
            signature = hmac.digest(key, str(sequence).encode() + b"." + raw, "sha256")
            sock.sendall(signature.hex().encode() + b" " + raw + b"\n")

        def prompt():
            # Keep the SDK challenge inside this process. No password replay by the web app.
            send({"prompt": True})
            sock.settimeout(90)
            code = json.loads(reader.readline(512))["code"]
            if not re.fullmatch(r"(?:[0-9]{6,8}|[A-Z2-7]{16,128})", code):
                raise ValueError()
            return code

        send(asyncio.run(authenticate(data, prompt)))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(1) from None
