package com.ismd5.app

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable internal fun activityLabel(key: String): String {
    if (key in setOf("2xx", "3xx", "4xx", "5xx")) return "HTTP $key"
    return stringResource(when (key) {
        "" -> R.string.desk_all
        "none" -> R.string.act_none
        "name" -> R.string.act_name
        "source" -> R.string.act_source
        "requestId" -> R.string.ops_request
        "correlationId" -> R.string.act_link
        "core.products" -> R.string.admin_products
        "core.product-categories" -> R.string.cat_title
        "core.incidents" -> R.string.admin_incidents
        "core.cron-jobs" -> R.string.admin_cron
        "core.webhooks" -> R.string.act_hooks
        "error" -> R.string.desk_error
        "warn" -> R.string.desk_warn
        "sent" -> R.string.mon_sent
        "delivered" -> R.string.mon_delivered
        "expired" -> R.string.act_expired
        "pending" -> R.string.act_pending
        "queued" -> R.string.act_queued
        "failed", "running", "retry", "cancelled" -> deskLabel(key)
        else -> R.string.mon_unknown
    })
}

@Composable private fun Ident(label: Int, value: String) {
    if (value.isNotEmpty()) Caption(stringResource(label) + " · " + value)
}

@Composable internal fun ActivityCard(item: ActivityEntry, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    if (!item.section.permitted(access)) return
    val hook = item.section == AdminSection.WEBHOOKS
    val log = item.section == AdminSection.LOGS
    val trash = item.section == AdminSection.TRASH
    val heading = when {
        trash -> if (item.source in DeskFilter.resources && item.source.isNotEmpty()) activityLabel(item.source) else item.source
        item.section == AdminSection.EVENTS -> item.name
        else -> activityLabel(item.state)
    }
    Text(heading.ifBlank { item.id }, style = MaterialTheme.typography.titleMedium,
        color = if (item.state in setOf("failed","error")) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
    if (item.at.isNotEmpty()) Caption(localTime(item.at))
    if (item.batch) Text(stringResource(R.string.act_batch))
    if (item.batch && item.section==AdminSection.OUTBOX) OutlinedButton({
        drill(AdminDrill.MailSummary(item.id))
    },enabled=!busy) { Text(stringResource(R.string.mb_summary)) }
    when (item.section) {
        AdminSection.TRASH -> {
            if (item.name.isNotEmpty()) Text(item.name)
            Caption(item.id)
        }
        AdminSection.EVENTS -> {
            if (item.state == "queued") Text(activityLabel(item.state))
            Ident(R.string.act_event_id, item.id)
        }
        AdminSection.OUTBOX -> {
            Ident(R.string.act_kind, item.name)
            Ident(R.string.act_delivery, item.id)
        }
        AdminSection.LOGS -> if (item.name.isNotBlank()) Text(item.name)
        AdminSection.WEBHOOKS -> {
            if (item.source.isNotEmpty()) OutlinedButton({ drill(AdminDrill.Hook.Attempts(item)) },enabled=!busy) {
                Text(stringResource(R.string.hook_history))
            }
            Ident(R.string.act_name, item.name)
            Ident(R.string.act_delivery, item.id)
        }
        else -> return
    }
    if (!trash) Ident(if (hook) R.string.act_endpoint else R.string.act_source, item.source)
    Ident(R.string.ops_request, item.requestId)
    Ident(if (log) R.string.act_trace else if (hook) R.string.act_event_id else R.string.act_link, item.correlation)
    item.http?.let { Text("HTTP $it") }
    item.attempts?.let { Caption(stringResource(R.string.act_attempts, it)) }
    var selected by remember(item, access) { mutableStateOf<ActivityChange?>(null) }
    for (action in item.choices(access)) {
        val label = when (action) {
            ActivityChange.RETRY_MAIL -> R.string.act_again
            ActivityChange.CANCEL_MAIL -> R.string.act_cancel
            ActivityChange.RETRY_HOOK -> R.string.act_hook_retry
            ActivityChange.RESTORE -> R.string.act_restore
        }
        FilledTonalButton({ selected = action }, enabled = !busy) { Text(stringResource(label)) }
        if (selected == action) ConfirmAction(label, busy, { selected = null }, {
            selected = null
            drill(AdminDrill.Change(item, action))
        }) {
            Text(heading, style = MaterialTheme.typography.titleMedium)
            if (item.name.isNotEmpty()) Text(item.name)
            Text(item.id)
            if (hook) Ident(R.string.act_endpoint, item.source)
            when (action) {
                ActivityChange.RETRY_HOOK, ActivityChange.RETRY_MAIL ->
                    Text(stringResource(R.string.act_duplicate), color = MaterialTheme.colorScheme.error)
                ActivityChange.CANCEL_MAIL -> Text(stringResource(R.string.act_cancel_warning))
                ActivityChange.RESTORE -> if (item.source !in setOf("core.incidents","core.product-categories")) Text(stringResource(R.string.act_off))
            }
        }
    }
}
