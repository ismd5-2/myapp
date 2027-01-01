package com.ismd5.core

import kotlinx.serialization.json.*

internal val dataSections = setOf(AdminSection.DB_HEALTH, AdminSection.DB_QUERIES,
    AdminSection.REDIS_HISTORY, AdminSection.REPAIRS, AdminSection.IMPORTS)

data class DatabaseSummary(val state: String, val at: String, val documents: Long? = null,
    val ping: Long? = null, val missing: Long? = null, val conflicts: Long? = null,
    val poolUsed: Long? = null, val poolFailures: Long? = null)

// Never retain query shapes, actor details, repair plans, imported entries or raw errors.
sealed interface DataRecord {
    data class Collection(val documents: Long?, val storage: Long?, val indexes: Long?,
        val available: Boolean) : DataRecord
    data class Query(val command: String, val count: Long, val errors: Long, val p95: Double?,
        val max: Double?, val at: String) : DataRecord
    data class Redis(val memory: Long?, val clients: Long?, val latency: Double?,
        val errors: Long?, val evictions: Long?) : DataRecord
    data class Repair(val state: String, val progress: Long?, val at: String, val finished: String) : DataRecord
    data class Import(val state: String, val at: String, val expires: String, val create: Long,
        val update: Long, val unchanged: Long, val applied: Long?) : DataRecord
}

private fun JsonObject.duration(key: String) = (get(key) as? JsonPrimitive)?.takeUnless { it.isString }
    ?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 }

private fun JsonObject.collectionRow(): AdminRow {
    val available = this["available"] != JsonPrimitive(false) && amount("storageBytes") != null
    return AdminRow(display("name", 128), "", record = if (!available)
        DataRecord.Collection(null, null, null, false)
    else DataRecord.Collection(amount("documents"), amount("storageBytes"), amount("indexBytes"), true))
}

private fun JsonObject.queryRow(): AdminRow {
    val count = number("count", 1)
    val op = display("command", 24).takeIf { it in setOf("find", "aggregate", "count", "distinct",
        "insert", "update", "delete", "findAndModify") }.orEmpty()
    return AdminRow(display("collection", 120), op, record = DataRecord.Query(op, count,
        number("errors", 0, count), duration("p95Ms"), duration("maxMs"), display("lastAt", 40)))
}

private fun AdminRow.matchesData(filter: DeskFilter): Boolean {
    val term = filter.query.trim()
    if (!title.contains(term, true) && !detail.contains(term, true)) return false
    return when (val info = record) {
        is DataRecord.Collection -> when (filter.state) {
            "unavailable" -> !info.available
            "largeIndex" -> info.indexes != null && info.storage != null && info.indexes > info.storage
            else -> true
        }
        is DataRecord.Query -> when (filter.state) {
            "error" -> info.errors > 0
            "slow" -> info.max != null && info.max >= 1000
            else -> true
        }
        else -> false
    }
}

private fun JsonObject.databasePage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    val summary: DatabaseSummary
    val rows: List<AdminRow>
    if (section == AdminSection.DB_HEALTH) {
        val indexes = this["indexes"] as? JsonObject
        val collections = items("collections")
        val state = text("status")
        val connected = obj("connection").flag("connected")
        if (collections.size > 500) throw ProtocolFailure()
        val totals = this["totals"] as? JsonObject
        val effective = when {
            !connected -> "unavailable"
            state == "healthy" && (totals == null || collections.any { it["available"] == JsonPrimitive(false) } ||
                items("warnings").isNotEmpty() || (indexes?.amount("candidateCount") ?: 0) > 0 ||
                (indexes?.amount("conflictCount") ?: 0) > 0) -> "degraded"
            else -> state
        }
        summary = DatabaseSummary(effective, display("checkedAt", 40), totals?.amount("documents"),
            obj("connection").amount("pingMs"), indexes?.amount("candidateCount"), indexes?.amount("conflictCount"))
        rows = if (connected) collections.map { it.collectionRow() } else emptyList()
    } else {
        val pool = obj("pool")
        val shapes = items("shapes")
        if (shapes.size > 50) throw ProtocolFailure()
        summary = DatabaseSummary(text("commandMonitoring"), display("measuredAt", 40),
            poolUsed = pool.amount("checkedOut"), poolFailures = pool.amount("failed"))
        rows = shapes.map { it.queryRow() }
    }
    val selected = rows.filter { it.matchesData(filter) }
    return AdminContent(listOf(AdminRow("total", selected.size.toString())),
        selected.drop((page - 1) * 20).take(20), page * 20 < selected.size, database = summary)
}

private fun JsonObject.historyRow(section: AdminSection): AdminRow = when (section) {
    AdminSection.REDIS_HISTORY -> with(obj("values")) {
        AdminRow(this@historyRow.text("at"), "", record = DataRecord.Redis(amount("redisMemoryBytes"),
            amount("redisClients"), duration("redisLatencyMs"), amount("redisErrorsInSample"),
            amount("redisEvictionsInSample")))
    }
    AdminSection.REPAIRS -> {
        val state = text("status")
        if (state.isEmpty() || state !in DeskFilter.infraStates(section)) throw ProtocolFailure()
        AdminRow(display("tool", 80), id(), record = DataRecord.Repair(state,
            amount("progress")?.takeIf { it <= 100 }, display("createdAt", 40), display("finishedAt", 40)))
    }
    AdminSection.IMPORTS -> {
        val summary = obj("summary")
        val create = summary.number("create")
        val update = summary.number("update")
        val unchanged = summary.number("unchanged")
        if (create + update + unchanged != summary.number("total")) throw ProtocolFailure()
        val applied = if ("applied" in summary) summary.number("applied") else null
        val state = text("state")
        if (state !in setOf("preview", "applying", "success", "failed") ||
            applied != null && applied > create + update || state == "success" && applied != create + update)
            throw ProtocolFailure()
        AdminRow(id("_id"), "", record = DataRecord.Import(state, display("createdAt", 40),
            display("expiresAt", 40), create, update, unchanged, applied))
    }
    else -> throw IllegalArgumentException()
}

internal fun NativeApi.dataPage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    if (section == AdminSection.DB_HEALTH || section == AdminSection.DB_QUERIES)
        return request(section.path).databasePage(section, page, filter)
    val query = buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (section == AdminSection.REDIS_HISTORY) add("resolution" to filter.state.ifEmpty { "5m" })
        if (section == AdminSection.REPAIRS && filter.state.isNotEmpty()) add("status" to filter.state)
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
    }
    val data = request(section.path, extraQuery = query)
    val total = data.number("total")
    val items = data.items()
    if (items.size > 20 || items.size > total) throw ProtocolFailure()
    if (section == AdminSection.IMPORTS && (data.number("page") != page.toLong() || data.number("limit") != 20L))
        throw ProtocolFailure()
    val rows = items.map { it.historyRow(section) }
    return AdminContent(listOf(AdminRow("total", total.toString())), rows, page < 10000 && page * 20 < total,
        snapshotState = if (section == AdminSection.REDIS_HISTORY) data.text("state") else null)
}
