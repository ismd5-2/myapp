package com.ismd5.app

import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.ismd5.core.*

internal val LocalTicketPicker = staticCompositionLocalOf<() -> Unit> { {} }

@Composable internal fun NewTicketPanel(ui: AuthUi, vm: AuthViewModel) {
    val list = ui.account.categories ?: return
    val draft = ui.draft
    val vi = LocalConfiguration.current.locales[0].language == "vi"
    MorphePanel {
        if (list.isEmpty()) Caption(stringResource(R.string.no_categories))
        else {
            Text(stringResource(R.string.ticket_category), style = MaterialTheme.typography.titleSmall)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (item in list) FilterChip(draft.category == item, { vm.tickets.edit(draft.copy(category = item)) },
                    { Text(if (vi) item.vi else item.en) }, enabled = !ui.busy)
            }
            OutlinedTextField(draft.subject, { if (it.length <= 160) vm.tickets.edit(draft.copy(subject = it)) },
                Modifier.fillMaxWidth(), enabled = !ui.busy, singleLine = true, label = { Text(stringResource(R.string.ticket_subject)) })
            TicketComposer(ui, vm, draft.category in list && draft.subject.isNotBlank())
        }
    }
}

@Composable private fun TicketComposer(ui: AuthUi, vm: AuthViewModel, ready: Boolean) {
    val draft = ui.draft
    var confirm by remember { mutableStateOf(false) }
    val action = when {
        ui.thread == null -> R.string.submit_ticket
        draft.internal -> R.string.save_note
        else -> R.string.send_reply
    }
    if (ui.thread?.staff == true)
        Preference(R.string.internal_note, !ui.busy, draft.internal) { vm.tickets.edit(draft.copy(internal = it)) }
    OutlinedTextField(draft.text, { if (it.length <= 10000) vm.tickets.edit(draft.copy(text = it)) },
        Modifier.fillMaxWidth(), enabled = !ui.busy, minLines = if (ui.thread == null) 4 else 1, maxLines = 5,
        label = { Text(stringResource(if (draft.internal) R.string.internal_note else R.string.ticket_body)) })
    if (draft.photos.isNotEmpty()) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            draft.photos.forEachIndexed { index, bytes ->
                val picture = remember(bytes) { decodePhoto(bytes, 160).asImageBitmap() }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Image(picture, stringResource(R.string.image_label, index + 1), modifier = Modifier.size(72.dp))
                    TextButton({ vm.tickets.edit(draft.copy(photos = draft.photos.filterIndexed { i, _ -> i != index })) },
                        enabled = !ui.busy) { Text(stringResource(R.string.remove_line)) }
                }
            }
        }
    }
    TextButton(LocalTicketPicker.current, enabled = !ui.busy && draft.photos.size < 5) {
        Text(stringResource(R.string.attach_photo, draft.photos.size))
    }
    AuthAction(action, ready && draft.text.isNotBlank(), ui.busy) { confirm = true }
    if (confirm) ConfirmAction(action, ui.busy, { confirm = false }, {
        confirm = false
        vm.tickets.send()
    }) {
        if (draft.subject.isNotBlank()) Text(draft.subject, style = MaterialTheme.typography.titleMedium)
        Text(draft.text)
        if (draft.photos.isNotEmpty()) Text(pluralStringResource(R.plurals.will_upload, draft.photos.size, draft.photos.size))
    }
}

@Composable internal fun SupportDialog(ticket: SupportThread, ui: AuthUi, vm: AuthViewModel) {
    var rating by remember(ticket.id) { mutableStateOf<Int?>(null) }
    Dialog(onDismissRequest = vm::closeTicket, properties = DialogProperties(usePlatformDefaultWidth = false,
        securePolicy = SecureFlagPolicy.SecureOn)) {
        Surface(Modifier.widthIn(max = 680.dp).fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = vm::closeTicket, enabled = !ui.busy) { Glyph(R.drawable.ic_previous, R.string.update_close) }
                    Column {
                        Text(ticket.subject, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                        Caption(stateName(ticket.status))
                    }
                }
                if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                ui.notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (ui.noticeId == R.string.bad_photo) Caption(stringResource(R.string.bad_photo))
                LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp), reverseLayout = true) {
                    items(ticket.messages.size) { index ->
                        val msg = ticket.messages[ticket.messages.lastIndex - index]
                        MorphePanel {
                            Text(stringResource(when (msg.kind) {
                                "note" -> R.string.internal_note
                                "staff" -> R.string.support_team
                                else -> R.string.requester
                            }) + " · " + localTime(msg.at), style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary)
                            Text(msg.text)
                            for (image in msg.images) OutlinedButton({ vm.tickets.view(image) }, enabled = !ui.busy) {
                                Text(stringResource(R.string.view_image, image.name))
                            }
                        }
                    }
                }
                val windowHeight = LocalWindowInfo.current.containerSize.height
                val composerHeight = with(LocalDensity.current) { windowHeight.toDp() * 0.42f }
                Column(Modifier.heightIn(max = composerHeight).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (!ticket.staff && !ticket.merged && ticket.status in setOf("resolved", "closed")) {
                        if (ticket.status == "resolved") TextButton({ rating = 0 }, enabled = !ui.busy) {
                            Text(stringResource(R.string.reopen_ticket))
                        }
                        val stars = ticket.rating
                        if (stars == null) {
                            Caption(stringResource(R.string.rate_ticket))
                            Row(Modifier.horizontalScroll(rememberScrollState())) {
                                for (n in 1..5) TextButton({ rating = n }, enabled = !ui.busy) { Text("$n ★") }
                            }
                        } else Caption(stringResource(R.string.your_rating, stars))
                    }
                    if (ticket.canReply) TicketComposer(ui, vm, true)
                }
            }
        }
        rating?.let { n ->
            ConfirmAction(if (n == 0) R.string.reopen_ticket else R.string.rate_ticket, ui.busy, { rating = null }, {
                rating = null
                vm.tickets.respond(n.takeIf { it > 0 })
            }) { Text(if (n == 0) ticket.subject else stringResource(R.string.your_rating, n)) }
        }
        ui.preview?.let { picture ->
            DetailDialog(ticket.subject, vm.tickets::closePreview) {
                Image(picture.asImageBitmap(), ticket.subject, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}
