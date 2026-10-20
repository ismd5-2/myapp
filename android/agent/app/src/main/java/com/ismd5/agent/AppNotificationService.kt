package com.ismd5.agent

import android.app.Notification
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class AppNotificationService : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        runCatching { AgentConfigStore(this).load() }.onSuccess { NotificationRelay.configure(it) }
        NotificationRelay.listenerConnected = true
        status()
    }
    override fun onListenerDisconnected() { NotificationRelay.pause(); status(); super.onListenerDisconnected() }
    override fun onDestroy() { NotificationRelay.pause(); super.onDestroy() }
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName == packageName || !NotificationRelay.accepts(sbn.packageName)) return
        val n = sbn.notification ?: return
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        // Use only public text Android exposes; no actions, intents, attachments or OTP-redaction bypass.
        val title = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = (n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: n.extras.getCharSequence(Notification.EXTRA_TEXT))?.toString().orEmpty()
        val label = runCatching { packageManager.getApplicationInfo(sbn.packageName, 0).loadLabel(packageManager).toString() }.getOrDefault(sbn.packageName)
        NotificationRelay.offer(sbn.packageName,label,sbn.key,sbn.postTime,title,text)
    }
    private fun status() { sendBroadcast(Intent(AgentService.ACTION_STATUS).setPackage(packageName).putExtra("source","notifications")) }
}
