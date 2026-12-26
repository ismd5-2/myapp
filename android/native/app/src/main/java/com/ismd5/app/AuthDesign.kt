package com.ismd5.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow

@Composable internal fun AuthFrame(
    padding: PaddingValues, title: String, subtitle: String, busy: Boolean, siteName: String,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val scroll = rememberScrollState()
    LaunchedEffect(title) { scroll.scrollTo(0) }
    Box(Modifier.fillMaxSize().morpheBackdrop().padding(padding).consumeWindowInsets(padding)
        .imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 506.dp).fillMaxWidth().verticalScroll(scroll)
            .padding(horizontal = 18.dp, vertical = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AppMark()
                Text(stringResource(R.string.app_name), Modifier.weight(1f),
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                NativeSettingsButton(siteName)
            }
            Spacer(Modifier.height(16.dp))
            MorpheBanner {
                Glyph(R.drawable.ic_shield, size = 26)
                Spacer(Modifier.height(16.dp))
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineLarge)
                if (subtitle.isNotBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = Color(0xFFE0E9FF))
                }
            }
            Spacer(Modifier.height(14.dp))
            MorpheCard(Modifier.fillMaxWidth()) {
                Box(Modifier.fillMaxWidth().height(4.dp)) {
                    if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                }
                Column(Modifier.padding(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
            }
            Spacer(Modifier.height(20.dp))
            Text(siteName, Modifier.align(Alignment.CenterHorizontally), maxLines = 2,
                overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium,
                color = colors.onSurfaceVariant)
            Spacer(Modifier.height(10.dp))
        }
    }
}

@Composable internal fun AuthField(
    label: Int, value: String, enabled: Boolean, secret: Boolean = false,
    email: Boolean = false, change: (String) -> Unit
) {
    var visible by remember(label) { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val icon = when {
        label == R.string.code -> R.drawable.ic_shield
        secret -> R.drawable.ic_lock
        label == R.string.email || label == R.string.email_link -> R.drawable.ic_mail
        else -> R.drawable.ic_person
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val title = stringResource(label)
        Text(title, style = MaterialTheme.typography.labelLarge)
        OutlinedTextField(
            value = value,
            onValueChange = { if (it.length <= (if (secret) 128 else 2048)) change(it) },
            enabled = enabled, singleLine = true,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = title },
            shape = MaterialTheme.shapes.small,
            colors = OutlinedTextFieldDefaults.colors(
                unfocusedBorderColor = colors.outlineVariant,
                unfocusedContainerColor = colors.surfaceVariant.copy(alpha = 0.48f),
                focusedContainerColor = colors.surface, focusedLeadingIconColor = colors.primary
            ),
            leadingIcon = { Glyph(icon, size = 20) },
            visualTransformation = if (secret && !visible) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(
                keyboardType = if (secret) KeyboardType.Password else if (email) KeyboardType.Email else KeyboardType.Text,
                autoCorrectEnabled = false
            ),
            trailingIcon = if (secret) {
                {
                    IconButton(onClick = { visible = !visible }, enabled = enabled) {
                        Glyph(if (visible) R.drawable.ic_hidden else R.drawable.ic_eye,
                            if (visible) R.string.hide_password else R.string.show_password, 20)
                    }
                }
            } else null
        )
    }
}

@Composable internal fun AuthAction(label: Int, enabled: Boolean, busy: Boolean, click: () -> Unit) {
    val modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)
    val text: @Composable RowScope.() -> Unit = {
        val icon = when (label) {
            R.string.inbox_title -> R.drawable.ic_bell
            R.string.passkey_signin, R.string.captcha -> R.drawable.ic_shield
            R.string.logout -> R.drawable.ic_logout
            R.string.retry, R.string.recheck -> R.drawable.ic_refresh
            else -> null
        }
        if (icon != null) {
            Glyph(icon, size = 19)
            Spacer(Modifier.width(8.dp))
        }
        Text(stringResource(label), Modifier.weight(1f, fill = false).padding(vertical = 4.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        if (label in listOf(R.string.login, R.string.register, R.string.continue_action)) {
            Spacer(Modifier.width(10.dp))
            Glyph(R.drawable.ic_arrow, size = 19)
        }
    }
    val shape = MaterialTheme.shapes.small
    when (label) {
        R.string.captcha, R.string.captcha_done, R.string.have_reset_link, R.string.resend, R.string.passkey_signin ->
            OutlinedButton(onClick = click, enabled = enabled && !busy, modifier = modifier, shape = shape,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), content = text)
        R.string.admin_entry, R.string.forget_device, R.string.logout, R.string.recheck ->
            TextButton(onClick = click, enabled = enabled && !busy, modifier = modifier, shape = shape,
                colors = ButtonDefaults.textButtonColors(contentColor =
                    if (label == R.string.logout || label == R.string.forget_device) MaterialTheme.colorScheme.error
                    else MaterialTheme.colorScheme.primary), content = text)
        else -> Button(onClick = click, enabled = enabled && !busy, modifier = modifier, shape = shape, content = text)
    }
}

@Composable internal fun AppLoading(padding: PaddingValues, siteName: String) {
    Box(Modifier.fillMaxSize().morpheBackdrop().padding(padding), contentAlignment = Alignment.Center) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
            AppMark(76)
            Text(siteName.ifBlank { stringResource(R.string.app_name) },
                style = MaterialTheme.typography.headlineSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            LinearProgressIndicator(Modifier.width(132.dp).height(4.dp))
            Text(stringResource(R.string.loading), style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// Mirrors only the visible format rules from services/passwordPolicy.js.
// The server checks common passwords and account-specific restrictions.
private val passwordGroups = listOf(
    Regex("""\p{Ll}""") to R.string.password_letters,
    Regex("""\p{Lu}""") to R.string.password_uppercase,
    Regex("""\p{N}""") to R.string.password_number,
    Regex("""[^\p{L}\p{N}]""") to R.string.password_special
)

internal class PasswordCriteria(value: String) {
    val longEnough = value.codePointCount(0, value.length) >= 10
    val bytes = value.toByteArray(Charsets.UTF_8).size
    val items = passwordGroups.map { (pattern, label) -> pattern.containsMatchIn(value) to label }
    val groups = items.count { it.first }
    val valid = longEnough && bytes <= 72 && groups >= 2
}

@Composable internal fun PasswordValidation(password: String) {
    val rules = remember(password) { PasswordCriteria(password) }
    val strength = rules.groups
    val items = rules.items
    val colors = MaterialTheme.colorScheme
    val color = when {
        rules.bytes > 72 -> colors.error
        rules.valid -> colors.primary
        else -> colors.onSurfaceVariant
    }
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text((if (rules.longEnough) "✓ " else "· ") + stringResource(R.string.password_length) +
            "   ·   " + stringResource(R.string.password_rule, rules.bytes),
            style = MaterialTheme.typography.bodySmall, color = color)
        LinearProgressIndicator(progress = { strength / 4f }, modifier = Modifier.fillMaxWidth().height(5.dp),
            color = color, trackColor = colors.outlineVariant)
        Text(stringResource(R.string.password_strength, strength),
            style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
        for (pair in items.chunked(2)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                pair.forEach { (met, label) ->
                    Text((if (met) "✓ " else "· ") + stringResource(label),
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.labelSmall,
                        color = if (met) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
