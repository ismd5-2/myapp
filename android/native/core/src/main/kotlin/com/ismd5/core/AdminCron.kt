package com.ismd5.core

import kotlinx.serialization.json.*
import kotlin.math.roundToLong

val cronTasks = listOf("", "backup", "backup_verify", "disaster_recovery_drill", "http", "tmproxy",
    "backup_cleanup", "audit_cleanup", "analytics_cleanup", "email_cleanup", "system_log_cleanup", "retention_cleanup")
val cronScopes = listOf("", "enabled", "disabled", "archived")
val cronTriggers = listOf("", "manual", "scheduled")
private val cronStamp = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?Z")

data class CronPlan(val type: String, val zone: String, val time: String, val seconds: Long,
                    val days: List<Int>, val expiry: String) {
    internal fun valid() = type in setOf("interval","daily","weekly","monthly") &&
        zone.matches(Regex("[A-Za-z0-9_+./-]{1,80}")) && time.matches(Regex("([01][0-9]|2[0-3]):[0-5][0-9]")) &&
        seconds in 5..31536000 && (expiry.isEmpty() || cronStamp.matches(expiry)) &&
        days.distinct().size == days.size && when (type) {
            "weekly" -> days.isNotEmpty() && days.all { it in 0..6 }
            "monthly" -> days.isNotEmpty() && days.all { it in 1..31 }
            else -> days.isEmpty()
        }

    companion object {
        internal fun from(row: JsonObject): CronPlan? {
            val data = row["schedule"] as? JsonObject ?: return null
            val type = data.display("type",20)
            val seconds = if ("intervalSeconds" in data) data.amount("intervalSeconds") ?: return null
                else ((data["intervalMinutes"] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() }
                    ?.times(60)?.roundToLong() ?: if (type == "interval") return null else 86400L)
            val days = if (type == "monthly" || type == "weekly") {
                val source = data[if (type == "monthly") "monthDays" else "weekdays"] as? JsonArray ?: return null
                if (source.size > 31) return null
                source.map { (it as? JsonPrimitive)?.intOrNull ?: return null }
            } else emptyList()
            return CronPlan(type,data.display("timezone",81),data.display("time",6).ifBlank { "03:00" },
                seconds,days,data.display("expiresAt",41)).takeIf { it.valid() }
        }
    }
}

internal fun NativeApi.previewCron(section: AdminSection, content: AdminContent,
                                    job: Insight.Schedule): DrillResult {
    require(section == AdminSection.CRON && objectId.matches(job.id) &&
        content.rows.count { it.insight == job } == 1)
    val plan = requireNotNull(job.plan)
    require(plan.valid())
    val result = request(section.path+"/preview",buildJsonObject {
        put("schedule",buildJsonObject {
            put("type",plan.type)
            put("time",plan.time)
            put("timezone",plan.zone)
            put("intervalSeconds",plan.seconds)
            if (plan.days.isNotEmpty()) put(if (plan.type == "monthly") "monthDays" else "weekdays",
                buildJsonArray { plan.days.forEach { add(it) } })
            if (plan.expiry.isNotEmpty()) put("expiresAt",plan.expiry)
        })
    })
    val times = result["times"] as? JsonArray ?: throw ProtocolFailure()
    if (times.size > 5) throw ProtocolFailure()
    val values = times.map { (it as? JsonPrimitive)?.contentOrNull?.takeIf(cronStamp::matches) ?: throw ProtocolFailure() }
    if (values.zipWithNext().any { (a,b) -> a >= b }) throw ProtocolFailure()
    return DrillResult.CronTimes(values)
}
