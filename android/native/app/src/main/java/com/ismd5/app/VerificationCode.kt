package com.ismd5.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp

internal fun validCode(value: String, recovery: Boolean = false) =
    value.matches(Regex("[0-9]{6}")) || (recovery && value.trim().length in 7..128)

internal fun normalizedCode(value: String, recovery: Boolean): String? {
    val digits = value.filterNot { it.isWhitespace() || it == '-' }
    return when {
        digits.matches(Regex("[0-9]{0,6}")) -> digits
        recovery && value.trim().length in 7..128 && value.none(Char::isISOControl) -> value.trim()
        else -> null
    }
}

// One real input for Android autofill, paste, selection and accessibility. Never saved to a Bundle.
@Composable internal fun VerificationCode(value: String, enabled: Boolean, allowRecovery: Boolean,
    change: (String) -> Unit) {
    var recovery by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf(TextRange(value.length)) }
    var focused by remember { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = remember { FocusRequester() }
    val label = stringResource(R.string.otp_six)
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (recovery) {
            AuthField(R.string.recovery_code, value, enabled, secret = true) {
                if (it.length <= 128) change(it)
            }
        } else {
            Text(label, style = MaterialTheme.typography.labelLarge)
            val selection = if (selected.max > value.length) TextRange(value.length) else selected
            BasicTextField(value = TextFieldValue(value, selection), onValueChange = { input ->
                val inserted = input.text.length - (value.length - selection.length)
                val pasted = if (inserted >= 6) input.text.drop(selection.min).take(inserted) else input.text
                normalizedCode(pasted, allowRecovery)?.let { next ->
                    selected = if (next == input.text) input.selection else TextRange(next.length)
                    recovery = next.length > 6
                    change(next)
                }
            }, singleLine = true, enabled = enabled,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { keyboard?.hide() }),
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { focused = it.isFocused }
                    .semantics { contentDescription = label; contentType = ContentType.SmsOtpCode; password() },
                decorationBox = { field ->
                    Box {
                        Box(Modifier.matchParentSize().alpha(0f)) { field() }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            repeat(6) { index ->
                                val active = focused && index == selection.min.coerceAtMost(5)
                                Surface(onClick = {
                                    focus.requestFocus()
                                    keyboard?.show()
                                    selected = if (index >= value.length) TextRange(value.length) else TextRange(index, index + 1)
                                }, enabled = enabled, modifier = Modifier.weight(1f).height(54.dp).clearAndSetSemantics {},
                                    shape = MaterialTheme.shapes.small, color = colors.surface,
                                    border = BorderStroke(if (active) 2.dp else 1.dp, if (active) colors.primary else colors.outlineVariant)) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(if (index < value.length) "•" else "", style = MaterialTheme.typography.headlineSmall)
                                    }
                                }
                            }
                        }
                    }
                })
        }
        if (allowRecovery) TextButton(onClick = {
            change("")
            selected = TextRange.Zero
            recovery = !recovery
        }, enabled = enabled) { Text(stringResource(if (recovery) R.string.otp_switch else R.string.recovery_switch)) }
    }
}
