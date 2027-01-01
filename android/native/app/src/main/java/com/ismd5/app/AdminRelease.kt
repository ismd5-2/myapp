package com.ismd5.app

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable private fun CheckButton(label: String, busy: Boolean, submit: () -> Unit) {
    var review by remember(label) { mutableStateOf(false) }
    OutlinedButton({ review = true },enabled = !busy) { Text(stringResource(R.string.rel_check)) }
    if (review) ConfirmAction(R.string.rel_confirm,busy,{ review = false },{ review = false; submit() }) {
        Text(label,style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.rel_note))
    }
}

@Composable internal fun ReleaseStatusCard(status: ReleaseStatus, access: AdminAccess, busy: Boolean,
                                          drill: (AdminDrill?) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val section = status.section
    if (section == AdminSection.SMTP) {
        Text(stringResource(R.string.rel_mail_history))
        if (access.can("email.write")) CheckButton("SMTP",busy) { drill(AdminDrill.CheckSmtp) }
        return
    }
    if (status.version.isNotBlank()) Text(stringResource(R.string.rel_version,status.version),style = MaterialTheme.typography.titleMedium)
    if (section != AdminSection.BALANCER) {
        if (status.commit.isNotEmpty()) Caption(status.commit)
        else Caption(stringResource(R.string.rel_no_commit))
    }
    if (status.state.isNotBlank()) {
        val value = when (status.state) {
            "ready" -> stringResource(R.string.rel_ready)
            "pending" -> stringResource(R.string.rel_pending)
            else -> infraLabel(status.state)
        }
        Text(value,color = if (status.state in setOf("ready","available")) colors.primary else colors.error)
    }
    if (status.at.isNotBlank()) Caption(localTime(status.at))
}

@Composable private fun ReleaseState(value: String) {
    val colors = MaterialTheme.colorScheme
    val positive = value in setOf("up","pass","success","completed","acknowledged")
    val danger = value in setOf("down","fail","failure","failed","warning","stale","error")
    val label = when (value) {
        "up","pass","success" -> R.string.rel_pass
        "fail","failed","failure","down","error" -> R.string.rel_fail
        "completed" -> R.string.rel_completed
        "warning" -> R.string.rel_warning
        "acknowledged" -> R.string.rel_ack
        "inactive" -> R.string.channel_inactive
        "stale" -> R.string.obs_stale
        "not_configured" -> R.string.obs_unconfigured
        else -> null
    }
    Text(if (label != null) stringResource(label) else value.ifBlank { stringResource(R.string.mon_unknown) },
        color = when { danger -> colors.error; positive -> colors.primary; else -> colors.onSurfaceVariant })
}

@Composable private fun Binding(name: String, certificates: Set<String>?) {
    val matching = certificates?.contains(BuildConfig.PASSKEY_CERT_SHA256)
    Text(name + " · " + stringResource(when (matching) {
        null -> R.string.obs_unavailable
        true -> R.string.rel_linked
        false -> R.string.rel_absent
    }),color = if (matching == true) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
}

@Composable internal fun ReleaseRow(row: AdminRow, access: AdminAccess, busy: Boolean, commit: String,
                                    drill: (AdminDrill?) -> Unit) {
    val info = row.release ?: return
    val title = when (info) {
        is ReleaseEntry.Mobile -> "ISMD5 Native"
        is ReleaseEntry.Mail -> stringResource(when (info.source) {
            "probe" -> R.string.rel_probe
            "send" -> R.string.rel_send
            "acknowledge" -> R.string.rel_ack
            else -> R.string.rel_smtp
        })
        else -> row.title.ifBlank { stringResource(R.string.mon_unknown) }
    }
    Text(title,style = MaterialTheme.typography.titleMedium)
    when (info) {
        is ReleaseEntry.Build -> {
            Caption(stringResource(if (info.run) R.string.rel_runs else R.string.rel_history))
            ReleaseState(info.status)
            if (info.current) Text(stringResource(R.string.rel_current),color = MaterialTheme.colorScheme.primary)
            if (info.sha.isNotEmpty()) Caption(info.sha)
            if (info.previous.isNotEmpty()) Caption(stringResource(R.string.rel_previous,info.previous.take(12)))
            if (info.at.isNotBlank()) Caption(localTime(info.at))
        }
        is ReleaseEntry.Provider -> {
            ReleaseState(info.state)
            if (info.required) Caption(stringResource(R.string.rel_required))
            if (info.sha.isNotEmpty()) Caption(info.sha.take(12))
            if (info.at.isNotBlank()) Caption(localTime(info.at))
            info.duration?.let { Caption(it.toString() + " ms") }
            if (commit.isNotBlank() && info.canRun(access)) key(commit) {
                CheckButton(title,busy) { drill(AdminDrill.CheckProvider(info)) }
            }
        }
        is ReleaseEntry.Node -> {
            if (info.slot.isNotBlank()) Caption(stringResource(R.string.rel_slot,info.slot.uppercase()))
            if (!info.linked) Text(stringResource(R.string.rel_unlinked),color = MaterialTheme.colorScheme.error)
            if (info.state.isNotEmpty()) Text(if (info.state == "active") stringResource(R.string.rel_active) else infraLabel(info.state))
            if (info.excluded) Text(stringResource(R.string.rel_excluded),color = MaterialTheme.colorScheme.error)
            else if (info.routed != null) Text(stringResource(if (info.routed == true) R.string.rel_routed else R.string.rel_not_routed))
            if (info.sha.isNotBlank()) Caption(info.sha.take(12))
            if (info.at.isNotBlank()) Caption(localTime(info.at))
        }
        is ReleaseEntry.Mail -> {
            ReleaseState(info.status)
            if (info.at.isNotBlank()) Caption(localTime(info.at))
            info.latency?.let { Caption(it.toString() + " ms") }
        }
        is ReleaseEntry.Mobile -> {
            Caption(BuildConfig.APPLICATION_ID)
            Caption(stringResource(R.string.rel_declared))
            Binding("App Links",info.links)
            Binding("Passkey",info.credentials)
            val context = LocalContext.current
            val signed = remember(context) { runCatching { NativePasskeys.supported(context) }.getOrDefault(false) }
            if (!signed) Text(stringResource(R.string.rel_other_key),color = MaterialTheme.colorScheme.error)
            HorizontalDivider()
            Text(stringResource(R.string.rel_web_app))
            Caption(row.title)
            Caption(stringResource(R.string.rel_certs,info.twaCertificates))
        }
    }
}
