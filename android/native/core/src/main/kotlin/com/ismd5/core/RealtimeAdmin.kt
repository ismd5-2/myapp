package com.ismd5.core

import kotlinx.serialization.json.*

internal val realtimeHistoryPath = Regex("/api/admin/realtime/apps/[0-9]{12,18}/history")
private val realtimeId = Regex("[0-9]{12,18}")

data class StreamLimits(val connections: Int, val rate: Int, val reads: Int, val payload: Int, val channels: Int) {
    fun valid() = connections in 1..500 && rate in 1..100 && reads in 1..100 && payload in 1..16 && channels in 1..10
    fun list() = listOf(connections,rate,reads,payload,channels)
}
data class StreamApp(val id: String, val name: String, val revision: Long, val paused: Boolean, val blocked: Boolean,
                     val limits: StreamLimits) {
    override fun toString() = "StreamApp(revision=$revision)"
}
data class StreamUsage(val app: StreamApp, val connected: Long?, val events: Long?, val rejected: Long?,
                       val revoking: Boolean)
data class StreamSample(val at: String, val peak: Long, val events: Long, val deliveries: Long, val rejected: Long,
                        val quota: Long)
data class StreamChange(val app: StreamApp, val limits: StreamLimits?, val reason: String) {
    override fun toString() = "StreamChange([redacted])"
}

private fun JsonObject.streamApp(): StreamApp {
    val limits = StreamLimits(number("connections",1,500).toInt(),number("rate",1,100).toInt(),
        number("reads",1,100).toInt(),number("payload",1,16).toInt(),number("channels",1,10).toInt())
    return StreamApp(text("appId").takeIf(realtimeId::matches) ?: throw ProtocolFailure(),
        display("name",80),number("revision",1),flag("paused"),flag("blocked"),limits)
}

internal fun NativeApi.streamPage(page: Int, filter: DeskFilter): AdminContent {
    if (!request("/api/admin/core/api-management/scopes").flag("realtimeConfigured"))
        return AdminContent(emptyList(),emptyList(),streamState="unconfigured")
    val args = buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
    }
    val data = request(AdminSection.STREAMS.path,extraQuery=args)
    val online = data.flag("online")
    val rows = data.items().map {
        val app = it.streamApp()
        val live = if (online && it["metrics"] != JsonNull) it.obj("metrics") else null
        AdminRow("","",stream=StreamUsage(app,live?.number("connected"),live?.number("events"),
            live?.number("rejections"),live?.flag("revoking") == true))
    }
    val total = data.number("total",rows.size.toLong())
    if (rows.size > 20) throw ProtocolFailure()
    return AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext=rows.size == 20 && page*20 < total,
        streamState=if (online) "online" else "offline")
}

private fun validate(section: AdminSection, content: AdminContent, app: StreamApp) {
    require(section == AdminSection.STREAMS && realtimeId.matches(app.id) &&
        content.rows.singleOrNull { it.stream?.app?.id == app.id }?.stream?.app == app)
}

internal fun NativeApi.streamHistory(section: AdminSection, content: AdminContent,
                                     query: AdminDrill.StreamHistory): DrillResult {
    validate(section,content,query.app)
    require(query.hours in setOf(1,24,168))
    val path = section.path + "/" + query.app.id + "/history"
    val items = request(path,query="hours" to query.hours.toString()).items()
    if (items.size > (if (query.hours == 1) 61 else query.hours + 1)) throw ProtocolFailure()
    val samples = items.asReversed().map {
        StreamSample(it.text("_id"),it.number("peak"),it.number("events"),it.number("deliveries"),
            it.number("rejections"),it.number("quota"))
    }
    return DrillResult.StreamReport(query,samples)
}

internal fun NativeApi.updateStream(section: AdminSection, access: AdminAccess, content: AdminContent,
                                    change: StreamChange): DrillResult {
    val app = change.app
    validate(section,content,app)
    require(access.can("api.write") && change.reason.trim().length in 1..80 && change.reason.none(Char::isISOControl))
    val limits = change.limits
    require(limits == null || limits.valid() && limits != app.limits)
    val next = if (limits == null) app.copy(blocked=!app.blocked) else app.copy(limits=limits)
    // Server matches app ID and revision atomically and requires recent authentication.
    val saved = request(section.path+"/"+app.id,buildJsonObject {
        put("revision",app.revision)
        put("reason",change.reason.trim())
        put("action",if (limits != null) "limits" else if (app.blocked) "unblock" else "block")
        if (limits != null) {
            put("connections",limits.connections)
            put("rate",limits.rate)
            put("reads",limits.reads)
            put("payload",limits.payload)
            put("channels",limits.channels)
        }
    }).streamApp()
    if (saved != next.copy(revision=app.revision+1)) throw DeskChanged()
    return DrillResult.Updated
}
