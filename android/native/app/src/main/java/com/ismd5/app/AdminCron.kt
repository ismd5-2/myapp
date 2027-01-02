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

@Composable private fun CronChips(values: List<String>, current: String, busy: Boolean,
                                  select: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        for (value in values) FilterChip(value == current,{ select(value) }, {
            Text(stringResource(cronLabel(value)))
        },enabled=!busy)
    }
}

@Composable internal fun CronFilters(filter: DeskFilter,busy: Boolean,apply: (DeskFilter) -> Unit) {
    Caption(stringResource(R.string.clock_scope))
    CronChips(cronScopes,filter.assignment,busy) { apply(filter.copy(assignment=it)) }
    Caption(stringResource(R.string.clock_task))
    CronChips(cronTasks,filter.cronTask,busy) { apply(filter.copy(cronTask=it)) }
}

@Composable internal fun CronDetails(job: Insight.Schedule,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    if (job.task.isNotEmpty()) Caption(stringResource(cronLabel(job.task)))
    var expanded by remember(job) { mutableStateOf(false) }
    val plan = job.plan ?: return
    TextButton({ expanded = !expanded },enabled=!busy) {
        Text(stringResource(if (expanded) R.string.update_close else R.string.clock_details))
    }
    if (!expanded) return
    Text(stringResource(cronLabel(plan.type))+" · "+plan.zone)
    if (plan.type == "interval") Text(stringResource(R.string.clock_seconds,plan.seconds))
    else Text(plan.time)
    if (plan.days.isNotEmpty()) {
        val days = if (plan.type == "weekly") {
            val labels = stringResource(R.string.clock_weekdays).split("|")
            plan.days.joinToString(", ") { labels.getOrNull(it) ?: it.toString() }
        } else plan.days.joinToString(", ")
        Caption(days)
    }
    if (plan.expiry.isNotEmpty()) Caption(stringResource(R.string.clock_expiry,localTime(plan.expiry)))
    if (job.last.isNotEmpty()) Caption(stringResource(R.string.clock_last,localTime(job.last)))
    job.duration?.let { Caption(stringResource(R.string.clock_elapsed,it)) }
    OutlinedButton({ drill(AdminDrill.Forecast(job)) },enabled=!busy) {
        Text(stringResource(R.string.clock_forecast))
    }
}

@Composable internal fun CronHistoryFilters(query: AdminDrill.Runs,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    var term by remember(query) { mutableStateOf(query.term) }
    OutlinedTextField(term,{ if (it.length <= 100 && it.none(Char::isISOControl)) term=it },
        Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(R.string.clock_query)) },
        trailingIcon={ TextButton({ drill(query.copy(page=1,term=term.trim())) },enabled=!busy) {
            Text(stringResource(R.string.find_now))
        } })
    Caption(stringResource(R.string.clock_trigger))
    CronChips(cronTriggers,query.trigger,busy) { drill(query.copy(page=1,trigger=it,term=term.trim())) }
}

private fun cronLabel(value: String) = when (value) {
    "" -> R.string.desk_all
    "manual", "scheduled" -> deskLabel(value)
    "enabled" -> R.string.ops_enabled
    "disabled" -> R.string.ops_disabled
    "archived" -> R.string.clock_archived
    "backup" -> R.string.clock_backup
    "backup_verify" -> R.string.clock_backup_verify
    "disaster_recovery_drill" -> R.string.clock_disaster_recovery_drill
    "http" -> R.string.clock_http
    "tmproxy" -> R.string.clock_tmproxy
    "backup_cleanup" -> R.string.clock_backup_cleanup
    "audit_cleanup" -> R.string.clock_audit_cleanup
    "analytics_cleanup" -> R.string.clock_analytics_cleanup
    "email_cleanup" -> R.string.clock_email_cleanup
    "system_log_cleanup" -> R.string.clock_system_log_cleanup
    "retention_cleanup" -> R.string.clock_retention_cleanup
    "interval" -> R.string.clock_interval
    "daily" -> R.string.clock_daily
    "weekly" -> R.string.clock_weekly
    "monthly" -> R.string.clock_monthly
    else -> R.string.ops_unknown_state
}
