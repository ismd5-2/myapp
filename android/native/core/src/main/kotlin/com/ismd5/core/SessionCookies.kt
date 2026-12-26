package com.ismd5.core

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

/** Shared by HTTP and Socket.IO. A restored device proof stays dormant until /me identifies its owner. */
internal class SessionCookies(private val origin: HttpUrl) : CookieJar {
    private val values = mutableMapOf<String, Cookie>()
    private var language = "vi"
    private var owner: String? = null
    private var device: Cookie? = null
    private val production = "__Host-auth_token"
    private val legacy = "auth_token"
    private val proof = Regex("[a-f0-9]{64}")
    private val deviceName = Regex("admin_device_[a-f0-9]{24}")
    private fun current(cookie: Cookie?) = cookie != null && cookie.value.isNotEmpty() &&
        cookie.expiresAt > System.currentTimeMillis()
    private fun sameOrigin(url: HttpUrl) = url.scheme == "https" && url.scheme == origin.scheme &&
        url.host == origin.host && url.port == origin.port
    private fun scoped(c: Cookie) = c.secure && c.hostOnly && c.domain == origin.host &&
        c.path == "/" && c.value.length <= 4096
    @Synchronized fun language(value: String) { require(value in setOf("vi", "en")); language = value }
    @Synchronized fun clearSession() {
        values.remove(production)
        values.remove(legacy)
        owner = null
        device = null
    }
    @Synchronized fun bindAccount(userId: String) {
        owner = "admin_device_$userId"
        if (device?.name != owner) device = null
    }
    @Synchronized fun forgetProof() { device = null }
    @Synchronized fun csrf() = values["csrf_token"]?.takeIf(::current)?.value
    @Synchronized override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (!sameOrigin(url)) return
        for (c in cookies) {
            if (!scoped(c)) continue
            when (c.name) {
                production, legacy -> {
                    if (!c.httpOnly) continue
                    if (!current(c)) {
                        if (c.name == production || !current(values[production])) clearSession()
                        continue
                    }
                    if (c.name == legacy && current(values[production])) continue
                    if (c.name == production) values.remove(legacy)
                    values[c.name] = c
                }
                "csrf_token", "maintenance_admin" -> {
                    if (current(c)) values[c.name] = c else values.remove(c.name)
                }
                owner -> if (c.httpOnly && deviceName.matches(c.name)) {
                    device = c.takeIf { current(it) && proof.matches(it.value) }
                }
            }
        }
    }
    @Synchronized fun persistent(): ByteArray? {
        val session = (values[production] ?: values[legacy])?.takeIf { current(it) && it.persistent } ?: return null
        val trusted = device?.takeIf { it.name == owner && current(it) && it.persistent }
        return listOfNotNull("v2 $origin", session.toString(), trusted?.toString()).joinToString("\n")
            .toByteArray(Charsets.UTF_8)
    }
    @Synchronized fun restore(bytes: ByteArray) {
        if (bytes.size !in 1..8192) throw ProtocolFailure()
        val lines = bytes.toString(Charsets.UTF_8).split('\n')
        // v1 stored only the legacy session cookie.
        if (lines.size != 1 && (lines.size !in 2..3 || lines.first() != "v2 $origin")) throw ProtocolFailure()
        val session = Cookie.parse(origin, if (lines.size == 1) lines.first() else lines[1]) ?: throw ProtocolFailure()
        if (session.name !in setOf(legacy, production) || !session.persistent || !session.httpOnly ||
            !scoped(session) || !current(session)) throw ProtocolFailure()
        clearSession()
        values[session.name] = session
        if (lines.size == 3) device = Cookie.parse(origin, lines[2])?.takeIf {
            deviceName.matches(it.name) && it.persistent && it.httpOnly && scoped(it) && current(it) && proof.matches(it.value)
        }
    }
    @Synchronized override fun loadForRequest(url: HttpUrl): List<Cookie> {
        if (!sameOrigin(url)) return emptyList()
        values.entries.removeAll { !current(it.value) }
        val lang = Cookie.Builder().name("lang").value(language).hostOnlyDomain(origin.host).path("/").secure().build()
        val session = values[production] ?: values[legacy]
        val trusted = device?.takeIf { session != null && it.name == owner && current(it) && it.matches(url) }
        return values.values.filter { it.matches(url) } + listOfNotNull(trusted, lang)
    }
}
