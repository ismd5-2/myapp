package com.ismd5.app

import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.content.ContentResolver
import android.content.ContentValues
import android.os.Build
import android.provider.MediaStore
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.google.zxing.*
import com.google.zxing.qrcode.QRCodeWriter
import com.ismd5.core.*
import kotlinx.coroutines.*

internal fun qrBitmap(text: String): Bitmap {
    val code = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 768, 768,
        mapOf(EncodeHintType.CHARACTER_SET to "UTF-8", EncodeHintType.MARGIN to 4))
    val pixels = IntArray(code.width * code.height) {
        if (code[it % code.width, it / code.width]) android.graphics.Color.BLACK else android.graphics.Color.WHITE
    }
    return Bitmap.createBitmap(pixels, code.width, code.height, Bitmap.Config.ARGB_8888)
}

// Publish only the finished image. Never use the QR payload in the file name.
@androidx.annotation.RequiresApi(29)
internal fun saveQr(resolver: ContentResolver, bmp: Bitmap) {
    val meta = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, "ISMD5-QR-" + System.currentTimeMillis() + ".png")
        put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
        put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/ISMD5")
        put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val uri = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, meta))
    try {
        checkNotNull(resolver.openOutputStream(uri)).use { check(bmp.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        val ready = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
        check(resolver.update(uri, ready, null, null) == 1)
    } catch (e: Exception) {
        runCatching { resolver.delete(uri, null, null) }
        throw e
    }
}

private fun actionName(action: ToolAction) = when (action) {
    ToolAction.FORMAT -> R.string.tool_format
    ToolAction.MINIFY -> R.string.tool_minify
    ToolAction.SORT -> R.string.tool_sort
    ToolAction.ENCODE -> R.string.tool_encode
    ToolAction.DECODE -> R.string.tool_decode
    ToolAction.UPPER -> R.string.tool_upper
    ToolAction.LOWER -> R.string.tool_lower
    ToolAction.TRIM -> R.string.tool_trim
    ToolAction.UNIQUE -> R.string.tool_dedupe
    ToolAction.UUID -> R.string.tool_generate
    ToolAction.NANOID -> R.string.tool_nanoid
    ToolAction.TO_DATE -> R.string.tool_date
    ToolAction.TO_UNIX -> R.string.tool_time
    ToolAction.QR -> R.string.tool_qr
}

@Composable internal fun LocalToolDialog(tool: LocalTool, title: String, close: () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false,
        securePolicy = SecureFlagPolicy.SecureOn)) {
        LocalToolPanel(tool, title, close)
    }
}

@Composable internal fun LocalToolPanel(tool: LocalTool, title: String, close: () -> Unit, initial: String = "") {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ids = tool == LocalTool.IDS
    var input by remember(tool) { mutableStateOf(if (ids) "1" else initial) }
    var output by remember(tool) { mutableStateOf<String?>(null) }
    var image by remember(tool) { mutableStateOf<Bitmap?>(null) }
    var error by remember(tool) { mutableStateOf<Int?>(null) }
    var copied by remember(tool) { mutableStateOf(false) }
    var saved by remember(tool) { mutableStateOf(false) }
    var running by remember(tool) { mutableStateOf(false) }

    fun edit(value: String) {
        if (running) return
        copied = false
        saved = false
        image = null
        output = null
        error = if (value.length > LocalTool.MAX_INPUT) R.string.tool_limit else null
        if (error == null) input = value
    }
    fun apply(action: ToolAction) {
        if (running) return
        val source = input
        edit(source)
        running = true
        scope.launch {
            try {
                val result = withContext(Dispatchers.Default) { tool.transform(source, action) }
                if (action == ToolAction.QR) image = withContext(Dispatchers.Default) { qrBitmap(result) }
                else output = result
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: ToolLimit) { error = R.string.tool_limit }
            catch (_: Exception) { error = R.string.tool_invalid }
            finally { running = false }
        }
    }
    Surface(Modifier.widthIn(max = 720.dp).fillMaxSize()) {
        Column(Modifier.morpheBackdrop().safeDrawingPadding().imePadding().padding(horizontal = 16.dp)) {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(close) { Glyph(R.drawable.ic_previous, R.string.update_close) }
                Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                TextButton({ edit(if (ids) "1" else "") }, enabled = !running) { Text(stringResource(R.string.tool_clear)) }
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                MorphePanel {
                    Caption(stringResource(R.string.local_tool))
                    if (tool == LocalTool.DATES) Caption(stringResource(R.string.tool_time_help, "2026-12-29T10:30:00+07:00"))
                    if (tool == LocalTool.CODE) Caption(stringResource(R.string.tool_qr_hint))
                    OutlinedTextField(input, ::edit, Modifier.fillMaxWidth(), enabled = !running,
                        label = { Text(stringResource(if (ids) R.string.tool_uuid else R.string.tool_input)) },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                        minLines = if (ids || tool == LocalTool.DATES) 1 else 4, maxLines = if (ids) 1 else 8,
                        keyboardOptions = KeyboardOptions(keyboardType = if (ids) KeyboardType.Number else KeyboardType.Text))
                    if (tool == LocalTool.TEXT) Caption(stringResource(R.string.tool_count,
                        input.codePointCount(0, input.length), if (input.isEmpty()) 0 else input.lineSequence().count()))
                    if (tool == LocalTool.DATES) {
                        TextButton({ edit(System.currentTimeMillis().toString()) }, enabled = !running) {
                            Text(stringResource(R.string.tool_moment))
                        }
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        tool.actions.forEachIndexed { index, action ->
                            val label = stringResource(actionName(action))
                            if (index == 0) Button({ apply(action) }, enabled = !running && input.isNotEmpty()) { Text(label) }
                            else FilledTonalButton({ apply(action) }, enabled = !running && input.isNotEmpty()) { Text(label) }
                        }
                    }
                    if (running) LinearProgressIndicator(Modifier.fillMaxWidth())
                    error?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.error) }
                }
                image?.let { bmp -> MorphePanel {
                    Image(bmp.asImageBitmap(), stringResource(R.string.tool_qr), Modifier.fillMaxWidth().aspectRatio(1f),
                        filterQuality = FilterQuality.None)
                    if (Build.VERSION.SDK_INT >= 29) {
                        Button({
                            running = true
                            error = null
                            scope.launch {
                                try {
                                    withContext(Dispatchers.IO) { saveQr(context.contentResolver, bmp) }
                                    saved = true
                                } catch (cancel: CancellationException) { throw cancel }
                                catch (_: Exception) { error = R.string.qr_save_failed }
                                finally { running = false }
                            }
                        }, enabled = !running && !saved, modifier = Modifier.fillMaxWidth()) {
                            Text(stringResource(if (saved) R.string.qr_saved else R.string.qr_save))
                        }
                    }
                } }
                output?.let { result ->
                    MorphePanel {
                        Text(stringResource(R.string.tool_result), style = MaterialTheme.typography.titleMedium)
                        SelectionContainer { Text(result, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) }
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilledTonalButton({
                                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(title, result))
                                copied = true
                            }) { Text(stringResource(if (copied) R.string.tool_copied else R.string.tool_copy)) }
                            if (!ids && result.length <= LocalTool.MAX_INPUT) TextButton({ edit(result) }) {
                                Text(stringResource(R.string.tool_replace))
                            }
                        }
                    }
                }
            }
        }
    }
}
