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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.*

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
                title={Text(stringResource(R.string.update_available))},
                text={Text(stringResource(R.string.update_new_version,state.release?.versionName.orEmpty()))},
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
    val release=state.release
    val progress=if(release!=null) (state.received.toFloat()/release.sizeBytes).coerceIn(0f,1f) else 0f
    Column(Modifier.fillMaxSize().morpheBackdrop().windowInsetsPadding(WindowInsets.safeDrawing)
        .padding(horizontal=24.dp,vertical=20.dp)) {
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(14.dp)) {
            Icon(painterResource(R.drawable.ic_app),null,Modifier.size(48.dp),tint=Color.Unspecified)
            Column(Modifier.weight(1f)) {
                Text(updateStatusText(state),style=MaterialTheme.typography.titleLarge)
                Text(stringResource(R.string.update_version_line,siteName,release?.versionName ?: currentVersion),
                    style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if(release!=null && state.phase in listOf("available","ready")) {
            Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())
                .padding(top=22.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.update_release_to, currentVersion,release.versionName),
                    style=MaterialTheme.typography.titleMedium)
                Text(stringResource(R.string.update_size,release.sizeBytes/1048576.0),
                    color=MaterialTheme.colorScheme.onSurfaceVariant)
                Text(stringResource(R.string.update_changes_heading),style=MaterialTheme.typography.titleMedium)
                var any=false
                for((key,title) in listOf(
                    "features" to R.string.update_changes_features,
                    "fixes" to R.string.update_changes_fixes,
                    "improvements" to R.string.update_changes_improvements)) {
                    val items=release.changes[key].orEmpty()
                    if(items.isNotEmpty()) {
                        any=true
                        Text(stringResource(title)+" · "+items.size,
                            color=MaterialTheme.colorScheme.primary,
                            style=MaterialTheme.typography.labelLarge)
                        items.forEach {entry->Text("• "+entry,style=MaterialTheme.typography.bodyMedium)}
                    }
                }
                if(!any) Text(release.notes.ifBlank {stringResource(R.string.update_no_notes)},
                    style=MaterialTheme.typography.bodyMedium)
                if(release.history.isNotEmpty()) {
                    Text(stringResource(R.string.update_history),style=MaterialTheme.typography.titleMedium)
                    release.history.forEach {(v,date)->
                        Text("● v"+v+" · "+date,
                            style=MaterialTheme.typography.bodySmall,
                            color=MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        Box(Modifier.weight(if(release!=null && state.phase in listOf("available","ready")) 0.4f else 1f)
            .fillMaxWidth(),contentAlignment=Alignment.Center) {
            Column(horizontalAlignment=Alignment.CenterHorizontally,
                verticalArrangement=Arrangement.spacedBy(28.dp)) {
                if(state.phase=="downloading") {
                    Box(Modifier.size(228.dp),contentAlignment=Alignment.Center) {
                        CircularProgressIndicator(progress={progress},modifier=Modifier.fillMaxSize(),
                            strokeWidth=8.dp,strokeCap=StrokeCap.Round)
                        Column(horizontalAlignment=Alignment.CenterHorizontally) {
                            Text(stringResource(R.string.update_percent,(progress*100).toInt()),
                                fontSize=44.sp,fontWeight=FontWeight.Bold)
                            Text(stringResource(R.string.update_bytes,state.received/1048576.0,
                                (release?.sizeBytes ?: 0)/1048576.0),
                                color=MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                } else if(state.phase=="checking") {
                    CircularProgressIndicator(Modifier.size(72.dp))
                } else {
                    Icon(painterResource(R.drawable.ic_app),null,Modifier.size(110.dp),tint=Color.Unspecified)
                    Text(stringResource(when(state.phase) {
                        "installing" -> R.string.update_restart_notice
                        "ready" -> R.string.update_ready
                        "error" -> if(state.error=="download") R.string.update_download_failed else R.string.update_check_failed
                        "current" -> R.string.update_current
                        else -> R.string.update_available
                    }),style=MaterialTheme.typography.bodyLarge)
                }
            }
        }
        if(state.phase in listOf("available","ready","error")) {
            Button(onClick={
                when {
                    state.phase=="ready" -> install()
                    state.phase=="error" && state.error!="download" -> check()
                    else -> download()
                }
            },modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)) {
                Text(stringResource(if(state.phase=="ready") R.string.update_install
                    else if(state.phase=="error") R.string.retry else R.string.update_download))
            }
            Spacer(Modifier.height(12.dp))
        }
        OutlinedButton(onClick=close,modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)) {
            Text(stringResource(R.string.update_close))
        }
    }
}
