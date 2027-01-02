package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.ismd5.core.*

@Composable internal fun ConfirmAction(title: Int, busy: Boolean, close: () -> Unit, submit: () -> Unit,
                                       content: @Composable ColumnScope.() -> Unit) {
    AlertDialog(onDismissRequest = { if (!busy) close() }, title = { Text(stringResource(title)) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp), content = content) },
        confirmButton = { Button(submit, enabled = !busy) { Text(stringResource(R.string.admin_confirm)) } },
        dismissButton = { TextButton(close, enabled = !busy) { Text(stringResource(R.string.admin_cancel)) } })
}

@Composable internal fun DetailDialog(title: String, close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    AlertDialog(onDismissRequest = close, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text(title) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp), content = content) },
        confirmButton = { TextButton(close) { Text(stringResource(R.string.update_close)) } })
}

@Composable internal fun DepositDialog(d: Deposit, close: () -> Unit) {
    DetailDialog(stringResource(R.string.my_deposits), close) {
        Text(money(d.amount), style = MaterialTheme.typography.titleLarge)
        Text(stateName(d.status))
        Caption(stringResource(R.string.deposit_reference))
        SelectionContainer { Text(d.reference, style = MaterialTheme.typography.titleMedium) }
        if (d.status == "pending") {
            Text(stringResource(R.string.until_date, localTime(d.expires)))
            SelectionContainer { Text(d.instructions) }
        }
        if (d.note.isNotBlank()) Caption(d.note)
        if (d.reason.isNotBlank()) Caption(d.reason)
    }
}

@Composable internal fun MemberDialogs(ui: AuthUi, vm: AuthViewModel) {
    val close = vm.member::closeDetails
    ui.account.tool?.takeIf { it.enabled }?.let { item ->
        LocalTool.forId(item.id)?.let { tool -> LocalToolDialog(tool, item.name, vm.member::closeTool) }
    }
    ui.account.order?.let { order ->
        DetailDialog(order.reference, close) {
            Text(stateName(order.status) + " · " + localTime(order.createdAt))
            Text(money(order.total, order.currency), style = MaterialTheme.typography.titleLarge)
            if (order.reason.isNotBlank()) Caption(order.reason)
            order.lines.forEach { line ->
                HorizontalDivider()
                Text(line.name, style = MaterialTheme.typography.titleMedium)
                Caption(money(line.price, order.currency) + " × " + line.quantity + " · " + money(line.subtotal, order.currency))
                if (order.status == "fulfilled") {
                    if (line.expires.isNotBlank()) Caption(stringResource(R.string.until_date, localTime(line.expires)))
                    if (line.delivery.isNotBlank()) {
                        var reveal by remember(line.id) { mutableStateOf(false) }
                        TextButton({ reveal = !reveal }) {
                            Text(stringResource(if (reveal) R.string.hide_delivery else R.string.show_delivery))
                        }
                        if (reveal) SelectionContainer { Text(line.delivery) }
                    }
                }
            }
        }
    }
    ui.account.receipt?.let { DepositDialog(it, close) }
    ui.account.transferred?.let {
        DetailDialog(it.reference, close) {
            Text(stateName(it.status))
            Text(stringResource(R.string.paid_net, money(it.paid), money(it.offset)))
        }
    }
    ui.account.verification?.let { methods ->
        val context = LocalContext.current
        var password by remember(methods) { mutableStateOf("") }
        var code by remember(methods) { mutableStateOf("") }
        val passkey = ui.passkeyAvailable && methods.passkey
        DetailDialog(stringResource(R.string.reauth_title), close) {
            Text(stringResource(R.string.reauth_info))
            if (passkey) AuthAction(R.string.passkey_signin, true, ui.busy) {
                password = ""; code = ""
                vm.member.authenticate("", "", context)
            }
            if (methods.password) {
                AuthField(R.string.current_password, password, !ui.busy, secret = true) { if (it.length <= 128) password = it }
                if (methods.otp) VerificationCode(code, !ui.busy, true) { code = it }
                AuthAction(R.string.admin_verify, password.isNotEmpty() && (!methods.otp || validCode(code, true)), ui.busy) {
                    vm.member.authenticate(password, code)
                    password = ""; code = ""
                }
            } else if (!passkey) Caption(stringResource(R.string.admin_no_method))
            ui.notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable internal fun ReviewControls(item: PendingReview, busy: Boolean,
                                       review: (PendingReview, Boolean, String, Boolean) -> Unit) {
    var selection by remember(item) { mutableStateOf<Boolean?>(null) }
    var reason by remember(item) { mutableStateOf("") }
    var checked by remember(item) { mutableStateOf(false) }
    val deposit = item.section == AdminSection.DEPOSITS
    var confirm by remember(item) { mutableStateOf(false) }
    fun reset() {
        selection = null
        confirm = false
        checked = false
        reason = ""
    }
    val approve = selection
    if (approve == null) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton({ selection = false }, enabled = !busy) { Text(stringResource(R.string.review_decline)) }
            FilledTonalButton({ selection = true }, enabled = !busy) { Text(stringResource(R.string.review_accept)) }
        }
        return
    }
    val action = if (approve) R.string.review_accept else R.string.review_decline
    val canSubmit = reason.isNotBlank() && (!approve || !deposit || checked)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Caption(item.user)
        if (item.note.isNotBlank()) Text(item.note)
        OutlinedTextField(reason, { if (it.length <= 500) reason = it }, Modifier.fillMaxWidth(), enabled = !busy,
            label = { Text(stringResource(R.string.review_reason)) }, maxLines = 5)
        if (deposit && approve) Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, { checked = it }, enabled = !busy)
            Text(stringResource(R.string.payment_checked))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TextButton(::reset, enabled = !busy) { Text(stringResource(R.string.admin_cancel)) }
            Button({ confirm = true }, enabled = canSubmit && !busy) { Text(stringResource(action)) }
        }
    }
    if (confirm && canSubmit) ConfirmAction(action, busy, { confirm = false }, {
        review(item, approve, reason.trim(), checked)
        reset()
    }) {
        Text(item.reference)
        Text(money(item.amount), style = MaterialTheme.typography.titleLarge)
        Caption(item.user)
        Text(reason.trim())
    }
}
