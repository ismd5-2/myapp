package com.ismd5.app

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ismd5.core.RecoveryRecord

@Composable internal fun pointLabel(key: String) = stringResource(when (key) {
    "full" -> R.string.rc_full
    "delta" -> R.string.rc_delta
    "damaged" -> R.string.rc_damaged
    else -> R.string.desk_all
})

private fun reasonLabel(key: String) = when (key) {
    "local_recovery_point_missing_or_stale" -> R.string.rc_local_old
    "latest_local_point_not_drilled" -> R.string.rc_no_drill
    "offsite_not_configured" -> R.string.rc_off
    "offsite_recovery_point_not_verified_or_stale" -> R.string.rc_old
    "insufficient_capacity" -> R.string.rc_low
    "external_key_escrow_unverified" -> R.string.rc_escrow
    "full_service_rto_not_measured" -> R.string.rc_no_rto
    "incident_rpo_exceeded" -> R.string.rc_rpo_over
    "full_service_rto_exceeded" -> R.string.rc_rto_over
    "lab_evidence_only" -> R.string.rc_lab_only
    else -> R.string.rc_other
}

@Composable private fun Heading(value: String) = Text(value, style = MaterialTheme.typography.titleMedium)
@Composable private fun result(passed: Boolean) = stringResource(if (passed) R.string.rc_pass else R.string.rc_fail)

@Composable internal fun RecoveryCard(item: RecoveryRecord) {
    when (item) {
        is RecoveryRecord.Space -> {
            Heading(stringResource(R.string.rc_free,formattedSize(item.free)))
            Caption(stringResource(R.string.rc_used,formattedSize(item.used)))
            if (item.threshold > 0) Text(stringResource(R.string.rc_threshold,item.threshold),
                color = MaterialTheme.colorScheme.error)
            val days = item.days
            Text(if (days == null) stringResource(R.string.rc_unknown_days) else stringResource(R.string.rc_days,days))
            Text(stringResource(R.string.rc_inventory,item.count,formattedSize(item.bytes)))
            if (item.unknown > 0) Caption(stringResource(R.string.rc_partial,item.unknown))
            Caption(stringResource(R.string.rc_pins,item.pinned,item.duplicate))
        }
        is RecoveryRecord.Point -> {
            Heading(pointLabel(when (item.full) { true -> "full"; false -> "delta"; null -> "damaged" }))
            Text(item.id)
            if (item.full == null) Caption(stringResource(R.string.rc_manifest)) else {
                Text(stringResource(R.string.rc_depth,requireNotNull(item.depth)))
                Caption(stringResource(R.string.rc_saved,formattedSize(requireNotNull(item.bytes)),
                    formattedSize(requireNotNull(item.saved))))
            }
        }
        is RecoveryRecord.Job -> {
            Heading(stringResource(R.string.rc_status,item.state))
            Text(item.id)
            if (item.at.isNotBlank()) Caption(localTime(item.at))
            item.backup?.let { Text(stringResource(R.string.rc_source,it)) }
            if (item.scope.isNotEmpty()) Caption(stringResource(R.string.rc_scope,item.scope))
        }
        is RecoveryRecord.Overview -> {
            val missing = stringResource(R.string.rc_missing)
            Heading(stringResource(if (item.held) R.string.rc_held else R.string.rc_dispatch))
            item.active?.let { Text(stringResource(R.string.rc_status,it)) }
            Text(stringResource(R.string.rc_latest,item.latest ?: missing))
            Text(stringResource(R.string.rc_checked,item.verified ?: missing))
            Text(stringResource(R.string.rc_copy,item.copied ?: missing))
            Text(stringResource(R.string.rc_remote,item.offsite ?: missing))
            Caption(stringResource(R.string.rc_evidence))
            Caption(localTime(item.at))
        }
        is RecoveryRecord.Readiness -> {
            Heading(stringResource(if (item.blockers.isEmpty()) R.string.rc_ready else R.string.rc_blocked))
            Text(stringResource(R.string.rc_targets,item.hours,item.minutes))
            Text(stringResource(R.string.rc_rpo,result(item.local),result(item.remote)))
            val elapsed = item.elapsed
            if (elapsed == null) Text(stringResource(R.string.rc_no_rto))
            else Text(stringResource(if (item.state == "lab") R.string.rc_lab else R.string.rc_prod,
                elapsed,result(requireNotNull(item.met))))
            for (reason in item.blockers) {
                if (reason != "full_service_rto_not_measured" || elapsed != null)
                    Text(stringResource(reasonLabel(reason)), color = MaterialTheme.colorScheme.error)
            }
            Caption(localTime(item.at))
        }
    }
}
