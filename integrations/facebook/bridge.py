"""Outbound-only fbchat-v2 adapter. No local HTTP listener or login endpoint."""
import asyncio
import hmac
import json
import os
import re
import secrets
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fbchat_v2 import (AccountTransport, EnvSessionStorage, SendAPI, TransportError, dataGetHome,
                       listeningE2EEEvent, listeningEvent)


async def identify(account, cookie):
    """Bootstrap once. Only fixed codes can leave the worker on failure."""
    try:
        # Without AccountTransport the SDK collapses HTTP errors and invalid pages to None.
        # Close this scope before creating the long-lived listener.
        async with AccountTransport():
            session = await asyncio.wait_for(dataGetHome(setCookies=cookie), 25)
    except TransportError as exc:
        if exc.reason == "auth_required":
            return None, "auth"
        if exc.reason == "rate_limited":
            return None, "limited"
        # The pinned SDK wraps both request failures and HTTP status errors.
        cause = exc.__context__
        if isinstance(cause, httpx.RequestError):
            return None, "network"
        return None, "provider"
    except (httpx.RequestError, asyncio.TimeoutError, OSError):
        return None, "network"
    except httpx.HTTPStatusError:
        return None, "provider"
    if not session or not session.get("FacebookID"):
        return None, "session"
    if str(session["FacebookID"]) != account:
        return None, "identity"
    return session, None


def millis():
    return time.time_ns() // 1_000_000


class AllPeers:
    """Allow any valid direct contact except the connected account itself."""

    def __init__(self, account):
        self.account = account

    def __contains__(self, peer):
        return isinstance(peer, str) and peer != self.account and bool(re.fullmatch(r"[1-9][0-9]{0,24}", peer))


def settings():
    origin = os.environ["FB_CORE_ORIGIN"]
    site = urlsplit(origin)
    if (site.scheme != "https" or not site.hostname or site.username is not None
            or origin != "https://" + site.netloc or "\\" in origin):
        raise ValueError("HTTPS origin required")
    account = os.environ["FB_PERSONAL_ID"]
    raw = os.environ["FB_ALLOWED_PEERS"].strip()
    peers = set() if raw == "*" else {p.strip() for p in raw.split(",")}
    mode = os.environ["FB_MODE"]
    key = os.environ["FB_PERSONAL_BRIDGE_SECRET"]
    if (not all(re.fullmatch(r"[1-9][0-9]{0,24}", p) for p in peers | {account})
            or account in peers or not re.fullmatch(r"[!-~]{32,4096}", key)
            or mode not in {"standard", "e2ee"}):
        raise ValueError("Invalid bridge settings")
    if mode == "e2ee":
        binary = Path(os.environ["FBCHAT_E2EE_BIN"])
        if not binary.is_absolute() or not binary.is_file() or not re.fullmatch(
                r"[a-fA-F0-9]{64}", os.environ["FBCHAT_E2EE_SHA256"]):
            raise ValueError("A verified local fbchat bridge is required")
    if raw == "*":
        peers = AllPeers(account)
    return origin + "/api/integrations/facebook/bridge", account, peers, mode, key.encode()


def incoming(event, mode, peers):
    if not isinstance(event, dict):
        return None
    if mode == "e2ee":
        data = event.get("data")
        if event.get("type") != "e2eeMessage" or not isinstance(data, dict):
            return None
        peer = str(data.get("senderId", ""))
        if data.get("chatJid") != peer + "@msgr":
            return None
        mid, text, at = data.get("id"), data.get("text"), data.get("timestampMs")
    else:
        peer = str(event.get("userID", ""))
        if event.get("type") != "user" or str(event.get("replyToID")) != peer:
            return None
        mid, text, at = event.get("messageID"), event.get("body"), event.get("timestamp")
    if (peer not in peers or not isinstance(text, str) or not text.strip() or len(text) > 2000
            or not mid or len(str(mid)) > 256 or not re.fullmatch(r"[0-9]{13}", str(at))):
        return None
    return dict(mode=mode, peer=peer, mid=str(mid), text=text, timestamp=int(at))


async def post(http, url, key, account, action, **fields):
    data = dict(account=account, action=action, at=millis(), nonce=secrets.token_hex(16), **fields)
    raw = json.dumps(data, separators=(",", ":")).encode()
    signature = hmac.digest(key, raw, "sha256").hex()
    response = await http.post(url, content=raw, headers={
        "Content-Type": "application/json", "X-Bridge-Signature-256": "sha256=" + signature
    })
    response.raise_for_status()
    if action == "claim":
        return response.json()["job"]


async def deliver(job, mode, peers, listener, session, groups):
    peer, group = job["peer"], job.get("group", False)
    if ((peer not in groups if group else peer not in peers)
            or (job["mode"] != mode and not (mode == "e2ee" and job["mode"] == "standard"))
            or (group and job["mode"] == "e2ee") or job["deadline"] <= millis()
            or listener.connection_state != "connected"):
        return "failed", {}
    try:
        asset = job.get("asset")
        if group:
            from fbchat_v2._features._thread import _all_thread_data
            info = await _all_thread_data.func(session)
            if peer not in info["dataAllThread"]["threadIDList"] or job["deadline"] <= millis():
                return "failed", {}
        if mode == "e2ee":
            jid = peer + "@msgr"
            secure = job["mode"] == "e2ee"
            if asset:
                from actions import go_action
                args = dict(file=asset["file"], text=job["text"], reply=job["mid"])
                if secure:
                    args.update(peer=peer, sender=peer)
                    action = "secure" + asset["kind"]
                else:
                    args.update(thread=peer)
                    action = "goImage" if asset["kind"] == "Image" else "goFile"
                result = await go_action(action, args, listener, None)
            elif secure:
                result = await listener.send_e2ee_message(
                    jid, job["text"], reply_to_id=job["mid"], reply_to_sender_jid=jid)
            else:
                result = await listener.send_message(int(peer), job["text"], job["mid"])
            mid = result.get("messageId")
            if result.get("deliveryStatus") == "acknowledged" and mid:
                return "sent", dict(providerId=str(mid), providerAt=millis())
        else:
            kwargs = {}
            if asset:
                from actions import invoke
                uploaded = await invoke("upload", {"file": asset["file"]}, session, listener, None)
                if job["deadline"] <= millis():
                    return "failed", {}
                kwargs = dict(typeAttachment=uploaded["typeAttachment"], attachmentID=uploaded["attachmentID"])
            result = await SendAPI().send(session, job["text"], peer, typeChat=None if group else "user",
                                          replyMessage=True, messageID=job["mid"], **kwargs)
            mid = result.get("payload", {}).get("messageID")
            if result.get("success") == 1 and mid:
                return "sent", dict(providerId=str(mid), providerAt=millis())
    except Exception:
        pass
    return "unknown", {}


async def send(job, mode, peers, listener, session):
    state, _ = await deliver(job, mode, peers, listener, session, set())
    return state


async def run():
    from agent_events import AgentEvents
    url, account, peers, mode, key = settings()
    session = await dataGetHome(storage=EnvSessionStorage("FB_COOKIES"))
    if not session or str(session.get("FacebookID")) != account:
        raise RuntimeError("Unexpected session")
    parser = AgentEvents(account, peers)

    def convert(event):
        try:
            items = parser.parse(event, mode == "e2ee", millis())
            for item in items:
                # The external bridge has no private pipe for file downloads.
                item.pop("files", None)
            return items
        except (TypeError, ValueError, KeyError, AttributeError):
            return []

    if mode == "standard":
        listener = listeningEvent(session)
    else:
        listener = listeningE2EEEvent(session, binary_path=os.environ["FBCHAT_E2EE_BIN"])
        loop = asyncio.get_running_loop()
        queue = asyncio.Queue(maxsize=256)

        def enqueue(item):
            if not queue.full():
                queue.put_nowait(item)
            else:
                print("Messenger inbox saturated", flush=True)

        def receive(event):
            for item in convert(event):
                loop.call_soon_threadsafe(enqueue, item)

        listener.on_message(receive)

    async with httpx.AsyncClient(follow_redirects=False, timeout=8, trust_env=False) as http:
        async def rpc(action, **fields):
            return await post(http, url, key, account, action, **fields)

        async def forward():
            while True:
                if mode == "standard":
                    items = convert(await listener.get_message(timeout=5))
                else:
                    items = [await queue.get()]
                for item in items:
                    await rpc("receive", **item)

        async def deliver_pending():
            while True:
                await asyncio.sleep(3)
                if listener.connection_state != "connected":
                    continue
                if mode == "e2ee" and not listener.wait_until_connected(0, require_e2ee=True):
                    continue
                modes = ("e2ee", "standard") if mode == "e2ee" else ("standard",)
                for transport in modes:
                    job = await rpc("claim", mode=transport)
                    if job:
                        state, provider = await deliver(job, mode, peers, listener, session, set())
                        await rpc("receipt", requestId=job["requestId"], state=state, **provider)

        tasks = [asyncio.create_task(fn()) for fn in (listener.connect_mqtt, forward, deliver_pending)]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
            raise RuntimeError("Messenger listener stopped")
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass
    except Exception as error:
        # Provider exceptions can include session credentials or message text.
        print("Messenger bridge stopped:", type(error).__name__, flush=True)
        raise SystemExit(1) from None
