package com.ismd5.core

import kotlinx.serialization.json.*

data class NativeOperation(val type: String, val id: String, val title: String, val status: String,
    val progress: Int?, val startedAt: String?, val finishedAt: String?, val attempts: Int?) {
    companion object {
        private val kinds = setOf("incident", "task", "job", "repair", "attempt", "backup")
        fun validId(type: String, id: String) = type in kinds &&
            if (type == "backup") Regex("^[0-9T.Z-]{10,64}$").matches(id) else Regex("^[a-f0-9]{24}$").matches(id)
        fun from(data: JsonObject, type: String, id: String): NativeOperation {
            fun text(key: String, limit: Int = 180): String? = data[key]?.let {
                (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.take(limit)
            }
            if (!validId(type, id) || text("type") != type || text("id") != id) throw ProtocolFailure()
            val status = text("status", 40) ?: "unknown"
            if (!Regex("^[a-z_]{1,40}$").matches(status)) throw ProtocolFailure()
            return NativeOperation(type, id, text("title") ?: id, status,
                (data["progress"] as? JsonPrimitive)?.intOrNull?.coerceIn(0, 100),
                text("startedAt", 40), text("finishedAt", 40),
                (data["attempts"] as? JsonPrimitive)?.intOrNull?.coerceAtLeast(0))
        }
    }
}
