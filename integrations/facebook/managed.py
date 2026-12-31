"""One managed Messenger session. File descriptor 3 is private to the Node parent."""
import asyncio
import hmac
import json
import math
import os
import secrets
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.extend(["/opt/fbchat", "/opt/quangit-facebook"])
import bridge
from monitor import Monitor
from agent_events import AgentEvents


async def serve(reader, writer):
    settings = json.loads(await reader.readline())
    account, key = settings["account"], settings["key"].encode()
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

    session, issue = await bridge.identify(account, settings.pop("cookie"))
    if issue:
        await rpc("connectionError", reason=issue)
        return
    failure = await connect(settings, session, rpc)
    if failure:
        await rpc("connectionError", **failure)


GO_PHASES = {
    "contract": "contract", "new client": "client",
    "regular connect": "messengerConnect", "regular ready": "messengerReady",
    "E2EE connect": "e2eeConnect", "E2EE ready": "e2eeReady",
}
GO_CODES = frozenset({
    "auth_failed", "checkpoint_required", "config_invalid", "device_state_invalid",
    "device_state_lost", "network_disconnected", "connection_failed", "protocol_error",
    "auth_required", "configuration", "network", "protocol", "retry_disabled",
    "retry_exhausted", "cancelled", "stopped",
})


def go_failure(status, exc=None, phase="listener"):
    # fbchat-v2 wraps the structured failure_code in BridgeStartupError. Never
    # forward exception text, arbitrary SDK codes or unrecognized phase names.
    code = None
    for _ in range(8):
        if not isinstance(exc, BaseException):
            break
        step = getattr(exc, "phase", None)
        if isinstance(step, str) and phase == "listener":
            phase = GO_PHASES.get(step, phase)
        value = getattr(exc, "failure_code", None)
        if isinstance(value, str) and value in GO_CODES:
            code = value
            break
        if isinstance(exc, FileNotFoundError):
            code = "file_missing"
        elif isinstance(exc, PermissionError):
            code = "access_denied"
        elif isinstance(exc, asyncio.TimeoutError):
            code = "timeout"
        elif isinstance(exc, OSError) and not code:
            code = "io_error"
        exc = exc.__cause__ or getattr(exc, "cause", None) or exc.__context__
    reason = status.get("reason")
    if status.get("state") == "auth_required" and code not in ("auth_failed", "checkpoint_required"):
        code = "auth_required"
    elif not code or code == "io_error":
        if isinstance(reason, str) and reason in GO_CODES:
            code = reason
    code = code or "unknown"

    # Keep the coarse result for older clients and session health handling.
    if code in ("auth_required", "auth_failed", "checkpoint_required"):
        issue = "goAuth"
    elif code == "device_state_lost":
        issue = "device"
    elif phase in ("init", "contract", "client") or code in ("file_missing", "access_denied"):
        issue = "goInit"
    elif code in ("network", "network_disconnected", "connection_failed", "timeout"):
        issue = "network"
    elif phase in ("messengerConnect", "messengerReady"):
        issue = "goMessenger"
    else:
        issue = "e2ee"
    return dict(reason=issue, goDiagnostic=dict(phase=phase, code=code))


def listener_issue(listener, encrypted, exc=None):
    status = getattr(listener, "connection_status", {})
    if encrypted:
        return go_failure(status, exc)
    if status.get("state") == "auth_required" or status.get("reason") == "auth_required":
        return dict(reason="auth")
    if status.get("reason") == "network" or isinstance(exc, (OSError, asyncio.TimeoutError)):
        return dict(reason="network")
    return dict(reason="messenger")


async def connect(settings, session, rpc):
    account = settings["account"]
    peers = bridge.AllPeers(account) if settings.get("allPeers") is True else set(settings["peers"])
    encrypted = bool(settings.get("e2ee"))
    mode = "e2ee" if encrypted else "standard"
    monitor = Monitor(account, peers, encrypted)
    monitor.agent = AgentEvents(account, peers)
    loop = asyncio.get_running_loop()
    if encrypted:
        binary = Path(os.environ["FBCHAT_E2EE_BIN"])
        if not binary.is_absolute() or not binary.is_file() or not os.environ.get("FBCHAT_E2EE_SHA256"):
            return dict(reason="binary")
        try:
            listener = bridge.listeningE2EEEvent(session, binary_path=str(binary))
        except (ValueError, OSError, RuntimeError) as exc:
            return go_failure({}, exc, "init")
        # The pinned SDK allows 395 seconds across contract, client, MQTT and E2EE.
        # This is not a claim. The parent cannot mark this account ready or dispatch work yet.
        await rpc("goStartup", seconds=math.ceil(listener.startup_timeout))
        queue = asyncio.Queue(maxsize=256)

        def enqueue(event):
            if queue.full():
                monitor.dropped += 1
            else:
                queue.put_nowait(event)

        listener.on_message(lambda event: loop.call_soon_threadsafe(enqueue, event))

        async def read_event():
            try:
                return await asyncio.wait_for(queue.get(), 1)
            except asyncio.TimeoutError:
                return None
    else:
        listener = bridge.listeningEvent(session)

        async def read_event():
            return await listener.get_message(timeout=1)

    async def operate(job):
        try:
            from actions import execute
            output = await execute(job, session, listener, monitor, peers, bridge.millis())
            return dict(ticket=job["ticket"], ok=True, output=output)
        except Exception:
            return dict(ticket=job["ticket"], ok=False, output="")

    operation = None

    async def listen():
        nonlocal operation
        next_claim = 0
        while True:
            state = listener.connection_state
            ready = state == "connected"
            if encrypted and state in ("auth_required", "fatal", "connected"):
                # The SDK can publish a terminal state before connect_mqtt exits.
                try:
                    ready = listener.wait_until_connected(0, require_e2ee=True)
                except Exception as exc:
                    return listener_issue(listener, encrypted, exc)
            if state in ("auth_required", "fatal"):
                return listener_issue(listener, encrypted)
            if operation and operation.done():
                await rpc("operationResult", **operation.result())
                operation = None
            if not ready:
                await asyncio.sleep(0.3)
                continue
            if loop.time() >= next_claim:
                # The parent never returns a job for a connection test.
                job = await rpc("claim", mode=mode, dropped=monitor.dropped + getattr(listener, "droppedMessages", 0),
                                attempts=int(getattr(listener, "connection_status", {}).get("attempt", 0) or 0))
                if settings["probe"]:
                    return
                next_claim = loop.time() + 3
                if job and "groups" in job:
                    monitor.agent.groups = set(job["groups"])
                    if not job.get("requestId") and "operation" not in job:
                        job = None
                if job and "operation" in job:
                    if operation is not None:
                        raise RuntimeError("Operation already active")
                    operation = asyncio.create_task(operate(job["operation"]))
                elif job:
                    try:
                        state, provider = await asyncio.wait_for(
                            bridge.deliver(job, mode, peers, listener, session, monitor.agent.groups),
                            20 if job.get("asset") else 12)
                    except asyncio.TimeoutError:
                        state, provider = "unknown", {}
                    await rpc("receipt", requestId=job["requestId"], state=state, **provider)
            event = await read_event()
            try:
                monitor.capture(event)
            except (ValueError, KeyError, TypeError):
                monitor.dropped += 1
            try:
                items = monitor.agent.parse(event, encrypted, bridge.millis())
            except (TypeError, ValueError, KeyError, AttributeError):
                monitor.dropped += 1
                continue
            for item in items:
                await rpc("receive", **item)

    tasks = [asyncio.create_task(fn()) for fn in (listener.connect_mqtt, listen)]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        # A listener can terminate before the polling loop observes its final state.
        if tasks[1] in done:
            return tasks[1].result()
        return listener_issue(listener, encrypted, tasks[0].exception())
    finally:
        monitor.clear()
        if operation:
            tasks.append(operation)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def main():
    reader, writer = await asyncio.open_connection(sock=socket.socket(fileno=3), limit=14 * 1024 * 1024)
    try:
        await serve(reader, writer)
    finally:
        writer.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        raise SystemExit(1) from None
