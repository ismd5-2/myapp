package com.ismd5.core

import kotlinx.serialization.json.*
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class AdminUsersTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val id = "507f1f77bcf86cd799439011"
    private fun data(value: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"ok","data":$value}""")
    private fun row() = """{"_id":"$id","name":"Demo User","email":"demo@example.org","role":"user","status":"active","active":true,"password":"DO_NOT_COPY","settings":{"f2a":{"secret":"SECRET"}}}"""
    private fun activity() = """{"lastLoginAt":"2026-10-17T10:00:00Z","lastSeenAt":"2026-10-17T10:05:00Z","lastLoginIp":"203.0.113.8","lastPath":"/shop","twoFactor":{"active":true,"enrolled":true},"browser":{"raw":"DO_NOT_COPY"},"lastLoginUserAgent":"SECRET"}"""
    @Before fun start() {
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.start()
        api = NativeApi(server.url("/").toString(),
            OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager).build())
    }
    @After fun stop() { server.shutdown() }

    @Test fun usersPageSearchIsEscapedPagedAndReadOnly() {
        server.enqueue(data("""{"total":21,"items":[""" + row() + """],"summary":{"admins":1},"privateKey":"SECRET"}"""))
        val result = api.adminContent(AdminSection.USERS, 1, "name+@example.org")
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/admin/users", req.requestUrl!!.encodedPath)
        assertEquals("1", req.requestUrl!!.queryParameter("page"))
        assertEquals("20", req.requestUrl!!.queryParameter("limit"))
        assertEquals("name+@example.org", req.requestUrl!!.queryParameter("q"))
        assertNull(req.getHeader("X-CSRF-Token"))
        assertTrue(result.hasNext)
        assertEquals("Demo User", result.users.single().name)
        assertEquals(id, result.users.single().id)
        assertEquals("demo@example.org", result.users.single().email)
        assertFalse(result.toString().contains("DO_NOT_COPY"))
        assertFalse(result.toString().contains("SECRET"))
    }

    @Test fun userActivityOnlyProjectsWhitelistedFieldsWithoutCredentials() {
        server.enqueue(data(activity()))
        val result = api.adminUserActivity(id)
        assertEquals("203.0.113.8", result.lastLoginIp)
        assertEquals("/shop", result.lastPath)
        assertTrue(result.twoFactorActive)
        assertTrue(result.twoFactorEnrolled)
        assertFalse(result.toString().contains("DO_NOT_COPY"))
        assertFalse(result.toString().contains("SECRET"))
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/admin/users/$id/activity", req.path)
        assertNull(req.getHeader("X-CSRF-Token"))
    }

    @Test fun rejectsUntrustedIdsAndUnboundedSearchBeforeNetwork() {
        for (invalid in listOf("../delete", "507f1f77bcf86cd799439011?x=1", "x".repeat(24), "")) {
            try { api.adminUserActivity(invalid); fail("Expected invalid id") }
            catch (_: IllegalArgumentException) {}
        }
        try { api.adminContent(AdminSection.USERS, 1, "x".repeat(101)); fail("Unbounded search") }
        catch (_: IllegalArgumentException) {}
        try { api.adminContent(AdminSection.SEO, 1, "search"); fail("Wrong endpoint") }
        catch (_: IllegalArgumentException) {}
        try { api.adminContent(AdminSection.USERS, 1, "query\u0000"); fail("Invalid query") }
        catch (_: IllegalArgumentException) {}
        assertEquals(0, server.requestCount)
    }

    @Test fun schemaIsFailClosedAndDoesNotDisplayInvalidIdentities() {
        val users = AdminContract.parse(AdminSection.USERS, Json.parseToJsonElement(
            """{"items":[{"_id":"../../users","name":"Bad","email":"evil@example.org","role":"admin","active":true},{"_id":"$id","name":"OK","email":"ok@example.org","role":"user","active":true}],"total":2}"""))
        assertEquals(1, users.users.size)
        assertEquals("OK", users.users.single().name)
        try {
            AdminUserActivity.from(Json.parseToJsonElement("""{"twoFactor":{"active":"true","enrolled":false}}"""))
            fail("String boolean accepted")
        } catch (_: ProtocolFailure) {}
        try {
            AdminUserActivity.from(Json.parseToJsonElement("""{"twoFactor":{"active":true}}"""))
            fail("Missing enrollment flag accepted")
        } catch (_: ProtocolFailure) {}
    }
}
