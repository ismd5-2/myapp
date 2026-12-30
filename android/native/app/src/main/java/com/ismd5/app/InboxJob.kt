package com.ismd5.app

import android.Manifest
import android.app.*
import android.app.job.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.edit
import com.ismd5.core.*
import kotlinx.coroutines.*
import java.util.UUID
import java.util.concurrent.TimeUnit

/** One opt-in subscription on this installation. No content, password, cookie or device
 * proof is copied into the scheduler, intent, notification or preferences. */
internal object DeviceInbox {
    private const val JOB = 48151
    private const val CHANNEL = "account_inbox"
    const val OPEN = "com.ismd5.app.OPEN_INBOX"
    private fun prefs(c: Context) = c.getSharedPreferences("device_inbox", Context.MODE_PRIVATE)
    private fun manager(c: Context) = c.getSystemService(NotificationManager::class.java)
    private fun scheduler(c: Context) = c.getSystemService(JobScheduler::class.java)
    private var visible = false
    private var vault: AndroidSessionVault? = null
    @Synchronized fun vault(c: Context): AndroidSessionVault =
        vault ?: AndroidSessionVault(c.applicationContext as Application).also { vault = it }

    fun allowed(c: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        if (!manager(c).areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < 26 ||
            manager(c).getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    @Synchronized fun foreground(c: Context, value: Boolean) {
        visible = value
        if (value) manager(c).cancel(JOB)
    }

    @Synchronized fun enabled(c: Context, userId: String): Boolean =
        prefs(c).getString("owner", null) == noticeOwner(userId) && scheduler(c).getPendingJob(JOB) != null

    @Synchronized fun target(c: Context, token: String?, userId: String): Boolean =
        !token.isNullOrBlank() && token == prefs(c).getString("generation", null) && enabled(c, userId)

    @Synchronized fun enable(c: Context, userId: String, inbox: NativeInbox): Boolean {
        if (!allowed(c)) return false
        if (Build.VERSION.SDK_INT >= 26) manager(c).createNotificationChannel(
            NotificationChannel(CHANNEL, c.getString(R.string.inbox_title), NotificationManager.IMPORTANCE_DEFAULT))
        val job = JobInfo.Builder(JOB, ComponentName(c, InboxJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(TimeUnit.MINUTES.toMillis(15)).setPersisted(true).build()
        if (scheduler(c).schedule(job) != JobScheduler.RESULT_SUCCESS) return false
        prefs(c).edit {
            remove("live")
            putString("owner", noticeOwner(userId))
            putString("generation", UUID.randomUUID().toString())
            putString("last", inbox.after(null).latest)
        }
        return true
    }

    @Synchronized fun disable(c: Context) {
        prefs(c).edit { clear() }
        runCatching { c.stopService(Intent(c, LiveInboxService::class.java)) }
        // A system service failure must not prevent deletion of the local session.
        runCatching { scheduler(c).cancel(JOB) }
        runCatching { manager(c).cancel(JOB) }
    }

    @Synchronized fun reconcile(c: Context, userId: String?) {
        val owner = prefs(c).getString("owner", null) ?: return
        if (userId == null || owner != noticeOwner(userId)) disable(c)
    }

    @Synchronized fun seen(c: Context, userId: String, inbox: NativeInbox) {
        val p = prefs(c)
        if (p.getString("owner", null) != noticeOwner(userId)) return
        p.edit { putString("last", inbox.after(p.getString("last", null)).latest) }
        manager(c).cancel(JOB)
    }

    data class Subscription(val owner: String, val generation: String)
    @Synchronized fun realtime(c: Context): Subscription? =
        if (prefs(c).getBoolean("live", false)) subscription(c, true) else null

    @Synchronized fun setLive(c: Context, owner: String, on: Boolean): Boolean {
        val p = prefs(c)
        if (p.getString("owner", null) != owner) return false
        if (!on) {
            p.edit { remove("live") }
            c.stopService(Intent(c, LiveInboxService::class.java))
            return true
        }
        if (!visible || !allowed(c)) return false
        p.edit { putBoolean("live", true) }
        return try {
            checkNotNull(androidx.core.content.ContextCompat.startForegroundService(c, Intent(c, LiveInboxService::class.java)))
            true
        } catch (_: RuntimeException) {
            p.edit { remove("live") }
            false
        }
    }

    @Synchronized fun subscription(c: Context, includeVisible: Boolean = false): Subscription? {
        if ((!includeVisible && visible) || !allowed(c)) return null
        val p = prefs(c)
        return Subscription(p.getString("owner", null) ?: return null, p.getString("generation", null) ?: return null)
    }

    @Synchronized fun deliver(c: Context, sub: Subscription, inbox: NativeInbox?, fromLive: Boolean = false) {
        if ((if (fromLive) realtime(c) else subscription(c)) != sub) return
        if (inbox == null) {
            disable(c)
            return
        }
        val p = prefs(c)
        val change = inbox.after(p.getString("last", null))
        if (inbox.unread == 0) manager(c).cancel(JOB)
        if (change.alert && !visible) {
            val intent = Intent(c, MainActivity::class.java).setAction(OPEN)
                .putExtra("subscription", sub.generation)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val open = PendingIntent.getActivity(c, JOB, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notification = NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_bell)
                .setContentTitle(c.getString(R.string.app_name)).setContentText(c.getString(R.string.device_new))
                .setVisibility(NotificationCompat.VISIBILITY_SECRET).setLocalOnly(true).setAutoCancel(true)
                .setContentIntent(open).build()
            if (Build.VERSION.SDK_INT >= 33 &&
                c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            manager(c).notify(JOB, notification)
        }
        p.edit { putString("last", change.latest) }
    }
}

class InboxJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var task: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val sub = DeviceInbox.subscription(this) ?: return false
        task?.cancel()
        task = scope.launch {
            try {
                val inbox = withContext(Dispatchers.IO) {
                    val session = DeviceInbox.vault(applicationContext).snapshot() ?: return@withContext null
                    try {
                        NativeApi("https://" + BuildConfig.SITE_HOST + "/").backgroundInbox(session, sub.owner)
                    } catch (e: HttpFailure) {
                        if (e.code !in setOf(401, 403, 423)) throw e
                        null
                    } finally { session.fill(0) }
                }
                ensureActive()
                DeviceInbox.deliver(this@InboxJob, sub, inbox)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Offline, service maintenance or locked Keystore. Wait for the next scheduled check.
            } finally {
                if (isActive) jobFinished(params, false)
            }
        }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { task?.cancel(); task = null; return false }
    override fun onDestroy() { scope.cancel(); super.onDestroy() }
}
