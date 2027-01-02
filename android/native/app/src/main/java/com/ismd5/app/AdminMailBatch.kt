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

@Composable internal fun MailBatchDialog(result: DrillResult.MailSummary,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val summary = result.report
    DetailDialog(stringResource(R.string.mb_summary),{ if (!busy) drill(null) }) {
        Caption(result.batch)
        Text(stringResource(R.string.mb_selected,summary.selected))
        if (!summary.prepared) Caption(stringResource(R.string.mb_wait))
        else {
            Text(stringResource(R.string.mb_total,summary.total,summary.skipped))
            for ((state,count) in summary.counts) {
                TextButton({ drill(AdminDrill.Recipients(result.batch,state=state)) },enabled=!busy && count>0) {
                    Text(activityLabel(state)+" · "+count)
                }
            }
            Button({ drill(AdminDrill.Recipients(result.batch)) },enabled=!busy && summary.total>0) {
                Text(stringResource(R.string.mb_records))
            }
        }
    }
}

@Composable internal fun RecipientsDialog(result: DrillResult.Recipients,access: AdminAccess,
                                          busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val query = result.query
    var term by remember(result) { mutableStateOf(query.term) }
    var pending by remember(result,access) { mutableStateOf<AdminDrill.ChangeRecipient?>(null) }
    val canPage = !busy && term.trim()==query.term
    fun search(state: String) = drill(query.copy(page=1,state=state,term=term.trim()))
    DetailDialog(stringResource(R.string.mb_records),{ if (!busy) drill(null) }) {
        TextButton({ drill(AdminDrill.MailSummary(query.batch)) },enabled=!busy) {
            Text(stringResource(R.string.mb_summary))
        }
        OutlinedTextField(term,{ if (it.length<=100 && it.none(Char::isISOControl)) term=it },
            Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(R.string.mb_search)) },
            trailingIcon={ TextButton({ search(query.state) },enabled=!busy) { Text(stringResource(R.string.find_now)) } })
        Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
            for (state in listOf("")+recipientStates) FilterChip(state==query.state,{ search(state) },
                { Text(activityLabel(state)) },enabled=!busy)
        }
        Caption(stringResource(R.string.mb_count,result.total))
        Caption(stringResource(R.string.mb_safe))
        for (row in result.rows) {
            HorizontalDivider()
            Text(activityLabel(row.status))
            Caption(row.id)
            Caption(stringResource(R.string.act_attempts,row.attempts))
            if (row.updated.isNotBlank()) Caption(localTime(row.updated))
            for (retry in listOf(true,false)) if (row.permits(access,retry)) {
                OutlinedButton({ pending=AdminDrill.ChangeRecipient(row,retry) },enabled=canPage) {
                    Text(stringResource(if (retry) R.string.mb_retry else R.string.mb_cancel))
                }
            }
        }
        Text(stringResource(R.string.admin_page,query.page))
        Row {
            TextButton({ drill(query.copy(page=query.page-1)) },enabled=canPage && query.page>1) {
                Text(stringResource(R.string.admin_previous))
            }
            TextButton({ drill(query.copy(page=query.page+1)) },
                enabled=canPage && query.page<10000 && query.page*10L<result.total) {
                Text(stringResource(R.string.admin_next))
            }
        }
    }
    pending?.let { command ->
        ConfirmAction(if (command.retry) R.string.mb_retry else R.string.mb_cancel,busy,{ pending=null },{
            pending=null
            drill(command)
        }) {
            Text(command.row.id)
            Caption(localTime(command.row.updated))
            Text(stringResource(if (command.retry) R.string.mb_retry_note else R.string.mb_cancel_note))
        }
    }
}
