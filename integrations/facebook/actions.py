"""Explicit fbchat-v2 2.4.3 bindings for an authenticated owner on the private pipe."""
import asyncio
import base64
import json
import re
import tempfile
from pathlib import Path

from fbchat_v2 import SendAPI, changeTheme, createNotes, editMessage
from fbchat_v2._features._facebook import (
    _archivePost, _blocking, _changeBio, _createPost, _deletePost, _get_user_info,
    _marketplace, _notification, _professional, _reactionPost, _registerOnProfile,
    _search, _unFriend,
)
from fbchat_v2._features._thread import (
    _addAdmin, _all_thread_data, _changeEmoji, _changeNameThread, _changeNickname,
)
from fbchat_v2._messaging import _attachments, _message_requests, _reactions, _unsend

# The binding, parameter order and defaults belong to this release, never to the caller.
SIMPLE = {
    "requests": (_message_requests.func, ()),
    "edit": (editMessage.func, ("message", "text")),
    "admin": (_addAdmin.func, ("thread", "user", "enabled")),
    "rename": (_changeNameThread.func, ("thread", "name")),
    "nickname": (_changeNickname.func, ("thread", "user", "name")),
    "icon": (_changeEmoji.func, ("thread", "emoji")),
    "themes": (changeTheme.listThemes, ()),
    "findTheme": (changeTheme.findTheme, ("theme",)),
    "theme": (changeTheme.changeTheme, ("thread", "theme")),
    "notes": (createNotes.checkNote, ()),
    "createNote": (createNotes.createNote, ("status",)),
    "deleteNote": (createNotes.deleteNote, ("note",)),
    "replaceNote": (createNotes.recreateNote, ("note", "status")),
    "users": (_search.func, ("search",)),
    "profile": (_get_user_info.func, ("user",)),
    "notifications": (_notification.func, ()),
    "bio": (_changeBio.func, ("bio", "publish")),
    "professional": (_professional.func, ("enabled",)),
    "addProfile": (_registerOnProfile.func, ("name", "username")),
    "unfriend": (_unFriend.func, ("user",)),
    "publish": (_createPost.func, ("text",)),
    "postReaction": (_reactionPost.func, ("post", "reaction")),
    "archive": (_archivePost.func, ("post", "origin")),
    "deletePost": (_deletePost.func, ("post", "origin")),
    "product": (_marketplace.getInformationProductItemMarketPlace, ("product",)),
}
THREADS = {"threadInfo": "threadInfomation", "admins": "getAdmin", "memberList": "exportMemberListToJson"}
SEND = {"send", "sendGroup", "sendAttachment", "groupAttachment", "createGroup"}
GO = {"typing", "markRead", "goSend", "goReact", "goEdit", "goUnsend", "goImage", "goFile",
      "secureSend", "secureReact", "secureTyping", "secureEdit", "secureUnsend", "secureImage",
      "secureVideo", "secureDocument", "secureAudio", "secureSticker", "download"}
ACTIONS = set(SIMPLE) | set(THREADS) | SEND | GO | {
    "upload", "react", "unreact", "unsend", "block", "unblock", "listing", "threads", "conversations",
    "health", "watch", "events", "stopWatch"
}
MAX_FILE = 10 * 1024 * 1024


def file_bytes(file):
    data = base64.b64decode(file["data"], validate=True)
    if not 0 < len(data) <= MAX_FILE or Path(file["name"]).name != file["name"] or file["name"].startswith("."):
        raise ValueError()
    return data


async def go_action(name, a, listener, monitor):
    actions = listener.actions
    mid, text = a.get("message"), a.get("text", "")
    reply, emoji = a.get("reply", ""), a.get("emoji", "")
    thread = int(a.get("thread", "0"))
    chat = a["peer"] + "@msgr" if "peer" in a else ""
    sender = a["sender"] + "@msgr" if "sender" in a else ""
    if name == "download":
        return await monitor.download(actions, a["reference"])
    if name == "typing":
        return await actions.send_typing_indicator(thread, a["enabled"], a["isGroup"])
    if name == "markRead":
        return await actions.mark_read(thread, a["timestamp"])
    if name == "goSend":
        return await listener.send_message(thread, text, reply)
    if name == "goReact":
        return await actions.send_reaction(thread, mid, emoji)
    if name == "goEdit":
        return await actions.edit_message(mid, text)
    if name == "goUnsend":
        return await actions.unsend_message(mid)
    if name == "secureSend":
        return await listener.send_e2ee_message(chat, text, reply, sender)
    if name == "secureReact":
        return await actions.send_e2ee_reaction(chat, mid, sender, emoji)
    if name == "secureEdit":
        return await actions.edit_e2ee_message(chat, mid, text)
    if name == "secureUnsend":
        return await actions.unsend_e2ee_message(chat, mid)
    if name == "secureTyping":
        return await actions.send_e2ee_typing(chat, a["enabled"])
    f = a["file"]
    data, mime = file_bytes(f), f["mime"]
    if name == "goFile":
        return await actions.send_file(thread, data, f["name"], mime, text, reply)
    if name == "goImage":
        return await actions.send_image(thread, data, f["name"], text, reply)
    args = dict(mime_type=mime, reply_to_id=reply, reply_to_sender_jid=sender)
    if name == "secureDocument":
        return await actions.send_e2ee_document(chat, data, f["name"], **args)
    if name == "secureAudio":
        return await actions.send_e2ee_audio(chat, data, **args)
    if name == "secureImage":
        return await actions.send_e2ee_image(chat, data, caption=text, **args)
    if name == "secureVideo":
        return await actions.send_e2ee_video(chat, data, caption=text, **args)
    if name == "secureSticker":
        return await actions.send_e2ee_sticker(chat, data, **args)
    raise ValueError()


def conversations(raw, account, peers, search):
    """The SDK's group summary drops one-to-one chats. Project only inbox metadata."""
    nodes = json.loads(raw)["o0"]["data"]["viewer"]["message_threads"]["nodes"]
    if not isinstance(nodes, list):
        raise ValueError()
    result, seen = [], set()
    for row in nodes[:50]:
        key = row.get("thread_key") if isinstance(row, dict) else None
        if not isinstance(key, dict):
            continue
        other = key.get("other_user_id")
        group = key.get("thread_fbid")
        if bool(group) == bool(other):
            continue
        thread = str(group or other)
        identity = (bool(group), thread)
        if not re.fullmatch(r"[1-9][0-9]{0,24}", thread) or thread == account or identity in seen:
            continue
        seen.add(identity)
        name = row.get("name")
        if other and not name:
            participants = row.get("all_participants")
            edges = participants.get("edges") if isinstance(participants, dict) else None
            for edge in edges if isinstance(edges, list) else []:
                node = edge.get("node") if isinstance(edge, dict) else None
                actor = node.get("messaging_actor") if isinstance(node, dict) else None
                if isinstance(actor, dict) and str(actor.get("id")) == thread:
                    name = actor.get("name")
                    break
        name = name.strip()[:160] if isinstance(name, str) else ""
        if search.casefold() in name.casefold() or search in thread:
            result.append(dict(thread=thread, name=name, isGroup=bool(group),
                               allowed=bool(group) or thread in peers))
    return result


async def invoke(name, a, session, listener, monitor):
    if name in SIMPLE:
        fn, fields = SIMPLE[name]
        return await fn(session, *(a[key] for key in fields))
    if name in GO:
        return await go_action(name, a, listener, monitor)
    if name == "health":
        return monitor.health(listener)
    if name in {"watch", "events", "stopWatch"}:
        return monitor.control(name, a)
    if name in THREADS or name in {"threads", "conversations"}:
        info = await _all_thread_data.func(session)
        if name == "conversations":
            return conversations(info["dataGet"], monitor.account, monitor.peers, a.get("search", ""))
        if name in THREADS:
            value = await _all_thread_data.features(info["dataGet"], a["thread"], THREADS[name])
            if isinstance(value, str):
                raise ValueError()
            return value
        items = info["dataAllThread"]
        search = a.get("search", "").casefold()
        return [{"thread": key, "name": title} for key, title in zip(items["threadIDList"], items["threadNameList"])
                if search in str(title or "").casefold() or search in str(key)]
    if name in SEND:
        target = a.get("members") or a.get("peer") or a.get("thread")
        return await SendAPI().send(session, a.get("text", ""), target,
                                    typeAttachment=a.get("kind"), attachmentID=a.get("attachments"),
                                    typeChat=None if "thread" in a else "user",
                                    replyMessage=bool(a.get("reply")), messageID=a.get("reply"))
    if name == "upload":
        file = a["file"]
        data = file_bytes(file)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / file["name"]
            path.write_bytes(data)
            result = await _attachments.func(str(path), session)
            if not result or not result.get("attachmentID"):
                raise ValueError()
            return {k: result.get(k) for k in ("attachmentID", "typeAttachment", "attachmentType")}
    if name == "unsend":
        return await _unsend.func(a["message"], session)
    if name in ("react", "unreact"):
        response = await _reactions.func(session, "add" if name == "react" else "remove", a["message"], a["emoji"])
        payload = json.loads(response.text.removeprefix("for (;;);"))
        if (not isinstance(payload, dict) or payload.get("errors") or payload.get("error")
                or not isinstance((payload.get("data") or {}).get("message_reaction_mutation"), dict)):
            raise ValueError()
        return {"success": 1}
    if name in ("block", "unblock"):
        return await _blocking.func(session, a["user"], name)
    if name == "listing":
        return await _marketplace.createItem(
            session, a["name"], a.get("brand", ""), a["price"], a["currency"], a["description"],
            a.get("tags", []), a["category"], a["photos"],
            {"latitude": a["latitude"], "longitude": a["longitude"]})
    raise ValueError()


PRIVATE = re.compile(r"cookie|token|secret|password|session|signature|dtsg|jazoest|hash|media_?key|"
                     r"direct_?path|header|authorization|^raw|^debug|^error|^exception|^dataGet$", re.I)


def public_output(value, session):
    # Provider failures can contain arbitrary HTTP bodies, headers and account data.
    if not isinstance(value, (dict, list)) or (isinstance(value, dict) and (
            value.get("error") or value.get("errors") or value.get("success") in (False, 0)
            or value.get("status") == "error" or value.get("deliveryStatus") in ("failed", "unknown"))):
        raise ValueError()
    secrets = [s for k, s in session.items() if PRIVATE.search(k) and isinstance(s, str) and len(s) >= 8]
    secrets.extend(part.partition("=")[2] for part in session.get("cookieFacebook", "").split(";")
                   if part.strip().startswith(("xs=", "datr=", "fr=")))
    budget = 40000

    def clean(item, depth=0):
        nonlocal budget
        if depth > 7 or budget <= 0:
            return "…"
        budget -= 12
        if isinstance(item, dict):
            result = {}
            for k, v in item.items():
                if budget <= 0:
                    result["…"] = True
                    break
                if not PRIVATE.search(str(k)):
                    result[clean(str(k), depth + 1)] = clean(v, depth + 1)
            return result
        if isinstance(item, (list, tuple)):
            return [clean(entry, depth + 1) for entry in item[:500] if budget > 0]
        if isinstance(item, str):
            if any(s and s in item for s in secrets) or re.search(r"(?i)\b(?:c_user|xs|access_token)=", item):
                return "…"
            budget -= min(2000, len(item))
            return item[:2000] + ("…" if len(item) > 2000 else "")
        if isinstance(item, int) and item > 2**53-1:
            return str(item)
        return item
    return json.dumps(clean(value), ensure_ascii=False, allow_nan=False, separators=(",", ":"))


async def execute(job, session, listener, monitor, peers, now):
    name, args = job["name"], job["args"]
    seconds = min(33, (job["deadline"] - now) / 1000 - 1)
    if (seconds <= 0 or name not in ACTIONS or (args.get("peer") and args["peer"] not in peers)
            or any(member not in peers for member in args.get("members", []))):
        raise ValueError()
    async def checked():
        # Thread IDs and user IDs share the same syntax. Do not allow direct
        # messages to bypass the peer list through a group or Go send form.
        group_only = name in ("sendGroup", "groupAttachment") or args.get("isGroup")
        if name in ("goSend", "goFile", "goImage") and args["thread"] == monitor.account:
            raise ValueError()
        if group_only or (name in ("goSend", "goFile", "goImage") and args["thread"] not in peers):
            info = await _all_thread_data.func(session)
            if args["thread"] not in info["dataAllThread"]["threadIDList"]:
                raise ValueError()
        return await invoke(name, args, session, listener, monitor)

    result = await asyncio.wait_for(checked(), seconds)
    if name == "download":
        if not isinstance(result, bytes) or not 0 < len(result) <= MAX_FILE:
            raise ValueError()
        return base64.b64encode(result).decode("ascii")
    return public_output(result, session)
