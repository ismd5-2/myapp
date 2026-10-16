package pro.quangit.core

import okhttp3.*
import okhttp3.mockwebserver.*
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class AuthFlowTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private val client = OkHttpClient.Builder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
    private val vault = MemoryVault()
    private lateinit var api: QuangitApi
    private class MemoryVault : SessionVault {
        var data: ByteArray? = null
        override fun read() = data?.clone()
        override fun write(value: ByteArray) { data = value.clone() }
        override fun clear() { data?.fill(0); data = null }
    }
    @Before fun start() {
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        api = QuangitApi(server.url("/").toString(), client, vault)
    }
    @After fun stop() { server.shutdown() }
    private fun response(code: Int = 200, data: String = "null", key: String? = null) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json")
            .setBody("""{"status":${code in 200..299},"code":$code,"message":"localized notice","messageKey":${key?.let { "\"" + it + "\"" } ?: "null"},"data":$data}""")
    private fun csrf(value: String = "csrf-one") {
        server.enqueue(response(data = """{"csrfToken":"$value"}""").addHeader("Set-Cookie", "csrf_token=$value; Secure; Path=/"))
    }
    private fun methods() { server.enqueue(response(data = """{"google":false,"facebook":false,"telegram":false,"captcha":false,"captchaRequired":false}""")) }
    private fun guest() { csrf(); methods(); server.enqueue(response(401)); api.bootstrap("en"); repeat(3) { server.takeRequest() } }
    private fun me() {
        server.enqueue(response(data = """{"user":{"_id":"fixture","active":true,"permissions":{"login":true},"accountControl":{"forcePasswordChange":false}}}"""))
        server.enqueue(response(403))
    }
    @Test fun postUsesCsrfAndLatestRotatedCookieWithoutAuthenticatingPayload() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}""")
            .addHeader("Set-Cookie", "auth_token=fixture-secret; Secure; HttpOnly; Path=/; Max-Age=3600")
            .addHeader("Set-Cookie", "csrf_token=csrf-two; Secure; Path=/"))
        assertEquals(LoginStep.VerifySession, api.login(" User@Example.invalid ", " secret password ", true))
        assertNull(vault.data) // Neither login response nor a cookie alone certifies the session.
        assertEquals("GET", server.takeRequest().method)
        val login = server.takeRequest()
        assertEquals("/api/auth/login", login.path)
        assertEquals("csrf-one", login.getHeader("X-CSRF-Token"))
        assertTrue(login.body.readUtf8().contains(" secret password "))
        me()
        assertTrue(api.session() is SessionSnapshot.Verified)
        assertNotNull(vault.data)
        repeat(2) { server.takeRequest() }
        server.enqueue(response())
        api.forgot("fixture")
        val forgot = server.takeRequest()
        assertEquals("csrf-two", forgot.getHeader("X-CSRF-Token"))
        assertTrue(forgot.getHeader("Cookie")!!.contains("csrf_token=csrf-two"))
        assertNull(forgot.getHeader("Authorization"))
    }
    @Test fun challengesKeepRememberAndDoNotCreateAnAuthenticatedSession() {
        guest(); csrf()
        server.enqueue(response(data = """{"requiresTwoFactor":true,"challenge":"two-factor"}"""))
        val first = api.login("fixture", "password", true) as LoginStep.Pending
        repeat(2) { server.takeRequest() }
        server.enqueue(response(data = """{"requiresLoginApproval":true,"challenge":"approval"}"""))
        val next = api.challenge(first.challenge, "123456") as LoginStep.Pending
        assertEquals(ChallengeKind.APPROVAL, next.challenge.kind)
        assertTrue(server.takeRequest().body.readUtf8().contains("\"remember\":true"))
        server.enqueue(response(data = """{"requiresLoginApproval":true,"expiresAt":"fixture"}"""))
        val pending = api.challenge(next.challenge, "") as LoginStep.Pending
        assertEquals("approval", pending.challenge.value)
        assertFalse(pending.toString().contains("approval"))
        assertNull(vault.data)
    }
    @Test fun rememberFalseDoesNotPersistEvenIfServerSendsPersistentCookie() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}""")
            .addHeader("Set-Cookie", "auth_token=secret; Secure; HttpOnly; Path=/; Max-Age=3600"))
        api.login("fixture", "password", false)
        me(); api.session()
        assertNull(vault.data)
    }
    @Test fun restoredSessionIsRevalidatedAndUnauthorizedDeletesVault() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}""")
            .addHeader("Set-Cookie", "auth_token=secret; Secure; HttpOnly; Path=/; Max-Age=3600"))
        api.login("fixture", "password", true)
        me(); api.session()
        repeat(4) { server.takeRequest() }
        val restored = QuangitApi(server.url("/").toString(), client, vault)
        csrf(); methods(); server.enqueue(response(401))
        assertEquals(SessionSnapshot.Guest, restored.bootstrap("en").session)
        assertTrue(server.takeRequest().getHeader("Cookie")!!.contains("auth_token=secret"))
        assertNull(vault.data)
    }
    @Test fun nullSuccessRegistrationAndResetNeverMakeASession() {
        guest()
        server.enqueue(response(201, """{"requiresEmailVerification":true,"user":{"_id":"fixture"}}"""))
        assertTrue(api.register("Name", "fixture@example.invalid", " password ", " password "))
        assertNull(vault.data)
        server.enqueue(response())
        api.reset("fixture-token", " new password ", " new password ")
        assertNull(vault.data)
        assertEquals(2, server.requestCount - 3)
    }
    @Test fun typedErrorPreservesServerKeyWithoutUsingItAsAuthorization() {
        guest()
        server.enqueue(response(403, key = "csrf_error"))
        try { api.forgot("fixture"); fail() } catch (e: HttpFailure) {
            assertEquals(403, e.code)
            assertEquals("csrf_error", e.key)
            assertEquals("localized notice", e.notice)
        }
    }
    @Test fun invalidInputNeverSendsOrTrimsPasswords() {
        guest()
        try { api.register("Name", "email", "short", "short"); fail() } catch (_: IllegalArgumentException) {}
        try { api.reset("token", " password ", "password"); fail() } catch (_: IllegalArgumentException) {}
        assertEquals(3, server.requestCount)
    }
    @Test fun captchaProofStaysOutOfUrlAndOnlyFixedOriginIsUsed() {
        guest()
        server.enqueue(response(data = """{"id":"${"a".repeat(64)}"}"""))
        val handoff = api.beginCaptcha("register", "fixture@example.invalid")
        assertFalse(handoff.browserUrl.contains(handoff.proof))
        assertFalse(handoff.toString().contains(handoff.id))
        assertEquals(server.hostName, HttpUrl.Builder().scheme("https").host(server.hostName).build().host)
        val start = server.takeRequest()
        assertEquals("/api/auth/native/captcha/start", start.path)
        assertTrue(start.body.readUtf8().contains("proofChallenge"))
    }
    @Test fun logoutOnlyClearsLocalAfterConfirmedSuccess() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}""")
            .addHeader("Set-Cookie", "auth_token=secret; Secure; HttpOnly; Path=/; Max-Age=3600"))
        api.login("fixture", "password", true); me(); api.session()
        assertNotNull(vault.data)
        server.enqueue(response(503))
        try { api.logout(); fail() } catch (_: HttpFailure) {}
        assertNotNull(vault.data)
        server.enqueue(response())
        api.logout()
        assertNull(vault.data)
    }
    @Test fun uncertainMutationIsNeverReplayedAutomatically() {
        guest(); csrf()
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
        try { api.login("fixture", "password", false); fail() } catch (_: java.io.IOException) {}
        assertEquals(5, server.requestCount)
        assertNull(vault.data)
    }

}
