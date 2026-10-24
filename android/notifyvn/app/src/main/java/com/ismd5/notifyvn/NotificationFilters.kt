package com.ismd5.notifyvn

import java.text.Normalizer
import java.util.Locale

/** Apply BEFORE formatting/speaking/saving history, including notification title and extras. */
object NotificationFilters {
    private fun normalize(s: String): String = Normalizer.normalize(
        s.replace('đ', 'd').replace('Đ', 'D'), Normalizer.Form.NFD
    ).replace(Regex("\\p{M}+"), "").lowercase(Locale.ROOT)
        .replace(Regex("\\s+"), " ").trim()

    fun keywords(input: String): List<String> = input
        .split('\n', ',', ';')
        .map { it.trim() }.filter { it.isNotBlank() }
        .distinctBy { normalize(it) }.take(100)

    /** Recognizable persistent/overlay notices, not real message contents. */
    fun isSystemNoise(category: String?, flags: Int): Boolean {
        val foreground = (flags and android.app.Notification.FLAG_FOREGROUND_SERVICE)!=0
        val ongoing = (flags and android.app.Notification.FLAG_ONGOING_EVENT)!=0
        return (foreground || ongoing) && category in setOf(
            android.app.Notification.CATEGORY_SERVICE,
            android.app.Notification.CATEGORY_PROGRESS,
            android.app.Notification.CATEGORY_STATUS,
            android.app.Notification.CATEGORY_SYSTEM
        )
    }

    fun matches(keywords: Collection<String>, vararg portions: String?): Boolean {
        val texts = portions.filterNotNull().map(::normalize).filter { it.isNotEmpty() }
        return texts.isNotEmpty() && keywords.any {
            val word = normalize(it)
            word.isNotEmpty() && texts.any { portion -> portion.contains(word) }
        }
    }
}
