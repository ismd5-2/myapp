package com.ismd5.app

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ismd5.core.AdminRow
import com.ismd5.core.AdminSection
import com.ismd5.core.DataRecord
import com.ismd5.core.DatabaseSummary

@Composable internal fun DatabaseCard(data: DatabaseSummary, section: AdminSection) {
    Text(stringResource(if (section == AdminSection.DB_HEALTH) R.string.db_status else R.string.db_window,
        infraLabel(data.state)), style = MaterialTheme.typography.titleMedium)
    data.documents?.let { Text(stringResource(R.string.db_documents, it)) }
    data.ping?.let { Caption(stringResource(R.string.db_ping, it)) }
    data.missing?.let { Caption(stringResource(R.string.db_missing, it)) }
    data.conflicts?.let { Caption(stringResource(R.string.db_conflicts, it)) }
    data.poolUsed?.let { Caption(stringResource(R.string.db_pool, it)) }
    data.poolFailures?.let { Caption(stringResource(R.string.db_pool_failed, it)) }
    if (data.at.isNotEmpty()) Caption(localTime(data.at))
}

@Composable internal fun DataCard(row: AdminRow, record: DataRecord) {
    val heading = when (record) {
        is DataRecord.Redis -> localTime(row.title)
        is DataRecord.Import -> infraLabel(record.state)
        is DataRecord.Repair -> when (row.title) {
            "cache_rebuild" -> stringResource(R.string.db_cache_rebuild)
            "cache_reconnect" -> stringResource(R.string.db_cache_reconnect)
            "expired_auth_cleanup" -> stringResource(R.string.db_expired_auth_cleanup)
            "missing_indexes" -> stringResource(R.string.db_missing_indexes)
            "config_repair" -> stringResource(R.string.db_config_repair)
            "orphan_media_cleanup" -> stringResource(R.string.db_orphan_media_cleanup)
            else -> row.title
        }
        is DataRecord.Query -> listOf(record.command, row.title).filter(String::isNotBlank).joinToString(" · ")
        else -> row.title
    }
    Text(heading.ifBlank { "—" }, style = MaterialTheme.typography.titleMedium)
    when (record) {
        is DataRecord.Collection -> {
            if (!record.available) Text(infraLabel("unavailable"))
            record.documents?.let { Text(stringResource(R.string.db_documents, it)) }
            record.storage?.let { Caption(stringResource(R.string.db_storage, formattedSize(it))) }
            record.indexes?.let { Caption(stringResource(R.string.db_indexes, formattedSize(it))) }
        }
        is DataRecord.Query -> {
            Text(stringResource(R.string.db_requests, record.count, record.errors))
            record.p95?.let { Caption(stringResource(R.string.db_p95, it)) }
            record.max?.let { Caption(stringResource(R.string.db_max, it)) }
            if (record.at.isNotEmpty()) Caption(localTime(record.at))
        }
        is DataRecord.Redis -> {
            Text(stringResource(R.string.db_memory, record.memory?.let { formattedSize(it) } ?: "—"))
            record.clients?.let { Caption(stringResource(R.string.db_clients, it)) }
            record.latency?.let { Caption(stringResource(R.string.db_latency, it)) }
            Caption(stringResource(R.string.db_counters, record.errors?.toString() ?: "—", record.evictions?.toString() ?: "—"))
        }
        is DataRecord.Repair -> {
            Text(infraLabel(record.state))
            if (record.state == "running") record.progress?.let { Text(stringResource(R.string.db_progress, it)) }
            if (record.at.isNotEmpty()) Caption(stringResource(R.string.db_created, localTime(record.at)))
            if (record.finished.isNotEmpty()) Caption(stringResource(R.string.db_finished, localTime(record.finished)))
            Caption(row.detail)
        }
        is DataRecord.Import -> {
            Text(stringResource(R.string.db_plan, record.create, record.update, record.unchanged))
            record.applied?.let { Text(stringResource(R.string.db_applied, it)) }
            if (record.at.isNotEmpty()) Caption(stringResource(R.string.db_created, localTime(record.at)))
            if (record.expires.isNotEmpty()) Caption(stringResource(R.string.db_expires, localTime(record.expires)))
            Caption(row.title)
        }
    }
}
