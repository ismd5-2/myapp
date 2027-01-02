package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

@Composable internal fun AdminVerificationForm(ui: AuthUi, vm: AuthViewModel) {
    val methods = ui.adminVerification ?: return
    val context = LocalContext.current
    val action = ui.screen == Screen.ADMIN_ACTION
    val allowPassword = methods.passwordAvailable && (!action || methods.twoFactor)
    val allowPasskey = ui.passkeyAvailable && methods.passkey
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    if (allowPasskey) {
        AuthAction(R.string.passkey_signin, true, ui.busy) {
            password = ""
            code = ""
            vm.verifyAdmin("", "", context)
        }
    }
    if (allowPassword) {
        AuthField(R.string.current_password, password, !ui.busy, secret = true) { password = it }
        if (methods.twoFactor) {
            VerificationCode(code, !ui.busy, allowRecovery = !action) { code = it }
        }
        val codeReady = !methods.twoFactor || validCode(code, !action)
        AuthAction(R.string.admin_verify, password.isNotEmpty() && codeReady, ui.busy) {
            vm.verifyAdmin(password, code.trim())
            password = ""
            code = ""
        }
    } else if (!allowPasskey) {
        Text(stringResource(R.string.admin_no_method), style = MaterialTheme.typography.bodyMedium)
    }
    if (action) {
        OutlinedButton(onClick = vm::refresh, enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.admin_cancel)) }
    } else AuthAction(R.string.recheck, true, ui.busy, vm::refresh)
    AuthAction(R.string.logout, true, ui.busy, vm::logout)
}
