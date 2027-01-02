"""Per-process, opt-in live view. No history is stored or forwarded to OAuth clients."""
import asyncio
import secrets
import time
from collections import deque
from urllib.parse import urlsplit


class Monitor:
    def __init__(self, account, peers, encrypted):
        self.account, self.peers, self.encrypted = account, peers, encrypted
        self.started = time.monotonic()
        self.count = self.dropped = 0
        self.rows = deque(maxlen=50)
        self.timer = None
        self.clear()

    def clear(self):
        if self.timer:
            self.timer.cancel()
        self.rows.clear()
        self.target, self.group = "", False

    def health(self, listener):
        return dict(state=listener.connection_state, e2ee=self.encrypted,
                    uptime=int(time.monotonic() - self.started), received=self.count,
                    dropped=self.dropped, watching=self.target, buffered=len(self.rows))

    def control(self, name, args):
        if name == "watch":
            if not args["isGroup"] and args["thread"] not in self.peers:
                raise ValueError()
            self.clear()
            self.target, self.group = args["thread"], args["isGroup"]
            self.timer = asyncio.get_running_loop().call_later(300, self.clear)
            return dict(watching=self.target, seconds=300)
        if name == "stopWatch":
            self.clear()
            return dict(watching=False)
        search = args.get("search", "").casefold()
        return dict(watching=self.target, events=[
            row for row, _ in reversed(self.rows) if not search or search in str(row).casefold()
        ])

    def capture(self, event):
        if not event or not isinstance(event, dict):
            return
        self.count += 1
        if not self.target:
            return
        if self.encrypted:
            from fbchat_v2._messaging._router import parse_bridge_event
            item = parse_bridge_event(self.account, event, actor=self.account, include_self=True)
            if not item or str(item.target) not in {self.target, self.target + "@msgr"}:
                return
            if self.group and (item.e2ee or item.sender_id == self.target):
                return
            row = dict(type=item.kind, sender=item.sender_id, message=item.message_id,
                       text=item.text[:2000], emoji=item.emoji, at=item.timestamp_ms,
                       e2ee=item.e2ee, reply=item.reply_to_id, typing=item.is_typing,
                       watermark=item.watermark_ts, ids=item.message_ids[:20])
            files = {secrets.token_urlsafe(12): f for f in item.attachments[:8]}
            if files:
                row["files"] = [dict(reference=key, name=f.file_name[:128], type=f.type, size=f.file_size)
                                for key, f in files.items()]
        else:
            expected = "thread" if self.group else "user"
            if event.get("type") != expected or str(event.get("replyToID")) != self.target:
                return
            row = dict(type=expected, sender=str(event.get("userID")), message=event.get("messageID"),
                       text=str(event.get("body") or "")[:2000], at=event.get("timestamp"))
            if isinstance(event.get("attachments"), dict) and event["attachments"].get("id"):
                row["attachmentID"] = event["attachments"]["id"]
            files = {}
        self.rows.append((row, files))

    async def download(self, actions, reference):
        # Accept only opaque references to files from this watch, never caller-supplied URLs/keys.
        f = next((files[reference] for _, files in self.rows if reference in files), None)
        if not f and hasattr(self,"agent"):
            f = self.agent.lookup(reference)
        if not f or f.file_size > 10 * 1024 * 1024:
            raise ValueError()
        if f.is_e2ee_downloadable:
            if not f.direct_path.startswith("/") or f.direct_path.startswith("//") or "\\" in f.direct_path:
                raise ValueError()
            kind = {"file": "document", "voice": "audio"}.get(f.type, f.type)
            result = await actions.download_e2ee_media(
                f.direct_path, f.media_key, f.media_sha256, f.media_enc_sha256, kind, f.mime_type, f.file_size)
            return result.get("data")
        site = urlsplit(f.url)
        if (site.scheme != "https" or site.username is not None or site.port not in (None, 443)
                or "\\" in f.url or not (site.hostname or "").endswith((".fbcdn.net", ".fbsbx.com"))):
            raise ValueError()
        return await actions.download_media(f.url)
