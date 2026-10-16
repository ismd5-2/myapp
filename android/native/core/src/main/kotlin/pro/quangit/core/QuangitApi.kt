package pro.quangit.core

import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl

// One process-local jar, never the browser jar. A2 must add a reviewed encrypted session vault.
internal class SessionCookies(private val origin: HttpUrl) : CookieJar {
    private val values = mutableMapOf<String, Cookie>()
    private var language = "vi"
    @Synchronized fun language(value: String) { require(value in setOf("vi", "en")); language = value }
    @Synchronized fun clearSession() { values.remove("auth_token") }
    @Synchronized fun csrf(): String? = values["csrf_token"]?.takeIf { it.expiresAt > System.currentTimeMillis() }?.value
    private fun sameOrigin(url: HttpUrl) = url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    @Synchronized override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (!sameOrigin(url)) return
        for (cookie in cookies) {
            if (cookie.name !in setOf("auth_token", "csrf_token") || !cookie.secure ||
                !cookie.hostOnly || cookie.domain != origin.host || cookie.path != "/" || cookie.value.length > 4096) continue
            if (cookie.expiresAt <= System.currentTimeMillis()) values.remove(cookie.name)
            else values[cookie.name] = cookie
        }
    }
    @Synchronized override fun loadForRequest(url: HttpUrl): List<Cookie> {
        if (!sameOrigin(url)) return emptyList()
        values.entries.removeAll { it.value.expiresAt <= System.currentTimeMillis() }
        val lang = Cookie.Builder().name("lang").value(language).hostOnlyDomain(origin.host).path("/").secure().build()
        return values.values.filter { it.matches(url) } + lang
    }
}

class QuangitApi internal constructor(origin: String, baseClient: OkHttpClient) {
    constructor() : this("https://quangit.pro/", OkHttpClient())

    private val base = origin.toHttpUrl().also {
        require(it.scheme == "https" && it.username.isEmpty() && it.password.isEmpty() &&
            it.encodedPath == "/" && it.query == null && it.fragment == null)
    }
    private val cookies = SessionCookies(base)
    private val client = baseClient.newBuilder().cookieJar(cookies).cache(null)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS).build()

    private fun get(path: String): JsonObject {
        val request = Request.Builder().url(base.newBuilder().encodedPath(path).build())
            .header("Accept", "application/json").header("Cache-Control", "no-store").build()
        client.newCall(request).execute().use { response ->
            if (response.code in 300..399) throw ProtocolFailure()
            val body = response.body ?: throw ProtocolFailure()
            val type = body.contentType()
            if (type?.type != "application" || type.subtype != "json") throw ProtocolFailure()
            if (body.contentLength() > MAX_BYTES) throw ProtocolFailure()
            val bytes = body.byteStream().use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (out.size() + count > MAX_BYTES) throw ProtocolFailure()
                    out.write(buffer, 0, count)
                }
                out.toByteArray()
            }
            val text = try {
                Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
            } catch (_: Exception) { throw ProtocolFailure() }
            return envelope(response.code, text)
        }
    }

    // Read-only foundation. No login, logout, registration, reset or automatic retry in A1.
    @Synchronized fun bootstrap(language: String): Bootstrap {
        cookies.language(language)
        try {
            val csrf = get("/api/system/csrf-token").text("csrfToken")
            if (csrf.isBlank() || csrf != cookies.csrf()) throw ProtocolFailure()
            val methods = get("/api/auth/login/methods").let {
                LoginMethods(it.flag("google"), it.flag("facebook"), it.flag("telegram"), it.flag("captcha"), it.flag("captchaRequired"))
            }
            val me = try { get("/api/auth/me") } catch (error: HttpFailure) {
                if (error.code != 401) throw error
                cookies.clearSession()
                return Bootstrap(methods, SessionSnapshot.Guest)
            }
            val user = me.obj("user")
            val userId = user.text("_id").takeIf { it.isNotBlank() } ?: throw ProtocolFailure()
            if (!user.flag("active") || !user.obj("permissions").flag("login")) throw ProtocolFailure()
            if (user.obj("accountControl").flag("forcePasswordChange"))
                return Bootstrap(methods, SessionSnapshot.PasswordChangeRequired)
            val admin = try {
                val data = get("/api/admin/permissions")
                val list = data["allowed"] as? JsonArray ?: throw ProtocolFailure()
                val grants = list.map {
                    val value = (it as? JsonPrimitive)?.takeIf { v -> v.isString }?.content ?: throw ProtocolFailure()
                    if (value != "*" && !GRANT.matches(value)) throw ProtocolFailure()
                    value
                }.toSet()
                AdminAccess(grants.isNotEmpty(), grants)
            } catch (error: HttpFailure) {
                if (error.code != 403) throw error
                AdminAccess(false, emptySet())
            }
            return Bootstrap(methods, SessionSnapshot.Verified(userId, admin))
        } catch (error: Exception) {
            cookies.clearSession()
            throw error
        }
    }

    companion object {
        private const val MAX_BYTES = 262144
        private val GRANT = Regex("[a-z][a-z0-9_.-]{1,80}")
    }
}
