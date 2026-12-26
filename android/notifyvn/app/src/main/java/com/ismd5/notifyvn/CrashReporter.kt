package com.ismd5.notifyvn

import android.content.Context

/** Local-only error diagnostics, capped to avoid leaking large notification payloads. */
object CrashReporter {
    private const val STORE = "notifyvn_diagnostics"
    private const val KEY = "last_crash"
    fun record(context: Context, tag: String, error: Throwable) {
        try {
            val message = java.text.SimpleDateFormat("HH:mm:ss dd/MM/yyyy",
                java.util.Locale.getDefault()).format(java.util.Date()) +
                " [" + tag + "] " +
                error.javaClass.simpleName + "\n" + error.stackTrace.take(12).joinToString("\n")
            context.getSharedPreferences(STORE,Context.MODE_PRIVATE)
                .edit().putString(KEY,message).apply()
        } catch (_: Exception) { }
    }
    fun latest(context: Context): String =
        context.getSharedPreferences(STORE,Context.MODE_PRIVATE).getString(KEY,"") ?: ""
    fun clear(context: Context) {
        context.getSharedPreferences(STORE,Context.MODE_PRIVATE)
            .edit().remove(KEY).apply()
    }
}
