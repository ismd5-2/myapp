package com.ismd5.core

import kotlinx.serialization.json.*

internal val diagnostics = setOf(AdminSection.API_HISTORY, AdminSection.TRACING, AdminSection.WORKERS,
    AdminSection.CAPACITY, AdminSection.PACKAGES)

sealed interface Diagnostic : Infrastructure {
    data class Request(val status: Long?, val duration: Double?, val at: String, val trace: String,
                       val critical: Boolean) : Diagnostic
    data class Host(val state: String, val cpu: Double?, val memory: Long?, val disk: Long?, val at: String,
                    val days: Double?, val belowReserve: Boolean) : Diagnostic
    data class Worker(val state: String, val role: String, val version: String, val different: Boolean,
                      val concurrency: Long?, val at: String) : Diagnostic
    data class Dependency(val direct: Boolean, val version: String, val installed: String, val latest: String,
                          val kind: String, val advisory: Boolean, val deprecated: Boolean, val incompatible: Boolean,
                          val scanned: String) : Diagnostic
}

private val traceId = Regex("[a-f0-9]{32}")
private val methodNames = setOf("GET","HEAD","POST","PUT","PATCH","DELETE","OPTIONS")
private val slug = Regex("[A-Za-z0-9_.:+-]{1,100}")
private val packageName = Regex("(?:@[a-z0-9._-]+/)?[a-z0-9._-]+")
private val upgrades = setOf("major","minor","patch")

private fun JsonObject.scalar(name: String) = (this[name] as? JsonPrimitive)?.takeUnless { it.isString }
    ?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 }
private fun JsonObject.token(name: String) = display(name,101).takeIf(slug::matches).orEmpty()

private fun JsonObject.requestRow(api: Boolean): AdminRow {
    val method = token("method").takeIf { it in methodNames } ?: "HTTP"
    val route = display(if (api) "route" else "path",220).substringBefore('?').substringBefore('#')
        .takeIf { it.startsWith("/api/") && it.all { ch -> ch.isLetterOrDigit() || ch in "/.:_-" } }
        ?.split('/')?.joinToString("/") { part ->
            if (part.length >= 24 || part.startsWith("mcpc_") || part.toLongOrNull() != null) ":id" else part
        }.orEmpty()
    val trace = token("traceId").takeIf { traceId.matches(it) && it.any { ch -> ch != '0' } }.orEmpty()
    val status = amount("statusCode")?.takeIf { it in 100..599 }
    return AdminRow(listOf(method,route).joinToString(" ").trim(),"",infra = Diagnostic.Request(
        status,scalar("durationMs"),display(if (api) "at" else "time",40),trace, !api && token("level") == "error"))
}

private fun JsonObject.hostRow(policy: JsonObject?): AdminRow {
    val state = token("state")
    val host = obj("host")
    val sample = (this["data"] as? JsonObject)?.takeIf { state == "available" || state == "stale" }
    val memory = (sample?.get("memory") as? JsonObject)?.amount("MemAvailableBytes")
    val mount = (sample?.get("mounts") as? JsonArray)?.filterIsInstance<JsonObject>()
        ?.firstOrNull { it.token("state") == "available" }
    val disk = (mount?.get("data") as? JsonObject)?.amount("availableBytes")
    val below = (memory != null && memory < (policy?.amount("minimumMemoryReserveBytes") ?: 0)) ||
        (disk != null && disk < (policy?.amount("minimumDiskReserveBytes") ?: 0))
    val forecast = this["forecast"] as? JsonObject
    val days = forecast?.takeIf { it.token("state") == "available" && state == "available" }?.scalar("daysToFull")
    return AdminRow(host.display("label",80).ifBlank { host.token("id") },"",infra = Diagnostic.Host(
        state,sample?.scalar("cpuPercent")?.takeIf { it <= 100 },memory,disk,display("measuredAt",40),days,below))
}

private fun JsonObject.workerRow(): AdminRow {
    val id = token("id")
    return AdminRow(token("nodeId").ifBlank { token("role") },id,infra = Diagnostic.Worker(
        token("state"),token("role"),token("version"),this["differentRelease"] == JsonPrimitive(true),
        amount("concurrency"), display("lastSeenAt",40)))
}

private fun JsonObject.packageRow(scan: String): AdminRow {
    val name = display("name",215).takeIf { it.length <= 214 && packageName.matches(it) } ?: throw ProtocolFailure()
    val direct = token("section") in setOf("dependencies","devDependencies")
    return AdminRow(name,"",infra = Diagnostic.Dependency(direct,token("version"),token("installed"),token("latest"),
        token("kind"),this["advisory"] is JsonObject,display("deprecated").isNotBlank(),
        this["incompatible"] == JsonPrimitive(true),scan))
}

private fun matches(row: AdminRow, filter: DeskFilter): Boolean {
    val key = filter.state
    if (!row.title.contains(filter.query,true) && !row.detail.contains(filter.query,true)) return false
    if (key.isEmpty()) return true
    return when (val info = row.infra) {
        is Diagnostic.Worker -> if (key == "different") info.different else key == info.state
        is Diagnostic.Host -> if (key == "attention") info.belowReserve || info.state != "available" else key == info.state
        is Diagnostic.Dependency -> when (key) {
            "direct" -> info.direct
            "upgrade" -> info.kind in upgrades
            "advisory" -> info.advisory
            "deprecated" -> info.deprecated
            "incompatible" -> info.incompatible
            else -> false
        }
        else -> false
    }
}

internal fun NativeApi.diagnosticsPage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    val api = section == AdminSection.API_HISTORY
    val history = api || section == AdminSection.TRACING
    val scope = filter.assignment.ifBlank { "core" }
    val result = request(section.path,extraQuery = buildList {
        if (history) {
            add("page" to page.toString())
            add("limit" to "20")
            if (filter.query.isNotBlank()) {
                val exact = api && traceId.matches(filter.query) && filter.query.any { it != '0' }
                add((if (exact) "traceId" else "q") to filter.query)
            }
            if (api) {
                add("view" to "summary")
                if (filter.state.isNotBlank()) add("result" to filter.state)
            }
        }
        if (section == AdminSection.PACKAGES) add("scope" to scope)
    })
    if (history) {
        val total = result.number("total")
        val items = result.items()
        if (items.size > 20) throw ProtocolFailure()
        return AdminContent(listOf(AdminRow("total",total.toString())),items.map { it.requestRow(api) },
            hasNext = page * 20 < total, recording = if (api) result.flag("recording") else null)
    }
    var partial = false
    val rows = when (section) {
        AdminSection.WORKERS -> {
            val data = result["data"]
            if (data == JsonNull && result.text("state") != "available") emptyList()
            else {
                val snapshot = result.obj("data")
                val workers = snapshot.items()
                partial = snapshot.number("total") > workers.size
                workers.map { it.workerRow() }
            }
        }
        AdminSection.CAPACITY -> result.items().map { it.hostRow(result["policy"] as? JsonObject) }
        AdminSection.PACKAGES -> {
            if (result.text("scope") != scope) throw ProtocolFailure()
            val scan = (result["scan"] as? JsonObject)?.display("at",40).orEmpty()
            result.items("rows").map { it.packageRow(scan) }
        }
        else -> throw IllegalArgumentException()
    }.filter { matches(it,filter) }
    return AdminContent(listOf(AdminRow("total",rows.size.toString())),rows.drop((page-1)*20).take(20),
        hasNext = page * 20 < rows.size,partial = partial,
        snapshotState = if (section == AdminSection.WORKERS) result.token("state") else null)
}
