package com.ismd5.app

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import com.ismd5.core.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow

/** User-started, always visible, with periodic InboxJob retained as a fallback. */
class LiveInboxService : Service() {
    companion object {
        private const val ID = 48152
        private const val CHANNEL = "inbox_connection"
        private const val STOP = "com.ismd5.app.STOP_INBOX"
        internal val status = MutableStateFlow(0)
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var worker: Job? = null
    private var current: DeviceInbox.Subscription? = null
    private val api by lazy { NativeApi("https://" + BuildConfig.SITE_HOST + "/") }
    override fun onBind(intent: Intent?) = null

    private fun show(sub: DeviceInbox.Subscription, message: Int) {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.live_title), NotificationManager.IMPORTANCE_LOW))
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val stop = PendingIntent.getService(this, ID, Intent(this, LiveInboxService::class.java)
            .setAction(STOP).putExtra("generation", sub.generation), flags)
        val open = PendingIntent.getActivity(this, ID, Intent(this, MainActivity::class.java)
            .setAction(DeviceInbox.OPEN).putExtra("subscription", sub.generation), flags)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle(getString(R.string.app_name)).setContentText(getString(message))
            .setSmallIcon(R.drawable.ic_bell).setOngoing(true).setLocalOnly(true).setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_SECRET).setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, getString(R.string.live_stop), stop).build()
        if (Build.VERSION.SDK_INT >= 34)
            startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID, notification)
        status.value = message
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val sub = DeviceInbox.realtime(this)
        if (sub == null) {
            stopSelf(startId)
        } else if (intent?.action == STOP) {
            if (intent.getStringExtra("generation") == sub.generation)
                DeviceInbox.setLive(this, sub.owner, false)
        } else if (sub != current || worker?.isActive != true) {
            worker?.cancel()
            current = sub
            try {
                show(sub, R.string.live_connecting)
                worker = scope.launch { listen(sub) }
            } catch (_: RuntimeException) {
                DeviceInbox.setLive(this, sub.owner, false)
            }
        }
        return START_NOT_STICKY
    }

    private suspend fun listen(sub: DeviceInbox.Subscription) {
        var retry = 2000L
        while (currentCoroutineContext().isActive && DeviceInbox.realtime(this) == sub) {
            val signals = Channel<Unit>(Channel.CONFLATED)
            var socket: AutoCloseable? = null
            try {
                withContext(Dispatchers.IO) {
                    val bytes = DeviceInbox.vault(this@LiveInboxService).snapshot() ?: return@withContext
                    socket = api.liveInbox(bytes, sub.owner) { event ->
                        when (event) {
                            SessionEvent.DISCONNECTED, SessionEvent.REVOKED -> signals.close()
                            else -> signals.trySend(Unit)
                        }
                    }
                }
                if (socket == null) {
                    DeviceInbox.deliver(this, sub, null, true)
                    break
                }
                var connected = false
                while (DeviceInbox.realtime(this) == sub) {
                    // A quiet connection periodically rechecks its session. Lost transport reconnects with backoff.
                    val signal = withTimeoutOrNull(if (connected) 600_000L else 25_000L) {
                        signals.receiveCatching().isSuccess
                    }
                    if (signal == false || signal == null && !connected) break
                    delay(350)
                    val inbox = withContext(Dispatchers.IO) {
                        val bytes = DeviceInbox.vault(this@LiveInboxService).snapshot() ?: return@withContext null
                        api.backgroundInbox(bytes, sub.owner)
                    }
                    if (DeviceInbox.realtime(this) != sub) break
                    DeviceInbox.deliver(this, sub, inbox, true)
                    if (inbox == null) break
                    if (!connected) show(sub, R.string.live_connected)
                    connected = true
                    retry = 2000L
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (e: HttpFailure) {
                if (e.code in setOf(401, 403, 423)) DeviceInbox.deliver(this, sub, null, true)
            } catch (_: Exception) {
                // Never log notification data, session cookies or network response bodies.
            } finally {
                signals.close()
                runCatching { socket?.close() }
            }
            if (DeviceInbox.realtime(this) != sub) break
            runCatching { show(sub, R.string.live_retry) }
            delay(retry)
            retry = minOf(retry * 2, 60000L)
        }
        if (current == sub) stopSelf()
    }

    override fun onDestroy() {
        current = null
        scope.cancel()
        status.value = 0
        super.onDestroy()
    }
}
