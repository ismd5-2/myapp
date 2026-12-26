package com.ismd5.notifyvn

import android.app.Notification
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.service.notification.StatusBarNotification
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Base64

/** Process-local and independent of the listener lifetime. Never retain the notification or its text. */
internal class NotificationDeduplicator(private val clock: () -> Long = SystemClock::elapsedRealtime) {
    private data class Seen(val at: Long, val record: String)
    private val recent = LinkedHashMap<String, Seen>()

    private companion object {
        const val CAPACITY = 200
        const val MAX_AGE_MS = 60_000L
        const val BURST_MS = 2_000L
        const val LONG_TEXT = 80
        val spaces = Regex("[\\s\\p{Z}]+")
        val invisible = Regex("[\\u200B\\u200E\\u200F\\uFEFF]")
    }

    private fun normalize(value: String) = Normalizer.normalize(value, Normalizer.Form.NFC)
        .replace(invisible, "").replace(spaces, " ").trim()

    private fun fingerprint(vararg fields: String): String {
        val hash = MessageDigest.getInstance("SHA-256")
        for (field in fields) {
            val bytes = field.toByteArray()
            hash.update(bytes.size.toString().toByteArray())
            hash.update(':'.code.toByte())
            hash.update(bytes)
        }
        return Base64.getEncoder().encodeToString(hash.digest())
    }

    // A message timestamp belongs to the conversation. Android's postTime changes on a repost.
    private fun latestMessage(bundle: Bundle?): Pair<Long, String>? = runCatching {
        if (bundle == null) return null
        if (Build.VERSION.SDK_INT >= 30) {
            val last = Notification.MessagingStyle.Message.getMessagesFromBundleArray(arrayOf(bundle))
                .lastOrNull() ?: return null
            last.timestamp to (last.senderPerson?.key ?: last.senderPerson?.name?.toString().orEmpty())
        } else {
            bundle.getLong("time") to bundle.getCharSequence("sender")?.toString().orEmpty()
        }
    }.getOrNull()?.takeIf { it.first > 0 }

    fun accept(event: StatusBarNotification, title: String?, body: String, lastMessage: Bundle?,
               windowSeconds: Int?): Boolean {
        val source = event.notification
        val message = latestMessage(lastMessage)
        val content = normalize(body)
        // Hash original fields, not the shortened, hidden, or template-generated speech.
        val id = fingerprint(event.packageName, event.user.toString(), source.channelId.orEmpty(),
            source.shortcutId.orEmpty(), normalize(title.orEmpty()), content,
            message?.first?.toString().orEmpty(), message?.second.orEmpty())
        val record = fingerprint(event.key)
        val strong = message != null || content.length >= LONG_TEXT
        val window = (windowSeconds ?: if (strong) 60 else 30).coerceIn(15, 60) * 1000L
        synchronized(recent) {
            val now = clock()
            // Insertion order is the order of acceptance. An ignored repost cannot keep a key alive.
            val entries = recent.entries.iterator()
            while (entries.hasNext()) {
                if (now - entries.next().value.at < MAX_AGE_MS) break
                entries.remove()
            }
            val previous = recent[id]
            if (previous != null) {
                // Short replies without a message timestamp need a much narrower cross-ID window.
                val brief = !strong && previous.record != record
                val limit = if (brief) BURST_MS else window
                if (now - previous.at in 0L until limit) return false
                recent.remove(id)
            }
            if (recent.size >= CAPACITY) recent.remove(recent.keys.first())
            recent[id] = Seen(now, record)
            return true
        }
    }
}
