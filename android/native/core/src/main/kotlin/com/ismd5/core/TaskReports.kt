package com.ismd5.core

import kotlinx.serialization.json.*

internal val taskReports = setOf(AdminSection.STUCK, AdminSection.LOCKS, AdminSection.TASK_STATS,
    AdminSection.COVERAGE, AdminSection.CSP)

sealed interface TaskReport {
    data class Scan(val at: String, val limited: Boolean) : TaskReport
    data class Stats(val from: String, val to: String, val total: Long, val children: Long,
        val sample: Long, val p50: Long?, val p95: Long?) : TaskReport
    data class Coverage(val valid: Boolean, val verified: Boolean, val total: Long) : TaskReport
    data class Policy(val violations: Long, val groups: Long, val shown: Int) : TaskReport
}

sealed interface TaskRecord {
    data class Stalled(val state: String, val expired: Boolean, val heartbeat: String, val updated: String) : TaskRecord
    data class Lease(val job: Boolean, val state: String, val expires: String, val until: String) : TaskRecord
    data class Count(val state: String, val count: Long) : TaskRecord
    data class Group(val total: Long, val full: Long, val partial: Long, val missing: Long,
        val blocked: Long, val excluded: Long, val unimplemented: Long) : TaskRecord
    data class Violation(val mode: String, val count: Long, val first: String, val last: String) : TaskRecord
}

private val namePattern = Regex("[a-zA-Z0-9_.:-]{1,120}")
private fun String.safeName() = takeIf(namePattern::matches).orEmpty()

private fun JsonObject.stalled(): AdminRow {
    if (!flag("stale")) throw ProtocolFailure()
    val expired = when (text("reason")) {
        "lease_expired_needs_native_verification" -> true
        "heartbeat_missing_or_old" -> false
        else -> throw ProtocolFailure()
    }
    return AdminRow(text("kind").safeName(), id(), diagnostic = TaskRecord.Stalled(text("status").safeName(),
        expired, display("heartbeatAt", 40), display("updatedAt", 40)))
}

private fun JsonObject.lease(job: Boolean): AdminRow {
    val state = text("leaseState")
    if (state !in setOf("active", "expired", "unknown") || flag("active") != (state == "active"))
        throw ProtocolFailure()
    // Operation keys may encode resource IDs. Omit keys, workers and owners.
    return AdminRow(text("kind").safeName(), "", diagnostic = TaskRecord.Lease(job, state,
        display("expiresAt", 40), display("leaseUntil", 40)))
}

private fun JsonObject.groupRow(key: String): AdminRow {
    val group = TaskRecord.Group(number("total"), number("full"), number("partial"), number("missing"),
        number("blocked"), number("excluded"), number("notImplemented"))
    return AdminRow(key.safeName(), "", diagnostic = group)
}

private fun JsonObject.violation(): AdminRow {
    // Reports are browser input. Show only a directive name and counters, never a URL or policy value.
    val directive = text("directive").substringBefore(' ').takeIf { Regex("[a-z-]{2,60}").matches(it) }.orEmpty()
    val mode = text("disposition").takeIf { it == "enforce" || it == "report" }.orEmpty()
    return AdminRow(directive, "", diagnostic = TaskRecord.Violation(mode, number("count", 1),
        display("firstSeenAt", 40), display("lastSeenAt", 40)))
}

private fun AdminRow.inReport(filter: DeskFilter): Boolean {
    if (!title.contains(filter.query, true) && !detail.contains(filter.query, true)) return false
    if (filter.state.isEmpty()) return true
    return when (val entry = diagnostic) {
        is TaskRecord.Stalled -> entry.expired == (filter.state == "expired")
        is TaskRecord.Lease -> entry.state == if (filter.state == "activeLock") "active" else "expired"
        is TaskRecord.Count -> entry.state == filter.state
        is TaskRecord.Group -> when (filter.state) {
            "blocked" -> entry.blocked > 0
            "excluded" -> entry.excluded > 0
            else -> entry.partial + entry.missing + entry.blocked + entry.unimplemented > 0
        }
        is TaskRecord.Violation -> entry.mode == filter.state
        null -> false
    }
}

internal fun NativeApi.taskReport(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    val params = when (section) {
        AdminSection.STUCK -> listOf("limit" to "100")
        AdminSection.LOCKS -> listOf("limit" to "100", "activeOnly" to "false")
        else -> emptyList()
    }
    val data = request(section.path, extraQuery = params)
    val report: TaskReport
    val rows: List<AdminRow>
    with(data) {
        when (section) {
            AdminSection.STUCK -> {
                if (flag("actionTaken") || items().size > 100) throw ProtocolFailure()
                rows = items().map { it.stalled() }
                report = TaskReport.Scan(text("checkedAt"), rows.size == 100)
            }
            AdminSection.LOCKS -> {
                val locks = items("locks")
                val jobs = items("jobs")
                if (locks.size > 100 || jobs.size > 100) throw ProtocolFailure()
                rows = locks.map { it.lease(false) } + jobs.map { it.lease(true) }
                report = TaskReport.Scan(text("checkedAt"), flag("truncated"))
            }
            AdminSection.TASK_STATS -> {
                val sample = number("durationSampleCount", 0, 10000)
                val duration = obj("durationMs")
                report = TaskReport.Stats(text("from"), text("to"), number("total"), number("children"), sample,
                    duration.amount("p50")?.takeIf { sample > 0 }, duration.amount("p95")?.takeIf { sample > 0 })
                rows = obj("countsByCategoryAndStatus").let { groups ->
                    groups.keys.sorted().flatMap { name ->
                        val states = groups.obj(name)
                        states.keys.sorted().map { state ->
                            AdminRow(name.safeName(), state.safeName(), diagnostic =
                                TaskRecord.Count(state.safeName(), states.number(state)))
                        }
                    }
                }.sortedByDescending { (it.diagnostic as TaskRecord.Count).count }
            }
            AdminSection.COVERAGE -> {
                val groups = obj("byGroup")
                rows = groups.keys.sorted().map { groups.obj(it).groupRow(it) }
                report = TaskReport.Coverage(obj("validation").flag("valid"), flag("runtimeVerified"), number("total"))
            }
            AdminSection.CSP -> {
                val items = items()
                val groups = number("fingerprints")
                if (items.size > 50 || items.size > groups) throw ProtocolFailure()
                rows = items.map { it.violation() }
                report = TaskReport.Policy(number("violations"), groups, items.size)
            }
            else -> throw IllegalArgumentException()
        }
    }
    val selected = rows.filter { it.inReport(filter) }
    return AdminContent(emptyList(), selected.drop((page - 1) * 20).take(20),
        hasNext = page * 20 < selected.size, report = report)
}
