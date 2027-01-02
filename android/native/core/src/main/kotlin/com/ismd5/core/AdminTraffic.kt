package com.ismd5.core

import kotlinx.serialization.json.*
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

val trafficPeriods = listOf("1", "7", "15", "30")
data class TrafficDay(val date: String, val views: Long, val visitors: Long)
data class TrafficGroup(val name: String?, val views: Long)
data class TrafficReport(
    val online: Long, val connections: Long, val daily: List<TrafficDay>,
    val devices: List<TrafficGroup>, val browsers: List<TrafficGroup>, val systems: List<TrafficGroup>
)

private val deviceNames = setOf("desktop", "mobile", "tablet", "phone", "smartphone", "tv")
private val browserNames = setOf("Chrome", "Firefox", "Edge", "Safari", "Samsung Internet", "Opera", "Dart", "Brave", "Cốc Cốc")
private val systemNames = setOf("Android", "iOS", "iPadOS", "macOS", "Windows", "Linux", "ChromeOS")

// Dashboard responses also contain visitor details. Keep only aggregate counts and known group names.
internal fun trafficContent(data: JsonObject): AdminContent {
    val days = data.number("days", 1, 30).toInt()
    if (days.toString() !in trafficPeriods) throw ProtocolFailure()
    val stats = data.obj("stats")
    val online = data.obj("online")
    val metrics = listOf("visitors", "sessions", "pageViews").map { AdminRow(it, stats.number(it).toString()) }
    val series = data["daily"] as? JsonArray ?: throw ProtocolFailure()
    if (series.size != days) throw ProtocolFailure()
    val calendar = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    var previous: Long? = null
    val daily = series.map { item ->
        val row = item as? JsonObject ?: throw ProtocolFailure()
        val date = row.text("date")
        if (!date.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}"))) throw ProtocolFailure()
        val parsed = runCatching { calendar.parse(date)?.time }.getOrNull() ?: throw ProtocolFailure()
        previous?.let { if (parsed - it != 86_400_000L) throw ProtocolFailure() }
        previous = parsed
        TrafficDay(date, row.number("pageViews"), row.number("visitors"))
    }
    fun groups(key: String, known: Set<String>, limit: Int): List<TrafficGroup> {
        val source = data[key] as? JsonArray ?: throw ProtocolFailure()
        if (source.size > limit) throw ProtocolFailure()
        val totals = mutableMapOf<String?, Long>()
        for (item in source) {
            val row = item as? JsonObject ?: throw ProtocolFailure()
            val value = (row["_id"] as? JsonPrimitive)?.contentOrNull
            val label = known.firstOrNull { it.equals(value, ignoreCase = true) }
            totals[label] = (totals[label] ?: 0L) + row.number("count")
        }
        return totals.map { TrafficGroup(it.key, it.value) }.sortedByDescending { it.views }
    }
    val report = TrafficReport(online.number("visitors"), online.number("connections"), daily,
        groups("devices", deviceNames, 64), groups("browsers", browserNames, 10),
        groups("operatingSystems", systemNames, 10))
    return AdminContent(metrics, emptyList(), traffic = report)
}
