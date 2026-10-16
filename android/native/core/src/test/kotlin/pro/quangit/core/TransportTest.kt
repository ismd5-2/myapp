package pro.quangit.core

import java.util.concurrent.TimeUnit
import okhttp3.*
import okhttp3.mockwebserver.*
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class TransportTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: QuangitApi
    @Before fun start() {
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.start()
        val client = OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager).build()
        api = QuangitApi(server.url("/").toString(), client)
    }
    @After fun stop() { server.shutdown() }
    private fun response(code: Int = 200, data: String = "{}", status: Boolean = code in 200..299) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json")
            .setBody("""{"status":$status,"code":$code,"message":"fixture","data":$data}""")
    private fun csrf(cookie: String = "csrf_token=fixture-csrf; Secure; Path=/") {
        server.enqueue(response(data = """{"csrfToken":"fixture-csrf"}""").addHeader("Set-Cookie", cookie))
    }
    private fun methods() {
        server.enqueue(response(data = """{"google":false,"facebook":false,"telegram":true,"captcha":true,"captchaRequired":false}"""))
    }
    private fun me(force: Boolean = false) {
        server.enqueue(response(data = """{"user":{"_id":"user-fixture","active":true,"permissions":{"login":true},"accountControl":{"forcePasswordChange":$force}}}"""))
    }
    private inline fun <reified T: Throwable> fails(block: () -> Unit): T {
        try { block() } catch (error: Throwable) {
            if (error is T) return error
            throw error
        }
        throw AssertionError("Expected " + T::class.java.simpleName)
    }
    @Test fun guestBootstrapCarriesSameOriginCookieAndRequestedLanguage() {
        csrf(); methods(); server.enqueue(response(401, "null", false))
        val result = api.bootstrap("en")
        assertEquals(SessionSnapshot.Guest, result.session)
        assertTrue(result.methods.captcha)
        val first = server.takeRequest()
        assertEquals("/api/system/csrf-token", first.path)
        assertEquals("application/json", first.getHeader("Accept"))
        assertTrue(first.getHeader("Cookie")!!.contains("lang=en"))
        assertTrue(server.takeRequest().getHeader("Cookie")!!.contains("csrf_token=fixture-csrf"))
        assertEquals("/api/auth/me", server.takeRequest().path)
    }
    @Test fun validMeStillRequiresServerPermissions() {
        csrf(); methods(); me()
        server.enqueue(response(data = """{"allowed":["users.write"],"roles":[{"name":"ignored"}]}"""))
        val session = api.bootstrap("vi").session as SessionSnapshot.Verified
        assertTrue(session.admin.can("users.read"))
        assertFalse(session.admin.can("settings.read"))
        repeat(3) { server.takeRequest() }
        assertEquals("/api/admin/permissions", server.takeRequest().path)
    }
    @Test fun ordinaryUserForbiddenPermissionsDoNotOpenAdmin() {
        csrf(); methods(); me(); server.enqueue(response(403, "null", false))
        val session = api.bootstrap("vi").session as SessionSnapshot.Verified
        assertFalse(session.admin.available)
    }
    @Test fun forcedPasswordChangeSkipsAdminRequests() {
        csrf(); methods(); me(true)
        assertEquals(SessionSnapshot.PasswordChangeRequired, api.bootstrap("vi").session)
        assertEquals(3, server.requestCount)
    }
    @Test fun accountDeniedAndRevokedDuringBootstrapAreNotGuestSuccess() {
        csrf(); methods(); server.enqueue(response(423, "null", false))
        assertEquals(423, fails<HttpFailure> { api.bootstrap("vi") }.code)
        csrf(); methods(); me(); server.enqueue(response(401, "null", false))
        assertEquals(401, fails<HttpFailure> { api.bootstrap("vi") }.code)
    }
    @Test fun csrfBodyAndCookieMustMatchAndCookieMustBeSecure() {
        csrf("csrf_token=other; Secure; Path=/")
        fails<ProtocolFailure> { api.bootstrap("vi") }
        csrf("csrf_token=fixture-csrf; Path=/")
        fails<ProtocolFailure> { api.bootstrap("vi") }
        assertEquals(2, server.requestCount)
    }
    @Test fun redirectIsNotFollowed() {
        server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "https://evil.invalid/"))
        fails<ProtocolFailure> { api.bootstrap("vi") }
        assertEquals(1, server.requestCount)
    }
    @Test fun htmlOversizeAndMalformedUtf8FailClosed() {
        server.enqueue(MockResponse().setHeader("Content-Type", "text/html").setBody("<html>login</html>"))
        fails<ProtocolFailure> { api.bootstrap("vi") }
        server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("x".repeat(262145)))
        fails<ProtocolFailure> { api.bootstrap("vi") }
        server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody(okio.Buffer().write(byteArrayOf(0xc3.toByte(), 0x28))))
        fails<ProtocolFailure> { api.bootstrap("vi") }
    }
    @Test fun tlsTrustIsNotDisabled() {
        val untrusted = QuangitApi(server.url("/").toString(), OkHttpClient())
        fails<javax.net.ssl.SSLHandshakeException> { untrusted.bootstrap("vi") }
    }
    @Test fun invalidOriginAndLanguageAreRejectedBeforeNetwork() {
        for (url in listOf("http://localhost/", "https://user:pass@localhost/", "https://localhost/subpath", "https://localhost/?x=1"))
            fails<IllegalArgumentException> { QuangitApi(url, OkHttpClient()) }
        fails<IllegalArgumentException> { api.bootstrap("xx") }
        assertEquals(0, server.requestCount)
    }
    @Test fun cookieJarRejectsDomainCookiesAndNeverSendsToOtherOrigin() {
        val origin = server.url("/")
        val jar = SessionCookies(origin)
        jar.saveFromResponse(origin, listOf(Cookie.Builder().name("auth_token").value("private-fixture")
            .domain("localhost").secure().path("/").build()))
        assertFalse(jar.loadForRequest(origin).any { it.name == "auth_token" })
        jar.saveFromResponse(origin, listOf(Cookie.Builder().name("auth_token").value("private-fixture")
            .hostOnlyDomain("localhost").secure().path("/").build()))
        assertTrue(jar.loadForRequest(origin).any { it.name == "auth_token" })
        assertTrue(jar.loadForRequest(origin.newBuilder().host("other.invalid").build()).isEmpty())
        assertTrue(jar.loadForRequest(origin.newBuilder().port(origin.port + 1).build()).isEmpty())
        jar.clearSession()
        assertFalse(jar.loadForRequest(origin).any { it.name == "auth_token" })
    }
}
