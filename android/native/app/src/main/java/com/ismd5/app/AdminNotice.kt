package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*
import java.text.DateFormat
import java.util.Date

private fun NoticeKind.label() = when (this) {
    NoticeKind.INFO -> R.string.notice_info
    NoticeKind.SUCCESS -> R.string.notice_success
    NoticeKind.WARNING -> R.string.notice_warning
    NoticeKind.DANGER -> R.string.notice_danger
}

private fun NoticeDelay.label() = when (this) {
    NoticeDelay.NOW -> R.string.notice_now
    NoticeDelay.QUARTER -> R.string.notice_quarter
    NoticeDelay.HOUR -> R.string.notice_hour
    NoticeDelay.DAY -> R.string.notice_day
}

@Composable private fun <T> NoticeChoices(values: List<T>, selected: T, label: (T) -> Int, choose: (T) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (value in values) FilterChip(value == selected, { choose(value) }, { Text(stringResource(label(value))) })
    }
}

@Composable internal fun PersonalNoticeButton(target: AdminUser, access: AdminAccess, page: Int,
    search: String, busy: Boolean, submit: (AdminDrill?) -> Unit) {
    if (!target.canReceiveNotice(access)) return
    var open by remember(target, page, search) { mutableStateOf(false) }
    OutlinedButton({ open = true }, enabled = !busy) { Text(stringResource(R.string.notice_compose)) }
    if (!open) return
    var title by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    var system by remember { mutableStateOf(false) }
    var kind by remember { mutableStateOf(NoticeKind.INFO) }
    var delay by remember { mutableStateOf(NoticeDelay.NOW) }
    var review by remember { mutableStateOf<PersonalNotice?>(null) }
    val draft = review
    AlertDialog(onDismissRequest = { if (!busy) open = false },
        title = { Text(stringResource(if (draft == null) R.string.notice_compose else R.string.notice_preview)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(target.name, style = MaterialTheme.typography.titleMedium)
                Caption(target.email)
                Caption(target.id)
                if (draft == null) {
                    OutlinedTextField(title, { if (it.length <= 160 && it.none(Char::isISOControl)) title = it },
                        singleLine = true, label = { Text(stringResource(R.string.notice_title)) })
                    OutlinedTextField(message, { value ->
                        if (value.length <= 2000 && value.none { it.isISOControl() && it != '\n' }) message = value
                    }, minLines = 3, maxLines = 6, label = { Text(stringResource(R.string.notice_body)) })
                    NoticeChoices(listOf(false,true), system,
                        { if (it) R.string.notice_system else R.string.notice_message }) { system = it }
                    NoticeChoices(NoticeKind.entries, kind, { it.label() }) { kind = it }
                    NoticeChoices(NoticeDelay.entries, delay, { it.label() }) { delay = it }
                } else {
                    Text(draft.title.trim(), style = MaterialTheme.typography.titleMedium)
                    Text(draft.message.trim())
                    Text(stringResource(if (draft.system) R.string.notice_system else R.string.notice_message) +
                        " · " + stringResource(draft.kind.label()))
                    val at = draft.at
                    Text(if (at == null) stringResource(R.string.notice_now) else
                        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.LONG).format(Date(at)))
                    Caption(stringResource(R.string.notice_check))
                }
            }
        },
        confirmButton = {
            TextButton({
                if (draft == null) review = PersonalNotice(title, message, system, kind, delay)
                else if (!draft.valid()) review = null
                else {
                    open = false
                    submit(AdminDrill.NotifyUser(target, page, search, draft))
                }
            }, enabled = !busy && title.isNotBlank() && message.isNotBlank()) {
                Text(stringResource(when {
                    draft == null -> R.string.notice_preview
                    draft.at != null -> R.string.notice_schedule
                    else -> R.string.notice_send
                }))
            }
        },
        dismissButton = {
            TextButton({ if (draft == null) open = false else review = null }, enabled = !busy) {
                Text(stringResource(if (draft == null) R.string.admin_cancel else R.string.notice_edit))
            }
        })
}
