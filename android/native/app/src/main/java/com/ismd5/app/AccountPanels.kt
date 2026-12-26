package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ismd5.core.*

@Composable internal fun ProfilePanel(ui: AuthUi, vm: AuthViewModel, web: (String) -> Unit) {
    val profile = ui.account.profile
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (profile != null) {
            MorpheBanner {
                Glyph(R.drawable.ic_person)
                Spacer(Modifier.height(14.dp))
                Text(profile.name, style = MaterialTheme.typography.headlineSmall)
                if (profile.username.isNotBlank()) Text("@${profile.username}")
                Text(profile.email, style = MaterialTheme.typography.bodyMedium)
            }
            MorphePanel {
                var name by remember(profile) { mutableStateOf(profile.name) }
                AuthField(R.string.name, name, !ui.busy) { if (it.length <= 200) name = it }
                AuthAction(R.string.appearance_save, name.isNotBlank() && name.trim() != profile.name, ui.busy) { vm.saveName(name) }
            }
        }
        MorphePanel {
            PortalRow(R.drawable.ic_shield, stringResource(R.string.security_title), stringResource(R.string.security_intro), !ui.busy) { vm.portal(Portal.SECURITY) }
            PortalRow(R.drawable.ic_lock, stringResource(R.string.passkeys), enabled = !ui.busy) { vm.portal(Portal.PASSKEYS) }
            PortalRow(R.drawable.ic_hidden, stringResource(R.string.change_password), enabled = !ui.busy) { vm.portal(Portal.PASSWORD) }
            PortalRow(R.drawable.ic_time, stringResource(R.string.my_activity), enabled = !ui.busy) { vm.portal(Portal.ACTIVITY) }
            PortalRow(R.drawable.ic_bell, stringResource(R.string.notification_settings), enabled = !ui.busy) { vm.portal(Portal.PREFERENCES) }
            PortalRow(R.drawable.ic_morphe_web, stringResource(R.string.web_profile), enabled = !ui.busy) { web("/profile") }
        }
        OutlinedButton(onClick = vm::logout, enabled = !ui.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) {
            Text(stringResource(R.string.logout), color = MaterialTheme.colorScheme.error)
        }
    }
}

@Composable private fun Preference(label: Int, enabled: Boolean, value: Boolean, update: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(label), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        Switch(value, onCheckedChange = update, enabled = enabled)
    }
}
@Composable private fun DeviceDetails(device: LoginDevice, pending: Boolean) {
    Text(device.agent.ifBlank { stringResource(R.string.device_unknown) }, style = MaterialTheme.typography.titleMedium)
    Text(listOf(device.ip, localTime(device.created)).filter(String::isNotBlank).joinToString(" · "),
        style = MaterialTheme.typography.bodyMedium)
    if (pending) {
        Text(stringResource(R.string.expires_at, localTime(device.expires)), style = MaterialTheme.typography.bodySmall)
        val deadline = remember(device.expires) { serverDate(device.expires)?.time }
        if (deadline != null) {
            val remaining by produceState(initialValue = 0L, deadline) {
                do {
                    value = ((deadline - System.currentTimeMillis() + 999L) / 1000L).coerceAtLeast(0L)
                    if (value > 0) kotlinx.coroutines.delay(1000L)
                } while (value > 0)
            }
            Text(stringResource(R.string.approval_remaining, remaining / 60, remaining % 60),
                style = MaterialTheme.typography.labelMedium)
        }
    }
}

private enum class Choice(val label: Int) {
    APPROVE(R.string.approve_login), DENY(R.string.deny_login), REVOKE(R.string.end_session)
}

@Composable internal fun SecurityPanel(ui: AuthUi, vm: AuthViewModel) {
    val security = ui.account.security ?: return
    val target = ui.account.focusApproval
    var confirmation by remember(security) { mutableStateOf<Pair<LoginDevice, Choice>?>(null) }
    val busy = ui.busy
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MorpheBanner {
            Glyph(R.drawable.ic_shield)
            Spacer(Modifier.height(12.dp))
            Text(stringResource(R.string.approval), style = MaterialTheme.typography.headlineSmall)
            Text(stringResource(R.string.recognize_login), style = MaterialTheme.typography.bodyMedium)
        }
        if (target != null && security.pending.none { it.id == target }) {
            MorphePanel { Text(stringResource(R.string.approval_missing)) }
        } else if (security.pending.isEmpty()) {
            MorphePanel { Text(stringResource(R.string.approval_none)) }
        }
        security.pending.sortedByDescending { it.id == target }.forEach { device ->
            MorphePanel {
                if (device.id == target) Text(stringResource(R.string.linked_request), color = colors.primary)
                DeviceDetails(device, true)
                val place = ui.account.locations[device.id]
                if (place == null) {
                    TextButton({ vm.locateDevice(device) }, enabled = !busy) { Text(stringResource(R.string.estimate_location)) }
                } else {
                    Text(if (place.isEmpty()) stringResource(R.string.location_unavailable)
                        else stringResource(R.string.approximate_location, place))
                }
                if (security.single) Text(stringResource(R.string.single_session), color = colors.error)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton({ confirmation = device to Choice.DENY }, enabled = !busy) {
                        Text(stringResource(R.string.deny_login), color = colors.error)
                    }
                    Button({ confirmation = device to Choice.APPROVE }, enabled = !busy) { Text(stringResource(R.string.approve_login)) }
                }
            }
        }
        MorphePanel {
            var alerts by remember(security) { mutableStateOf(security.alerts) }
            var approval by remember(security) { mutableStateOf(security.approval) }
            var password by remember(security) { mutableStateOf("") }
            Preference(R.string.require_approval, !busy && (security.smtp || approval), approval) { approval = it }
            Preference(R.string.login_alerts, !busy, alerts) { alerts = it }
            if (!security.smtp) Text(stringResource(R.string.smtp_required), style = MaterialTheme.typography.bodySmall)
            if (alerts != security.alerts || approval != security.approval) {
                if (security.pending.isNotEmpty()) Text(stringResource(R.string.settings_clear_pending), color = colors.error)
                AuthField(R.string.current_password, password, !busy, secret = true) { password = it }
                AuthAction(R.string.appearance_save, password.isNotEmpty() && (!approval || security.smtp), busy) {
                    vm.saveSecurity(alerts, approval, password)
                    password = ""
                }
            }
        }
        Text(stringResource(R.string.devices), style = MaterialTheme.typography.titleMedium)
        security.sessions.forEach { device ->
            MorphePanel {
                DeviceDetails(device, false)
                if (device.current) Text(stringResource(R.string.this_device), color = colors.primary)
                else OutlinedButton({ confirmation = device to Choice.REVOKE }, enabled = !busy) {
                    Text(stringResource(R.string.end_session))
                }
            }
        }
    }
    confirmation?.let { (device, choice) ->
        AlertDialog(onDismissRequest = { confirmation = null }, title = { Text(stringResource(choice.label)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    DeviceDetails(device, choice != Choice.REVOKE)
                    if (choice == Choice.APPROVE) Text(stringResource(R.string.recognize_login))
                }
            }, confirmButton = {
                Button({
                    confirmation = null
                    if (choice == Choice.REVOKE) vm.revokeDevice(device) else vm.decideDevice(device, choice == Choice.APPROVE)
                }, enabled = !busy) { Text(stringResource(R.string.admin_confirm)) }
            }, dismissButton = { TextButton({ confirmation = null }) { Text(stringResource(R.string.admin_cancel)) } })
    }
}

@Composable internal fun PasskeyPanel(ui: AuthUi, vm: AuthViewModel) {
    val profile = ui.account.profile ?: return
    val context = LocalContext.current
    var name by remember { mutableStateOf("Android") }
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MorphePanel {
            IconTile(R.drawable.ic_lock)
            Text(stringResource(R.string.new_passkey), style = MaterialTheme.typography.titleMedium)
            if (ui.passkeyAvailable) {
                Text(stringResource(R.string.passkey_intro))
                AuthField(R.string.passkey_name, name, !ui.busy) { if (it.length <= 100) name = it }
                AuthField(R.string.current_password, password, !ui.busy, secret = true) { password = it }
                if (profile.twoFactor) VerificationCode(code, !ui.busy, true) { code = it }
                AuthAction(R.string.new_passkey, name.isNotBlank() && password.isNotEmpty() &&
                    (!profile.twoFactor || validCode(code, true)), ui.busy) {
                    vm.enroll(context, name, password, code)
                    password = ""
                    code = ""
                }
            } else Text(stringResource(R.string.passkey_unsupported))
        }
        Text(stringResource(R.string.linked_passkeys), style = MaterialTheme.typography.titleMedium)
        if (ui.account.passkeys.isEmpty() && !ui.account.failed) Text(stringResource(R.string.no_items))
        ui.account.passkeys.forEach { credential ->
            MorphePanel {
                Text(credential.name, style = MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.created_date, localTime(credential.created)))
                if (credential.lastUsed.isNotBlank()) Text(stringResource(R.string.last_used, localTime(credential.lastUsed)))
            }
        }
    }
}

@Composable internal fun SupportDialog(ticket: SupportThread, busy: Boolean, close: () -> Unit,
                                       reply: (String, Boolean) -> Unit) {
    var body by remember(ticket.id) { mutableStateOf("") }
    var note by remember(ticket.id) { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.widthIn(max = 680.dp).fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = close, enabled = !busy) { Glyph(R.drawable.ic_previous, R.string.update_close) }
                    Text(ticket.subject, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                }
                androidx.compose.foundation.lazy.LazyColumn(Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(10.dp), reverseLayout = true) {
                    items(ticket.messages.size) { index ->
                        val item = ticket.messages[ticket.messages.lastIndex - index]
                        MorphePanel {
                            Text(stringResource(when (item.kind) {
                                "note" -> R.string.internal_note
                                "staff" -> R.string.support_team
                                else -> R.string.requester
                            }) + " · " + localTime(item.at), style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary)
                            Text(item.text)
                            if (item.attachments > 0) Text(stringResource(R.string.attachments_web))
                        }
                    }
                }
                if (ticket.canReply) {
                    if (ticket.staff) Preference(R.string.internal_note, !busy, note) { note = it }
                    OutlinedTextField(body, { if (it.length <= 10000) body = it }, Modifier.fillMaxWidth(), enabled = !busy,
                        label = { Text(stringResource(if (note) R.string.internal_note else R.string.reply_text)) }, maxLines = 4)
                    AuthAction(if (note) R.string.save_note else R.string.send_reply, body.isNotBlank(), busy) { confirm = true }
                }
            }
        }
        if (confirm) AlertDialog(onDismissRequest = { confirm = false },
            title = { Text(stringResource(if (note) R.string.save_note else R.string.send_reply)) },
            text = { Text(body, Modifier.verticalScroll(rememberScrollState())) },
            confirmButton = { Button({ confirm = false; reply(body, note) }, enabled = !busy) { Text(stringResource(R.string.admin_confirm)) } },
            dismissButton = { TextButton({ confirm = false }) { Text(stringResource(R.string.admin_cancel)) } })
    }
}

@Composable internal fun NotificationOptions(ui: AuthUi, vm: AuthViewModel) {
    val current = ui.account.preferences ?: return
    var proposed by remember(current) { mutableStateOf(current) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.security_locked), style = MaterialTheme.typography.bodyMedium)
        proposed.channels.forEach { (key, value) ->
            MorphePanel {
                Text(stringResource(when (key) {
                    "account" -> R.string.profile_title
                    "system" -> R.string.inbox_system
                    "messages" -> R.string.messages
                    else -> R.string.addon_title
                }), style = MaterialTheme.typography.titleMedium)
                fun set(next: NotificationChannels) { proposed = NotificationPrefs(proposed.channels + (key to next)) }
                Preference(R.string.channel_inapp, !ui.busy, value.inApp) { set(value.copy(inApp = it)) }
                Preference(R.string.email, !ui.busy, value.email) { set(value.copy(email = it)) }
                Preference(R.string.channel_push, !ui.busy, value.push) { set(value.copy(push = it)) }
            }
        }
        AuthAction(R.string.appearance_save, proposed != current, ui.busy) { vm.savePreferences(proposed) }
    }
}

@Composable internal fun PasswordPanel(ui: AuthUi, vm: AuthViewModel) {
    var current by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    MorphePanel {
        Text(stringResource(R.string.password_warning), style = MaterialTheme.typography.bodyMedium)
        AuthField(R.string.current_password, current, !ui.busy, secret = true) { current = it }
        AuthField(R.string.new_password, password, !ui.busy, secret = true) { password = it }
        PasswordValidation(password)
        AuthField(R.string.confirm_password, confirm, !ui.busy, secret = true) { confirm = it }
        if (confirm.isNotEmpty() && password != confirm) Text(stringResource(R.string.password_mismatch),
            color = MaterialTheme.colorScheme.error)
        AuthAction(R.string.change_password, current.isNotEmpty() && password == confirm &&
            PasswordCriteria(password).valid, ui.busy) {
            vm.change(current, password, confirm)
            current = ""
            password = ""
            confirm = ""
        }
    }
}
