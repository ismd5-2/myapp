package com.ismd5.core

import kotlinx.serialization.json.*

enum class DeskAction { CLAIM, RELEASE, RETRY, CANCEL }

data class DeskFilter(val query: String = "", val state: String = "", val assignment: String = "", val cronTask: String = "",
                      val hookTarget: HookTarget? = null, val hookDay: Boolean = false) {
    fun valid(section: AdminSection): Boolean {
        if (section != AdminSection.WEBHOOKS && (hookDay || hookTarget != null)) return false
        if (hookTarget != null && !objectId.matches(hookTarget.id)) return false
        if (section != AdminSection.CRON && cronTask.isNotEmpty()) return false
        if (query.length > (if (section == AdminSection.AUDIT && state == "resource") 80 else 100) || query.any(Char::isISOControl)) return false
        return when (section) {
            AdminSection.INCIDENTS -> state in incidentStates && assignment in assignments
            AdminSection.SUPPORT -> state in ticketStates && assignment in ticketOwners
            in channels -> state in channelStates(section) && assignment.isEmpty()
            AdminSection.RECOVERY -> state.isEmpty() && assignment.isEmpty()
            AdminSection.POINTS -> state in pointStates && assignment.isEmpty()
            in websiteFilters -> assignment.isEmpty() && state in websiteStates(section)
            in hostingScreens -> state.isEmpty() && assignment.isEmpty()
            in taskReports -> assignment.isEmpty() && state in infraStates(section)
            in dataSections -> assignment.isEmpty() && state in infraStates(section) &&
                (section != AdminSection.REDIS_HISTORY || query.isEmpty())
            in releaseFilters -> state in infraStates(section) && assignment.isEmpty()
            in diagnostics -> state in infraStates(section) && (assignment.isEmpty() ||
                section == AdminSection.PACKAGES && assignment == "soketi")
            in infraSections -> state in infraStates(section) && assignment.isEmpty() &&
                (section != AdminSection.TASKS || query.isEmpty() || query.trim().length in 2..80 && query.length <= 80)
            AdminSection.STORAGE -> state in setOf("", "files") && assignment.isEmpty()
            AdminSection.SECURITY -> state in setOf("", "quarantines") && assignment.isEmpty()
            AdminSection.TRASH -> state in resources && assignment.isEmpty()
            AdminSection.WEBHOOKS -> state in webhookStates && assignment.isEmpty()
            AdminSection.LOGS -> state in logLevels && assignment in httpGroups
            AdminSection.EVENTS -> state in eventFields && assignment.isEmpty()
            AdminSection.OUTBOX, AdminSection.EMAILS -> state.isEmpty() && assignment.isEmpty()
            AdminSection.MIGRATIONS -> state in migrations && assignment.isEmpty()
            AdminSection.AUDIT -> state in auditFields && assignment.isEmpty()
            AdminSection.ANALYTICS -> query.isEmpty() && assignment.isEmpty() &&
                (state.isEmpty() || state in trafficPeriods)
            AdminSection.CRON -> state in cronStates && assignment in cronScopes && cronTask in cronTasks
            AdminSection.BACKUPS -> state in origins && assignment.isEmpty()
            AdminSection.JOBS -> state in jobStates && assignment.isEmpty()
            else -> this == DeskFilter()
        }
    }
    companion object {
        val incidentStates = listOf("", "active", "open", "investigating", "mitigating", "monitoring", "resolved", "ignored")
        val ticketStates = listOf("", "new", "working", "waiting", "resolved", "closed")
        val ticketOwners = listOf("", "me", "unassigned")
        val migrations = listOf("", "drift", "pending", "failed", "interrupted", "running", "applied")
        val webhookStates = listOf("", "failed", "retry", "queued", "running", "cancelled", "delivered")
        val eventFields = listOf("", "source", "name", "requestId", "correlationId")
        val logLevels = listOf("", "warn", "error")
        val httpGroups = listOf("", "5xx", "4xx", "3xx", "2xx", "none")
        val resources = listOf("", "core.products", "core.product-categories", "core.cron-jobs", "core.webhooks", "core.incidents")
        fun infraStates(section: AdminSection) = when (section) {
            AdminSection.STUCK -> listOf("", "expired", "noHeartbeat")
            AdminSection.LOCKS -> listOf("", "activeLock", "expired")
            AdminSection.TASK_STATS -> listOf("", "failed", "running", "success", "timed_out", "cancelled")
            AdminSection.COVERAGE -> listOf("", "gaps", "blocked", "excluded")
            AdminSection.CSP -> listOf("", "enforce", "report")
            AdminSection.DB_HEALTH -> listOf("", "unavailable", "largeIndex")
            AdminSection.DB_QUERIES -> listOf("", "error", "slow")
            AdminSection.REDIS_HISTORY -> listOf("", "1h")
            AdminSection.REPAIRS -> listOf("", "queued", "running", "success", "partial", "failed", "unknown")
            AdminSection.IMPORTS -> listOf("")
            AdminSection.RELEASES -> listOf("", "current", "history", "runs")
            AdminSection.SMOKE -> listOf("", "required", "attention", "fail", "stale")
            AdminSection.BALANCER -> listOf("", "attention", "activeNode", "unlinked")
            AdminSection.API_HISTORY -> listOf("", "error", "success")
            AdminSection.TRACING -> listOf("")
            AdminSection.WORKERS -> listOf("", "busy", "idle", "offline", "draining", "different")
            AdminSection.CAPACITY -> listOf("", "attention", "available", "stale")
            AdminSection.PACKAGES -> listOf("", "direct", "upgrade", "advisory", "incompatible", "deprecated")
            AdminSection.DOCKER -> listOf("", "attention","running","exited")
            AdminSection.TASKS -> listOf("", "running","failed","timed_out","waiting","queued","blocked","success",
                "scheduled","retrying","rolling_back","partial_success","rolled_back","interrupted","cancelled","unknown","skipped")
            AdminSection.CACHE -> listOf("", "misses")
            AdminSection.MODULES -> listOf("", "degraded","critical","healthy","disabled")
            AdminSection.RETENTION -> listOf("", "candidates")
            else -> emptyList()
        }
        private val channels = AdminSection.entries.filter { it.group == AdminGroup.CONNECTIONS && it != AdminSection.JOURNEY }
        fun channelStates(section: AdminSection) = when (section) {
            AdminSection.ZALO, AdminSection.TELEGRAM -> listOf("", "active", "inactive", "quota")
            AdminSection.FACEBOOK -> listOf("", "page", "personal", "attention")
            AdminSection.MCP -> listOf("", "paused", "originChanged", "quota")
            AdminSection.API_KEYS -> listOf("", "active", "expired", "revoked")
            AdminSection.API_ROUTES -> listOf("", "enabled", "disabled", "protected")
            AdminSection.STREAMS -> listOf("")
            AdminSection.FCM -> listOf("", "logs")
            else -> emptyList()
        }
        private val releaseFilters = setOf(AdminSection.RELEASES,AdminSection.SMOKE,AdminSection.BALANCER)
        private val websiteFilters = (websiteSections - AdminSection.INSTALLS) + (settingsScreens - AdminSection.MAIL_SERVER)
        fun websiteStates(section: AdminSection) = when (section) {
            AdminSection.SITE_HISTORY -> listOf("", "general", "announcement")
            AdminSection.DELIVERIES -> listOf("", "pending", "processing", "completed", "failed", "cancelled")
            AdminSection.WEB_ERRORS -> listOf("", "spike", "4xx", "5xx")
            AdminSection.LANGUAGES -> listOf("", "missing", "review", "disabled")
            AdminSection.CONFIG_KEYS -> listOf("", "stored", "defaults", "sensitive", "public")
            AdminSection.CONFIG_CHANGES -> listOf("")
            AdminSection.TABLES -> listOf("", "page", "scroll", "override")
            else -> emptyList()
        }
        val pointStates = listOf("", "full", "delta", "damaged")
        val searchable = hostingScreens + setOf(AdminSection.ANALYTICS, AdminSection.RECOVERY, AdminSection.POINTS) + websiteFilters + taskReports + dataSections + releaseFilters + channels.toSet() + diagnostics + activitySections + infraSections + setOf(AdminSection.SECURITY, AdminSection.EMAILS, AdminSection.MIGRATIONS, AdminSection.STORAGE,
            AdminSection.INCIDENTS, AdminSection.JOBS, AdminSection.SUPPORT,
            AdminSection.CRON, AdminSection.BACKUPS, AdminSection.AUDIT)
        val auditFields = listOf("", "action", "resource", "requestId")
        val cronStates = listOf("", "running", "failed", "success", "idle")
        val origins = listOf("", "manual", "scheduled", "release", "recovery", "import", "other")
        val jobStates = listOf("", "failed", "running", "queued", "retry", "completed", "cancelled")
        val assignments = listOf("", "mine", "unassigned", "overdue")
    }
}

// Retain no queue payload, run tokens, error traces or raw incident sample.
data class DeskItem(val section: AdminSection, val id: String, val title: String, val status: String,
                    val revision: Long?, val assignee: String?, val ownerLabel: String,
                    val severity: String, val due: String, val timestamp: String, val count: Long?) {
    fun action(access: AdminAccess, viewer: String): DeskAction? {
        if (!section.permitted(access) || !objectId.matches(viewer) || !objectId.matches(id)) return null
        return when (section) {
            AdminSection.INCIDENTS -> when {
                !access.can("incidents.write") || revision == null ||
                    status !in setOf("open", "investigating", "mitigating", "monitoring") -> null
                assignee == null -> DeskAction.CLAIM
                viewer == assignee -> DeskAction.RELEASE
                else -> null
            }
            AdminSection.JOBS -> when {
                !access.can("jobs.write") || title == "database.process" || title.isBlank() -> null
                status == "failed" || status == "cancelled" -> DeskAction.RETRY
                status == "queued" || status == "retry" -> DeskAction.CANCEL
                else -> null
            }
            else -> null
        }
    }

    companion object {
        internal fun from(section: AdminSection, row: JsonObject): DeskItem? {
            val id = row.display("_id").takeIf(objectId::matches) ?: return null
            val state = row.display("status")
            if (section == AdminSection.JOBS && state in DeskFilter.jobStates && state.isNotEmpty() &&
                row["archivedAt"].let { it == null || it == JsonNull } && row.display("name").isNotEmpty()) {
                return DeskItem(section, id, row.display("name", 120), state, null, null, "", "", "",
                    row.display("updatedAt", 40).ifEmpty { row.display("createdAt", 40) }, row.amount("attempts"))
            }
            if (section != AdminSection.INCIDENTS || state !in DeskFilter.incidentStates || state.isEmpty()) return null
            val who = row["assignee"]?.takeUnless { it == JsonNull }?.let { row.id("assignee") }
            val revision = if ("assignmentRevision" in row) row.amount("assignmentRevision") else 0L
            return DeskItem(section, id, row.display("title", 300), state, revision, who, row.display("assigneeName", 120),
                row.display("severity", 16), row.display("dueAt", 40), row.display("lastSeenAt", 40), row.amount("count"))
        }
    }
}

class DeskChanged : java.io.IOException("Refresh operations")

fun NativeApi.applyDeskAction(access: AdminAccess, viewer: String, selected: DeskItem, command: DeskAction) {
    require(selected.action(access, viewer) == command)
    val path = selected.section.path + "/" + selected.id
    when (command) {
        DeskAction.CLAIM, DeskAction.RELEASE -> {
            val revision = requireNotNull(selected.revision)
            val body = buildJsonObject {
                put("revision", revision)
                if (command == DeskAction.CLAIM) put("claim", true)
                else {
                    put("assignee", JsonNull)
                    put("dueAt", selected.due.takeIf { it.isNotBlank() })
                }
            }
            val response = request(path + "/assignment", body, method = "PUT")
            if (response.number("revision") != revision + 1 ||
                (if (command == DeskAction.CLAIM) response.id("assignee") != viewer else response["assignee"] != JsonNull))
                throw ProtocolFailure()
        }
        DeskAction.RETRY, DeskAction.CANCEL -> {
            val fresh = DeskItem.from(AdminSection.JOBS, request(path))
            if (fresh != selected) throw DeskChanged()
            val retry = command == DeskAction.RETRY
            val result = request(path + if (retry) "/retry" else "/cancel", buildJsonObject {})
            if (result.id("_id") != selected.id || result.text("status") != (if (retry) "queued" else "cancelled"))
                throw ProtocolFailure()
        }
    }
}
