package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

private fun languageLabel(key: String) = when (key) {
    "missing" -> R.string.lang_missing
    "review" -> R.string.lang_review
    "invalid" -> R.string.lang_invalid
    "stale" -> R.string.lang_stale
    "custom" -> R.string.lang_custom
    "manual" -> R.string.lang_manual
    "auto" -> R.string.lang_auto
    "machine" -> R.string.lang_machine
    "base" -> R.string.lang_base
    else -> R.string.desk_all
}

private fun actionTitle(choice: LanguageChange) = when (choice) {
    LanguageChange.SHOW -> R.string.lang_show
    LanguageChange.HIDE -> R.string.lang_hide
    LanguageChange.PAUSE -> R.string.lang_pause
    LanguageChange.RESUME -> R.string.lang_resume
    else -> languageLabel(choice.mode)
}

@Composable internal fun LanguageTools(item: SettingEntry.Language, access: AdminAccess,busy: Boolean,
                                       drill: (AdminDrill?) -> Unit) {
    if (item.generation.isBlank() || item.revision == null) return
    val actions = item.controls(access)
    var pending by remember(item,access) { mutableStateOf<LanguageChange?>(null) }
    if (item.mode in setOf("manual","auto","review"))
        Caption(stringResource(R.string.lang_mode,stringResource(languageLabel(item.mode))))
    if (item.paused) Caption(stringResource(R.string.lang_paused))
    FilledTonalButton({ drill(AdminDrill.Catalog(item)) },enabled=!busy) {
        Text(stringResource(R.string.lang_open))
    }
    if (access.can("languages.write")) OutlinedButton({
        drill(AdminDrill.Translation.Open(item))
    },enabled=!busy) { Text(stringResource(R.string.tr_my_draft)) }
    if (actions.isEmpty()) return
    Column {
        for (action in actions) OutlinedButton({ pending=action },enabled=!busy) {
            val title = stringResource(actionTitle(action))
            Text(if (action.mode.isEmpty()) title else stringResource(R.string.lang_switch,title))
        }
    }
    pending?.takeIf { it in actions }?.let { choice ->
        ConfirmAction(actionTitle(choice),busy,{ pending=null },{
            pending=null
            drill(AdminDrill.ChangeLanguage(item,choice))
        }) {
            Text(item.name+" · "+item.code)
            Text(stringResource(when (choice) {
                LanguageChange.HIDE -> R.string.lang_hide_note
                LanguageChange.SHOW -> R.string.lang_show_note
                LanguageChange.MANUAL -> R.string.lang_stop_note
                LanguageChange.PAUSE -> R.string.lang_pause_note
                LanguageChange.AUTO -> R.string.lang_auto_note
                LanguageChange.REVIEW -> R.string.lang_review_note
                LanguageChange.RESUME -> if (item.mode == "auto") R.string.lang_auto_note else R.string.lang_review_note
            }))
        }
    }
}

@Composable internal fun CatalogDialog(result: DrillResult.CatalogPage,access: AdminAccess,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val query = result.query
    key(result,access) {
        val writable = access.can("languages.write")
        var selected by remember { mutableStateOf(emptySet<String>()) }
        val picked = result.lines.filter { it.key in selected && it.canReview() }
        var check by remember { mutableStateOf(false) }
        var term by remember { mutableStateOf(query.term) }
        var chosen by remember { mutableStateOf<TranslationLine?>(null) }
        fun search(filter: String) = drill(query.copy(term=term.trim(),filter=filter,page=0))
        DetailDialog(query.language.name+" · "+query.language.code,{ if (!busy) drill(null) }) {
            OutlinedTextField(term,{ if (it.length <= 100 && it.none(Char::isISOControl)) term=it },
                Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(R.string.lang_query)) },
                trailingIcon={ TextButton({ search(query.filter) },enabled=!busy) { Text(stringResource(R.string.find_now)) } })
            Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                for (filter in languageFilters) FilterChip(filter==query.filter,{ search(filter) },
                    { Text(stringResource(languageLabel(filter))) },enabled=!busy)
            }
            Caption(stringResource(R.string.lang_count,result.total))
            if (result.lines.isEmpty()) Caption(stringResource(R.string.admin_empty))
            if (writable && picked.isNotEmpty()) {
                Button({ check=true },enabled=!busy) { Text(stringResource(R.string.tr_review_count,picked.size)) }
            }
            for (line in result.lines) {
                if (writable && line.canReview()) {
                    FilterChip(line.key in selected,{
                        selected=if (line.key in selected) selected-line.key else selected+line.key
                    },{ Text(stringResource(R.string.tr_select,line.key)) },enabled=!busy)
                }
                TextButton({ chosen=if (chosen==line) null else line },enabled=!busy) { Text(line.key) }
                Text(line.value.ifBlank { stringResource(R.string.lang_missing) },maxLines=if (chosen==line) 100 else 2)
                if (line.invalid) Text(stringResource(R.string.lang_invalid),color=MaterialTheme.colorScheme.error)
                if (line.stale) Caption(stringResource(R.string.lang_stale))
                if (chosen==line) {
                    Caption(stringResource(R.string.lang_source))
                    Text(line.source)
                    if (writable && line.editable) key(line) { TranslationEditor(query.language,line,busy,drill) }
                    if (line.suggested.isNotBlank()) {
                        Caption(stringResource(R.string.lang_suggestion))
                        Text(line.suggested)
                    }
                }
                HorizontalDivider()
            }
            Text(stringResource(R.string.admin_page,query.page+1))
            val canPage = !busy && term.trim()==query.term
            Row {
                TextButton({ drill(query.copy(page=query.page-1)) },enabled=canPage && query.page>0) {
                    Text(stringResource(R.string.admin_previous))
                }
                TextButton({ drill(query.copy(page=query.page+1)) },
                    enabled=canPage && query.page<9999 && (query.page+1)*25 < result.total) {
                    Text(stringResource(R.string.admin_next))
                }
            }
        }
        if (check && picked.isNotEmpty()) ConfirmAction(R.string.tr_save,busy,{ check=false },{
            check=false
            drill(AdminDrill.Translation.Save(query.language,picked))
        }) {
            Text(query.language.name+" · "+query.language.code)
            Caption(stringResource(R.string.tr_private))
            for (line in picked) {
                Text(line.key)
                Caption(line.source)
                Text(line.suggested)
            }
        }
    }
}
