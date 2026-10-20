package com.ismd5.agent

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

/** Opt-in allowlist before extraction; a bounded RAM queue, explicit ACK, no disk notification cache. */
object NotificationRelay {
    private var allowed = emptySet<String>()
    private var enabled = false
    private var binding = ""
    private val pending = LinkedHashMap<String, JSONObject>()
    private val seen = LinkedHashSet<String>()
    @Volatile var listenerConnected = false
    @Synchronized fun configure(config: AgentConfig) {
        val next = hash(config.origin + "\n" + config.token)
        if (!config.notificationsEnabled || binding != next) { pending.clear(); seen.clear() }
        allowed = config.notificationPackages.toSet(); enabled = config.notificationsEnabled; binding = next
        val iterator = pending.entries.iterator()
        while (iterator.hasNext()) if (iterator.next().value.optString("packageName") !in allowed) iterator.remove()
    }
    @Synchronized fun accepts(pkg: String) = enabled && listenerConnected && pkg in allowed
    @Synchronized fun offer(pkg: String, app: String, key: String, postedAt: Long, title: String, text: String) {
        if (!accepts(pkg)) return
        val fingerprint = hash(listOf(pkg,key,postedAt.toString(),title,text).joinToString("\u0000"))
        if (!seen.add(fingerprint)) return
        while (seen.size > 500) seen.remove(seen.first())
        val id = UUID.randomUUID().toString()
        pending[id] = JSONObject().put("eventId",id).put("packageName",pkg).put("appName",app.take(160))
            .put("postedAt",postedAt).put("title",title.take(300)).put("text",text.take(4000))
        while (pending.size > 200) pending.remove(pending.keys.first())
    }
    @Synchronized fun batch(origin: String, token: String): JSONObject? {
        if (!enabled || !listenerConnected || pending.isEmpty() || binding != hash(origin + "\n" + token)) return null
        return JSONObject().put("packages",JSONArray(allowed.sorted())).put("events",JSONArray(pending.values.take(20)))
    }
    @Synchronized fun acknowledge(ids: List<String>) { ids.forEach { pending.remove(it) } }
    @Synchronized fun pause() { listenerConnected = false; pending.clear() }
    @Synchronized fun queued() = pending.size
    private fun hash(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}
