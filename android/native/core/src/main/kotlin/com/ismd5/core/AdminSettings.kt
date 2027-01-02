package com.ismd5.core

import kotlinx.serialization.json.*
import java.util.TimeZone

internal val settingsScreens = setOf(AdminSection.LANGUAGES,AdminSection.CONFIG_KEYS,AdminSection.CONFIG_CHANGES,AdminSection.MAIL_SERVER)

data class SiteClock(val zone: String, val format: String, val revision: String) {
    companion object {
        val formats = listOf("DD/MM/YYYY HH:mm:ss","HH:mm:ss DD/MM/YYYY","YYYY-MM-DD HH:mm:ss",
            "MM/DD/YYYY HH:mm:ss","DD/MM/YYYY HH:mm","YYYY-MM-DD HH:mm")
        private val zones by lazy { TimeZone.getAvailableIDs().toSet() }
        fun valid(zone: String) = zone == "UTC" || zone in zones && '/' in zone
        internal fun from(data: JsonObject): SiteClock? {
            if ("websiteRevisions" !in data || "timeZone" !in data || "dateTimeFormat" !in data) return null
            val revision = data.obj("websiteRevisions").text("general")
            if (!revision.matches(Regex("[a-f0-9]{64}"))) throw ProtocolFailure()
            return SiteClock(data.text("timeZone"), data.text("dateTimeFormat"), revision)
        }
    }
    override fun toString() = "SiteClock(zone=$zone,format=$format)"
}

sealed interface SettingEntry {
    data class Language(val code: String, val name: String, val enabled: Boolean, val default: Boolean,
        val total: Long, val missing: Long, val review: Long, val generation: String = "",
        val revision: Long? = null, val mode: String = "", val paused: Boolean = false,
        val canHide: Boolean = false): SettingEntry
    data class Mail(val port: Long, val secure: Boolean, val host: Boolean, val user: Boolean,
        val passwordSet: Boolean, val sender: Boolean): SettingEntry
    data class Config(val key: String, val kind: String, val stored: Boolean, val visible: Boolean,
        val sensitive: Boolean, val revision: Long): SettingEntry
    data class Change(val at: String, val keys: List<String>): SettingEntry
}

internal fun JsonObject.languageRows(filter: DeskFilter): List<AdminRow> {
    val total = number("total")
    val site = text("defaultLanguage")
    val term = filter.query.trim()
    val languages = items("languages")
    val canHide = languages.count { it.flag("enabled") } > 1
    return languages.map {
        val status = it.obj("translation")
        SettingEntry.Language(it.text("code"),it.display("name",100),it.flag("enabled"),site == it.text("code"),
            total,status.number("missing",0,total),status.number("review"),it.display("generation",64),
            status.amount("revision"),status.display("mode",12),status["manualPause"] == JsonPrimitive(true),canHide)
    }.filter {
        (it.name.contains(term,true) || it.code.contains(term,true)) && when (filter.state) {
            "disabled" -> !it.enabled
            "missing" -> it.missing > 0
            "review" -> it.review > 0
            else -> true
        }
    }.map { AdminRow(it.code,it.name,setting=it) }
}

internal fun NativeApi.settingsPage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    if (section == AdminSection.MAIL_SERVER) {
        require(page == 1)
        val smtp = request(section.path)
        val mail = SettingEntry.Mail(smtp.number("port",1,65535),smtp.flag("secure"),smtp.text("host").isNotBlank(),
            smtp.text("username").isNotBlank(),smtp.flag("hasPassword"),smtp.text("fromEmail").isNotBlank())
        return AdminContent(emptyList(),listOf(AdminRow("SMTP","",setting=mail)))
    }
    if (section == AdminSection.LANGUAGES) {
        val rows = request(section.path,query="compact" to "1").languageRows(filter)
        return AdminContent(listOf(AdminRow("total",rows.size.toString())),rows.drop((page-1)*20).take(20),
            hasNext=page*20 < rows.size)
    }
    val query = buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
        when (filter.state) {
            "sensitive","public" -> add(filter.state to "true")
            "stored","defaults" -> add("overrides" to (filter.state == "stored").toString())
        }
    }
    val data = request(section.path,extraQuery=query)
    val rows = data.items().map {
        val record = when (section) {
            AdminSection.CONFIG_KEYS -> SettingEntry.Config(it.display("key",200),it.display("type",20),
                it.text("source") == "db",it.flag("public"),it.obj("meta").flag("sensitive"),it.number("revision"))
            AdminSection.CONFIG_CHANGES -> {
                val keys = (it["keys"] as? JsonArray ?: throw ProtocolFailure()).map { key ->
                    (key as? JsonPrimitive)?.takeIf { value -> value.isString }?.content
                        ?.filterNot(Char::isISOControl)?.take(200) ?: throw ProtocolFailure()
                }
                SettingEntry.Change(it.text("createdAt"),keys)
            }
            else -> throw IllegalArgumentException()
        }
        AdminRow("","",setting=record)
    }
    if (rows.size > 20) throw ProtocolFailure()
    val total = data.number("total",rows.size.toLong())
    return AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext=rows.size == 20 && page*20 < total)
}

internal fun NativeApi.saveClock(section: AdminSection, access: AdminAccess, content: AdminContent,
                                 command: AdminDrill.Clock): DrillResult {
    require(section == AdminSection.SITE && access.can("settings.write"))
    val original = requireNotNull(content.clock)
    require(command.before == original && command.format in SiteClock.formats &&
        (command.zone == original.zone || SiteClock.valid(command.zone)) &&
        (command.zone != original.zone || command.format != original.format))
    if (SiteClock.from(request(section.path)) != original) throw DeskChanged()
    val updated = request(section.path,buildJsonObject {
        put("websiteRevision",original.revision)
        if (command.zone != original.zone) put("timeZone",command.zone)
        if (command.format != original.format) put("dateTimeFormat",command.format)
    },method="PUT")
    val clock = SiteClock.from(updated) ?: throw DeskChanged()
    if (clock.zone != command.zone || clock.format != command.format) throw DeskChanged()
    return DrillResult.Updated
}
