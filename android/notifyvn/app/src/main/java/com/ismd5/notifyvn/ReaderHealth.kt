package com.ismd5.notifyvn

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService

/** Only event codes and timestamps go to the local diagnostics log. */
internal enum class ReaderEvent(val label: String) {
    DISCONNECTED("Mất kết nối nhận thông báo"),
    REBIND("Yêu cầu kết nối lại"),
    REBIND_FAILED("Android từ chối kết nối lại"),
    CONNECTED("Đã kết nối lại"),
    INIT_FAILED("Không khởi tạo được giọng tiếng Việt"),
    INIT_TIMEOUT("Khởi tạo giọng đọc quá lâu"),
    TIMEOUT("Giọng đọc không phản hồi"),
    REJECTED("Bộ đọc từ chối câu mới"),
    ERROR("Bộ đọc báo lỗi"),
    STOPPED("Bộ đọc ngắt giữa câu"),
    FOCUS("Mất quyền ưu tiên âm thanh"),
    ROUTE("Thiết bị phát thay đổi"),
    CALL("Tạm dừng do cuộc gọi"),
    RECOVERED("Bộ đọc đã hoạt động trở lại"),
    RESET("Yêu cầu khởi động lại dịch vụ đọc")
}

internal object ReaderHealth {
    private val observers = mutableSetOf<() -> Unit>()
    fun observe(observer: () -> Unit) { observers.add(observer) }
    fun remove(observer: () -> Unit) { observers.remove(observer) }
    fun changed() = observers.toList().forEach { it() }

    private fun prefs(c: Context) = c.getSharedPreferences("reader_events", Context.MODE_PRIVATE)
    fun events(c: Context) = prefs(c).getString("recent", "").orEmpty().lineSequence().mapNotNull {
        val time = it.substringBefore(' ').toLongOrNull() ?: return@mapNotNull null
        val event = ReaderEvent.entries.find { e -> e.name == it.substringAfter(' ') }
        event?.let { time to it }
    }.toList()

    fun record(c: Context, event: ReaderEvent) {
        val store = prefs(c)
        val recent = store.getString("recent", "").orEmpty().lineSequence().take(23)
        val line = "${System.currentTimeMillis()} ${event.name}"
        store.edit().putString("recent", (sequenceOf(line) + recent).joinToString("\n")).apply()
    }

    fun clear(c: Context) { prefs(c).edit().clear().apply() }
}

internal fun notificationAccess(c: Context): Boolean = runCatching {
    val component = ComponentName(c, NotificationReaderService::class.java)
    if (Build.VERSION.SDK_INT >= 27)
        c.getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component)
    else Settings.Secure.getString(c.contentResolver, "enabled_notification_listeners").orEmpty()
        .split(':').any { ComponentName.unflattenFromString(it) == component }
}.getOrDefault(false)

/** Survives service destruction without retaining the old service or launching a polling job. */
internal class ListenerRecovery(
    private val app: Context,
    private val granted: () -> Boolean = { notificationAccess(app) },
    private val request: () -> Unit = {
        NotificationListenerService.requestRebind(ComponentName(app, NotificationReaderService::class.java))
    }
) {
    private val main = Handler(Looper.getMainLooper())
    private val delays = longArrayOf(1500, 5000, 15000, 60000)
    private var attempt = 0
    private var owner: Any? = null
    val connected get() = owner != null
    var reconnecting = false
        private set

    fun attached(service: Any) {
        if (attempt > 0) ReaderHealth.record(app, ReaderEvent.CONNECTED)
        owner = service
        cancel()
    }

    fun detached(service: Any) {
        if (owner !== service) return
        owner = null
        ReaderHealth.record(app, ReaderEvent.DISCONNECTED)
        checkConnection()
    }

    fun checkConnection(manual: Boolean = false) {
        if (!granted()) {
            cancel()
            return
        }
        if (!connected && (manual || !reconnecting)) {
            main.removeCallbacks(retry)
            attempt = 0
            reconnecting = true
            main.postDelayed(retry, if (manual) 0L else delays.first())
        }
        ReaderHealth.changed()
    }

    private fun cancel() {
        main.removeCallbacks(retry)
        attempt = 0
        reconnecting = false
        ReaderHealth.changed()
    }

    private val retry = object : Runnable {
        override fun run() {
            if (connected || !granted() || attempt >= delays.size) {
                cancel()
                return
            }
            try {
                request()
                ReaderHealth.record(app, ReaderEvent.REBIND)
            } catch (_: RuntimeException) {
                ReaderHealth.record(app, ReaderEvent.REBIND_FAILED)
            }
            if (connected) return
            attempt++
            main.postDelayed(this, delays.getOrElse(attempt) { 10000L })
        }
    }

    companion object {
        private var instance: ListenerRecovery? = null
        fun get(c: Context) = instance ?: ListenerRecovery(c.applicationContext).also { instance = it }
    }
}
