package com.ismd5.notifyvn

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.os.Bundle

class NotificationReaderService : NotificationListenerService() {
    private val recent = mutableMapOf<String, Long>()

    override fun onListenerConnected() {
        super.onListenerConnected()
        ListenerRecovery.get(this).attached(this)
        QuangItFeed.attached(this)
    }

    override fun onListenerDisconnected() {
        ListenerRecovery.get(this).detached(this)
        QuangItFeed.detached(this)
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        ListenerRecovery.get(this).detached(this)
        QuangItFeed.detached(this)
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        try {
            handleNotification(sbn)
        } catch (error: Exception) {
            // Notifications from third-party apps may contain malformed extras.
            // Never let one notification crash the entire reader process.
            CrashReporter.record(this, "notification-listener", error)
        }
    }

    private fun handleNotification(sbn: StatusBarNotification?) {
        val notificationEvent = sbn ?: return
        AppSettings.rememberNotifyingPackage(this,notificationEvent.packageName)
        if (notificationEvent.packageName in AppSettings.excludedApps(this)) {
            AppSettings.recordFiltered(this,false)
            return
        }
        if (!AppSettings.shouldRead(this, notificationEvent.packageName)) return
        val notification = notificationEvent.notification ?: return
        if (notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (AppSettings.enabled(this,AppSettings.NOISE_FILTER_ENABLED) &&
            NotificationFilters.isSystemNoise(notification.category,notification.flags)) {
            AppSettings.recordFiltered(this,true)
            return
        }
        if (!AudioOutputs.canSpeak(this)) return

        val extras: Bundle = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val plainText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val body = bigText?.takeIf { it.isNotBlank() } ?: plainText
        val subtitle = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.joinToString(" ") { it.toString() }
        val summary = extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)?.toString()
        val info = extras.getCharSequence(Notification.EXTRA_INFO_TEXT)?.toString()
        val ticker = notification.tickerText?.toString()
        val androidMessages = runCatching {
            extras.getParcelableArray(Notification.EXTRA_MESSAGES)
                ?.mapNotNull { (it as? Bundle)?.getCharSequence("text")?.toString() }
                ?.joinToString(" ")
        }.getOrNull()
        // All relevant notification text fields are inspected before history/TTS.
        if (NotificationFilters.matches(AppSettings.skipKeywords(this),
                title, bigText, plainText, subtitle, lines, summary, info, ticker,
                androidMessages)) {
            AppSettings.recordFiltered(this,true)
            return
        }
        val appLabel = try {
            packageManager.getApplicationLabel(
                packageManager.getApplicationInfo(notificationEvent.packageName, 0)).toString()
        } catch (_: Exception) { notificationEvent.packageName }
        val readSender = AppSettings.enabled(this, AppSettings.READ_SENDER)
        val readContent = AppSettings.enabled(this, AppSettings.READ_CONTENT)
        // Default formatter enforces the same OTP, hidden-content and empty-message guards
        // for custom templates, so a template cannot bypass privacy filtering.
        val fallback = MessageFormatter.format(notificationEvent.packageName, title, body,
            appLabel = appLabel, readSender = readSender,
            readContent = readContent) ?: return
        val template = AppSettings.template(this, notificationEvent.packageName)
        val text = if (template.isNullOrBlank() || !readContent) fallback else
            NotificationTemplates.render(template,
                sender = if (readSender) title.orEmpty() else "Có người",
                appName = appLabel,
                title = if (readSender) title.orEmpty() else "Thông báo mới",
                content = body.orEmpty())
        if (text.isBlank()) return
        // Existing reject/OTP checks have already run on the original content.
        // These rules only transform the spoken wording, never the notification.
        // First remove unwanted segments, then pronounce aliases in the remainder.
        val spokenText=SpokenWordReplacements.apply(
            SpeechTextRules.apply(text,AppSettings.speechReplaceRules(this)),
            AppSettings.wordReplacementRules(this))

        val now = System.currentTimeMillis()
        val dedupeKey = notificationEvent.packageName + ":" + notificationEvent.key + ":" + spokenText
        if ((recent[dedupeKey] ?: 0L) > now - HotUpdate.parameter(this,30)*1000L) return
        recent[dedupeKey] = now
        if (recent.size > 200) {
            val old = recent.filterValues { it < now - 60_000L }.keys
            old.forEach { recent.remove(it) }
            if (recent.size > 200) recent.clear()
        }
        NotificationHistory.append(this, appLabel, spokenText)
        SpeechController.say(this, spokenText)
    }
}
