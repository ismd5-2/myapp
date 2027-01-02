package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable private fun enabledLabel(value: Boolean) = stringResource(if (value) R.string.ops_enabled else R.string.ops_disabled)

@Composable private fun runLabel(value: String) =
    stringResource(deskLabel(value).takeUnless { it == R.string.desk_all } ?: R.string.ops_unknown_state)

@Composable internal fun InsightCard(row: AdminRow, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    Text(row.title, style = MaterialTheme.typography.titleMedium)
    when (val info = row.insight) {
        is Insight.Schedule -> {
            Text(enabledLabel(info.enabled) + " · " + runLabel(info.status))
            if (info.enabled && info.next.isNotEmpty()) Caption(stringResource(R.string.ops_next, localTime(info.next)))
            CronDetails(info,busy,drill)
            FilledTonalButton({ drill(AdminDrill.Runs(info.id)) }, enabled = !busy) { Text(stringResource(R.string.ops_history)) }
        }
        is Insight.Audit -> {
            Caption(row.detail)
            if (info.actor.isNotBlank()) Text(stringResource(R.string.ops_actor, info.actor))
            if (info.request.isNotEmpty()) Caption(stringResource(R.string.ops_request) + " · " + info.request)
        }
        is Insight.Archive -> {
            val ready = when (info.ready) {
                true -> R.string.ops_ready
                false -> R.string.ops_unready
                null -> R.string.ops_unknown
            }
            Text(stringResource(ready), color = if (info.ready == false) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            Caption(listOfNotNull(runLabel(info.origin), info.bytes?.let {
                android.text.format.Formatter.formatFileSize(LocalContext.current, it)
            }, info.sha.take(12).ifEmpty { null }).joinToString(" · "))
            if (row.detail.isNotBlank()) Caption(localTime(row.detail))
            if (info.checked.isNotBlank()) Caption(stringResource(R.string.ops_checked, localTime(info.checked)))
        }
        is Insight.Flag -> {
            Caption(info.key)
            Text(enabledLabel(info.enabled) + " · " + stringResource(R.string.ops_rollout, info.rollout.toString()))
            var target by remember(info, access) { mutableStateOf("") }
            if (access.can("users.read")) OutlinedTextField(target, { if (it.length <= 24) target = it },
                singleLine = true, enabled = !busy, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.ops_account)) })
            FilledTonalButton({ drill(AdminDrill.Preview(info.key, target)) },
                enabled = !busy && (target.isEmpty() || target.matches(Regex("[a-f0-9]{24}")))) {
                Text(stringResource(R.string.ops_preview))
            }
        }
        null -> Unit
    }
}

@Composable internal fun IncidentTransition(item: DeskItem, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    var open by remember(item) { mutableStateOf(false) }
    OutlinedButton({ open = !open }, enabled = !busy) {
        Text(stringResource(if (open) R.string.update_close else R.string.ops_transition))
    }
    if (!open) return
    var note by remember(item) { mutableStateOf("") }
    var selected by remember(item) { mutableStateOf("") }
    var review by remember(item) { mutableStateOf<AdminDrill.Transition?>(null) }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (state in AdminDrill.transitions.filterNot { it == item.status })
            FilterChip(selected == state, { selected = state }, { Text(stringResource(deskLabel(state))) }, enabled = !busy)
    }
    OutlinedTextField(note, { if (it.length <= 500 && it.none(Char::isISOControl)) note = it },
        Modifier.fillMaxWidth(), enabled = !busy, singleLine = true, label = { Text(stringResource(R.string.ops_note)) })
    FilledTonalButton({ review = AdminDrill.Transition(item, selected, note.trim()) },
        enabled = !busy && selected.isNotEmpty()) { Text(stringResource(R.string.ops_review)) }
    review?.let { command ->
        ConfirmAction(R.string.ops_transition, busy, { review = null }, {
            review = null
            open = false
            drill(command)
        }) {
            Text(item.title)
            Caption(item.id)
            Text(stringResource(deskLabel(item.status)) + " → " + stringResource(deskLabel(command.state)))
            if (command.note.isNotEmpty()) Text(command.note)
        }
    }
}

@Composable internal fun InsightDialog(result: DrillResult, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    when (result) {
        is DrillResult.Evaluation -> DetailDialog(result.key, { drill(null) }) {
            Caption(result.user)
            Text(enabledLabel(result.enabled), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.ops_rollout, result.rollout.toString()))
            result.incidents?.let { Text(stringResource(R.string.ops_incidents, it)) }
        }
        is DrillResult.CronTimes -> DetailDialog(stringResource(R.string.clock_forecast),{ drill(null) }) {
            Caption(stringResource(R.string.clock_note))
            if (result.times.isEmpty()) Text(stringResource(R.string.admin_empty))
            result.times.forEach { Text(localTime(it)) }
        }
        is DrillResult.History -> key(result.query) {
            DetailDialog(stringResource(R.string.ops_history), { drill(null) }) {
                val query = result.query
                CronHistoryFilters(query,busy,drill)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (s in AdminDrill.outcomes) FilterChip(query.status == s,
                        { drill(query.copy(page = 1, status = s)) }, { Text(stringResource(deskLabel(s))) }, enabled = !busy)
                }
                if (result.rows.isEmpty()) Caption(stringResource(R.string.admin_empty))
                result.rows.forEach {
                    Text(runLabel(it.state) + " · " + runLabel(it.trigger))
                    Caption(localTime(it.start) + (it.duration?.let { ms -> " · $ms ms" } ?: ""))
                    HorizontalDivider()
                }
                Text(stringResource(R.string.admin_page, query.page))
                Row {
                    TextButton({ drill(query.copy(page = query.page - 1)) }, enabled = !busy && query.page > 1) {
                        Text(stringResource(R.string.admin_previous))
                    }
                    TextButton({ drill(query.copy(page = query.page + 1)) }, enabled = !busy && result.more && query.page < 10000) {
                        Text(stringResource(R.string.admin_next))
                    }
                }
            }
        }
        is DrillResult.MailSummary -> MailBatchDialog(result,busy,drill)
        is DrillResult.Recipients -> RecipientsDialog(result,access,busy,drill)
        is DrillResult.Defense -> DefenseDialog(result.report) { drill(null) }
        is DrillResult.HookTargets -> Unit // The dashboard applies the chosen endpoint to its active filter.
        is DrillResult.HookHistory -> HookHistoryDialog(result) { drill(null) }
        is DrillResult.HookTrend -> HookTrendDialog(result) { drill(null) }
        is DrillResult.HookSummary -> DetailDialog(stringResource(R.string.hook_summary),{ drill(null) }) {
            Caption(localTime(result.at))
            for ((state,count) in result.counts) Text(activityLabel(state)+" · "+count)
        }
        is DrillResult.Account -> Unit // Shown only while its selected user remains visible.
        is DrillResult.StreamReport -> StreamReportDialog(result,busy,drill)
        is DrillResult.CatalogPage -> CatalogDialog(result,access,busy,drill)
        is DrillResult.DraftPage -> if (access.can("languages.write")) TranslationReview(result,busy,drill)
        is DrillResult.CategoryPicker -> CategoryPickerDialog(result,busy,drill)
        is DrillResult.CategoryItems -> CategoryProductsDialog(result,busy,drill)
        is DrillResult.ZonePage -> ZoneDialog(result,busy,drill)
        is DrillResult.Files -> Unit
        DrillResult.Updated -> Unit
    }
}
