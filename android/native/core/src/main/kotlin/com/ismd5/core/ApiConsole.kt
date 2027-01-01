package com.ismd5.core

import kotlinx.serialization.json.*

internal val apiScreens = setOf(AdminSection.API_KEYS,AdminSection.API_ROUTES,AdminSection.JOURNEY)

sealed interface ApiEntry {
    data class Credential(val name: String, val status: String, val scopes: List<String>, val limit: Long,
        val window: Long, val expires: String, val calls: Long, val errors: Long, val limited: Long,
        val average: Long) : ApiEntry {
        override fun toString() = "Credential(status=$status)"
    }
    data class Route(val method: String, val path: String, val enabled: Boolean, val protected: Boolean) : ApiEntry
    data class Run(val at: String, val scheduled: Boolean, val recovered: Boolean, val failure: String?,
        val steps: List<ProbeStep>) : ApiEntry
}
data class ProbeStep(val name: String, val ms: Long, val code: String?)
sealed interface ApiControl {
    val enabled: Boolean
    data class Recording(override val enabled: Boolean): ApiControl
    data class Schedule(override val enabled: Boolean, val revision: Long, val mode: String, val minutes: Long): ApiControl
}
data class ApiSummary(val control: ApiControl, val running: Boolean = false, val cleanup: Boolean = false,
    val active: Long = 0, val total: Long = 0, val failed: Long = 0)

private fun JsonObject.credential(): ApiEntry.Credential {
    val usage = obj("usage")
    val scopes = (get("scopes") as? JsonArray ?: throw ProtocolFailure()).map {
        (it as? JsonPrimitive)?.contentOrNull?.takeIf { scope -> scope.matches(Regex("[a-z][a-z0-9_.-]{0,79}")) }
            ?: throw ProtocolFailure()
    }
    val status = text("status").takeIf { it in setOf("active","expired","revoked") } ?: throw ProtocolFailure()
    return ApiEntry.Credential(display("name",100),status,scopes,number("rateLimit"),number("rateLimitWindowMinutes",1),
        display("expiresAt",40),usage.number("requests"),usage.number("errors"),usage.number("limited"),usage.number("averageMs"))
}

private fun JsonObject.route(): ApiEntry.Route {
    val path = text("path").takeIf { it.startsWith("/api/") && it.length <= 512 &&
        it.none { ch -> ch.isISOControl() || ch in "?#" } } ?: throw ProtocolFailure()
    val method = text("method").takeIf { it.matches(Regex("[A-Z]{3,12}")) } ?: throw ProtocolFailure()
    return ApiEntry.Route(method,path,flag("enabled"),flag("protected"))
}

private fun JsonObject.probeCode(key: String): String? {
    if (get(key) == JsonNull || !containsKey(key)) return null
    return text(key).takeIf { it.matches(Regex("[A-Za-z0-9_.-]{1,64}")) } ?: throw ProtocolFailure()
}
private fun JsonObject.probeRun(): ApiEntry.Run {
    val steps = items("steps").map {
        ProbeStep(it.probeCode("name") ?: throw ProtocolFailure(),it.number("ms"),it.probeCode("code"))
    }
    val failure = probeCode("failed")
    if (steps.isEmpty() || steps.firstOrNull { it.code != null }?.name != failure) throw ProtocolFailure()
    return ApiEntry.Run(text("started"),flag("scheduled"),flag("recovered"),failure,steps)
}
private fun JsonObject.schedule(): ApiControl.Schedule {
    val mode = text("mode").takeIf { it == "test" || it == "read" } ?: throw ProtocolFailure()
    return ApiControl.Schedule(flag("enabled"),number("revision"),mode,number("minutes",1))
}

internal fun NativeApi.apiConsole(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    fun row(entry: ApiEntry) = AdminRow("", "", apiEntry = entry)
    val args = if (section == AdminSection.API_KEYS) buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
        if (filter.state.isNotEmpty()) add("status" to filter.state)
    } else emptyList()
    val data = request(section.path,extraQuery=args)
    return when (section) {
        AdminSection.API_KEYS -> {
            if (data.number("page") != page.toLong() || data.number("limit") != 20L) throw ProtocolFailure()
            val rows = data.items().map { row(it.credential()) }
            if (rows.size > 20) throw ProtocolFailure()
            val total = data.number("total",rows.size.toLong())
            AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext=rows.size == 20 && page * 20 < total)
        }
        AdminSection.API_ROUTES -> {
            val stats = data.obj("stats")
            val summary = ApiSummary(ApiControl.Recording(data.obj("settings").flag("record")),
                active=stats.number("active"),total=stats.number("total"),failed=stats.number("failed"))
            val routes = data.items("routes").map { it.route() }.filter {
                (it.method+" "+it.path).contains(filter.query.trim(),true) && when (filter.state) {
                    "enabled" -> it.enabled
                    "disabled" -> !it.enabled
                    "protected" -> it.protected
                    else -> true
                }
            }
            AdminContent(listOf(AdminRow("total",routes.size.toString())),routes.drop((page-1)*20).take(20).map { row(it) },
                hasNext=page * 20 < routes.size,apiSummary=summary)
        }
        AdminSection.JOURNEY -> {
            require(page == 1)
            val summary = ApiSummary(data.schedule(),data.flag("running"),data.flag("pendingCleanup"))
            val runs = data.items("history")
            if (runs.size > 20) throw ProtocolFailure()
            AdminContent(emptyList(),runs.map { row(it.probeRun()) },apiSummary=summary)
        }
        else -> throw IllegalArgumentException()
    }
}

internal fun NativeApi.changeApiControl(section: AdminSection, access: AdminAccess, content: AdminContent,
                                        expected: ApiControl): DrillResult {
    require(access.can("api.write") && content.apiSummary?.control == expected)
    when (expected) {
        is ApiControl.Recording -> {
            require(section == AdminSection.API_ROUTES)
            val actual = request(section.path).obj("settings").flag("record")
            if (actual != expected.enabled) throw DeskChanged()
            val saved = request("/api/admin/core/api-monitor/settings",buildJsonObject {
                put("record",!actual)
            },method="PATCH")
            if (saved.flag("record") == actual) throw DeskChanged()
        }
        is ApiControl.Schedule -> {
            require(section == AdminSection.JOURNEY && expected.mode in setOf("read","test"))
            if (request(section.path).schedule() != expected) throw DeskChanged()
            val saved = request("/api/admin/core/api-monitor/journey/schedule",buildJsonObject {
                put("enabled",!expected.enabled)
                put("mode",expected.mode)
                put("revision",expected.revision)
            },method="PATCH").schedule()
            if (saved != expected.copy(enabled=!expected.enabled,revision=expected.revision+1)) throw DeskChanged()
        }
    }
    return DrillResult.Updated
}
