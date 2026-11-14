package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.NativeInbox

@Composable internal fun NotificationInbox(inbox: NativeInbox?, busy: Boolean, failed: Boolean,
    close: () -> Unit, refresh: () -> Unit, more: () -> Unit, read: (String) -> Unit) {
    AlertDialog(onDismissRequest = close, title = { Text(stringResource(R.string.inbox_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.inbox_foreground), style = MaterialTheme.typography.bodySmall)
                inbox?.let { Text(stringResource(R.string.inbox_unread, it.unread)) }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (failed) Text(stringResource(R.string.request_failed), color = MaterialTheme.colorScheme.error)
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 430.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(inbox?.items ?: emptyList(), key = { it.id }) { notice ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(notice.title, style = MaterialTheme.typography.titleSmall)
                                Text(notice.message, style = MaterialTheme.typography.bodyMedium)
                                Text(notice.createdAt, style = MaterialTheme.typography.labelSmall)
                                if (!notice.read) TextButton(onClick = { read(notice.id) }, enabled = !busy) { Text(stringResource(R.string.inbox_read)) }
                            }
                        }
                    }
                    if (!busy && inbox?.items?.isEmpty() == true) item { Text(stringResource(R.string.inbox_empty)) }
                    if (inbox?.nextCursor != null) item { TextButton(onClick = more, enabled = !busy) { Text(stringResource(R.string.inbox_more)) } }
                }
            }
        }, confirmButton = { TextButton(onClick = close) { Text(stringResource(R.string.admin_cancel)) } },
        dismissButton = { TextButton(onClick = refresh, enabled = !busy) { Text(stringResource(R.string.recheck)) } })
}
