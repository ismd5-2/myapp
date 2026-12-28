"""One managed Messenger session. File descriptor 3 is private to the Node parent."""
import asyncio
import hmac
import json
import secrets
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.append("/opt/quangit-facebook")
import bridge


async def serve(reader, writer):
    settings = json.loads(await reader.readline())
    account, key = settings["account"], settings["key"].encode()
    peers = set(settings["peers"])
    session = await asyncio.wait_for(bridge.dataGetHome(setCookies=settings.pop("cookie")), 25)
    if not session or str(session.get("FacebookID")) != account:
        raise ValueError("Invalid session")
    listener = bridge.listeningEvent(session)
    sequence = 0

    async def rpc(action, **fields):
        nonlocal sequence
        sequence += 1
        data = dict(account=account, action=action, at=bridge.millis(),
                    nonce=secrets.token_hex(16), **fields)
        raw = json.dumps(data, separators=(",", ":")).encode()
        prefix = f'{settings["run"]}.{sequence}.'.encode()
        signature = hmac.digest(key, prefix + raw, "sha256").hex().encode()
        writer.write(signature + b" " + raw + b"\n")
        await writer.drain()
        return json.loads(await asyncio.wait_for(reader.readline(), 12))

    async def listen():
        next_claim = 0
        loop = asyncio.get_running_loop()
        while True:
            if listener.connection_state in ("auth_required", "fatal"):
                raise RuntimeError("Authentication failed")
            if listener.connection_state != "connected":
                await asyncio.sleep(0.3)
                continue
            if loop.time() >= next_claim:
                # The parent never returns a job for a connection test.
                job = await rpc("claim", mode="standard")
                if settings["probe"]:
                    return
                next_claim = loop.time() + 3
                if job:
                    state = await asyncio.wait_for(bridge.send(job, "standard", peers, listener, session), 12)
                    await rpc("receipt", requestId=job["requestId"], state=state)
            item = bridge.incoming(await listener.get_message(timeout=1), "standard", peers)
            if item:
                await rpc("receive", **item)

    tasks = [asyncio.create_task(fn()) for fn in (listener.connect_mqtt, listen)]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def main():
    reader, writer = await asyncio.open_connection(sock=socket.socket(fileno=3))
    try:
        await serve(reader, writer)
    finally:
        writer.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        raise SystemExit(1) from None
