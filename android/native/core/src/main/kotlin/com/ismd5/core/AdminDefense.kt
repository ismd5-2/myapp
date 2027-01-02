package com.ismd5.core

import kotlinx.serialization.json.*

enum class DefenseView { STATUS, TRAFFIC, LIMITS, EMERGENCY, CHANGES }
data class TrafficSample(val at: String,val requests: Long,val rate: Double,val errors: Double?)
data class RateRule(val scope: String,val requests: Long,val minutes: Long,val defaultRequests: Long,val defaultMinutes: Long)
data class EmergencySwitch(val feature: String,val active: Boolean,val until: Long)
data class ErrorComparison(val deploy: Boolean,val at: String,val before: Double?,val after: Double?)

sealed interface DefenseReport {
    data class Status(val mode: String,val level: String,val score: Long,val synced: Boolean,
        val quarantined: Long,val proxyObserved: Boolean) : DefenseReport
    data class Traffic(val baseline: Double,val samples: List<TrafficSample>) : DefenseReport
    data class Limits(val revision: Long,val rules: List<RateRule>) : DefenseReport
    data class Emergency(val switches: List<EmergencySwitch>) : DefenseReport
    data class Changes(val deployments: Boolean,val markers: List<ErrorComparison>) : DefenseReport
}

private fun JsonObject.finiteMetric(key: String,maximum: Double = Double.MAX_VALUE) =
    (get(key) as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
        ?.takeIf { it.isFinite() && it in 0.0..maximum } ?: throw ProtocolFailure()

private fun JsonObject.sampleTime() = text("at").takeIf {
    Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?Z").matches(it)
} ?: throw ProtocolFailure()

private fun JsonObject.errorPercent(key: String) = if (this[key] == JsonNull) null else finiteMetric(key,100.0)

internal fun NativeApi.defenseReport(section: AdminSection,view: DefenseView): DrillResult {
    require(section == AdminSection.SECURITY)
    val data = request(section.path,query="summary" to "1")
    // Never retain the full configuration, IP allowlist, host names or provider settings.
    val report = when (view) {
        DefenseView.STATUS -> {
            val state = data.obj("state")
            val mode = state.text("mode").takeIf { it in setOf("active","monitor","disabled") } ?: throw ProtocolFailure()
            val level = state.text("level").takeIf { it in setOf("normal","suspicious","attack","critical","disabled") }
                ?: throw ProtocolFailure()
            DefenseReport.Status(mode,level,state.number("score",0,200),state.text("quarantineSyncStatus")=="ready",
                data.obj("metrics").number("quarantined"),state.flag("cloudflareProxyObserved"))
        }
        DefenseView.TRAFFIC -> {
            val samples = data.items("history")
            if (samples.size > 60) throw ProtocolFailure()
            DefenseReport.Traffic(data.obj("metrics").finiteMetric("baselineRps"),samples.map {
                val count = it.number("requests")
                TrafficSample(it.sampleTime(),count,it.finiteMetric("rps"),if (count==0L) null else it.finiteMetric("errorRate",100.0))
            })
        }
        DefenseView.LIMITS -> {
            val limits = data.obj("requestLimits")
            val rules = limits.items("limits").map {
                val scope = it.text("scope").takeIf { name -> name.matches(Regex("[a-z0-9-]{1,60}")) }
                    ?: throw ProtocolFailure()
                val defaults = it.obj("defaults")
                RateRule(scope,it.number("requests",1),it.number("windowMinutes",1),
                    defaults.number("requests",1),defaults.number("windowMinutes",1))
            }
            if (rules.size !in 1..60 || rules.distinctBy { it.scope }.size != rules.size) throw ProtocolFailure()
            DefenseReport.Limits(limits.number("revision"),rules)
        }
        DefenseView.EMERGENCY -> {
            val switches = data.items("emergency").map {
                EmergencySwitch(it.text("feature"),it.flag("active"),it.number("until",0,253402300799999L))
            }
            if (switches.size != 2 || switches.map { it.feature }.toSet() != setOf("registration","file-upload"))
                throw ProtocolFailure()
            DefenseReport.Emergency(switches)
        }
        DefenseView.CHANGES -> {
            val markers = data.items("markers").map {
                val kind = it.text("kind")
                if (kind !in setOf("deploy","policy")) throw ProtocolFailure()
                ErrorComparison(kind=="deploy",it.sampleTime(),it.errorPercent("before"),it.errorPercent("after"))
            }
            DefenseReport.Changes(data.flag("deploymentData"),markers.sortedByDescending { it.at }.take(20))
        }
    }
    return DrillResult.Defense(report)
}
