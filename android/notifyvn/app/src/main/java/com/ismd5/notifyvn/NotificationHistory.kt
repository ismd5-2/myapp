package com.ismd5.notifyvn

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class ReadHistory(val time: Long, val app: String, val text: String)

/** Translate only old generated prefixes, leaving saved data and message bodies intact. */
internal fun ReadHistory.forDisplay(): ReadHistory {
    if (app != "QuangIT") return this
    val line = when {
        text.startsWith("QuangIT. ") -> "Máy chủ. " + text.removePrefix("QuangIT. ")
        text.startsWith("Thông báo từ QuangIT: ") -> "Thông báo từ Máy chủ: " +
            text.removePrefix("Thông báo từ QuangIT: ")
        text == "Bạn có thông báo mới qua QuangIT." -> "Bạn có thông báo mới qua Máy chủ."
        else -> text
    }
    return copy(app = "Máy chủ", text = line)
}

object NotificationHistory {
    private const val STORE = "notifyvn_history"
    private const val LIST = "entries"
    private const val MAX = 100

    @Synchronized
    fun entries(context: Context): List<ReadHistory> {
        val raw = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
            .getString(LIST, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                ReadHistory(o.optLong("time"), o.optString("app"), o.optString("text"))
            }
        } catch (_: Exception) { emptyList() }
    }

    @Synchronized
    fun append(context: Context, app: String, spokenText: String) {
        if (!AppSettings.enabled(context, AppSettings.HISTORY_ENABLED, false)) return
        val clean = spokenText.trim().take(500)
        if (clean.isBlank()) return
        val list = listOf(ReadHistory(System.currentTimeMillis(), app.take(120), clean)) +
            entries(context).take(MAX - 1)
        val out = JSONArray()
        list.forEach { item ->
            out.put(JSONObject()
                .put("time", item.time).put("app", item.app).put("text", item.text))
        }
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
            .edit().putString(LIST, out.toString()).apply()
    }

    @Synchronized
    fun clear(context: Context) {
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().remove(LIST).apply()
    }
}
