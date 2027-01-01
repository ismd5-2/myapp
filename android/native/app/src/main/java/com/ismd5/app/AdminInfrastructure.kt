package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import com.ismd5.core.*

@Composable internal fun infraLabel(state: String) = stringResource(when (state) {
    "expired" -> R.string.tr_expired
    "activeLock" -> R.string.tr_active
    "noHeartbeat" -> R.string.tr_late
    "gaps" -> R.string.tr_gaps
    "excluded" -> R.string.tr_excluded
    "enforce" -> R.string.tr_enforce
    "report" -> R.string.tr_report
    "largeIndex" -> R.string.db_large_index
    "slow" -> R.string.db_slow
    "partial" -> R.string.db_partial
    "preview" -> R.string.db_preview
    "applying" -> R.string.db_applying
    "error" -> R.string.obs_error
    "available" -> R.string.obs_available
    "unavailable" -> R.string.obs_unavailable
    "not_configured" -> R.string.obs_unconfigured
    "stale" -> R.string.obs_stale
    "busy" -> R.string.obs_busy
    "idle" -> R.string.obs_idle
    "offline" -> R.string.obs_offline
    "draining" -> R.string.obs_draining
    "different" -> R.string.obs_different
    "direct" -> R.string.obs_direct
    "upgrade" -> R.string.obs_upgrade
    "advisory" -> R.string.obs_advisory
    "incompatible" -> R.string.obs_incompatible
    "deprecated" -> R.string.obs_deprecated
    "current" -> R.string.rel_current
    "history" -> R.string.rel_history
    "runs" -> R.string.rel_runs
    "required" -> R.string.rel_required
    "fail" -> R.string.rel_fail
    "activeNode" -> R.string.rel_active
    "unlinked" -> R.string.rel_unlinked
    "attention" -> R.string.inf_attention
    "exited" -> R.string.inf_exited
    "misses" -> R.string.inf_misses
    "healthy" -> R.string.inf_healthy
    "degraded" -> R.string.inf_degraded
    "unhealthy" -> R.string.inf_unhealthy
    "critical" -> R.string.inf_critical
    "disabled" -> R.string.inf_disabled
    "candidates" -> R.string.inf_candidates
    "timed_out" -> R.string.inf_timed_out
    "waiting" -> R.string.inf_waiting
    "blocked" -> R.string.inf_blocked
    "retrying" -> R.string.inf_retrying
    "rolling_back" -> R.string.inf_rolling_back
    "partial_success" -> R.string.inf_partial_success
    "rolled_back" -> R.string.inf_rolled_back
    "skipped" -> R.string.inf_skipped
    "paused" -> R.string.inf_paused
    "restarting" -> R.string.inf_restarting
    "starting" -> R.string.inf_starting
    "created" -> R.string.inf_created
    "dead" -> R.string.inf_dead
    "none" -> R.string.inf_none
    "", "running", "failed", "scheduled", "success", "interrupted", "queued", "cancelled" -> deskLabel(state)
    else -> R.string.mon_unknown
})

private fun policyName(key: String) = when (key) {
    "backups" -> R.string.admin_backups
    "trash" -> R.string.act_trash
    "audit" -> R.string.admin_audit
    "analytics" -> R.string.admin_analytics
    "emails" -> R.string.admin_emails
    "systemLogs" -> R.string.act_logs
    "webhookDeliveries" -> R.string.act_hooks
    "coreEvents" -> R.string.act_events
    "systemTasks" -> R.string.inf_tasks
    "securityDefense" -> R.string.admin_security
    "capacitySamples" -> R.string.inf_samples
    "userActivity" -> R.string.inf_user_activity
    else -> R.string.mon_unknown
}

@Composable private fun PolicyCard(info: Infrastructure.Policy, access: AdminAccess, busy: Boolean,
                                   drill: (AdminDrill?) -> Unit) {
    Text(stringResource(policyName(info.key)), style = MaterialTheme.typography.titleMedium)
    Text(stringResource(R.string.inf_days, info.days))
    if (info.cutoff.isNotBlank()) Caption(stringResource(R.string.inf_cutoff,localTime(info.cutoff)))
    info.candidates?.let { Text(stringResource(R.string.inf_estimate,it)) }
    info.bytes?.let { Caption(formattedSize(it)) }
    info.held?.let { Caption(stringResource(R.string.inf_held,it)) }
    if (!access.can("retention.write")) return
    var editing by remember(info) { mutableStateOf(false) }
    OutlinedButton({ editing = !editing }, enabled = !busy) {
        Text(stringResource(if (editing) R.string.admin_cancel else R.string.inf_edit))
    }
    if (!editing) return
    var input by remember(info) { mutableStateOf(info.days.toString()) }
    var confirm by remember(info) { mutableStateOf<Int?>(null) }
    val value = input.toIntOrNull()
    OutlinedTextField(input, { if (it.length <= 4 && it.all { ch -> ch in '0'..'9' }) input = it },
        Modifier.fillMaxWidth(), enabled = !busy, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        label = { Text(stringResource(R.string.inf_field)) }, isError = value == null || value !in 1..3650)
    FilledTonalButton({ confirm = value }, enabled = !busy && value != null && value in 1..3650 && value != info.days) {
        Text(stringResource(R.string.ops_review))
    }
    confirm?.let { days ->
        ConfirmAction(R.string.inf_edit,busy,{ confirm = null },{
            confirm = null
            editing = false
            drill(AdminDrill.Retention(info,days))
        }) {
            Text(stringResource(policyName(info.key)),style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.inf_days,info.days) + " → " + days)
            Text(stringResource(R.string.inf_warning),color = if (days < info.days) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable internal fun InfrastructureCard(row: AdminRow, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    val info = row.infra ?: return
    if (info is Infrastructure.Policy) {
        PolicyCard(info,access,busy,drill)
        return
    }
    Text(row.title, style = MaterialTheme.typography.titleMedium)
    when (info) {
        is Infrastructure.Task -> {
            Text(infraLabel(info.state))
            info.progress?.let { value ->
                LinearProgressIndicator(progress = { value.toFloat()/100f },modifier = Modifier.fillMaxWidth())
                Caption(stringResource(R.string.operation_progress,value.toInt()))
            }
            if (info.created.isNotEmpty()) Caption(localTime(info.created))
            Caption(info.id)
        }
        is Infrastructure.Container -> {
            val unhealthy = info.health == "unhealthy" || info.state in setOf("exited","dead","paused","restarting")
            Text(listOfNotNull(infraLabel(info.state),if (info.health.isNotBlank()) infraLabel(info.health) else null).joinToString(" · "),
                color = if (unhealthy) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            Caption(listOf(info.project,info.service).filter { it.isNotBlank() }.joinToString(" / "))
        }
        is Infrastructure.Module -> {
            Text(infraLabel(info.state),color = if (info.state == "degraded") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            if (info.critical) Caption(stringResource(R.string.inf_critical))
            Caption(row.detail)
            var expanded by remember(info) { mutableStateOf(false) }
            TextButton({ expanded = !expanded }) { Text(stringResource(if (expanded) R.string.mon_less else R.string.inf_impact)) }
            if (expanded) {
                if (info.dependencies.isNotEmpty()) Text(stringResource(R.string.inf_depends,info.dependencies.joinToString()))
                if (info.dependents.isNotEmpty()) Text(stringResource(R.string.inf_dependents,info.dependents.joinToString()))
                if (info.dependencies.isEmpty() && info.dependents.isEmpty()) Caption(stringResource(R.string.inf_empty))
            }
        }
        is Infrastructure.Cache -> {
            if (info.fallback) Text(stringResource(R.string.inf_fallback), color = MaterialTheme.colorScheme.error)
            Caption(stringResource(R.string.inf_entries,info.entries))
            info.maximum?.let { Caption(stringResource(R.string.inf_capacity,it)) }
            val requests = info.hits + info.misses
            Text(stringResource(R.string.inf_stats,info.hits,info.misses))
            if (requests > 0L) {
                val ratio = info.hits.toDouble() / requests
                LinearProgressIndicator(progress = { ratio.toFloat() },modifier = Modifier.fillMaxWidth())
                Caption(java.text.NumberFormat.getPercentInstance().format(ratio))
            }
        }
        is Infrastructure.Policy, is Diagnostic -> Unit
    }
}
