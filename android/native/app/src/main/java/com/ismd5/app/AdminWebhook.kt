package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable internal fun HookPanel(filter: DeskFilter,busy: Boolean,submit: (DeskFilter) -> Unit,
                                  drill: (AdminDrill?) -> Unit) {
    FilledTonalButton({ drill(AdminDrill.Hook.Summary) },enabled=!busy) {
        Text(stringResource(R.string.hook_summary))
    }
    Row {
        for (days in listOf(7,30)) TextButton({ drill(AdminDrill.Hook.Trend(days)) },enabled=!busy) {
            Text(stringResource(R.string.hook_days,days))
        }
    }
    FilterChip(filter.hookDay,{ submit(filter.copy(hookDay=!filter.hookDay)) },
        { Text(stringResource(R.string.hook_recent)) },enabled=!busy)
    OutlinedButton({ drill(AdminDrill.Hook.Targets()) },enabled=!busy) {
        Text(stringResource(R.string.hook_find))
    }
    filter.hookTarget?.let {
        Text(it.name)
        Caption(it.id)
        TextButton({ submit(filter.copy(hookTarget=null)) },enabled=!busy) {
            Text(stringResource(R.string.hook_clear))
        }
    }
}

@Composable internal fun HookTargetDialog(page: DrillResult.HookTargets,busy: Boolean,
    select: (HookTarget) -> Unit,drill: (AdminDrill?) -> Unit) {
    var term by remember(page) { mutableStateOf(page.term) }
    DetailDialog(stringResource(R.string.hook_find),{ if (!busy) drill(null) }) {
        OutlinedTextField(term,{ if (it.length<=100 && it.none(Char::isISOControl)) term=it },
            Modifier.fillMaxWidth(),enabled=!busy,singleLine=true,label={ Text(stringResource(R.string.hook_prefix)) })
        Button({ drill(AdminDrill.Hook.Targets(term.trim())) },enabled=!busy) { Text(stringResource(R.string.find_now)) }
        if (page.targets.size==20) Caption(stringResource(R.string.hook_limit))
        if (page.targets.isEmpty()) Caption(stringResource(R.string.admin_empty))
        for (target in page.targets) {
            TextButton({ select(target) },enabled=!busy && term.trim()==page.term) {
                Column {
                    Text(target.name)
                    Caption(target.id)
                }
            }
        }
    }
}

@Composable internal fun HookTrendDialog(report: DrillResult.HookTrend,close: () -> Unit) {
    DetailDialog(stringResource(R.string.hook_days,report.days.size),close) {
        Caption(stringResource(R.string.hook_zone))
        for (day in report.days.asReversed()) {
            Text(day.date,style=MaterialTheme.typography.titleSmall)
            if (day.total==0L) Caption(stringResource(R.string.hook_idle))
            else {
                LinearProgressIndicator(progress={ day.delivered.toFloat()/day.total.toFloat() },modifier=Modifier.fillMaxWidth())
                Text(stringResource(R.string.hook_ratio,day.delivered,day.total-day.delivered))
                day.latency?.let { Caption(stringResource(R.string.hook_latency,it)) }
            }
        }
    }
}

@Composable internal fun HookHistoryDialog(report: DrillResult.HookHistory,close: () -> Unit) {
    DetailDialog(stringResource(R.string.hook_history),close) {
        Caption(report.delivery)
        if (report.attempts.isEmpty()) Text(stringResource(R.string.admin_empty))
        for (attempt in report.attempts.asReversed()) {
            Text(stringResource(R.string.hook_attempt,attempt.number,attempt.duration))
            Caption(localTime(attempt.time))
            Text(attempt.http?.let { "HTTP $it" } ?: stringResource(R.string.hook_no_code))
        }
    }
}
