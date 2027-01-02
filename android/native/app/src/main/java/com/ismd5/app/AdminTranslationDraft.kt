package com.ismd5.app

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable internal fun TranslationEditor(language: SettingEntry.Language,line: TranslationLine,
                                           busy: Boolean,drill: (AdminDrill?) -> Unit) {
    var text by remember { mutableStateOf(line.value) }
    var confirm by remember { mutableStateOf(false) }
    OutlinedTextField(text,{ value ->
        if (value.length <= 10000 && value.none { it.isISOControl() && it !in "\n\r\t" }) text=value
    },Modifier.fillMaxWidth(),enabled=!busy,maxLines=8,label={ Text(stringResource(R.string.tr_edit)) })
    Button({ confirm=true },enabled=!busy && text.isNotBlank() && text!=line.value) {
        Text(stringResource(R.string.tr_save))
    }
    if (confirm) ConfirmAction(R.string.tr_save,busy,{ confirm=false },{
        confirm=false
        drill(AdminDrill.Translation.Save(language,listOf(line),text))
    }) {
        Text(language.name+" · "+line.key)
        Caption(stringResource(R.string.tr_private))
        Text(text)
    }
}

@Composable internal fun TranslationReview(page: DrillResult.DraftPage,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val draft = page.draft
    val language = page.language
    var publish by remember(page) { mutableStateOf<Boolean?>(null) }
    DetailDialog(stringResource(R.string.tr_my_draft),{ if (!busy) drill(null) }) {
        Text(language.name+" · "+language.code)
        if (draft == null) {
            Caption(stringResource(R.string.tr_empty))
            return@DetailDialog
        }
        if (!draft.ready) Text(stringResource(R.string.tr_conflict),color=MaterialTheme.colorScheme.error)
        for (line in draft.lines) {
            HorizontalDivider()
            Text(line.key,style=MaterialTheme.typography.titleSmall)
            Caption(stringResource(R.string.lang_source))
            Text(line.source)
            Caption(stringResource(R.string.tr_before))
            Text(line.current.ifBlank { stringResource(R.string.lang_missing) })
            Caption(stringResource(R.string.tr_after))
            Text(line.next)
        }
        Button({ publish=true },enabled=!busy && draft.ready) { Text(stringResource(R.string.tr_publish)) }
        OutlinedButton({ publish=false },enabled=!busy) { Text(stringResource(R.string.tr_discard)) }
    }
    if (draft != null) publish?.let { send ->
        ConfirmAction(if (send) R.string.tr_publish else R.string.tr_discard,busy,{ publish=null },{
            publish=null
            drill(AdminDrill.Translation.Finish(language,draft.id,send))
        }) {
            Text(language.name+" · "+language.code)
            Text(stringResource(if (send) R.string.tr_live else R.string.tr_remove,draft.lines.size))
        }
    }
}
