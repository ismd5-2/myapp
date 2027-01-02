package com.ismd5.app

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ismd5.core.AdminRow
import com.ismd5.core.TaskRecord
import com.ismd5.core.TaskReport

@Composable internal fun TaskReportCard(report: TaskReport) {
    when (report) {
        is TaskReport.Scan -> {
            Caption(stringResource(R.string.tr_checked, localTime(report.at)))
            if (report.limited) Text(stringResource(R.string.tr_limit), color = MaterialTheme.colorScheme.error)
        }
        is TaskReport.Stats -> {
            Text(stringResource(R.string.tr_jobs, report.total, report.children))
            Caption(localTime(report.from) + " – " + localTime(report.to))
            Caption(stringResource(R.string.tr_sample, report.sample))
            if (report.sample > 0) Caption(stringResource(R.string.tr_times,
                report.p50?.toString() ?: "—", report.p95?.toString() ?: "—"))
        }
        is TaskReport.Coverage -> {
            Text(stringResource(R.string.tr_definitions, report.total))
            if (!report.valid) Text(stringResource(R.string.tr_invalid), color = MaterialTheme.colorScheme.error)
            Caption(stringResource(if (report.verified) R.string.tr_verified else R.string.tr_unverified))
        }
        is TaskReport.Policy -> {
            Text(stringResource(R.string.tr_violations, report.violations))
            Caption(stringResource(R.string.tr_groups, report.shown, report.groups))
        }
    }
}

private fun groupTitle(key: String) = when (key) {
    "BK" -> R.string.admin_backups
    "UP" -> R.string.tr_updates
    "DB" -> R.string.tr_databases
    "IF" -> R.string.tr_infra
    "ST" -> R.string.tr_storage
    "SR" -> R.string.tr_repair
    "EM" -> R.string.tr_delivery
    "AD" -> R.string.tr_addons
    "OT" -> R.string.tr_other
    else -> null
}

@Composable internal fun TaskReportRow(row: AdminRow, entry: TaskRecord) {
    val label = if (entry is TaskRecord.Group) groupTitle(row.title) else null
    Text(if (label == null) row.title.ifBlank { "—" } else row.title + " · " + stringResource(label),
        style = MaterialTheme.typography.titleMedium)
    when (entry) {
        is TaskRecord.Stalled -> {
            Text(infraLabel(entry.state))
            Text(stringResource(if (entry.expired) R.string.tr_verify else R.string.tr_late))
            if (entry.heartbeat.isNotEmpty()) Caption(stringResource(R.string.tr_heartbeat, localTime(entry.heartbeat)))
            if (entry.updated.isNotEmpty()) Caption(stringResource(R.string.tr_updated, localTime(entry.updated)))
            Caption(row.detail)
        }
        is TaskRecord.Lease -> {
            Text(stringResource(if (entry.job) R.string.tr_job else R.string.tr_operation))
            Text(infraLabel(if (entry.state == "active") "activeLock" else entry.state))
            if (entry.expires.isNotEmpty()) Caption(stringResource(R.string.db_expires, localTime(entry.expires)))
            if (entry.until.isNotEmpty() && entry.until != entry.expires)
                Caption(stringResource(R.string.tr_lease, localTime(entry.until)))
        }
        is TaskRecord.Count -> Text(infraLabel(entry.state) + " · " + entry.count)
        is TaskRecord.Group -> {
            Text(stringResource(R.string.tr_full, entry.full, entry.total))
            Caption(stringResource(R.string.tr_missing, entry.partial, entry.missing, entry.unimplemented))
            Caption(stringResource(R.string.tr_blocked, entry.blocked, entry.excluded))
        }
        is TaskRecord.Violation -> {
            Text(if (entry.mode.isBlank()) stringResource(R.string.mon_unknown) else infraLabel(entry.mode))
            Text(stringResource(R.string.tr_violations, entry.count))
            if (entry.first.isNotEmpty()) Caption(stringResource(R.string.tr_first, localTime(entry.first)))
            if (entry.last.isNotEmpty()) Caption(stringResource(R.string.tr_last, localTime(entry.last)))
        }
    }
}
