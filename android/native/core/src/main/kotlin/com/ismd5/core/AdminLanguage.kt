package com.ismd5.core

import kotlinx.serialization.json.*

private val localeTag = Regex("[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?")
private val localeVersion = Regex("builtin|[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
internal val localeCatalog = Regex("/api/admin/languages/[A-Za-z0-9-]{2,14}/catalog")
val languageFilters = listOf("all","missing","review","invalid","stale","custom","manual","machine","base")
enum class LanguageChange(val mode: String = "") {
    SHOW, HIDE, PAUSE, RESUME, MANUAL("manual"), REVIEW("review"), AUTO("auto")
}

data class TranslationLine(val key: String, val source: String, val value: String, val suggested: String,
                           val invalid: Boolean, val stale: Boolean, val editable: Boolean = false) {
    fun canReview() = editable && !stale && value.isBlank() && suggested.isNotBlank()
}

fun SettingEntry.Language.controls(access: AdminAccess): List<LanguageChange> {
    if (!AdminSection.LANGUAGES.permitted(access) || !access.can("languages.write") ||
        !localeTag.matches(code) || !localeVersion.matches(generation)) return emptyList()
    return buildList {
        if (!enabled) add(LanguageChange.SHOW)
        else {
            if (!default && canHide) add(LanguageChange.HIDE)
            if (revision != null && mode in setOf("manual","review","auto")) {
                addAll(LanguageChange.entries.filter { it.mode.isNotEmpty() && it.mode != mode })
                if (mode != "manual") add(if (paused) LanguageChange.RESUME else LanguageChange.PAUSE)
            }
        }
    }
}

internal fun localePath(section: AdminSection,content: AdminContent,item: SettingEntry.Language): String {
    require(section == AdminSection.LANGUAGES && localeTag.matches(item.code) &&
        content.rows.count { it.setting == item } == 1 && localeVersion.matches(item.generation))
    return section.path.removeSuffix("/schema") + "/" + item.code
}

private fun JsonObject.plain(key: String): String {
    val value = (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return ""
    val cleaned = value.filterNot { it.isISOControl() && it !in "\t\n\r" }
    return if (cleaned.length > 3000) cleaned.take(3000)+"…" else cleaned
}

internal fun NativeApi.readLanguage(section: AdminSection,content: AdminContent,
                                     query: AdminDrill.Catalog): DrillResult {
    val item = query.language
    val path = localePath(section,content,item)
    require(query.page in 0..9999 && query.filter in languageFilters &&
        query.term.length <= 100 && query.term.none(Char::isISOControl))
    val data = request(path+"/catalog",extraQuery=buildList {
        add("page" to query.page.toString())
        add("filter" to query.filter)
        if (query.term.isNotBlank()) add("q" to query.term.trim())
    })
    if (data.text("generation") != item.generation || data.number("revision") != item.revision)
        throw DeskChanged()
    val total = data.number("total")
    if (data.number("pageSize") != 25L || data.number("page") != query.page.toLong()) throw DeskChanged()
    val rows = data.items("rows")
    if (rows.size.toLong() != (total - 25L*query.page).coerceIn(0L,25L)) throw ProtocolFailure()
    val lines = rows.map {
        val stale = it.flag("stale")
        TranslationLine(it.display("key",250).takeIf(String::isNotBlank) ?: throw ProtocolFailure(),
            it.plain("source"),it.plain("value"),if (stale) "" else it.plain("suggestion"),
            it.flag("invalid"),stale,
            it.text("key") == it.display("key",250) && it.text("source") == it.plain("source") &&
                it.text("value") == it.plain("value") &&
                ("suggestion" !in it || it.text("suggestion") == it.plain("suggestion")))
    }
    return DrillResult.CatalogPage(query,lines,total)
}

internal fun NativeApi.controlLanguage(section: AdminSection,access: AdminAccess,content: AdminContent,
                                       command: AdminDrill.ChangeLanguage): DrillResult {
    val item = command.language
    val path = localePath(section,content,item)
    val choice = command.action
    require(choice in item.controls(access))
    val fresh = request(section.path,query="compact" to "1").languageRows(DeskFilter())
    if (fresh.count { it.setting == item } != 1) throw DeskChanged()
    val body = buildJsonObject {
        put("generation",item.generation)
        if (choice.mode.isNotEmpty()) {
            put("revision",requireNotNull(item.revision))
            put("mode",choice.mode)
        } else if (choice == LanguageChange.SHOW || choice == LanguageChange.HIDE)
            put("enabled",choice == LanguageChange.SHOW)
    }
    when (choice) {
        LanguageChange.SHOW, LanguageChange.HIDE -> {
            val saved = request(path+"/enabled",body,method="PUT")
            if (saved.text("code") != item.code || saved.flag("enabled") != (choice == LanguageChange.SHOW))
                throw ProtocolFailure()
        }
        LanguageChange.PAUSE, LanguageChange.RESUME -> {
            val action = if (choice == LanguageChange.PAUSE) "/pause" else "/translate"
            val result = request(path+action,body,allowEmpty=true)
            if (result.isNotEmpty() && (choice != LanguageChange.RESUME || result.text("code") != item.code))
                throw ProtocolFailure()
        }
        else -> {
            val saved = request(path+"/mode",body,method="PUT")
            if (saved.text("mode") != choice.mode || saved.number("revision") <= requireNotNull(item.revision))
                throw DeskChanged()
        }
    }
    return DrillResult.Updated
}
