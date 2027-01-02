package com.ismd5.app

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*
import java.text.DateFormat
import java.util.Date

private fun defenseTitle(view: DefenseView) = when (view) {
    DefenseView.STATUS -> R.string.def_state
    DefenseView.TRAFFIC -> R.string.def_traffic
    DefenseView.LIMITS -> R.string.def_limits
    DefenseView.EMERGENCY -> R.string.def_emergency
    DefenseView.CHANGES -> R.string.def_comparison
}

@Composable internal fun DefensePanel(busy: Boolean,drill: (AdminDrill?) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    FilledTonalButton({ expanded=!expanded },enabled=!busy) { Text(stringResource(R.string.def_title)) }
    if (expanded) for (view in DefenseView.entries) {
        OutlinedButton({ drill(AdminDrill.Defense(view)) },enabled=!busy) { Text(stringResource(defenseTitle(view))) }
    }
}

@Composable private fun errorText(rate: Double?) =
    if (rate == null) stringResource(R.string.def_no_sample) else stringResource(R.string.def_percent,rate)

@Composable private fun StatusReport(status: DefenseReport.Status) {
    Text(stringResource(when (status.mode) {
        "active" -> R.string.def_active
        "monitor" -> R.string.def_monitor
        else -> R.string.ops_disabled
    }))
    Text(stringResource(when (status.level) {
        "normal" -> R.string.def_normal
        "suspicious" -> R.string.def_suspicious
        "attack" -> R.string.def_attack
        "critical" -> R.string.def_critical
        else -> R.string.ops_disabled
    })+" · "+stringResource(R.string.def_score,status.score))
    Text(stringResource(R.string.def_isolated,status.quarantined))
    Caption(stringResource(if (status.synced) R.string.def_fresh else R.string.def_stale))
    Caption(stringResource(if (status.proxyObserved) R.string.def_proxy else R.string.def_no_proxy))
}

@Composable internal fun DefenseDialog(report: DefenseReport,close: () -> Unit) {
    val view = when (report) {
        is DefenseReport.Status -> DefenseView.STATUS
        is DefenseReport.Traffic -> DefenseView.TRAFFIC
        is DefenseReport.Limits -> DefenseView.LIMITS
        is DefenseReport.Emergency -> DefenseView.EMERGENCY
        is DefenseReport.Changes -> DefenseView.CHANGES
    }
    DetailDialog(stringResource(defenseTitle(view)),close) {
        if (report is DefenseReport.Status || report is DefenseReport.Traffic)
            Caption(stringResource(R.string.def_local))
        when (report) {
            is DefenseReport.Status -> StatusReport(report)
            is DefenseReport.Traffic -> {
                Text(stringResource(R.string.def_base,report.baseline))
                if (report.samples.isEmpty()) Caption(stringResource(R.string.admin_empty))
                for (sample in report.samples.asReversed()) {
                    Text(localTime(sample.at))
                    Caption(stringResource(R.string.def_rate,sample.requests,sample.rate,errorText(sample.errors)))
                }
            }
            is DefenseReport.Limits -> {
                Caption(stringResource(R.string.def_revision,report.revision))
                for (rule in report.rules) {
                    Text(rule.scope,style=MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.def_current,rule.requests,rule.minutes))
                    Caption(stringResource(R.string.def_default,rule.defaultRequests,rule.defaultMinutes))
                }
            }
            is DefenseReport.Emergency -> for (item in report.switches) {
                Text(stringResource(if (item.feature=="registration") R.string.def_sign_up else R.string.def_upload))
                if (item.active) {
                    val until = DateFormat.getDateTimeInstance().format(Date(item.until))
                    Text(stringResource(R.string.def_until,until),color=MaterialTheme.colorScheme.error)
                } else Caption(stringResource(R.string.def_open))
            }
            is DefenseReport.Changes -> {
                Caption(stringResource(R.string.def_window))
                if (!report.deployments) Caption(stringResource(R.string.def_no_deploy))
                if (report.markers.isEmpty()) Caption(stringResource(R.string.admin_empty))
                for (item in report.markers) {
                    Text(stringResource(if (item.deploy) R.string.def_deploy else R.string.def_policy))
                    Caption(localTime(item.at))
                    Text(stringResource(R.string.def_pair,errorText(item.before),errorText(item.after)))
                }
            }
        }
    }
}
