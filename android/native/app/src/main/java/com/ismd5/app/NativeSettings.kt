package com.ismd5.app

import androidx.core.graphics.toColorInt
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable internal fun NativeSettingsButton(siteName: String) {
    var open by remember { mutableStateOf(false) }
    IconButton(onClick = { open = true }) {
        Glyph(R.drawable.ic_morphe_settings, R.string.native_settings)
    }
    if (open) NativeSettingsDialog(siteName) { open = false }
}

@Composable internal fun NativeSettingsDialog(siteName: String, close: () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AppearancePanel(siteName, close)
    }
}

@Composable internal fun AppearancePanel(siteName: String, close: () -> Unit) {
    val prefs = LocalNativeAppearance.current
    val updates = LocalNativeUpdates.current
    var mode by remember { mutableStateOf(prefs.mode) }
    var accent by remember { mutableStateOf(prefs.accent) }
    val valid = AccentPattern.matches(accent)
    val colors = nativePalette(darkAppearance(mode), if (valid) accent else prefs.accent)
    MaterialTheme(colorScheme = colors) {
        Surface(Modifier.widthIn(max = 500.dp).fillMaxWidth().imePadding().padding(12.dp),
            shape = MaterialTheme.shapes.extraLarge) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.native_settings), Modifier.weight(1f),
                        style = MaterialTheme.typography.titleLarge)
                    IconButton(onClick = close) { Glyph(R.drawable.ic_close, R.string.admin_cancel) }
                }
                Text(stringResource(R.string.appearance_title), style = MaterialTheme.typography.titleMedium)
                Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                    .background(colors.surfaceVariant).selectableGroup()) {
                    listOf("system" to R.string.appearance_system, "light" to R.string.appearance_light,
                        "dark" to R.string.appearance_dark).forEach { (value, label) ->
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .selectable(mode == value, role = Role.RadioButton) { mode = value }
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(stringResource(label), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                            RadioButton(selected = mode == value, onClick = null)
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    listOf(DEFAULT_ACCENT, "#7851BC", "#087F75", "#A94B0B", "#AF3672").forEach { value ->
                        val selected = accent.equals(value, true)
                        val description = stringResource(R.string.color_choice, value)
                        Box(Modifier.size(48.dp).clip(CircleShape)
                            .selectable(selected, role = Role.RadioButton) { accent = value }
                            .semantics { contentDescription = description }, contentAlignment = Alignment.Center) {
                            Surface(Modifier.size(38.dp), shape = CircleShape, contentColor = Color.White,
                                color = Color(value.toColorInt()),
                                border = if (selected) BorderStroke(2.dp, colors.onSurface) else null) {
                                if (selected) Box(contentAlignment = Alignment.Center) {
                                    Glyph(R.drawable.ic_check, size = 20)
                                }
                            }
                        }
                    }
                }
                OutlinedTextField(accent, { accent = it.take(7) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.appearance_accent)) }, isError = !valid,
                    supportingText = if (!valid) { { Text(stringResource(R.string.appearance_invalid_color)) } } else null)
                Button(onClick = { if (prefs.save(mode, accent)) close() }, enabled = valid,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), shape = MaterialTheme.shapes.small) {
                    Text(stringResource(R.string.appearance_save))
                }
                updates?.let { controller ->
                    HorizontalDivider()
                    Row(verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        IconTile(R.drawable.ic_download)
                        Column(Modifier.weight(1f)) {
                            Text(stringResource(R.string.update_title), style = MaterialTheme.typography.titleMedium)
                            Text(stringResource(R.string.update_current_version, displayVersion(controller.currentVersion)),
                                style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                        }
                    }
                    Text(updateStatusText(controller.state), style = MaterialTheme.typography.bodyMedium)
                    OutlinedButton(onClick = controller::check,
                        enabled = controller.state.phase !in listOf("checking", "downloading"),
                        modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.update_check)) }
                    if (controller.state.release != null) {
                        TextButton(onClick = { close(); controller.open() }, modifier = Modifier.fillMaxWidth()) {
                            Text(stringResource(R.string.update_open))
                        }
                    }
                }
                if (siteName.isNotBlank()) Text(stringResource(R.string.app_name), style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant)
            }
        }
    }
}
