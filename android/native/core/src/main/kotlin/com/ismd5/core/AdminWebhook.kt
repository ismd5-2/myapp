package com.ismd5.core

import kotlinx.serialization.json.*

data class HookDay(val date: String,val delivered: Long,val total: Long,val latency: Long?)
data class HookAttempt(val number: Long,val time: String,val http: Long?,val duration: Long)
data class HookTarget(val id: String,val name: String)

private fun JsonObject.webhookTime(key: String) =
    text(key).takeIf { it.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?Z")) }
        ?: throw ProtocolFailure()

internal fun NativeApi.webhookInfo(section: AdminSection,content: AdminContent,query: AdminDrill.Hook): DrillResult {
    require(section == AdminSection.WEBHOOKS)
    val base = section.path.removeSuffix("/deliveries")
    return when (query) {
        AdminDrill.Hook.Summary -> {
            val result = request(base+"/summary")
            val counts = result.obj("counts")
            DrillResult.HookSummary(result.webhookTime("asOf"),
                DeskFilter.webhookStates.filter { it.isNotEmpty() }.associateWith { counts.number(it) })
        }
        is AdminDrill.Hook.Trend -> {
            require(query.days == 7 || query.days == 30)
            val days = request(base+"/trends",query="days" to query.days.toString()).items("days")
            if (days.size != query.days) throw ProtocolFailure()
            val records = days.map {
                val total = it.number("total")
                val date = it.text("date").takeIf { value -> value.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")) }
                    ?: throw ProtocolFailure()
                HookDay(date,it.number("delivered",0,total),total,
                    if (it["latency"] == JsonNull) null else it.number("latency"))
            }
            if (records.zipWithNext().any { (a,b) -> a.date >= b.date }) throw ProtocolFailure()
            DrillResult.HookTrend(records)
        }
        is AdminDrill.Hook.Targets -> {
            require(query.term.length <= 100 && query.term.none(Char::isISOControl))
            val items = request(base+"/options",extraQuery=buildList {
                add("limit" to "20")
                if (query.term.isNotBlank()) add("search" to query.term.trim())
            }).items()
            if (items.size > 20) throw ProtocolFailure()
            val targets = items.map { HookTarget(it.id("_id"),it.display("name",120)) }
            if (targets.distinctBy { it.id }.size != targets.size) throw ProtocolFailure()
            DrillResult.HookTargets(query.term,targets)
        }
        is AdminDrill.Hook.Attempts -> {
            val row = query.delivery
            require(row.section == section && objectId.matches(row.id) && objectId.matches(row.source) &&
                content.rows.count { it.activity == row } == 1)
            val data = request(section.path+"/"+row.id)
            if (data.id("_id") != row.id || data.id("endpoint") != row.source ||
                data.text("status") != row.state || data.text("updatedAt") != row.updated) throw DeskChanged()
            val history = data.items("history")
            if (history.size > 10) throw ProtocolFailure()
            val attempts = history.map {
                val status = it.number("statusCode",0,599)
                if (status in 1L..99L) throw ProtocolFailure()
                HookAttempt(it.number("attempt",1),it.webhookTime("at"),status.takeIf { it > 0 },it.number("durationMs"))
            }
            DrillResult.HookHistory(row.id,attempts)
        }
    }
}
