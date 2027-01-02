package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

internal fun deskLabel(value: String) = when (value) {
    "manual" -> R.string.ops_manual
    "scheduled" -> R.string.ops_scheduled
    "release" -> R.string.ops_release
    "recovery" -> R.string.ops_recovery
    "import" -> R.string.ops_import
    "other" -> R.string.ops_other
    "idle" -> R.string.ops_idle
    "success" -> R.string.ops_success
    "interrupted" -> R.string.ops_interrupted
    "action" -> R.string.ops_action
    "resource" -> R.string.ops_resource
    "requestId" -> R.string.ops_request
    "active" -> R.string.desk_active
    "open" -> R.string.desk_open
    "investigating" -> R.string.desk_investigating
    "mitigating" -> R.string.desk_mitigating
    "monitoring" -> R.string.desk_monitoring
    "resolved" -> R.string.desk_resolved
    "ignored" -> R.string.desk_ignored
    "queued" -> R.string.desk_queued
    "running" -> R.string.desk_running
    "retry" -> R.string.desk_retry
    "completed" -> R.string.desk_completed
    "failed" -> R.string.desk_failed
    "cancelled" -> R.string.desk_cancelled
    "mine", "me" -> R.string.desk_mine
    "unassigned" -> R.string.desk_unassigned
    "overdue" -> R.string.desk_overdue
    else -> R.string.desk_all
}

@Composable internal fun DeskFilters(section: AdminSection, value: DeskFilter, busy: Boolean, submit: (DeskFilter) -> Unit) {
    val incidents = section == AdminSection.INCIDENTS
    val support = section == AdminSection.SUPPORT
    val states = when {
        section.group == AdminGroup.WEBSITE -> DeskFilter.websiteStates(section)
        section.group == AdminGroup.CONNECTIONS -> DeskFilter.channelStates(section)
        section.group == AdminGroup.INFRA -> DeskFilter.infraStates(section)
        section == AdminSection.STORAGE -> listOf("", "files")
        section == AdminSection.SECURITY -> listOf("", "quarantines")
        section == AdminSection.TRASH -> DeskFilter.resources
        section == AdminSection.WEBHOOKS -> DeskFilter.webhookStates
        section == AdminSection.LOGS -> DeskFilter.logLevels
        section == AdminSection.EVENTS -> DeskFilter.eventFields
        section == AdminSection.OUTBOX || section == AdminSection.EMAILS -> emptyList()
        section == AdminSection.MIGRATIONS -> DeskFilter.migrations
        section == AdminSection.CRON -> DeskFilter.cronStates
        section == AdminSection.RECOVERY -> emptyList()
        section == AdminSection.POINTS -> DeskFilter.pointStates
        section == AdminSection.BACKUPS -> DeskFilter.origins
        section == AdminSection.AUDIT -> DeskFilter.auditFields
        incidents -> DeskFilter.incidentStates
        support -> DeskFilter.ticketStates
        else -> DeskFilter.jobStates
    }
    var text by remember(section, value.query) { mutableStateOf(value.query) }
    val keyboard = LocalSoftwareKeyboardController.current
    val tooShort = section == AdminSection.TASKS && text.trim().length == 1
    fun apply(filter: DeskFilter) {
        if (tooShort) return
        keyboard?.hide()
        submit(filter.copy(query = text.trim()))
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (section != AdminSection.REDIS_HISTORY) OutlinedTextField(text, { if (it.length <= (if (section == AdminSection.TASKS || section == AdminSection.AUDIT && value.state == "resource") 80 else 100) && it.none(Char::isISOControl)) text = it },
            Modifier.fillMaxWidth(), singleLine = true, enabled = !busy, label = { Text(stringResource(R.string.desk_search)) },
            isError = tooShort, supportingText = if (tooShort) ({ Text(stringResource(R.string.inf_short)) }) else null,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { apply(value) }),
            trailingIcon = { TextButton({ apply(value) }, enabled = !busy && !tooShort) { Text(stringResource(R.string.find_now)) } })
        if (states.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (state in states)
                FilterChip(state == value.state, { apply(value.copy(state = state)) },
                    { Text(when {
                        section in setOf(AdminSection.TRASH, AdminSection.LOGS, AdminSection.EVENTS, AdminSection.WEBHOOKS) -> activityLabel(state)
                        section == AdminSection.POINTS -> pointLabel(state)
                        section.group == AdminGroup.WEBSITE -> websiteLabel(state)
                        section.group == AdminGroup.CONNECTIONS -> channelLabel(section,state)
                        section == AdminSection.REDIS_HISTORY -> stringResource(if (state.isEmpty()) R.string.db_5min else R.string.db_hour)
                        section.group == AdminGroup.INFRA -> infraLabel(state)
                        support -> stateName(state)
                        section == AdminSection.SECURITY -> stringResource(if (state.isEmpty()) R.string.mon_events else R.string.mon_quarantines)
                        section == AdminSection.STORAGE -> stringResource(if (state.isEmpty()) R.string.mon_size else R.string.mon_files)
                        section == AdminSection.MIGRATIONS && state.isNotEmpty() -> monitoringLabel(state)
                        else -> stringResource(deskLabel(state))
                    }) },
                    enabled = !busy && !tooShort && (state != "resource" || text.length <= 80))
        }
        if (section == AdminSection.CRON) CronFilters(value,busy) { apply(it) }
        if (section == AdminSection.PACKAGES) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (scope in listOf("", "soketi")) {
                    FilterChip(value.assignment == scope, { apply(value.copy(assignment = scope)) },
                        { Text(if (scope.isEmpty()) stringResource(R.string.obs_core) else "Soketi") }, enabled = !busy)
                }
            }
        }
        if (section == AdminSection.LOGS) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (band in DeskFilter.httpGroups)
                    FilterChip(value.assignment == band, { apply(value.copy(assignment = band)) },
                        { Text(activityLabel(band)) }, enabled = !busy)
            }
        }
        if (incidents || support) {
            if (incidents) Caption(stringResource(R.string.desk_filter_owner))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (owner in if (support) DeskFilter.ticketOwners else DeskFilter.assignments)
                    FilterChip(owner == value.assignment, { apply(value.copy(assignment = owner)) },
                        { Text(stringResource(deskLabel(owner))) }, enabled = !busy)
            }
        }
    }
}

@Composable internal fun DeskReview(item: DeskItem, access: AdminAccess, viewer: String, busy: Boolean,
                                    execute: (DeskItem, DeskAction) -> Unit) {
    val incident = item.section == AdminSection.INCIDENTS
    val state = stringResource(deskLabel(item.status))
    val severity = when (item.severity) {
        "critical" -> R.string.desk_severe
        "warning" -> R.string.desk_warn
        "error" -> R.string.desk_error
        else -> null
    }
    Text(if (severity != null) stringResource(severity) + " · " + state else state,
        color = if (item.severity == "critical" || item.status == "failed") MaterialTheme.colorScheme.error
            else MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
    Text(item.title, style = MaterialTheme.typography.titleMedium)
    if (item.timestamp.isNotEmpty()) Caption(localTime(item.timestamp))
    item.count?.let { Caption(stringResource(if (incident) R.string.desk_count else R.string.desk_attempts, it)) }
    if (incident) {
        val owner = when (item.assignee) {
            null -> stringResource(R.string.desk_unassigned)
            viewer -> stringResource(R.string.desk_mine)
            else -> item.ownerLabel.ifBlank { stringResource(R.string.desk_assigned) }
        }
        Caption(stringResource(R.string.desk_owner, owner))
        if (item.due.isNotBlank()) Caption(stringResource(R.string.desk_due, localTime(item.due)))
    }
    val action = item.action(access, viewer) ?: return
    var confirm by remember(item, viewer, action) { mutableStateOf(false) }
    val label = when (action) {
        DeskAction.CLAIM -> R.string.desk_claim
        DeskAction.RELEASE -> R.string.desk_release
        DeskAction.RETRY -> R.string.desk_again
        DeskAction.CANCEL -> R.string.desk_cancel
    }
    FilledTonalButton({ confirm = true }, enabled = !busy) { Text(stringResource(label)) }
    if (confirm) ConfirmAction(label, busy, { confirm = false }, {
        confirm = false
        execute(item, action)
    }) {
        Text(item.title, style = MaterialTheme.typography.titleMedium)
        Text(item.id)
        Text(state)
        if (action == DeskAction.RETRY) Text(stringResource(R.string.desk_warning), color = MaterialTheme.colorScheme.error)
        if (action == DeskAction.RELEASE) Text(stringResource(R.string.desk_release_info))
    }
}
