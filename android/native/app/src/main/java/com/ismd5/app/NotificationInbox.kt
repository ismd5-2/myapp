package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import com.ismd5.core.InboxFilter
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ismd5.core.NativeInbox

@Composable internal fun NotificationInbox(inbox: NativeInbox?, busy: Boolean, failed: Boolean,
    close: () -> Unit, refresh: () -> Unit, more: () -> Unit, read: (String) -> Unit,
    readAll: () -> Unit, review: (String) -> Unit, filter: InboxFilter, change: (InboxFilter) -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        InboxPage(inbox, busy, failed, close, refresh, more, read, readAll, review, filter, change)
    }
}

@Composable internal fun InboxContent(inbox: NativeInbox?, busy: Boolean, failed: Boolean,
    close: () -> Unit, refresh: () -> Unit, more: () -> Unit, read: (String) -> Unit) {
    var filter by remember { mutableStateOf(InboxFilter()) }
    InboxPage(inbox, busy, failed, close, refresh, more, read, {}, {}, filter) { filter = it }
}

@Composable private fun InboxPage(inbox: NativeInbox?, busy: Boolean, failed: Boolean,
    close: () -> Unit, refresh: () -> Unit, more: () -> Unit, read: (String) -> Unit,
    readAll: () -> Unit, review: (String) -> Unit, filter: InboxFilter, change: (InboxFilter) -> Unit) {
    val colors = MaterialTheme.colorScheme
    var query by remember(filter.query) { mutableStateOf(filter.query) }
    var confirmAll by remember { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current
    fun apply(next: InboxFilter) {
        keyboard?.hide()
        change(next.copy(query = query.trim()))
    }
    val notices = inbox?.items.orEmpty().filter {
        (!filter.unread || !it.read) && (filter.category.isEmpty() || filter.category == it.category)
    }
    val scroll = rememberLazyListState()
    LaunchedEffect(filter) { scroll.scrollToItem(0) }
    if (confirmAll) ConfirmAction(R.string.read_all, busy, { confirmAll = false }, {
        confirmAll = false
        readAll()
    }) { Text(stringResource(R.string.read_all_scope)) }
    Box(Modifier.fillMaxSize().morpheBackdrop(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp)) {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = close) { Glyph(R.drawable.ic_previous, R.string.update_close) }
                Text(stringResource(R.string.inbox_title), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                IconButton(onClick = refresh, enabled = !busy) { Glyph(R.drawable.ic_refresh, R.string.inbox_refresh) }
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            LazyColumn(Modifier.fillMaxWidth().weight(1f), state = scroll, contentPadding = PaddingValues(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    MorpheBanner {
                        Glyph(R.drawable.ic_bell)
                        Spacer(Modifier.height(12.dp))
                        if (inbox != null) Text(stringResource(R.string.inbox_unread, inbox.unread),
                            style = MaterialTheme.typography.headlineSmall)
                        Text(stringResource(R.string.inbox_foreground), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                item {
                    OutlinedTextField(query, { if (it.length <= 100 && it.none(Char::isISOControl)) query = it },
                        Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
                        label = { Text(stringResource(R.string.search_inbox)) },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { apply(filter) }),
                        trailingIcon = { TextButton({ apply(filter) }, enabled = !busy) { Text(stringResource(R.string.find_now)) } })
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(!filter.unread && filter.category.isEmpty(), { query = ""; change(InboxFilter()) },
                            { Text(stringResource(R.string.inbox_all)) }, enabled = !busy)
                        FilterChip(filter.unread, { apply(filter.copy(unread = !filter.unread)) },
                            { Text(stringResource(R.string.inbox_filter_unread)) }, enabled = !busy)
                        for ((key, label) in listOf("security" to R.string.inbox_security, "account" to R.string.profile_title,
                            "messages" to R.string.messages, "system" to R.string.inbox_system, "addons" to R.string.addon_title)) {
                            val active = filter.category == key
                            FilterChip(active, { apply(filter.copy(category = if (active) "" else key)) },
                                { Text(stringResource(label)) }, enabled = !busy)
                        }
                    }
                }
                if ((inbox?.unread ?: 0) > 0) item {
                    TextButton(onClick = { confirmAll = true }, enabled = !busy) { Text(stringResource(R.string.read_all)) }
                }
                if (failed) item {
                    MorphePanel {
                        Text(stringResource(R.string.request_failed), color = colors.error)
                        OutlinedButton(onClick = refresh, enabled = !busy) { Text(stringResource(R.string.retry)) }
                    }
                }
                items(notices, key = { it.id }) { notice ->
                    val security = notice.category == "security"
                    MorphePanel {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            IconTile(if (security) R.drawable.ic_shield else R.drawable.ic_layers)
                            Column(Modifier.weight(1f)) {
                                Text(stringResource(when (notice.category) {
                                    "security" -> R.string.inbox_security
                                    "messages" -> R.string.messages
                                    "account" -> R.string.profile_title
                                    "addons" -> R.string.addon_title
                                    else -> R.string.inbox_system
                                }),
                                    style = MaterialTheme.typography.labelMedium, color = colors.primary)
                                Text(notice.title, style = MaterialTheme.typography.titleMedium)
                            }
                            if (!notice.read) Badge(containerColor = colors.primary)
                        }
                        Text(notice.message, style = MaterialTheme.typography.bodyMedium)
                        Text(localTime(notice.createdAt), style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                        notice.approvalId?.let { id ->
                            Button({ review(id) }, enabled = !busy) { Text(stringResource(R.string.approval_review)) }
                        }
                        FilledTonalButton(onClick = { read(notice.id) }, enabled = !busy) {
                            Glyph(R.drawable.ic_check, size = 18)
                            Spacer(Modifier.width(6.dp))
                            Text(stringResource(if (notice.read) R.string.mark_unread else R.string.inbox_read))
                        }
                    }
                }
                if (!busy && !failed && inbox != null && notices.isEmpty()) item {
                    MorphePanel {
                        Text(stringResource(if (filter != InboxFilter()) R.string.no_items else R.string.inbox_empty))
                    }
                }
                if (inbox?.nextCursor != null) item {
                    OutlinedButton(onClick = more, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.inbox_more))
                    }
                }
            }
        }
    }
}
