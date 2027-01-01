package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable internal fun channelLabel(section: AdminSection, key: String): String = when (key) {
    "" -> if (section == AdminSection.FCM) stringResource(R.string.channel_devices) else infraLabel("")
    "active" -> stringResource(R.string.channel_active)
    "expired" -> stringResource(R.string.ac_expired)
    "revoked" -> stringResource(R.string.ac_revoked)
    "enabled" -> stringResource(R.string.ac_enabled)
    "disabled" -> stringResource(R.string.ac_disabled)
    "protected" -> stringResource(R.string.ac_protected)
    "inactive" -> stringResource(R.string.channel_inactive)
    "quota" -> stringResource(R.string.channel_quota)
    "page" -> stringResource(R.string.channel_page)
    "personal" -> stringResource(R.string.channel_personal)
    "originChanged" -> stringResource(R.string.channel_origin)
    "online" -> stringResource(R.string.channel_online)
    "stopped" -> stringResource(R.string.channel_stopped)
    "checking" -> stringResource(R.string.channel_checking)
    "logs" -> stringResource(R.string.channel_logs)
    else -> infraLabel(key)
}

private fun actionName(action: ChannelAction) = when (action) {
    ChannelAction.VERIFY -> R.string.channel_verify
    ChannelAction.START -> R.string.channel_start
    ChannelAction.STOP -> R.string.channel_stop
    ChannelAction.PAUSE -> R.string.channel_pause
    ChannelAction.RESUME -> R.string.channel_resume
    ChannelAction.ENABLE -> R.string.channel_enable
    ChannelAction.DISABLE -> R.string.channel_disable
}

@Composable private fun Controls(section: AdminSection, title: String, actions: List<ChannelAction>,
                                 busy: Boolean, apply: (ChannelAction) -> Unit) {
    if (actions.isEmpty()) return
    var review by remember(section,title,actions) { mutableStateOf<ChannelAction?>(null) }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (action in actions) {
            OutlinedButton({ review = action },enabled = !busy,contentPadding = PaddingValues(horizontal = 12.dp)) {
                Text(stringResource(actionName(action)))
            }
        }
    }
    review?.takeIf { it in actions }?.let { action ->
        ConfirmAction(actionName(action),busy,{ review = null },{ review = null; apply(action) }) {
            Text(title,style = MaterialTheme.typography.titleMedium)
            val message = when (section) {
                AdminSection.MCP -> if (action == ChannelAction.RESUME) R.string.channel_resume_note else R.string.channel_pause_note
                AdminSection.FACEBOOK -> R.string.channel_bridge_note
                AdminSection.FCM -> if (action == ChannelAction.VERIFY) R.string.channel_check_note else R.string.channel_push_note
                else -> R.string.channel_bot_note
            }
            Text(stringResource(message))
        }
    }
}

@Composable private fun Usage(used: Long?, limit: Long?) {
    if (used == null || limit == null || limit <= 0) return
    Caption(stringResource(R.string.channel_usage,used,limit))
    LinearProgressIndicator(progress = { (used.toFloat()/limit).coerceIn(0f,1f) },modifier = Modifier.fillMaxWidth(),
        color = if (used >= limit) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
}

@Composable internal fun PushConfigCard(config: PushConfig, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    val title = stringResource(R.string.channel_fcm)
    Text(title,style = MaterialTheme.typography.titleMedium)
    Text(stringResource(when {
        !config.configured -> R.string.obs_unconfigured
        config.enabled -> R.string.channel_active
        else -> R.string.channel_inactive
    }))
    Caption(stringResource(R.string.channel_linked,config.devices))
    if (config.checked.isNotBlank()) Text(stringResource(if (config.valid) R.string.channel_pass else R.string.channel_fail,
        localTime(config.checked)),color = if (config.valid) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
    key(config,access) { Controls(AdminSection.FCM,title,config.actions(access),busy) { drill(AdminDrill.Push(config,it)) } }
}

@Composable internal fun ChannelCard(item: AdminConnection, access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val section = item.section
    val name = item.name.ifBlank { stringResource(sectionLabel(section)) }
    val title = when (item) {
        is AdminConnection.Facebook -> if (item.slot.length > item.channel.length) name + " · " + item.slot.takeLast(6) else name
        is AdminConnection.Bot -> name + " · " + item.id.takeLast(6)
        is AdminConnection.Client -> name + " · " + item.id.takeLast(6)
        else -> name
    }
    Text(title,style = MaterialTheme.typography.titleMedium)
    when (item) {
        is AdminConnection.Bot -> {
            Text(channelLabel(section,if (item.active) "active" else "inactive"),
                color = if (item.active) colors.primary else colors.error)
            Caption(stringResource(R.string.channel_groups,item.groups) + if (item.mcp) " · MCP" else "")
            Usage(item.used,item.limit)
            if (item.tested.isNotBlank()) Caption(stringResource(R.string.channel_last,localTime(item.tested)))
        }
        is AdminConnection.Client -> {
            Caption(item.tool)
            if (!item.enabled) Text(stringResource(R.string.channel_server_off),color = colors.error)
            if (item.changed) Text(channelLabel(section,"originChanged"),color = colors.error)
            if (item.paused) Text(channelLabel(section,"paused"),color = colors.error)
            else if (item.until.isNotBlank()) Text(stringResource(R.string.channel_until,localTime(item.until)))
            else Text(stringResource(R.string.channel_no_grant))
            Caption(stringResource(R.string.channel_calls,item.calls))
            Usage(item.used,item.limit)
            if (item.last.isNotBlank()) Caption(stringResource(R.string.obs_seen,localTime(item.last)))
        }
        is AdminConnection.Facebook -> {
            Caption(channelLabel(section,item.channel))
            Text(when {
                !item.configured -> stringResource(R.string.obs_unconfigured)
                item.managed -> channelLabel(section,item.state)
                else -> stringResource(R.string.channel_configured)
            })
            if (item.notify) Caption(stringResource(R.string.channel_notify))
            if (item.issue) Text(stringResource(R.string.channel_issue),color = colors.error)
            if (item.checked.isNotBlank()) Caption(stringResource(R.string.channel_last,localTime(item.checked)))
        }
        is AdminConnection.Device -> {
            Text(when {
                item.blocked -> infraLabel("blocked")
                item.connected -> stringResource(R.string.channel_registered)
                else -> stringResource(R.string.channel_unlinked)
            })
            if (item.last.isNotBlank()) Caption(stringResource(R.string.obs_seen,localTime(item.last)))
        }
        is AdminConnection.Event -> {
            Caption(item.action)
            Text(infraLabel(if (item.ok) "success" else "failed"),color = if (item.ok) colors.primary else colors.error)
            if (item.at.isNotBlank()) Caption(localTime(item.at))
        }
    }
    Controls(section,title,item.actions(access),busy) { drill(AdminDrill.Connection(item,it)) }
}
