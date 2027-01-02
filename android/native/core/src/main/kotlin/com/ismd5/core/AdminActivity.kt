package com.ismd5.core

import kotlinx.serialization.json.*

enum class ActivityChange { RETRY_MAIL, CANCEL_MAIL, RETRY_HOOK, RESTORE }
private val restoreGrants = mapOf("core.products" to "commerce.write", "core.product-categories" to "commerce.write",
    "core.cron-jobs" to "cron.write",
    "core.webhooks" to "webhooks.write", "core.incidents" to "incidents.write")
private val trashId = Regex("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")
private fun JsonObject.code(key: String) = display(key, 161).takeIf { it.matches(Regex("[a-zA-Z0-9_.:-]{1,160}")) }.orEmpty()
private fun JsonObject.yes(key: String) = this[key] == JsonPrimitive(true)
private fun JsonObject.codeHttp() = amount("statusCode")?.takeIf { it in 100..599 }

// Never retain mail, event payloads, webhook URLs, recovery snapshots, or raw log messages.
data class ActivityEntry(
    val section: AdminSection, val id: String, val state: String, val at: String,
    val name: String = "", val source: String = "", val requestId: String = "",
    val correlation: String = "", val http: Long? = null, val attempts: Long? = null,
    val updated: String = "", val actionable: Boolean = false, val batch: Boolean = false
) {
    fun choices(access: AdminAccess): List<ActivityChange> {
        if (!section.permitted(access) || !actionable) return emptyList()
        return when (section) {
            AdminSection.OUTBOX -> if (!objectId.matches(id) || !access.can("email.write") || batch) emptyList()
                else when (state) {
                    "pending" -> listOf(ActivityChange.CANCEL_MAIL)
                    "failed" -> listOf(ActivityChange.RETRY_MAIL, ActivityChange.CANCEL_MAIL)
                    else -> emptyList()
                }
            AdminSection.WEBHOOKS -> if (objectId.matches(id) && access.can("webhooks.write") &&
                state in setOf("failed","cancelled") && objectId.matches(source) && correlation.isNotBlank())
                    listOf(ActivityChange.RETRY_HOOK) else emptyList()
            AdminSection.TRASH -> if (trashId.matches(id) && access.can("trash.write") &&
                restoreGrants[source]?.let(access::can) == true) listOf(ActivityChange.RESTORE) else emptyList()
            else -> emptyList()
        }
    }
}

internal val activitySections = setOf(AdminSection.OUTBOX, AdminSection.WEBHOOKS, AdminSection.EVENTS,
    AdminSection.LOGS, AdminSection.TRASH)

private fun JsonObject.entry(section: AdminSection, writable: Set<String>): ActivityEntry {
    val key = if (section == AdminSection.TRASH) text("id") else id("_id")
    val state = code("status")
    val at = display("createdAt", 40)
    return when (section) {
        AdminSection.OUTBOX -> {
            val batch = this["batch"]?.let { it != JsonNull } == true || this["batchParent"]?.let { it != JsonNull } == true
            ActivityEntry(section, key, state, at, name = code("kind"), attempts = amount("attempts"),
                updated = display("updatedAt", 40), batch = batch, actionable = !batch && display("updatedAt").isNotEmpty())
        }
        AdminSection.WEBHOOKS -> ActivityEntry(section, key, state, at, name = code("event"),
            source = code("endpoint"), correlation = code("eventId"), http = codeHttp(), attempts = amount("attempts"),
            updated = display("updatedAt", 40), actionable = this["probeKey"].let { it == null || it == JsonNull } &&
                display("lastError") != "Webhook payload exceeds 8 KiB" && display("updatedAt").isNotEmpty())
        AdminSection.EVENTS -> ActivityEntry(section, key, if (yes("webhookPending")) "queued" else "", at,
            name = code("name"), source = code("source"), requestId = code("requestId"), correlation = code("correlationId"))
        AdminSection.LOGS -> ActivityEntry(section, key, code("level"), display("time", 40).ifBlank { at },
            name = code("method"), source = code("serviceRole"), requestId = code("requestId"),
            correlation = code("traceId").takeIf { it.matches(Regex("[a-fA-F0-9]{32}")) }.orEmpty(), http = codeHttp())
        AdminSection.TRASH -> {
            val resource = code("resource")
            val snapshot = this["snapshot"] as? JsonObject
            val name = when (resource) {
                "core.products","core.product-categories","core.webhooks","core.cron-jobs" -> snapshot?.display("name", 120)
                "core.incidents" -> snapshot?.display("title", 120)
                else -> null
            }
            ActivityEntry(section, key, "", display("deletedAt", 40), name = name.orEmpty(), source = resource,
                actionable = resource in writable && resource in restoreGrants)
        }
        else -> throw IllegalArgumentException()
    }
}

internal fun NativeApi.activityPage(section: AdminSection, page: Int, cursor: String?, filter: DeskFilter): AdminContent {
    val outbox = section == AdminSection.OUTBOX
    val result = request(section.path, extraQuery = buildList {
        add("limit" to "20")
        if (section == AdminSection.WEBHOOKS) {
            if (filter.hookDay) add("period" to "24h")
            filter.hookTarget?.let { add("endpoint" to it.id) }
        }
        if (!outbox) add("page" to page.toString())
        cursor?.let { add("cursor" to it) }
        if (filter.query.isNotBlank()) {
            val field = if (section == AdminSection.EVENTS && filter.state.isNotEmpty()) filter.state else "q"
            add(field to filter.query.trim())
        }
        if (filter.state.isNotEmpty() && section != AdminSection.EVENTS)
            add((when (section) {
                AdminSection.LOGS -> "level"
                AdminSection.TRASH -> "resource"
                else -> "status"
            }) to filter.state)
        if (filter.assignment.isNotEmpty()) add("status" to filter.assignment)
    })
    val writable = if (section == AdminSection.TRASH) result.items("resources")
        .filter { it.yes("available") && it.yes("writable") }.map { it.code("resource") }.toSet() else emptySet()
    val rows = result.items().map {
        val entry = it.entry(section, writable)
        if (filter.hookTarget != null && entry.source != filter.hookTarget.id) throw ProtocolFailure()
        AdminRow(entry.id, "", activity = entry)
    }
    if (rows.size > 20) throw ProtocolFailure()
    val next = if (!outbox || result["nextCursor"] == null || result["nextCursor"] == JsonNull) null else result.id("nextCursor")
    if (next != null && (next == cursor || rows.lastOrNull()?.activity?.id != next)) throw ProtocolFailure()
    val total = if (outbox) null else result.number("total")
    return AdminContent(total?.let { listOf(AdminRow("total",it.toString())) }.orEmpty(), rows,
        hasNext = if (total == null) next != null else total > page * 20, nextCursor = next)
}

internal fun NativeApi.applyActivity(section: AdminSection, access: AdminAccess, content: AdminContent,
                                     command: AdminDrill.Change): DrillResult {
    val item = command.item
    require(item.section == section && command.action in item.choices(access) &&
        content.rows.count { it.activity == item } == 1)
    val path = section.path + "/" + item.id
    if (command.action == ActivityChange.RESTORE) {
        // The trash UUID identifies this deletion only. The server checks both grants and the provider again.
        request(section.path + "/" + item.source + "/" + item.id + "/restore", buildJsonObject {}, allowEmpty = true)
        return DrillResult.Updated
    }
    // Query the redacted list by ID, not the detail endpoint that decrypts message bodies.
    val fresh = activityPage(section, 1, null, DeskFilter(item.id)).rows.singleOrNull { it.activity?.id == item.id }?.activity
    if (fresh != item) throw DeskChanged()
    if (command.action == ActivityChange.RETRY_HOOK) {
        val sent = request(path + "/retry", buildJsonObject {})
        if (sent.id("_id") == item.id || sent.id("endpoint") != item.source ||
            sent.text("eventId") != item.correlation || sent.text("status") != "queued") throw ProtocolFailure()
    } else {
        val retry = command.action == ActivityChange.RETRY_MAIL
        val sent = request(path + if (retry) "/retry" else "/cancel", buildJsonObject {})
        if (sent.id("_id") != item.id || sent.text("status") != (if (retry) "pending" else "cancelled")) throw ProtocolFailure()
    }
    return DrillResult.Updated
}
