package com.ismd5.core

import java.text.SimpleDateFormat
import java.util.*
import kotlinx.serialization.json.*

enum class NoticeKind { INFO, SUCCESS, WARNING, DANGER }
enum class NoticeDelay(val minutes: Long) { NOW(0), QUARTER(15), HOUR(60), DAY(1440) }

fun AdminUser.canReceiveNotice(access: AdminAccess) = active && status == "active" &&
    objectId.matches(id) && AdminSection.USERS.permitted(access) && access.can("notifications.write")

class PersonalNotice(
    val title: String, val message: String, val system: Boolean, val kind: NoticeKind,
    val delay: NoticeDelay
) {
    private val requestId = UUID.randomUUID().toString()
    val at = if (delay == NoticeDelay.NOW) null else System.currentTimeMillis() + delay.minutes * 60000L

    fun valid() = title.isNotBlank() && title.length <= 160 && title.none(Char::isISOControl) &&
        message.isNotBlank() && message.length <= 2000 && message.none { it.isISOControl() && it != '\n' } &&
        (at == null || at > System.currentTimeMillis())

    internal fun payload(target: AdminUser) = buildJsonObject {
        require(valid())
        put("requestId", requestId)
        put("userId", target.id)
        put("title", title.trim())
        put("message", message.trim())
        put("category", if (system) "system" else "messages")
        put("type", kind.name.lowercase(Locale.ROOT))
        if (at != null) put("runAt", SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(at)))
    }
}

internal fun NativeApi.submitNotice(section: AdminSection, access: AdminAccess, content: AdminContent,
                                    command: AdminDrill.NotifyUser): DrillResult {
    val target = command.target
    require(section == AdminSection.USERS && target.canReceiveNotice(access) && command.notice.valid())
    require(content.users.singleOrNull { it.id == target.id } == target)
    val current = adminContent(section, command.page, command.search).users.singleOrNull { it.id == target.id }
    if (current != target) throw DeskChanged()
    val body = command.notice.payload(target)
    val result = request("/api/admin/notifications", body)
    if (!result.text("id").matches(Regex("[0-9a-f]{64}")) || result.number("total") != 1L ||
        result.text("title") != command.notice.title.trim() || result.text("status") !in setOf("pending","processing","completed") ||
        (result["role"] as? JsonPrimitive)?.contentOrNull.orEmpty().isNotEmpty() ||
        ("runAt" in body && body["runAt"] != result["runAt"])) throw ProtocolFailure()
    return DrillResult.Updated
}
