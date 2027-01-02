package com.ismd5.core

import kotlinx.serialization.json.*
import okio.ByteString.Companion.encodeUtf8

internal val NOTICE_CATEGORIES = setOf("security", "system", "account", "messages", "addons")

data class NativeNotice(val id: String, val category: String, val title: String, val message: String,
    val read: Boolean, val createdAt: String, val approvalId: String? = null)
data class NativeInbox(val items: List<NativeNotice>, val unread: Int, val nextCursor: String?) {
    companion object {
        private val id = Regex("[a-f0-9]{24}")
        fun from(data: JsonObject, importantOnly: Boolean = true): NativeInbox {
            val rows = data["items"] as? JsonArray ?: throw ProtocolFailure()
            if (rows.size > 20) throw ProtocolFailure()
            val items = rows.map { value ->
                val row = value as? JsonObject ?: throw ProtocolFailure()
                fun text(key: String, max: Int): String {
                    val p = row[key] as? JsonPrimitive ?: throw ProtocolFailure()
                    if (!p.isString) throw ProtocolFailure()
                    if (key in setOf("title", "message")) return p.content.take(max)
                    if (p.content.length > max) throw ProtocolFailure()
                    return p.content
                }
                val key = text("id", 24); if (!id.matches(key)) throw ProtocolFailure()
                val category = text("category", 20)
                if (category !in NOTICE_CATEGORIES || importantOnly && category !in setOf("security", "system")) throw ProtocolFailure()
                val detail = row["data"] as? JsonObject
                val approval = if (category == "security" && detail?.get("approvalState") == JsonPrimitive("pending"))
                    (detail["approvalId"] as? JsonPrimitive)?.contentOrNull?.takeIf(id::matches) else null
                NativeNotice(key, category, text("title", 160), text("message", 2000),
                    row.flag("read"), text("createdAt", 40), approval)
            }
            if (items.map { it.id }.distinct().size != items.size) throw ProtocolFailure()
            val unread = (data["unread"] as? JsonPrimitive)?.intOrNull ?: throw ProtocolFailure()
            if (unread !in 0..1_000_000) throw ProtocolFailure()
            val next = data["nextCursor"]?.takeUnless { it is JsonNull }?.let {
                val p = it as? JsonPrimitive ?: throw ProtocolFailure()
                if (!p.isString || !id.matches(p.content)) throw ProtocolFailure()
                p.content
            }
            return NativeInbox(items, unread, next)
        }
    }
}

data class InboxFilter(val query: String = "", val category: String = "", val unread: Boolean = false) {
    internal fun parameters() = buildList {
        require(query.length <= 100 && query.none(Char::isISOControl))
        require(category.isEmpty() || category in NOTICE_CATEGORIES)
        if (query.isNotBlank()) add("q" to query.trim())
        if (category.isNotEmpty()) add("category" to category)
        if (unread) add("unread" to "1")
    }
}

fun noticeOwner(userId: String): String = ("inbox-v1/" + userId).encodeUtf8().sha256().hex()

// The server orders the authenticated inbox by descending ObjectId. Remember the
// newest seen ID even when that item is already read, including across restarts.
data class NoticeUpdate(val latest: String, val alert: Boolean)
fun NativeInbox.after(previous: String?): NoticeUpdate {
    val latest = maxOf(previous.orEmpty(), items.maxOfOrNull { it.id }.orEmpty())
    val alert = previous != null && unread > 0 && items.any { !it.read && it.id > previous }
    return NoticeUpdate(latest, alert)
}
