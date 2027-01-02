package com.ismd5.core

import kotlinx.serialization.json.*

sealed interface Infrastructure {
    data class Container(val state: String, val service: String, val project: String, val health: String) : Infrastructure
    data class Task(val state: String, val progress: Double?, val created: String, val id: String) : Infrastructure
    data class Module(val state: String, val critical: Boolean, val dependencies: List<String>, val dependents: List<String>) : Infrastructure
    data class Cache(val entries: Long, val maximum: Long?, val hits: Long, val misses: Long, val fallback: Boolean) : Infrastructure
    data class Policy(val key: String, val days: Int, val revision: String, val candidates: Long?,
                      val bytes: Long?, val held: Long?, val cutoff: String) : Infrastructure
}

internal val infraSections = setOf(AdminSection.TASKS, AdminSection.DOCKER, AdminSection.MODULES,
    AdminSection.CACHE, AdminSection.RETENTION)

private val policyKeys = setOf("trash","backups","audit","analytics","emails","systemLogs","webhookDeliveries",
    "coreEvents","systemTasks","securityDefense","capacitySamples","userActivity")
private val labelPattern = Regex("[a-zA-Z0-9_.:-]{1,160}")
private fun JsonObject.label(key: String) = display(key, 161).takeIf(labelPattern::matches).orEmpty()
private fun JsonObject.links(key: String) = (get(key) as? JsonArray).orEmpty().mapNotNull {
    (it as? JsonPrimitive)?.contentOrNull?.takeIf(labelPattern::matches)
}.take(30)
private fun JsonObject.policy(): Infrastructure.Policy {
    val key = text("key")
    val revision = text("revision")
    if (key !in policyKeys || revision.length !in 1..512 || revision.any(Char::isISOControl)) throw ProtocolFailure()
    return Infrastructure.Policy(key, number("days",1,3650).toInt(), revision, amount("candidateCount"),
        amount("estimatedBytes"), amount("heldCount"), display("cutoff",40))
}

internal val taskCursor = Regex("[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+")
internal fun NativeApi.infrastructure(section: AdminSection, page: Int, cursor: String?, filter: DeskFilter): AdminContent {
    val tasks = section == AdminSection.TASKS
    val docker = section == AdminSection.DOCKER
    val result = request(section.path, extraQuery = buildList {
        if (tasks || docker) {
            add("limit" to "20")
            if (docker) add("page" to page.toString())
            cursor?.let { add("cursor" to it) }
            if (filter.state.isNotBlank()) add((if (tasks) "status" else "state") to filter.state)
            if (filter.query.isNotBlank()) add("q" to filter.query)
        }
    })
    if (docker && result.text("status") != "online") throw ProtocolFailure()
    val items = result.items()
    if ((tasks || docker) && items.size > 20) throw ProtocolFailure()
    val rows = items.map { row ->
        when (section) {
            AdminSection.TASKS -> {
                val percent = (row["progress"] as? JsonPrimitive)?.takeUnless { it.isString }
                    ?.doubleOrNull?.takeIf { it in 0.0..100.0 && row.display("progressMode") != "indeterminate" }
                val id = row.id()
                AdminRow(row.label("kind").ifBlank { id }, "", infra = Infrastructure.Task(
                    row.label("status"), percent, row.display("createdAt",40), id))
            }
            AdminSection.DOCKER -> AdminRow(row.label("name").ifBlank { row.label("containerId").take(12) }, "",
                infra = Infrastructure.Container(row.label("state"),row.label("service"),row.label("project"),row.label("health")))
            AdminSection.MODULES -> AdminRow(row.display("name", 140).ifBlank { row.label("id") }, row.label("id"),
                infra = Infrastructure.Module(row.label("status"), row["critical"] == JsonPrimitive(true),
                    row.links("dependencies"), row.links("dependents")))
            AdminSection.CACHE -> AdminRow(row.display("namespace", 120),"",infra = Infrastructure.Cache(
                row.number("entries"),row.amount("maxEntries"),row.number("hits"),row.number("misses"),result.flag("fallback")))
            AdminSection.RETENTION -> AdminRow(row.text("key"), "", infra = row.policy())
            else -> throw IllegalArgumentException()
        }
    }
    if (tasks) {
        val next = result["nextCursor"]?.takeUnless { it == JsonNull }?.let { result.text("nextCursor") }
        if (next != null && (next == cursor || next.length > 2048 || !taskCursor.matches(next))) throw ProtocolFailure()
        return AdminContent(emptyList(),rows,hasNext = next != null,nextCursor = next)
    }
    if (docker) {
        val total = result.number("filteredTotal")
        return AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext = page * 20 < total,
            partial = result["hasMore"] == JsonPrimitive(true))
    }
    val selected = rows.filter { row ->
        (row.title.contains(filter.query,true) || row.detail.contains(filter.query,true)) &&
            when (val info = row.infra) {
                is Infrastructure.Module -> when (filter.state) {
                    "" -> true
                    "critical" -> info.critical
                    else -> filter.state == info.state
                }
                is Infrastructure.Cache -> filter.state.isEmpty() || info.misses > info.hits
                is Infrastructure.Policy -> filter.state.isEmpty() || (info.candidates ?: 0) > 0
                else -> false
            }
    }
    return AdminContent(listOf(AdminRow("total",selected.size.toString())),selected.drop((page-1)*20).take(20),
        hasNext = selected.size > page * 20)
}

internal fun NativeApi.saveRetention(section: AdminSection, access: AdminAccess, content: AdminContent,
                                     change: AdminDrill.Retention): DrillResult {
    val old = change.policy
    require(section == AdminSection.RETENTION && access.can("retention.write") && old.key in policyKeys &&
        old.days in 1..3650 && change.days in 1..3650 && old.days != change.days &&
        old.revision.isNotBlank() && content.rows.count { it.infra == old } == 1)
    val policy = request(section.path + "/" + old.key,buildJsonObject {
        put("days",change.days)
        put("expectedDays",old.days)
        put("expectedRevision",old.revision)
    },method = "PUT").policy()
    if (policy.key != old.key || policy.days != change.days) throw ProtocolFailure()
    return DrillResult.Updated
}
