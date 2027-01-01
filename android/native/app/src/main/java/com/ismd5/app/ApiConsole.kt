package com.ismd5.app

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable private fun switchState(enabled: Boolean) =
    stringResource(if (enabled) R.string.ac_enabled else R.string.ac_disabled)

@Composable internal fun ApiSummaryCard(summary: ApiSummary, access: AdminAccess, busy: Boolean,
                                        drill: (AdminDrill?) -> Unit) {
    val control = summary.control
    val action = when (control) {
        is ApiControl.Recording -> {
            Text(stringResource(R.string.ac_record,switchState(control.enabled)),style=MaterialTheme.typography.titleMedium)
            Caption(stringResource(R.string.ac_counters,summary.active,summary.total,summary.failed))
            if (control.enabled) R.string.ac_record_off else R.string.ac_record_on
        }
        is ApiControl.Schedule -> {
            Text(stringResource(R.string.ac_schedule,switchState(control.enabled),control.minutes),
                style=MaterialTheme.typography.titleMedium)
            Caption(stringResource(if (control.mode == "read") R.string.ac_read else R.string.ac_test))
            if (summary.running) Text(stringResource(R.string.ac_running))
            if (summary.cleanup) Text(stringResource(R.string.ac_cleanup), color=MaterialTheme.colorScheme.error)
            if (control.enabled) R.string.ac_schedule_off else R.string.ac_schedule_on
        }
    }
    if (!access.can("api.read") || !access.can("api.write")) return
    var confirm by remember(control) { mutableStateOf(false) }
    OutlinedButton({ confirm = true },enabled = !busy) { Text(stringResource(action)) }
    if (confirm) ConfirmAction(action,busy,{ confirm = false },{
        confirm = false
        drill(AdminDrill.ToggleApi(control))
    }) {
        Text(stringResource(when (control) {
            is ApiControl.Recording -> R.string.ac_record_note
            is ApiControl.Schedule -> if (control.enabled) R.string.ac_stop_note else R.string.ac_start_note
        }))
        if (control is ApiControl.Schedule) {
            Caption(stringResource(if (control.mode == "read") R.string.ac_read else R.string.ac_test))
        }
    }
}

@Composable internal fun ApiEntryCard(item: ApiEntry) {
    when (item) {
        is ApiEntry.Credential -> {
            Text(item.name,style=MaterialTheme.typography.titleMedium)
            Text(channelLabel(AdminSection.API_KEYS,item.status))
            if (item.expires.isNotBlank()) Caption(stringResource(R.string.ac_expiry,localTime(item.expires)))
            Text(stringResource(R.string.ac_quota,item.limit,item.window))
            Caption(stringResource(R.string.ac_scopes,item.scopes.joinToString(", ").ifEmpty { "—" }))
            Text(stringResource(R.string.ac_volume,item.calls,item.errors,item.limited))
            if (item.calls > 0) Caption(stringResource(R.string.ac_duration,item.average))
        }
        is ApiEntry.Route -> {
            Text(item.method + " " + item.path,style=MaterialTheme.typography.titleMedium)
            Text(switchState(item.enabled))
            if (item.protected) Caption(stringResource(R.string.ac_protected))
        }
        is ApiEntry.Run -> {
            val failure = item.failure
            if (failure != null) Text(stringResource(R.string.ac_failed,failure),color=MaterialTheme.colorScheme.error)
            else Text(stringResource(if (item.recovered) R.string.ac_recovered else R.string.ac_ok))
            Caption(stringResource(if (item.scheduled) R.string.ac_auto else R.string.ac_manual,localTime(item.at)))
            for (step in item.steps) {
                Text(stringResource(R.string.ac_step,step.name,step.ms,step.code ?: "OK"))
            }
        }
    }
}
