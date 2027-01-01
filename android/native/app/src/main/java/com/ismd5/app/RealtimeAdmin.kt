package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

internal fun streamStatus(state: String) = when (state) {
    "online" -> R.string.rt_online
    "offline" -> R.string.rt_offline
    else -> R.string.rt_unconfigured
}

private val fields = listOf(R.string.rt_connections,R.string.rt_rate,R.string.rt_reads,R.string.rt_size,R.string.rt_channels)

@Composable internal fun StreamCard(usage: StreamUsage, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    val app = usage.app
    Text(app.name,style=MaterialTheme.typography.titleMedium)
    Caption(app.id)
    if (app.blocked) Text(stringResource(R.string.rt_blocked),color=MaterialTheme.colorScheme.error)
    if (app.paused) Text(stringResource(R.string.rt_paused))
    if (usage.revoking) Text(stringResource(R.string.rt_revoking))
    if (!app.blocked && !app.paused) Text(stringResource(R.string.channel_active))
    if (usage.connected == null) Caption(stringResource(R.string.rt_none))
    else Text(stringResource(R.string.rt_live,requireNotNull(usage.connected),app.limits.connections,
        requireNotNull(usage.events),requireNotNull(usage.rejected)))
    OutlinedButton({ drill(AdminDrill.StreamHistory(app)) },enabled=!busy) { Text(stringResource(R.string.rt_history)) }
    if (!access.can("api.write")) {
        for ((idx,value) in app.limits.list().withIndex()) Caption(stringResource(fields[idx])+" · "+value)
        return
    }
    key(app,access) {
        var edit by remember { mutableStateOf<Boolean?>(null) }
        var inputs by remember { mutableStateOf(app.limits.list().map { it.toString() }) }
        var reason by remember { mutableStateOf("") }
        var confirm by remember { mutableStateOf(false) }
        val toggle = if (app.blocked) R.string.rt_unblock else R.string.rt_block
        if (edit == null) {
            OutlinedButton({ edit = true },enabled=!busy) { Text(stringResource(R.string.rt_limits)) }
            TextButton({ edit = false },enabled=!busy) { Text(stringResource(toggle)) }
        } else {
            val editing = edit == true
            val action = if (editing) R.string.rt_save else toggle
            if (editing) for (i in fields.indices) {
                OutlinedTextField(inputs[i],{ value ->
                    if (value.length <= 3 && value.all { it in '0'..'9' })
                        inputs = inputs.toMutableList().apply { set(i,value) }
                },Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(fields[i])) })
            }
            val nums = inputs.map { it.toIntOrNull() ?: 0 }
            val limits = if (editing) StreamLimits(nums[0],nums[1],nums[2],nums[3],nums[4]) else null
            OutlinedTextField(reason,{ if (it.length <= 80 && it.none(Char::isISOControl)) reason = it },
                Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(R.string.rt_reason)) })
            OutlinedButton({ confirm = true },enabled=!busy && reason.isNotBlank() &&
                (limits == null || limits.valid() && limits != app.limits)) { Text(stringResource(action)) }
            TextButton({ edit = null; reason = ""; inputs = app.limits.list().map { it.toString() } },enabled=!busy) {
                Text(stringResource(R.string.admin_cancel))
            }
            if (confirm) ConfirmAction(action,busy,{ confirm = false },{
                confirm = false
                drill(AdminDrill.EditStream(StreamChange(app,limits,reason)))
            }) {
                Text(app.name+" · "+app.id)
                if (limits != null) for ((idx,value) in limits.list().withIndex()) {
                    val before = app.limits.list()[idx]
                    if (value != before) Text(stringResource(fields[idx])+" · "+before+" → "+value)
                }
                Text(reason)
                Caption(stringResource(R.string.rt_impact))
            }
        }
    }
}

@Composable internal fun StreamReportDialog(report: DrillResult.StreamReport,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    key(report.query) {
        var page by remember { mutableIntStateOf(0) }
        DetailDialog(report.query.app.name,{ if (!busy) drill(null) }) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                for (hours in listOf(1,24,168)) FilterChip(report.query.hours == hours,
                    { drill(report.query.copy(hours=hours)) },{ Text(stringResource(R.string.rt_hours,hours)) },enabled=!busy)
            }
            Caption(stringResource(if (report.query.hours == 1) R.string.rt_min else R.string.rt_hour))
            if (report.samples.isEmpty()) Caption(stringResource(R.string.rt_none))
            for (sample in report.samples.drop(page*12).take(12)) {
                Text(localTime(sample.at))
                Caption(stringResource(R.string.rt_peak,sample.peak,sample.events,sample.deliveries))
                Caption(stringResource(R.string.rt_rejected,sample.rejected,sample.quota))
                HorizontalDivider()
            }
            Row {
                TextButton({ page-- },enabled=!busy && page > 0) { Text(stringResource(R.string.admin_previous)) }
                TextButton({ page++ },enabled=!busy && (page+1)*12 < report.samples.size) { Text(stringResource(R.string.admin_next)) }
            }
        }
    }
}
