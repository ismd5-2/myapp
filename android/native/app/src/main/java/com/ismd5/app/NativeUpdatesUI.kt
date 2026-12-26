package com.ismd5.app

import android.app.Activity
import android.content.*
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.*

// Older feeds may carry a distribution suffix. Validate original manifests unchanged.
internal fun displayVersion(raw: String) = raw.removeSuffix("-Morphe")

internal class NativeUpdateController(val context: Context) {
    var state by mutableStateOf(NativeUpdateManager.state(context))
        private set
    var visible by mutableStateOf(false)
    var installing by mutableStateOf(false)
    var installAfterDownload=false
    val currentVersion=NativeUpdateManager.currentName(context)
    fun refresh() {state=NativeUpdateManager.state(context)}
    fun check() {
        if(state.phase in listOf("checking","downloading")) return
        Thread {NativeUpdateManager.check(context.applicationContext)}.start()
    }
    fun open() {visible=true}
    fun close() {
        installAfterDownload=false
        if(state.phase=="available") NativeUpdateManager.defer(context)
        visible=false
    }
    fun download() {
        if(Build.VERSION.SDK_INT>=33 && context is Activity &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
            context.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),710)
        installAfterDownload=true
        runCatching {NativeUpdateDownloadService.start(context)}.onFailure {
            installAfterDownload=false
            Toast.makeText(context,R.string.update_download_failed,Toast.LENGTH_LONG).show()
        }
        visible=true
    }
}
internal val LocalNativeUpdates=staticCompositionLocalOf<NativeUpdateController?> {null}

@Composable internal fun updateStatusText(state: NativeUpdateState): String = stringResource(when(state.phase) {
    "checking" -> R.string.update_checking
    "current" -> R.string.update_current
    "available" -> R.string.update_available
    "downloading" -> R.string.update_downloading
    "ready" -> R.string.update_ready
    "installing" -> R.string.update_installing
    "error" -> if(state.error=="download") R.string.update_download_failed else R.string.update_check_failed
    else -> R.string.update_not_checked
})

@Composable internal fun NativeUpdatesHost(
    siteName: String,openRequested: Boolean=false,consumeOpen: ()->Unit={},
    content: @Composable ()->Unit
) {
    val context=androidx.compose.ui.platform.LocalContext.current
    val controller=remember {NativeUpdateController(context)}
    val scope=rememberCoroutineScope()
    val lifecycleState by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val keyboard=androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    DisposableEffect(controller) {
        NativeUpdateManager.cleanup(context)
        controller.refresh()
        val listener=android.content.SharedPreferences.OnSharedPreferenceChangeListener {_,_->controller.refresh()}
        NativeUpdateManager.prefs(context).registerOnSharedPreferenceChangeListener(listener)
        onDispose {NativeUpdateManager.prefs(context).unregisterOnSharedPreferenceChangeListener(listener)}
    }
    LaunchedEffect(Unit) {
        if(NativeUpdateManager.shouldCheck(context))
            withContext(Dispatchers.IO) {NativeUpdateManager.check(context)}
    }
    LaunchedEffect(openRequested) {
        if(openRequested) {controller.open();consumeOpen()}
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {controller.installing=false;controller.refresh()}
    fun install() {
        scope.launch {
            val verified=withContext(Dispatchers.IO) {NativeUpdateManager.verified(context)}
            if(!verified) {
                Toast.makeText(context,R.string.update_download_failed,Toast.LENGTH_LONG).show()
                return@launch
            }
            if(Build.VERSION.SDK_INT>=26 && !context.packageManager.canRequestPackageInstalls()) {
                Toast.makeText(context,R.string.update_install_permission,Toast.LENGTH_LONG).show()
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+context.packageName)))
                return@launch
            }
            val uri=Uri.parse("content://"+context.packageName+".updates/update.apk")
            val intent=Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri,"application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                clipData=ClipData.newUri(context.contentResolver,"APK update",uri)
            }
            runCatching {controller.installing=true;context.startActivity(intent)}.onFailure {
                controller.installing=false
                Toast.makeText(context,R.string.update_install_failed,Toast.LENGTH_LONG).show()
            }
        }
    }
    LaunchedEffect(controller.state.phase,controller.visible,lifecycleState) {
        if(controller.visible) keyboard?.hide()
        if(controller.visible && lifecycleState==Lifecycle.State.RESUMED &&
            controller.state.phase=="ready" && controller.installAfterDownload) {
            controller.installAfterDownload=false
            install()
        }
    }
    CompositionLocalProvider(LocalNativeUpdates provides controller) {
        if(controller.visible) {
            BackHandler {controller.close()}
            NativeUpdateScreen(siteName,controller.currentVersion,
                if(controller.installing) controller.state.copy(phase="installing") else controller.state,
                controller::close,controller::download,{install()},controller::check)
        } else content()
        val state=controller.state
        if(!controller.visible && state.phase=="available" && !state.deferred) {
            AlertDialog(onDismissRequest={NativeUpdateManager.defer(context)},
                icon = { IconTile(R.drawable.ic_download) },
                title={Text(stringResource(R.string.update_available))},
                text={Text(stringResource(R.string.update_new_version,displayVersion(state.release?.versionName.orEmpty())))},
                confirmButton={TextButton(onClick={controller.download()}) {
                    Text(stringResource(R.string.update_download))
                }},
                dismissButton={TextButton(onClick={NativeUpdateManager.defer(context)}) {
                    Text(stringResource(R.string.update_later))
                }})
        }
    }
}

@Composable internal fun NativeUpdateScreen(
    siteName: String,currentVersion: String,state: NativeUpdateState,
    close: ()->Unit,download: ()->Unit,install: ()->Unit,check: ()->Unit
) {
    val release = state.release
    val progress = if (release != null && release.sizeBytes > 0)
        (state.received.toFloat() / release.sizeBytes).coerceIn(0f, 1f) else 0f
    val colors = MaterialTheme.colorScheme
    val scroll = rememberScrollState()
    LaunchedEffect(state.phase) { scroll.scrollTo(0) }
    Box(Modifier.fillMaxSize().morpheBackdrop().windowInsetsPadding(WindowInsets.safeDrawing),
        contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().verticalScroll(scroll)
            .padding(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                AppMark()
                Text(stringResource(R.string.update_title), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = close) { Glyph(R.drawable.ic_close, R.string.update_close) }
            }
            MorpheBanner {
                Glyph(R.drawable.ic_download, size = 26)
                Spacer(Modifier.height(18.dp))
                Text(updateStatusText(state), style = MaterialTheme.typography.headlineSmall)
                Spacer(Modifier.height(6.dp))
                Text(stringResource(R.string.update_version_line, siteName.ifBlank { stringResource(R.string.app_name) },
                    displayVersion(release?.versionName ?: currentVersion)), style = MaterialTheme.typography.bodyMedium)
            }
            when (state.phase) {
                "downloading" -> MorphePanel {
                    Box(Modifier.align(Alignment.CenterHorizontally).size(196.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxSize(),
                            trackColor = colors.surfaceVariant, strokeWidth = 10.dp, strokeCap = StrokeCap.Round)
                        Text(stringResource(R.string.update_percent, (progress * 100).toInt()),
                            fontSize = 36.sp, fontWeight = FontWeight.Bold, color = colors.primary)
                    }
                    Text(stringResource(R.string.update_bytes, state.received / 1048576.0,
                        (release?.sizeBytes ?: 0) / 1048576.0), Modifier.align(Alignment.CenterHorizontally),
                        style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.update_background), style = MaterialTheme.typography.bodyMedium,
                        color = colors.onSurfaceVariant)
                }
                "checking" -> LinearProgressIndicator(Modifier.fillMaxWidth())
                "installing" -> MorphePanel {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text(stringResource(R.string.update_restart_notice))
                }
                "available", "ready" -> if (release != null) {
                    MorphePanel {
                        Text(stringResource(R.string.update_release_to, displayVersion(currentVersion), displayVersion(release.versionName)),
                            style = MaterialTheme.typography.titleMedium)
                        Text(stringResource(R.string.update_size, release.sizeBytes / 1048576.0),
                            color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                        Button(onClick = if (state.phase == "ready") install else download,
                            shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                            Text(stringResource(if (state.phase == "ready") R.string.update_install else R.string.update_download))
                        }
                    }
                    MorphePanel {
                        Text(stringResource(R.string.update_changes_heading), style = MaterialTheme.typography.titleMedium)
                        val sections = listOf("features" to R.string.update_changes_features,
                            "fixes" to R.string.update_changes_fixes, "improvements" to R.string.update_changes_improvements)
                            .filter { release.changes[it.first].orEmpty().isNotEmpty() }
                        if (sections.isEmpty()) Text(release.notes.ifBlank { stringResource(R.string.update_no_notes) },
                            style = MaterialTheme.typography.bodyMedium)
                        sections.forEach { (key, title) ->
                            val entries = release.changes[key].orEmpty()
                            Text(stringResource(title) + " · " + entries.size, color = colors.primary,
                                style = MaterialTheme.typography.labelLarge)
                            entries.forEach { Text("• " + it, style = MaterialTheme.typography.bodyMedium) }
                        }
                    }
                    if (release.history.isNotEmpty()) MorphePanel {
                        Text(stringResource(R.string.update_history), style = MaterialTheme.typography.titleMedium)
                        release.history.forEach { (version, date) ->
                            Text(listOf(displayVersion(version), date).filter(String::isNotBlank).joinToString(" · "),
                                style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                        }
                    }
                }
                "error" -> Button(onClick = if (state.error == "download" && release != null) download else check,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp), shape = MaterialTheme.shapes.small) {
                    Text(stringResource(R.string.retry))
                }
            }
            OutlinedButton(onClick = close, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                shape = MaterialTheme.shapes.small) { Text(stringResource(R.string.update_close)) }
        }
    }
}
