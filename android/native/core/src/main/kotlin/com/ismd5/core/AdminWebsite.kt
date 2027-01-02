package com.ismd5.core

import kotlinx.serialization.json.*

internal val websiteSections = setOf(AdminSection.SITE_HISTORY, AdminSection.DELIVERIES,
    AdminSection.WEB_ERRORS, AdminSection.INSTALLS, AdminSection.TABLES)
private val deliveryId = Regex("[0-9a-f]{64}")
private val fieldName = Regex("[a-zA-Z][a-zA-Z0-9_.-]{0,99}")

sealed interface WebsiteRecord {
    data class Revision(val scope: String, val at: String, val fields: List<String>) : WebsiteRecord
    data class Delivery(val id: String, val title: String, val state: String, val at: String,
        val total: Long, val processed: Long, val skipped: Long) : WebsiteRecord {
        val cancellable get() = state == "pending" && processed == 0L && deliveryId.matches(id)
        override fun toString() = "Delivery(state=$state)"
    }
    data class ErrorCount(val code: Long, val total: Long, val recent: Long, val previous: Long,
        val spike: Boolean) : WebsiteRecord
    data class Installs(val count: Long?) : WebsiteRecord
    data class Table(val section: String, val mode: String, val pageSize: Long, val batchSize: Long,
        val preset: String, val overridden: Boolean) : WebsiteRecord
}

private fun JsonObject.delivery(): WebsiteRecord.Delivery {
    val total = number("total", 1, 5000)
    val processed = number("processed", 0, total)
    val id = text("id").takeIf(deliveryId::matches) ?: throw ProtocolFailure()
    return WebsiteRecord.Delivery(id, display("title", 160), text("status"), display("runAt", 40),
        total, processed, number("skipped", 0, processed))
}

private fun JsonObject.revision(): AdminRow {
    val fields = (get("changed") as? JsonArray ?: throw ProtocolFailure()).mapNotNull {
        (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content?.takeIf(fieldName::matches)
    }
    val scope = text("scope")
    if (scope != "general" && scope != "announcement") throw ProtocolFailure()
    return AdminRow(scope, fields.joinToString(" "), website = WebsiteRecord.Revision(scope, display("at", 40), fields))
}

private fun JsonObject.errorCount(): AdminRow {
    val code = number("_id", 400, 599)
    val total = number("total")
    val recent = number("recent", 0, total)
    return AdminRow("HTTP $code", "", website = WebsiteRecord.ErrorCount(code, total, recent,
        number("previous", 0, total - recent), flag("spike")))
}

// Mirror tablePresentation.resolve, including variant-specific mode fallback and size caps.
private fun JsonObject.tableRows(): List<AdminRow> {
    val value = obj("value")
    val defaults = obj("defaults") + value.obj("global")
    val sections = value.obj("sections")
    val overrides = value.obj("tables")
    val variants = obj("variants")
    val tables = obj("tables")
    return tables.keys.sorted().map { key ->
        val section = tables.text(key)
        val settings = JsonObject(defaults + (sections[section] as? JsonObject).orEmpty() +
            (overrides[key] as? JsonObject).orEmpty())
        val variant = variants[key] as? JsonObject
        val modes = (variant?.get("modes") as? JsonArray)?.map { it.jsonPrimitive.content }
        val preferred = settings.text("mode")
        val mode = if (modes == null || preferred in modes) preferred else modes.firstOrNull() ?: throw ProtocolFailure()
        val cap = ((variant?.get("sizes") ?: get("sizes")) as? JsonArray)?.lastOrNull()?.jsonPrimitive
            ?.longOrNull?.takeIf { it in 1L..10000L } ?: throw ProtocolFailure()
        if (mode !in setOf("page", "scroll")) throw ProtocolFailure()
        AdminRow(key, section, website = WebsiteRecord.Table(section, mode, settings.number("pageSize", 1).coerceAtMost(cap),
            settings.number("batchSize", 1).coerceAtMost(cap), settings.text("preset"), key in overrides))
    }
}

private fun AdminRow.matchesWebsite(filter: DeskFilter): Boolean {
    val term = filter.query.trim()
    val text = (website as? WebsiteRecord.Delivery)?.title ?: title
    if (!text.contains(term, true) && !detail.contains(term, true)) return false
    if (filter.state.isEmpty()) return true
    return when (val entry = website) {
        is WebsiteRecord.Revision -> entry.scope == filter.state
        is WebsiteRecord.Delivery -> entry.state == filter.state
        is WebsiteRecord.ErrorCount -> if (filter.state == "spike") entry.spike
            else entry.code / 100 == filter.state.first().digitToInt().toLong()
        is WebsiteRecord.Table -> if (filter.state == "override") entry.overridden else entry.mode == filter.state
        else -> false
    }
}

internal fun NativeApi.websitePage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    val data = request(section.path)
    val rows = when (section) {
        AdminSection.INSTALLS -> {
            val count = if (data.flag("enabled")) data.number("total") else null
            return AdminContent(emptyList(), listOf(AdminRow("PWA", "", website = WebsiteRecord.Installs(count))))
        }
        AdminSection.WEB_ERRORS -> {
            if (!data.flag("enabled")) return AdminContent(emptyList(), emptyList(), recording = false)
            data.items().map { it.errorCount() }
        }
        AdminSection.TABLES -> data.tableRows()
        AdminSection.SITE_HISTORY, AdminSection.DELIVERIES -> {
            val items = data.items()
            if (items.size > 20) throw ProtocolFailure()
            items.map { if (section == AdminSection.SITE_HISTORY) it.revision()
                else AdminRow("", "", website = it.delivery()) }
        }
        else -> throw IllegalArgumentException()
    }.filter { it.matchesWebsite(filter) }
    return AdminContent(listOf(AdminRow("total",rows.size.toString())), rows.drop((page - 1) * 20).take(20),
        hasNext = page * 20 < rows.size)
}

internal fun NativeApi.cancelDelivery(section: AdminSection, content: AdminContent,
                                      item: WebsiteRecord.Delivery): DrillResult {
    require(section == AdminSection.DELIVERIES && item.cancellable &&
        content.rows.count { it.website == item } == 1)
    val current = request(section.path).items().singleOrNull { it.text("id") == item.id }?.delivery()
    if (current != item) throw DeskChanged()
    val result = request("/api/admin/notifications/" + item.id + "/cancel", buildJsonObject {}).delivery()
    if (result != item.copy(state = "cancelled")) throw DeskChanged()
    return DrillResult.Updated
}
