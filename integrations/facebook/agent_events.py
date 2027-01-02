"""Normalize the managed stream. Never copy provider envelopes or media keys into MCP."""
import re
import secrets
import time
from collections import OrderedDict


class AgentEvents:
    def __init__(self, account, peers):
        self.account = account
        self.peers = peers
        self.files = OrderedDict()
        self.groups = set()

    def remember(self, items):
        result = []
        for item in items[:8]:
            if item.file_size > 10 * 1024 * 1024 or item.type not in (
                    "image", "sticker", "video", "voice", "audio", "file", "document"):
                continue
            ref = secrets.token_urlsafe(12)
            self.files[ref] = (time.monotonic() + 1800, item)
            while len(self.files) > 128:
                self.files.popitem(last=False)
            result.append(dict(reference=ref, type=item.type, bytes=item.file_size))
        return result

    def lookup(self, reference):
        expires, file = self.files[reference]
        if expires <= time.monotonic():
            del self.files[reference]
            raise ValueError()
        return file

    def parse(self, event, encrypted, now):
        if not isinstance(event, dict):
            return []
        if not encrypted:
            return self.standard(event)
        from fbchat_v2._messaging._router import parse_bridge_event
        data = event.get("data") or {}
        item = parse_bridge_event(self.account, event, actor=self.account, include_self=True)
        if not item or not item.target or item.receipt_type in ("read-self", "played-self", "sender"):
            return []
        peer = str(item.target).removesuffix("@msgr")
        if not re.fullmatch(r"[1-9]\d{0,24}", peer):
            return []
        sender = item.sender_id or item.sender_jid.split("@")[0].split(":")[0]
        group = not item.e2ee and peer in self.groups
        if not group and peer not in self.peers:
            return []
        if item.e2ee and item.target != peer + "@msgr":
            return []
        if item.kind=="message" and not sender:
            return []
        if not group and sender and sender not in (self.account, peer):
            return []
        if sender == self.account and item.kind != "message":
            return []
        kind = {"message": "human" if sender == self.account else "message",
                "reaction": "reaction", "edit": "edit", "unsend": "unsend",
                "typing": "typing", "delivery_receipt": "delivered",
                "read_receipt": "read" if item.e2ee else "readThrough",
                "played_receipt": "played"}.get(item.kind)
        if not kind or (group and (not sender.isdigit() or sender == self.account)):
            return []
        at = item.watermark_ts if kind == "readThrough" else item.timestamp_ms
        if not at and item.kind == "message":
            return []
        if kind == "message" and len(item.text) > 2000:
            return []
        row = dict(mode="e2ee" if item.e2ee else "standard", peer=peer,
                   timestamp=at or now, kind=kind, text="", mid=item.message_id or kind)
        if group:
            mentions = data.get("mentions") or []
            addressed = (any(isinstance(m, dict) and str(m.get("userId")) == self.account for m in mentions)
                         or str((data.get("replyTo") or {}).get("senderId")) == self.account
                         or command(item.text))
            if kind == "message" and not addressed:
                return []
            row.update(group=True, addressed=addressed, sender=sender)
        if kind in ("message", "edit"):
            row["text"] = item.text if len(item.text) <= 2000 else ""
            if item.reply_to_id:
                row["quote"] = item.reply_to_id
            if item.attachments:
                row["files"] = self.remember(item.attachments)
        if kind == "reaction":
            row["emoji"] = item.emoji[:32]
        if kind == "typing":
            row["typing"] = item.is_typing
        return [dict(row, mid=mid) for mid in (item.message_ids or (row["mid"],))
                if 0 < len(mid) <= 256]

    def standard(self, event):
        peer, sender = str(event.get("replyToID")), str(event.get("userID"))
        group = event.get("type") == "thread" and peer in self.groups
        if group:
            if sender == self.account or not sender.isdigit() or not command(event.get("body")):
                return []
        elif event.get("type") != "user" or peer not in self.peers or sender not in (peer, self.account):
            return []
        text = event.get("body") or ""
        mid = str(event.get("messageID") or "")
        at = str(event.get("timestamp"))
        if not mid or len(mid) > 256 or not at.isdigit() or len(at) != 13 or len(text) > 2000:
            return []
        row = dict(mode="standard", peer=peer, mid=mid, timestamp=int(at),
                   kind="human" if sender == self.account else "message",
                   text="" if sender == self.account else text)
        if group:
            row.update(group=True, addressed=True, sender=sender)
        attachment = event.get("attachments")
        if isinstance(attachment, dict) and isinstance(attachment.get("url"), str):
            url = attachment["url"]
            if url.startswith("https://") and len(url) <= 4096:
                row["files"] = [dict(url=url, type="image", bytes=0)]
        return [row]


def command(value):
    return bool(re.match(r"^/(?:gia|price|hotro|help|human|nhanvien)(?:\s|$)", value or "", re.I))
