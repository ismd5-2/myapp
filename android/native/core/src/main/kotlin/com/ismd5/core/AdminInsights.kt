package com.ismd5.core

import kotlinx.serialization.json.*

private val featureKey = Regex("[a-z][a-z0-9_.-]{2,80}")
private fun JsonObject.percent() = (get("rollout") as? JsonPrimitive)
    ?.takeUnless { it.isString }?.doubleOrNull?.takeIf { it in 0.0..100.0 } ?: throw ProtocolFailure()

sealed interface Insight {
    data class Schedule(val id: String, val enabled: Boolean, val status: String, val next: String,
        val task: String = "", val plan: CronPlan? = null, val last: String = "", val duration: Long? = null) : Insight
    data class Archive(val origin: String, val bytes: Long?, val sha: String, val checked: String, val ready: Boolean?) : Insight
    data class Flag(val key: String, val enabled: Boolean, val rollout: Double) : Insight
    data class Audit(val actor: String, val request: String) : Insight
}

internal fun insight(section: AdminSection, row: JsonObject): Insight? = when (section) {
    AdminSection.CRON -> Insight.Schedule(row.id("_id"), row.flag("enabled"), row.display("lastStatus", 20), row.display("nextRunAt", 40),
        row.display("task",40).takeIf { it in cronTasks }.orEmpty(), CronPlan.from(row),
        row.display("lastRunAt",40).takeIf { it.matches(Regex("[0-9T:Z.-]{20,30}")) }.orEmpty(),row.amount("lastDurationMs"))
    AdminSection.AUDIT -> Insight.Audit((row["actor"] as? JsonObject)?.display("name", 100)
        .orEmpty().ifBlank { (row["actorSnapshot"] as? JsonObject)?.display("name", 100).orEmpty() },
        row.display("requestId", 160).takeIf { Regex("[a-zA-Z0-9_.:-]{1,160}").matches(it) }.orEmpty())
    AdminSection.FEATURES -> Insight.Flag(row.text("key").takeIf(featureKey::matches) ?: throw ProtocolFailure(),
        row.flag("enabled"), row.percent())
    AdminSection.BACKUPS -> {
        val proof = row["evidence"] as? JsonObject
        Insight.Archive(row.display("origin", 20), row.amount("sizeBytes"),
            row.display("releaseSha", 41).takeIf { it.matches(Regex("[a-f0-9]{40}")) }.orEmpty(),
            proof?.display("checkedAt", 40).orEmpty(),
            proof?.let { it.flag("intact") && it.flag("recoveryReady") })
    }
    else -> null
}

sealed interface AdminDrill {
    data class MailSummary(val batch: String) : AdminDrill
    data class Recipients(val batch: String,val page: Int = 1,val state: String = "",val term: String = "") : AdminDrill {
        override fun toString() = "Recipients(page=" + page + ", state=" + state + ")"
    }
    data class ChangeRecipient(val row: MailRecipient,val retry: Boolean) : AdminDrill
    data class Defense(val view: DefenseView) : AdminDrill
    sealed interface Hook : AdminDrill {
        data object Summary : Hook
        data class Targets(val term: String = "") : Hook
        data class Trend(val days: Int) : Hook
        data class Attempts(val delivery: ActivityEntry) : Hook
    }
    sealed interface Translation : AdminDrill {
        val language: SettingEntry.Language
        class Open(override val language: SettingEntry.Language) : Translation
        class Save(override val language: SettingEntry.Language, val lines: List<TranslationLine>,
                   val value: String? = null) : Translation
        class Finish(override val language: SettingEntry.Language, val id: String, val publish: Boolean) : Translation
    }
    data class Catalog(val language: SettingEntry.Language, val filter: String = "all",
                       val term: String = "", val page: Int = 0) : AdminDrill
    data class ChangeLanguage(val language: SettingEntry.Language,val action: LanguageChange) : AdminDrill
    class CreateDraft(val draft: CatalogDraft) : AdminDrill
    class EditCopy(val item: CatalogItem, val value: String, val delivery: Boolean) : AdminDrill
    data class ArchiveListing(val item: CatalogItem? = null, val category: ShopCategory? = null) : AdminDrill
    data class SaveCategory(val draft: CategoryDraft) : AdminDrill
    data class CategoryProducts(val category: ShopCategory,val page: Int = 1,val term: String = "") : AdminDrill
    data class PickCategory(val product: CatalogItem,val delta: Int = 0) : AdminDrill
    data class AssignCategory(val product: CatalogItem,val category: ShopCategory?) : AdminDrill
    data class Zone(val query: ZoneQuery) : AdminDrill
    data class StreamHistory(val app: StreamApp, val hours: Int = 24) : AdminDrill
    data class EditStream(val change: StreamChange) : AdminDrill
    class NotifyUser(val target: AdminUser, val page: Int, val search: String, val notice: PersonalNotice) : AdminDrill
    data class UserReview(val target: AdminUser, val revoke: AccountReport? = null) : AdminDrill
    data class Clock(val before: SiteClock, val zone: String, val format: String) : AdminDrill
    data class ToggleApi(val expected: ApiControl) : AdminDrill
    data class CancelDelivery(val item: WebsiteRecord.Delivery) : AdminDrill
    data class Connection(val item: AdminConnection, val action: ChannelAction) : AdminDrill
    data class Push(val config: PushConfig, val action: ChannelAction) : AdminDrill
    data class CheckProvider(val provider: ReleaseEntry.Provider) : AdminDrill
    data object CheckSmtp : AdminDrill
    data class Retention(val policy: Infrastructure.Policy, val days: Int) : AdminDrill
    data class Change(val item: ActivityEntry, val action: ActivityChange) : AdminDrill
    data class Files(val space: String, val page: Int = 1, val search: String = "") : AdminDrill
    data class Forecast(val job: Insight.Schedule) : AdminDrill
    data class Runs(val job: String, val page: Int = 1, val status: String = "", val trigger: String = "", val term: String = "") : AdminDrill
    data class Preview(val key: String, val user: String = "") : AdminDrill
    data class Transition(val incident: DeskItem, val state: String, val note: String) : AdminDrill
    companion object {
        val transitions = listOf("investigating", "monitoring", "resolved", "open")
        val outcomes = listOf("", "failed", "interrupted", "success", "running")
    }
}

data class RunSummary(val start: String, val state: String, val trigger: String, val duration: Long?)
sealed interface DrillResult {
    data class MailSummary(val batch: String,val report: MailBatchSummary) : DrillResult
    data class Recipients(val query: AdminDrill.Recipients,val rows: List<MailRecipient>,val total: Long) : DrillResult
    data class Defense(val report: DefenseReport) : DrillResult
    data class HookSummary(val at: String,val counts: Map<String,Long>) : DrillResult
    data class HookTargets(val term: String,val targets: List<HookTarget>) : DrillResult
    data class HookTrend(val days: List<HookDay>) : DrillResult
    data class HookHistory(val delivery: String,val attempts: List<HookAttempt>) : DrillResult
    data class DraftPage(val language: SettingEntry.Language, val draft: LanguageDraft?) : DrillResult
    data class CatalogPage(val query: AdminDrill.Catalog,val lines: List<TranslationLine>,val total: Long) : DrillResult
    data class CronTimes(val times: List<String>) : DrillResult
    data class CategoryItems(val query: AdminDrill.CategoryProducts,val items: List<CatalogItem>,val total: Long): DrillResult
    data class CategoryPicker(val product: CatalogItem,val categories: List<ShopCategory>,val cursors: List<String>,val next: String?): DrillResult
    data class ZonePage(val query: ZoneQuery, val rows: List<ZoneRow>, val more: Boolean) : DrillResult
    data class StreamReport(val query: AdminDrill.StreamHistory, val samples: List<StreamSample>) : DrillResult
    data class Account(val report: AccountReport) : DrillResult
    data class Files(val query: AdminDrill.Files, val rows: List<StoredFile>, val more: Boolean) : DrillResult
    data class History(val query: AdminDrill.Runs, val rows: List<RunSummary>, val more: Boolean) : DrillResult
    data class Evaluation(val key: String, val user: String, val enabled: Boolean, val rollout: Double,
                          val incidents: Long?) : DrillResult
    data object Updated : DrillResult
}

fun NativeApi.drill(section: AdminSection, access: AdminAccess, viewer: String,
                    content: AdminContent, command: AdminDrill): DrillResult {
    require(section.permitted(access) && objectId.matches(viewer))
    return when (command) {
        is AdminDrill.MailSummary -> batchSummary(section,content,command.batch)
        is AdminDrill.Recipients -> batchRecipients(section,content,command)
        is AdminDrill.ChangeRecipient -> changeRecipient(section,access,content,command)
        is AdminDrill.Defense -> defenseReport(section,command.view)
        is AdminDrill.Hook -> webhookInfo(section,content,command)
        is AdminDrill.Translation -> translationDraft(section,access,content,command)
        is AdminDrill.Catalog -> readLanguage(section,content,command)
        is AdminDrill.ChangeLanguage -> controlLanguage(section,access,content,command)
        is AdminDrill.ToggleApi -> changeApiControl(section, access, content, command.expected)
        is AdminDrill.NotifyUser -> submitNotice(section, access, content, command)
        is AdminDrill.UserReview -> reviewUser(section, access, viewer, content, command)
        is AdminDrill.StreamHistory -> streamHistory(section,content,command)
        is AdminDrill.EditStream -> updateStream(section,access,content,command.change)
        is AdminDrill.CreateDraft -> createDraft(section,access,command.draft)
        is AdminDrill.EditCopy -> editCopy(section,access,content,command)
        is AdminDrill.ArchiveListing -> archiveListing(section,access,content,command,viewer)
        is AdminDrill.SaveCategory -> saveCategory(section,access,content,command.draft)
        is AdminDrill.CategoryProducts -> browseCategory(section,content,command)
        is AdminDrill.PickCategory -> pickCategory(section,access,content,command)
        is AdminDrill.AssignCategory -> assignCategory(section,access,content,command)
        is AdminDrill.Zone -> zonePage(section,content,command.query)
        is AdminDrill.Clock -> saveClock(section, access, content, command)
        is AdminDrill.CancelDelivery -> cancelDelivery(section, content, command.item)
        is AdminDrill.Connection -> updateChannel(section,access,content,command)
        is AdminDrill.Push -> updatePush(section,access,content,command)
        is AdminDrill.CheckProvider, AdminDrill.CheckSmtp -> runReleaseCheck(section, access, content, command)
        is AdminDrill.Retention -> saveRetention(section, access, content, command)
        is AdminDrill.Change -> applyActivity(section, access, content, command)
        is AdminDrill.Files -> {
            require(section == AdminSection.STORAGE)
            files(content, command)
        }
        is AdminDrill.Forecast -> previewCron(section,content,command.job)
        is AdminDrill.Runs -> {
            require(section == AdminSection.CRON && objectId.matches(command.job) && command.page in 1..10000 &&
                command.status in AdminDrill.outcomes && command.trigger in cronTriggers &&
                command.term.length <= 100 && command.term.none(Char::isISOControl) &&
                content.rows.count { (it.insight as? Insight.Schedule)?.id == command.job } == 1)
            val result = request(section.path + "/" + command.job + "/runs", extraQuery = buildList {
                add("page" to command.page.toString())
                add("limit" to "10")
                if (command.status.isNotEmpty()) add("status" to command.status)
                if (command.trigger.isNotEmpty()) add("trigger" to command.trigger)
                if (command.term.isNotBlank()) add("q" to command.term.trim())
            })
            val rows = result.items()
            if (rows.size > 10) throw ProtocolFailure()
            DrillResult.History(command, rows.map {
                if (it.id("job") != command.job || (command.trigger.isNotEmpty() && it.text("trigger") != command.trigger) ||
                    (command.status.isNotEmpty() && it.text("status") != command.status)) throw ProtocolFailure()
                RunSummary(it.display("startedAt", 40), it.display("status", 24), it.display("trigger", 16), it.amount("durationMs"))
            }, result.number("total") > command.page * 10)
        }
        is AdminDrill.Preview -> {
            require(section == AdminSection.FEATURES && featureKey.matches(command.key) &&
                content.rows.count { (it.insight as? Insight.Flag)?.key == command.key } == 1 &&
                (command.user.isEmpty() || access.can("users.read") && objectId.matches(command.user)))
            val user = command.user.ifBlank { viewer }
            val result = request(section.path + "/" + command.key + "/preview",
                query = if (command.user.isEmpty()) null else "userId" to user)
            if (result.id("userId") != user || result.text("key") != command.key) throw ProtocolFailure()
            DrillResult.Evaluation(command.key, user, result.flag("enabled"), result.percent(),
                result.amount("openOnRelease")?.takeIf { access.can("incidents.read") })
        }
        is AdminDrill.Transition -> {
            val old = command.incident
            require(section == AdminSection.INCIDENTS && access.can("incidents.write") &&
                old.section == section && objectId.matches(old.id) && content.rows.count { it.desk == old } == 1 &&
                command.state in AdminDrill.transitions && command.state != old.status &&
                command.note.length <= 500 && command.note.none(Char::isISOControl))
            // The server freezes this single incident's revision, checks for active repairs and rejects stale writes.
            val plan = request(section.path + "/bulk/preview", buildJsonObject {
                putJsonArray("ids") { add(old.id) }
                put("action", "status")
                put("status", command.state)
                put("note", command.note.trim())
            })
            val id = plan.id()
            if ("chunked" in plan || plan.number("total") != 1L || plan.text("status") != command.state) throw DeskChanged()
            val fresh = DeskItem.from(section, request(section.path + "/" + old.id).obj("item"))
            if (fresh == null || fresh.copy(ownerLabel = old.ownerLabel) != old) throw DeskChanged()
            val result = request(section.path + "/bulk/" + id + "/apply", buildJsonObject {})
            if (result.number("updated") != 1L || result.number("skipped") != 0L || result.number("unchanged") != 0L)
                throw DeskChanged()
            DrillResult.Updated
        }
    }
}
