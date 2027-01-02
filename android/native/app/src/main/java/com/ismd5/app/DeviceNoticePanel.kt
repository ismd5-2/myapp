package com.ismd5.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.ismd5.core.SessionSnapshot

@Composable internal fun DeviceNoticePanel(ui: AuthUi, vm: AuthViewModel) {
    val c = LocalContext.current
    val userId = (ui.session as? SessionSnapshot.Verified)?.userId ?: return
    var permitted by remember(userId) { mutableStateOf(DeviceInbox.allowed(c)) }
    var requestedFor by remember { mutableStateOf<String?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        permitted = allowed && DeviceInbox.allowed(c)
        if (permitted && requestedFor == userId) vm.deviceNotices(userId, true)
        requestedFor = null
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { permitted = DeviceInbox.allowed(c) }
    val enabled = DeviceInbox.enabled(c, userId)
    val state by LiveInboxService.status.collectAsState()
    var failed by remember(userId) { mutableStateOf(false) }
    MorphePanel {
        Preference(R.string.device_notices, !ui.busy, enabled) { turnOn ->
            if (!turnOn || DeviceInbox.allowed(c)) vm.deviceNotices(userId, turnOn)
            else if (Build.VERSION.SDK_INT >= 33) {
                requestedFor = userId
                launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else permitted = false
        }
        Caption(stringResource(R.string.device_explain))
        if (enabled && permitted) {
            HorizontalDivider()
            Preference(R.string.live_title, !ui.busy, state != 0) { on ->
                failed = !DeviceInbox.setLive(c, com.ismd5.core.noticeOwner(userId), on)
            }
            Caption(stringResource(R.string.live_explain))
            if (state != 0) Text(stringResource(state), color = MaterialTheme.colorScheme.primary)
            if (failed) Caption(stringResource(R.string.live_failed))
        }
        if (!permitted) {
            Caption(stringResource(R.string.device_blocked))
            TextButton({
                val settings = if (Build.VERSION.SDK_INT >= 26)
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName)
                else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", c.packageName, null))
                try { c.startActivity(settings) }
                catch (_: android.content.ActivityNotFoundException) {
                    android.widget.Toast.makeText(c, R.string.device_blocked, android.widget.Toast.LENGTH_LONG).show()
                }
            }) { Text(stringResource(R.string.device_settings)) }
        }
    }
}
