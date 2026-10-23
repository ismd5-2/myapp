package com.ismd5.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val DayColors = lightColorScheme(
    primary = Color(0xFF5877D4), onPrimary = Color.White,
    primaryContainer = Color(0xFFE8EBF8), onPrimaryContainer = Color(0xFF293754),
    background = Color(0xFFF8F7FC), onBackground = Color(0xFF20212B),
    surface = Color.White, onSurface = Color(0xFF20212B),
    surfaceVariant = Color(0xFFF0EEF7), onSurfaceVariant = Color(0xFF686B7C),
    outline = Color(0xFF788B94), outlineVariant = Color(0xFFE0DFEA),
    error = Color(0xFFBA1A1A)
)
private val NightColors = darkColorScheme(
    primary = Color(0xFFA7BAFF), onPrimary = Color(0xFF142448),
    primaryContainer = Color(0xFF293754), onPrimaryContainer = Color(0xFFD7E0FF),
    background = Color(0xFF111217), onBackground = Color(0xFFEDEDF5),
    surface = Color(0xFF1F2028), onSurface = Color(0xFFEDEDF5),
    surfaceVariant = Color(0xFF292B36), onSurfaceVariant = Color(0xFFA9ABBD),
    outline = Color(0xFF8195A4), outlineVariant = Color(0xFF3B3D4C),
    error = Color(0xFFFFB4AB)
)

@Composable internal fun NativeTheme(content: @Composable () -> Unit) {
    val context=androidx.compose.ui.platform.LocalContext.current
    val preferences=remember { NativeAppearance(context) }
    val dark=when(preferences.mode) {
        "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme()
    }
    val base=if(dark) NightColors else DayColors
    val raw=Color(android.graphics.Color.parseColor(preferences.accent))
    val accent=if(dark) androidx.compose.ui.graphics.lerp(raw,Color.White,0.45f)
        else if(android.graphics.Color.luminance(android.graphics.Color.parseColor(preferences.accent))>0.6)
            androidx.compose.ui.graphics.lerp(raw,Color.Black,0.60f) else raw
    val colors=base.copy(primary=accent,
        onPrimary=if(dark) Color(0xFF111217) else Color.White,
        primaryContainer=androidx.compose.ui.graphics.lerp(base.surface,accent,0.18f),
        onPrimaryContainer=base.onSurface)
    CompositionLocalProvider(LocalNativeAppearance provides preferences,
        LocalContentColor provides colors.onBackground) {
        MaterialTheme(
            colorScheme=colors,
            shapes=Shapes(
                extraSmall=RoundedCornerShape(12.dp),small=RoundedCornerShape(18.dp),
                medium=RoundedCornerShape(24.dp),large=RoundedCornerShape(28.dp),
                extraLarge=RoundedCornerShape(36.dp)),
            typography=Typography(
                headlineLarge=MaterialTheme.typography.headlineLarge.copy(
                    fontWeight=FontWeight.Bold,fontSize=30.sp,lineHeight=38.sp),
                titleLarge=MaterialTheme.typography.titleLarge.copy(fontWeight=FontWeight.SemiBold),
                labelLarge=MaterialTheme.typography.labelLarge.copy(fontWeight=FontWeight.SemiBold,fontSize=15.sp),
                bodyLarge=MaterialTheme.typography.bodyLarge.copy(fontSize=16.sp,lineHeight=24.sp),
                bodyMedium=MaterialTheme.typography.bodyMedium.copy(fontSize=14.sp,lineHeight=22.sp)
            ),content=content)
    }
}

@Composable internal fun AuthFrame(
    padding: PaddingValues, title: String, subtitle: String, busy: Boolean, siteName: String,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.fillMaxSize().morpheBackdrop().padding(padding).imePadding(),
        contentAlignment = Alignment.TopCenter
    ) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 24.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(shape = RoundedCornerShape(16.dp), color = Color(0xFF142D3C)) {
                    Icon(painterResource(R.drawable.ic_app), null,
                        modifier = Modifier.padding(4.dp).size(44.dp), tint = Color.Unspecified)
                }
                Column(Modifier.weight(1f)) {
                    Text(siteName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(stringResource(R.string.account_space), style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant)
                }
                NativeSettingsButton(siteName)
            }
            Spacer(Modifier.height(28.dp))
            Text(title, style = MaterialTheme.typography.headlineLarge)
            Spacer(Modifier.height(8.dp))
            if (subtitle.isNotBlank()) {
                Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                Spacer(Modifier.height(24.dp))
            }
            MorpheCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    // Keep a fixed progress slot so controls do not jump during requests.
                    Box(Modifier.fillMaxWidth().height(4.dp)) {
                        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                    }
                    content()
                }
            }
            Spacer(Modifier.height(24.dp))
            Text(siteName, Modifier.align(Alignment.CenterHorizontally),
                style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            Spacer(Modifier.height(8.dp))
        }
    }
}

@Composable internal fun AuthField(
    label: Int, value: String, enabled: Boolean, secret: Boolean = false,
    email: Boolean = false, change: (String) -> Unit
) {
    var visible by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = { if (it.length <= (if (secret) 128 else 2048)) change(it) },
        label = { Text(stringResource(label)) },
        enabled = enabled, singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(28.dp),
        colors = OutlinedTextFieldDefaults.colors(
            unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
            focusedContainerColor = MaterialTheme.colorScheme.surface
        ),
        visualTransformation = if (secret && !visible) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(
            keyboardType = if (secret) KeyboardType.Password else if (email) KeyboardType.Email else KeyboardType.Text,
            autoCorrectEnabled = false
        ),
        trailingIcon = if (secret) {
            {
                TextButton(onClick = { visible = !visible }, enabled = enabled,
                    modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(stringResource(if (visible) R.string.hide_password else R.string.show_password),
                        style = MaterialTheme.typography.labelMedium)
                }
            }
        } else null
    )
}

@Composable internal fun AuthAction(label: Int, enabled: Boolean, busy: Boolean, click: () -> Unit) {
    val modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)
    val text: @Composable RowScope.() -> Unit = {
        Text(stringResource(label), modifier = Modifier.padding(vertical = 4.dp))
    }
    when (label) {
        R.string.captcha, R.string.captcha_done, R.string.have_reset_link, R.string.resend ->
            OutlinedButton(onClick = click, enabled = enabled && !busy, modifier = modifier,
                shape = RoundedCornerShape(28.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), content = text)
        R.string.admin_entry, R.string.forget_device, R.string.logout, R.string.recheck ->
            TextButton(onClick = click, enabled = enabled && !busy, modifier = modifier,
                shape = RoundedCornerShape(28.dp),
                colors = ButtonDefaults.textButtonColors(contentColor =
                    if (label == R.string.logout || label == R.string.forget_device) MaterialTheme.colorScheme.error
                    else MaterialTheme.colorScheme.primary), content = text)
        else -> Button(onClick = click, enabled = enabled && !busy, modifier = modifier,
            shape = RoundedCornerShape(28.dp), content = text)
    }
}


@Composable internal fun AppLoading(padding: PaddingValues, siteName: String) {
    Box(Modifier.fillMaxSize().morpheBackdrop().padding(padding), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Surface(shape = RoundedCornerShape(20.dp), color = Color(0xFF142D3C)) {
                Icon(painterResource(R.drawable.ic_app), null,
                    modifier = Modifier.padding(8.dp).size(60.dp), tint = Color.Unspecified)
            }
            Text(siteName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            CircularProgressIndicator(modifier = Modifier.size(26.dp), strokeWidth = 3.dp)
            Text(stringResource(R.string.loading),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable internal fun PasswordValidation(password: String) {
    val items = listOf(
        (password.length >= 8) to R.string.password_length,
        (password.any(Char::isUpperCase) && password.any(Char::isLowerCase)) to R.string.password_letters,
        password.any(Char::isDigit) to R.string.password_number,
        (password.any { !it.isLetterOrDigit() }) to R.string.password_special
    )
    val strength = items.count { it.first }
    val color = when {
        strength <= 1 -> MaterialTheme.colorScheme.error
        strength <= 2 -> Color(0xFFC78D17)
        else -> MaterialTheme.colorScheme.primary
    }
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        LinearProgressIndicator(progress = { strength / 4f }, modifier = Modifier.fillMaxWidth().height(5.dp),
            color = color, trackColor = MaterialTheme.colorScheme.outlineVariant)
        Text(stringResource(R.string.password_strength, strength),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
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
