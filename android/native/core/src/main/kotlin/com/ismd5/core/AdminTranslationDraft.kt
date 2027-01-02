package com.ismd5.core

import kotlinx.serialization.json.*

private val draftId = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")

data class DraftLine(val key: String, val source: String, val current: String, val next: String)
data class LanguageDraft(val id: String, val lines: List<DraftLine>, val ready: Boolean) {
    override fun toString() = "LanguageDraft(count=" + lines.size + ")"
}

private fun String.safeCopy(limit: Int = 10000) =
    length <= limit && none { it.isISOControl() && it !in "\t\n\r" }

private fun JsonObject.draftCopy(field: String) =
    text(field).takeIf { it.safeCopy() } ?: throw ProtocolFailure()

private fun JsonObject.parseDraft(language: SettingEntry.Language): LanguageDraft {
    val id = text("id").takeIf(draftId::matches) ?: throw ProtocolFailure()
    val changes = items("changes")
    // Do not publish a partial preview, an unseen rename, or a draft with changed source text.
    var ready = text("generation") == language.generation && number("revision") == language.revision &&
        text("name") == language.name && text("baseName") == language.name
    if (changes.size !in 1..25 || text("name") != text("baseName")) throw DeskChanged()
    val lines = changes.map {
        val key = it.text("key").takeIf { key -> key.isNotBlank() && key.safeCopy(500) } ?: throw ProtocolFailure()
        val current = it.draftCopy("current")
        val source = it.draftCopy("currentSource")
        if (it.text("base") != current || it.text("original") != source || it.text("value").isBlank()) ready = false
        DraftLine(key,source,current,it.draftCopy("next"))
    }
    if (lines.distinctBy { it.key }.size != lines.size) throw ProtocolFailure()
    return LanguageDraft(id,lines,ready)
}

private fun NativeApi.fetchDraft(path: String, language: SettingEntry.Language): LanguageDraft? =
    request(path+"/draft",allowEmpty=true).takeIf { it.isNotEmpty() }?.parseDraft(language)

internal fun NativeApi.translationDraft(section: AdminSection, access: AdminAccess,
    content: AdminContent, action: AdminDrill.Translation): DrillResult {
    require(access.can("languages.write"))
    val language = action.language
    val path = localePath(section,content,language)
    val revision = requireNotNull(language.revision)
    when (action) {
        is AdminDrill.Translation.Open ->
            return DrillResult.DraftPage(language,fetchDraft(path,language))
        is AdminDrill.Translation.Save -> {
            val page = requireNotNull(content.drill as? DrillResult.CatalogPage)
            require(page.query.language == language && action.lines.size in 1..25 &&
                action.lines.distinctBy { it.key }.size == action.lines.size &&
                action.lines.all { line -> line.editable && page.lines.count { it == line } == 1 })
            val manual = action.value
            if (manual == null) require(action.lines.all { it.canReview() })
            else require(action.lines.size == 1 && manual.isNotBlank() && manual.safeCopy() &&
                manual != action.lines.single().value)
            // The server checks the empty draft ID under the write lock. Never replace a web draft.
            val saved = request(path+"/draft",buildJsonObject {
                put("draftId","")
                put("generation",language.generation)
                put("revision",revision)
                if (manual == null) put("review",buildJsonObject {
                    put("count",action.lines.size)
                    put("keys",buildJsonArray { action.lines.forEach { add(it.key) } })
                }) else put("changes",buildJsonArray {
                    val line = action.lines.single()
                    add(buildJsonObject {
                        put("key",line.key)
                        put("base",line.value)
                        put("original",line.source)
                        put("value",manual)
                    })
                })
            },method="PUT")
            val draft = fetchDraft(path,language) ?: throw DeskChanged()
            if (draft.id != saved.text("id") || draft.lines != action.lines.map {
                    DraftLine(it.key,it.source,it.value,manual ?: it.suggested)
                }) throw DeskChanged()
            return DrillResult.DraftPage(language,draft)
        }
        is AdminDrill.Translation.Finish -> {
            val shown = requireNotNull(content.drill as? DrillResult.DraftPage)
            val draft = requireNotNull(shown.draft)
            require(shown.language == language && draft.id == action.id && draftId.matches(action.id))
            require(!action.publish || draft.ready)
            if (fetchDraft(path,language) != draft) throw DeskChanged()
            if (action.publish) {
                val done = request(path+"/publish",buildJsonObject { put("id",draft.id) })
                if (done.text("code") != language.code || done.number("count") != draft.lines.size.toLong() ||
                    done.number("revision") <= revision) throw ProtocolFailure()
            } else {
                val result = request(path+"/draft",buildJsonObject {
                    put("draftId",draft.id)
                    put("discard",true)
                },method="PUT",allowEmpty=true)
                if (result.isNotEmpty()) throw ProtocolFailure()
            }
            return DrillResult.Updated
        }
    }
}
