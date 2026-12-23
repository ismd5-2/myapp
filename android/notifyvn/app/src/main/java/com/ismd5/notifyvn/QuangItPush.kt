package com.ismd5.notifyvn

import android.app.Application
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.app.job.JobWorkItem
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

class NotifyApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        QuangItPush.restore(this)
    }
}

class QuangItMessaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) = QuangItPush.register(this)
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["kind"] != "notifyvn_sync") return
        val expected = QuangItFeed.prefs(this).getString("sender", null) ?: return
        if (message.from == expected) QuangItPush.wake(this)
    }
    override fun onDeletedMessages() = QuangItPush.wake(this)
}

// Only an authenticated response from the paired server can provide text to speak.
internal object QuangItPush {
    private const val JOB = 862221
    private val serial = Executors.newSingleThreadExecutor()
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private var last = 0L
    private var state = "Chờ đăng ký"
    fun enabled(c: Context) = QuangItFeed.prefs(c).contains("binding")
    fun status(c: Context) = if (enabled(c)) state else "Đã tắt"

    private data class Pairing(val origin: String, val encoded: String, val binding: String) {
        fun current(c: Context) = this == pairing(c)

        fun call(path: String, method: String = "GET", body: JSONObject? = null,
                 cursor: String? = null): JSONObject {
            val key = QuangItFeed.decrypt(origin, encoded)
            val http = URL("$origin/api/core/v1/notifyvn/$path").openConnection() as HttpsURLConnection
            try {
                http.requestMethod = method
                http.instanceFollowRedirects = false
                http.connectTimeout = 8000
                http.readTimeout = 10000
                http.useCaches = false
                http.setRequestProperty("X-API-Key", key)
                http.setRequestProperty("X-NotifyVN-Binding", binding)
                if (cursor != null) http.setRequestProperty("Last-Event-ID", cursor)
                http.setRequestProperty("Accept", "application/json")
                if (body != null) {
                    http.doOutput = true
                    http.setRequestProperty("Content-Type", "application/json")
                    http.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                require(http.responseCode == 200 && http.contentType?.startsWith("application/json") == true)
                val text = StringBuilder()
                http.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                    val buf = CharArray(2048)
                    while (true) {
                        val n = reader.read(buf)
                        if (n < 0) break
                        require(text.length + n <= 65536)
                        text.append(buf, 0, n)
                    }
                }
                return JSONObject(text.toString()).getJSONObject("data")
            } finally { http.disconnect() }
        }
    }

    private fun pairing(c: Context): Pairing? {
        val values = QuangItFeed.prefs(c).all
        return Pairing(values["origin"] as? String ?: return null, values["token"] as? String ?: return null,
            values["binding"] as? String ?: return null)
    }

    private fun init(c: Context, config: JSONObject) {
        val options = FirebaseOptions.Builder().setApiKey(config.getString("apiKey"))
            .setApplicationId(config.getString("appId")).setGcmSenderId(config.getString("senderId"))
            .setProjectId(config.getString("projectId")).build()
        val current = FirebaseApp.getApps(c).find { it.name == FirebaseApp.DEFAULT_APP_NAME }
        if (current?.options == options) return
        current?.delete()
        FirebaseApp.initializeApp(c, options)
    }

    fun restore(c: Context) {
        if (!enabled(c)) return
        val cache = QuangItFeed.prefs(c).getString("client", null)
        if (cache != null) runCatching { init(c, JSONObject(cache)) }
        register(c)
    }

    fun enable(c: Context) {
        if (enabled(c) || QuangItFeed.origin(c).isBlank()) return
        QuangItFeed.prefs(c).edit().putString("binding", UUID.randomUUID().toString()).apply()
        state = "Đang đăng ký…"
        register(c)
    }

    fun disable(c: Context) {
        val app = c.applicationContext
        val previous = pairing(app) ?: return
        QuangItFeed.prefs(c).edit().remove("binding").remove("client").remove("sender").apply()
        app.getSystemService(JobScheduler::class.java).cancel(JOB)
        serial.execute {
            runCatching { previous.call("fcm", "DELETE") }
            runCatching {
                if (FirebaseApp.getApps(app).isNotEmpty()) {
                    Tasks.await(FirebaseMessaging.getInstance().deleteToken(), 12, TimeUnit.SECONDS)
                }
            }
        }
    }

    @Synchronized fun register(c: Context, periodic: Boolean = false) {
        val app = c.applicationContext
        val pair = pairing(app) ?: return
        val time = SystemClock.elapsedRealtime()
        if (periodic && last != 0L && time - last < 120000L) return
        last = time
        serial.execute {
            if (!pair.current(app)) return@execute
            var options: JSONObject? = null
            var unavailable = false
            val result = runCatching {
                val config = pair.call("fcm")
                unavailable = config.optBoolean("blocked") || !config.optBoolean("enabled")
                when {
                    config.optBoolean("blocked") -> "Quản trị viên đã tạm dừng thiết bị"
                    !config.optBoolean("enabled") -> "Máy chủ chưa bật Firebase"
                    else -> {
                        val client = config.getJSONObject("client")
                        if (!pair.current(app)) return@execute
                        init(app, client)
                        val token = Tasks.await(FirebaseMessaging.getInstance().token, 20, TimeUnit.SECONDS)
                        if (!pair.current(app)) return@execute
                        pair.call("fcm", "PUT", JSONObject().put("token", token)
                            .put("projectId", client.getString("projectId")))
                        options = client
                        "Đã đăng ký nhận tin nền"
                    }
                }
            }.getOrDefault("Chưa đăng ký được · Kiểm tra QuangIT và dịch vụ Google Play")
            main.post {
                if (pair.current(app)) {
                    val editor = QuangItFeed.prefs(app).edit()
                    if (options != null) {
                        editor.putString("client", options.toString()).putString("sender", options?.getString("senderId"))
                    } else if (unavailable) {
                        editor.remove("client").remove("sender")
                    }
                    editor.apply()
                    state = result
                    QuangItFeed.onStatus?.invoke()
                }
            }
        }
    }

    fun wake(c: Context) {
        val pair = pairing(c) ?: return
        val job = JobInfo.Builder(JOB, ComponentName(c, QuangItSyncJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setOverrideDeadline(0L).build()
        c.getSystemService(JobScheduler::class.java)
            .enqueue(job, JobWorkItem(Intent().putExtra("binding", pair.binding)))
    }

    private fun granted(c: Context): Boolean {
        val component = ComponentName(c, NotificationReaderService::class.java)
        if (Build.VERSION.SDK_INT >= 27)
            return c.getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component)
        return Settings.Secure.getString(c.contentResolver, "enabled_notification_listeners").orEmpty()
            .split(":").any { it.equals(component.flattenToString(), true) }
    }

    fun sync(c: Context, binding: String?) {
        val pair = pairing(c) ?: return
        if (pair.binding != binding || !granted(c)) return
        while (pair.current(c) && granted(c)) {
            val requested = QuangItFeed.resumeFrom(c)
            val page = QuangItFeed.parseFrame(pair.call("snapshot", cursor = requested), requested)
            if (!QuangItFeed.consume(c, page) { pair.current(c) && granted(c) }) return
            if (!page.more) break
        }
        main.post {
            if (pair.current(c) && granted(c)) {
                state = "Đã nhận tín hiệu và đồng bộ"
                QuangItFeed.onStatus?.invoke()
            }
        }
    }
}

class QuangItSyncJob : JobService() {
    private var worker: Thread? = null
    override fun onStartJob(params: JobParameters): Boolean {
        val context = applicationContext
        worker = thread(name = "QuangIT-sync") {
            while (!Thread.currentThread().isInterrupted) {
                val work = runCatching { params.dequeueWork() }.getOrNull() ?: break
                val success = try {
                    QuangItPush.sync(context, work.intent.getStringExtra("binding"))
                    true
                } catch (_: InterruptedException) {
                    return@thread
                } catch (_: Exception) {
                    false
                }
                if (!success && work.deliveryCount < 3 && !Thread.currentThread().isInterrupted) {
                    jobFinished(params, true)
                    break
                }
                runCatching { params.completeWork(work) }
            }
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean {
        worker?.interrupt()
        return true
    }
}
