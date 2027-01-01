package com.ismd5.core

import kotlinx.serialization.json.*

data class HealthReading(val key: String, val status: String, val value: Double?, val limit: Double?)

sealed interface MonitorRecord {
    data class Health(val state: String, val at: String, val readings: List<HealthReading>) : MonitorRecord
    data class Security(val address: String, val mode: String, val at: String, val score: Long?, val quarantine: Boolean) : MonitorRecord
    data class Mail(val state: String, val transport: String, val delivery: String, val at: String,
                    val accepted: Int?, val rejected: Int?) : MonitorRecord
    data class Space(val files: Long, val bytes: Long, val totalBytes: Long, val browse: Boolean) : MonitorRecord
    data class Migration(val state: String, val drift: Boolean, val rollback: Boolean?, val duration: Long?, val at: String) : MonitorRecord
}

private val labels = setOf("disk", "memory", "backup", "offsite_backup", "local_drill",
    "offsite_drill", "backup_disk", "backup_ready", "certificate", "mail")
private fun JsonObject.decimal(key: String) = (get(key) as? JsonPrimitive)?.takeUnless { it.isString }
    ?.doubleOrNull?.takeIf { it.isFinite() }
private fun JsonObject.safeCode(key: String) = display(key, 48).takeIf { it.matches(Regex("[a-z_]+")) }.orEmpty()
private fun JsonObject.healthRow(): AdminRow {
    val readings = obj("checks").entries.filter { it.key in labels }.map { (name, value) ->
        val data = value as? JsonObject ?: throw ProtocolFailure()
        HealthReading(name, data.safeCode("status"), data.decimal("value"), data.decimal("limit"))
    }.sortedBy { when (it.status) { "warning" -> 0; "unavailable" -> 1; else -> 2 } }
    val at = display("checkedAt", 40)
    return AdminRow(at, "", monitor = MonitorRecord.Health(safeCode("status"), at, readings))
}

private fun JsonObject.securityRow(quarantine: Boolean): AdminRow {
    val address = display("ip", 80).takeIf { it.matches(Regex("[a-fA-F0-9.:]+")) }.orEmpty()
    val event = display("type", 120).takeIf { it.matches(Regex("[a-zA-Z0-9_.:-]+")) }.orEmpty()
    return AdminRow(if (quarantine) address else event, "", monitor = MonitorRecord.Security(address,
        safeCode(if (quarantine) "mode" else "level"), display(if (quarantine) "expiresAt" else "createdAt", 40),
        amount("score"), quarantine))
}

private fun JsonObject.mailRow(): AdminRow {
    // Subjects can contain OTPs. Keep identifiers and counts, never subject, bodies, addresses or SMTP response.
    return AdminRow(id("_id"), "", monitor = MonitorRecord.Mail(safeCode("status"), safeCode("transportOutcome"),
        safeCode("deliveryStatus"), display("createdAt", 40), (this["accepted"] as? JsonArray)?.size,
        (this["rejected"] as? JsonArray)?.size))
}

private fun pageOf(rows: List<AdminRow>, page: Int, total: Long? = null, metrics: List<AdminRow> = emptyList()): AdminContent {
    val size = total ?: rows.size.toLong()
    val shown = if (total == null) rows.drop((page - 1) * 20).take(20) else rows
    if (shown.size > 20) throw ProtocolFailure()
    return AdminContent(listOf(AdminRow("total", size.toString())) + metrics, shown, size > page * 20)
}

private val folderPattern = Regex("[a-zA-Z0-9][a-zA-Z0-9/_-]{0,119}")
private fun JsonObject.spaces(page: Int, filter: DeskFilter): AdminContent {
    val local = text("driver") == "local"
    val bytes = amount("bytes") ?: throw ProtocolFailure()
    val rows = items("namespaces").filter { it.display("namespace").contains(filter.query, true) }
        .sortedByDescending { it.amount(if (filter.state == "files") "files" else "bytes") }.map {
            val name = it.text("namespace")
            val browse = local && name != "root" && folderPattern.matches(name) && !name.endsWith("/") && "//" !in name
            AdminRow(it.display("namespace"), "", monitor = MonitorRecord.Space(it.number("files"),
                it.amount("bytes") ?: throw ProtocolFailure(), bytes, browse))
        }
    return pageOf(rows, page, metrics = listOf(AdminRow("files", number("files").toString()), AdminRow("bytes", bytes.toString())))
        .copy(partial = (this["truncated"] as? JsonPrimitive)?.booleanOrNull == true)
}

private fun JsonObject.migrationPage(page: Int, filter: DeskFilter): AdminContent {
    val rows = items().filter { row ->
        row.display("id").contains(filter.query, true) && when (filter.state) {
            "" -> true
            "drift" -> row.flag("drift")
            else -> row.text("status") == filter.state
        }
    }.map {
        AdminRow(it.display("id", 160), it.display("description", 280),
            monitor = MonitorRecord.Migration(it.safeCode("status"), it.flag("drift"),
                (it["rollbackSafe"] as? JsonPrimitive)?.takeUnless { value -> value.isString }?.booleanOrNull,
                it.amount("executionMs"), it.display("appliedAt", 40)))
    }
    return pageOf(rows, page)
}

internal val monitoring = setOf(AdminSection.SYSTEM, AdminSection.SECURITY, AdminSection.EMAILS,
    AdminSection.STORAGE, AdminSection.MIGRATIONS)

internal fun NativeApi.monitorPage(section: AdminSection, page: Int, cursor: String?, filter: DeskFilter): AdminContent {
    val query = buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
    }
    return when (section) {
        AdminSection.SYSTEM -> {
            val result = request(section.path + "/history", query = "limit" to "10",
                extraQuery = cursor?.let { listOf("cursor" to it) }.orEmpty())
            if (!result.flag("available")) throw ProtocolFailure()
            val next = result["nextCursor"]?.takeUnless { it == JsonNull }?.let { result.id("nextCursor") }
            val items = result.items()
            if (items.size > 10 || next != null && (next == cursor || items.lastOrNull()?.id() != next)) throw ProtocolFailure()
            AdminContent(emptyList(), items.map { it.healthRow() }, hasNext = next != null, nextCursor = next)
        }
        AdminSection.SECURITY, AdminSection.EMAILS -> {
            val quarantine = filter.state == "quarantines"
            val path = when {
                section == AdminSection.EMAILS -> section.path
                quarantine -> section.path + "/quarantines"
                else -> section.path + "/events"
            }
            val result = request(path, extraQuery = query)
            val rows = result.items().map { if (section == AdminSection.EMAILS) it.mailRow() else it.securityRow(quarantine) }
            pageOf(rows, page, result.number("total"))
        }
        AdminSection.STORAGE -> request(section.path).spaces(page, filter)
        AdminSection.MIGRATIONS -> request(section.path).migrationPage(page, filter)
        else -> throw IllegalArgumentException()
    }
}

data class StoredFile(val name: String, val bytes: Long, val modified: String)

internal fun NativeApi.files(content: AdminContent, query: AdminDrill.Files): DrillResult.Files {
    require(query.page in 1..10000 && query.search.length <= 100 && query.search.none(Char::isISOControl) &&
        folderPattern.matches(query.space) && query.space != "root" && !query.space.endsWith("/") && "//" !in query.space &&
        content.rows.count { it.title == query.space && (it.monitor as? MonitorRecord.Space)?.browse == true } == 1)
    val response = request(AdminSection.STORAGE.path + "/files", extraQuery = listOf("namespace" to query.space,
        "browse" to "1", "page" to query.page.toString(), "limit" to "10", "q" to query.search.trim()))
    if (response.text("namespace") != query.space) throw ProtocolFailure()
    val rows = response.items()
    if (rows.size > 10) throw ProtocolFailure()
    return DrillResult.Files(query, rows.map {
        StoredFile(it.display("name", 256), it.amount("bytes") ?: throw ProtocolFailure(), it.display("modifiedAt", 40))
    }, response.number("total") > query.page * 10)
}
