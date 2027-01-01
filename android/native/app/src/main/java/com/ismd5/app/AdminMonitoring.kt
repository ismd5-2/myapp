package com.ismd5.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable internal fun monitoringLabel(value: String) = stringResource(when (value) {
    "ok" -> R.string.mon_ok
    "warning" -> R.string.mon_warning
    "partial" -> R.string.mon_partial
    "skipped" -> R.string.mon_skipped
    "unavailable" -> R.string.mon_unavailable
    "disk" -> R.string.mon_disk
    "memory" -> R.string.mon_memory
    "backup" -> R.string.mon_backup
    "offsite_backup" -> R.string.mon_offsite_backup
    "local_drill" -> R.string.mon_local_drill
    "offsite_drill" -> R.string.mon_offsite_drill
    "backup_disk" -> R.string.mon_backup_disk
    "backup_ready" -> R.string.mon_backup_ready
    "certificate" -> R.string.mon_certificate
    "mail" -> R.string.mon_mail
    "info" -> R.string.mon_info
    "suspicious" -> R.string.mon_suspicious
    "attack" -> R.string.mon_attack
    "critical" -> R.string.mon_critical
    "recovery" -> R.string.mon_recovery
    "local" -> R.string.mon_local
    "managed_challenge" -> R.string.mon_managed_challenge
    "block" -> R.string.mon_block
    "delivered" -> R.string.mon_delivered
    "bounced" -> R.string.mon_bounced
    "complaint" -> R.string.mon_complaint
    "sent" -> R.string.mon_sent
    "accepted" -> R.string.mon_accepted
    "rejected" -> R.string.mon_rejected
    "failed" -> R.string.mon_failed
    "running" -> R.string.mon_running
    "pending" -> R.string.mon_pending
    "applied" -> R.string.mon_applied
    "interrupted" -> R.string.mon_interrupted
    "drift" -> R.string.mon_drift
    else -> R.string.mon_unknown
})

@Composable internal fun formattedSize(bytes: Long) = android.text.format.Formatter.formatFileSize(LocalContext.current, bytes)

@Composable private fun StatusText(state: String) {
    val warn = state in setOf("warning", "partial", "failed", "critical", "attack", "bounced", "complaint", "interrupted")
    Text(monitoringLabel(state), style = MaterialTheme.typography.titleMedium,
        color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
}

@Composable private fun HealthCard(health: MonitorRecord.Health) {
    var expanded by remember(health) { mutableStateOf(false) }
    StatusText(health.state)
    Caption(localTime(health.at))
    val alerts = health.readings.filter { it.status !in setOf("ok", "skipped") }
    val visible = if (expanded) health.readings else alerts
    for (reading in visible) {
        HorizontalDivider()
        Text(monitoringLabel(reading.key), style = MaterialTheme.typography.labelLarge)
        val value = reading.value?.let { java.text.NumberFormat.getNumberInstance().format(it) }
        Text(listOfNotNull(monitoringLabel(reading.status), value).joinToString(" · "))
        reading.limit?.let { Caption(stringResource(R.string.mon_limit, java.text.NumberFormat.getNumberInstance().format(it))) }
    }
    if (health.readings.size > alerts.size) TextButton({ expanded = !expanded }) {
        Text(stringResource(if (expanded) R.string.mon_less else R.string.mon_more))
    }
}

@Composable internal fun MonitoringCard(row: AdminRow, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    when (val record = row.monitor) {
        is MonitorRecord.Health -> HealthCard(record)
        is MonitorRecord.Mail -> {
            StatusText(record.state)
            Caption(localTime(record.at))
            Text(stringResource(R.string.mon_transport, monitoringLabel(record.transport)))
            Text(stringResource(R.string.mon_delivery, monitoringLabel(record.delivery)))
            val accepted = record.accepted
            val rejected = record.rejected
            if (accepted != null && rejected != null) Caption(stringResource(R.string.mon_counts, accepted, rejected))
            Caption(row.title)
        }
        is MonitorRecord.Security -> {
            StatusText(record.mode)
            if (!record.quarantine && row.title.isNotEmpty()) Text(row.title)
            if (record.address.isNotEmpty()) Text(record.address, style = MaterialTheme.typography.titleMedium)
            record.score?.let { Caption(stringResource(R.string.mon_score, it)) }
            Caption(if (record.quarantine) stringResource(R.string.mon_expires, localTime(record.at)) else localTime(record.at))
        }
        is MonitorRecord.Space -> {
            Text(row.title, style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.mon_total, record.files, formattedSize(record.bytes)))
            if (record.totalBytes > 0) LinearProgressIndicator(
                progress = { (record.bytes.toFloat() / record.totalBytes).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
            if (record.browse) FilledTonalButton({ drill(AdminDrill.Files(row.title)) }, enabled = !busy) {
                Text(stringResource(R.string.mon_browse))
            }
        }
        is MonitorRecord.Migration -> {
            StatusText(record.state)
            Text(row.title, style = MaterialTheme.typography.titleMedium)
            if (record.drift) Text(monitoringLabel("drift"), color = MaterialTheme.colorScheme.error)
            if (row.detail.isNotEmpty()) Text(row.detail)
            Caption(stringResource(if (record.rollback == true && !record.drift) R.string.mon_rollback else R.string.mon_unsafe))
            if (record.at.isNotEmpty()) Caption(localTime(record.at))
            if (record.state != "pending") record.duration?.let { Caption(stringResource(R.string.mon_duration, it)) }
        }
        null -> Unit
    }
}

@Composable internal fun FileListScreen(result: DrillResult.Files, busy: Boolean, padding: PaddingValues, drill: (AdminDrill?) -> Unit) {
    val query = result.query
    key(query) {
        BackHandler { if (!busy) drill(null) }
        Column(Modifier.fillMaxSize().morpheBackdrop().padding(padding).consumeWindowInsets(padding).imePadding()
            .verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            TextButton({ drill(null) }, enabled = !busy) { Text(stringResource(R.string.admin_storage)) }
            Text(query.space, style = MaterialTheme.typography.titleLarge)
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            var text by remember { mutableStateOf(query.search) }
            OutlinedTextField(text, { if (it.length <= 100 && it.none(Char::isISOControl)) text = it },
                label = { Text(stringResource(R.string.desk_search)) }, singleLine = true, enabled = !busy,
                trailingIcon = { TextButton({ drill(query.copy(page = 1, search = text.trim())) }, enabled = !busy) {
                    Text(stringResource(R.string.find_now))
                } })
            if (result.rows.isEmpty()) Caption(stringResource(R.string.admin_empty))
            for (row in result.rows) {
                MorphePanel {
                    Text(row.name, style = MaterialTheme.typography.titleSmall)
                    Caption(formattedSize(row.bytes) + " · " + localTime(row.modified))
                }
            }
            Text(stringResource(R.string.admin_page, query.page))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TextButton({ drill(query.copy(page = query.page - 1)) }, enabled = !busy && query.page > 1) {
                    Text(stringResource(R.string.admin_previous))
                }
                TextButton({ drill(query.copy(page = query.page + 1)) }, enabled = !busy && query.page < 10000 && result.more) {
                    Text(stringResource(R.string.admin_next))
                }
            }
        }
    }
}
