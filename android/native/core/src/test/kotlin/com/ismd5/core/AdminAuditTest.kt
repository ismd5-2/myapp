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

class AdminAuditTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val firstId = "507f1f77bcf86cd799439011"
    private val nextId = "507f1f77bcf86cd799439010"
    private fun envelope(payload: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"ok","data":$payload}""")
    private fun event(id: String = firstId) =
        """{"_id":"$id","action":"user.update","resource":"user","target":"other-id","createdAt":"2026-10-17T10:01:12Z","requestId":"request-1","actor":{"name":"Operator","email":"private@example.org"},"metadata":{"secret":"SECRET-VALUE"},"before":{"password":"SECRET-PASSWORD"},"after":{"token":"SECRET-TOKEN"},"ip":"203.0.113.1","userAgent":"SECRET-AGENT"}"""
    @Before fun start() {
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.start()
        api = NativeApi(server.url("/").toString(),
            OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager).build())
    }
    @After fun stop() { server.shutdown() }

    @Test fun listPaginatesWithOpaqueCursorAndExactFiltersWithoutSecrets() {
        server.enqueue(envelope("""{"items":[""" + event() + """],"nextCursor":"$nextId"}"""))
        val page = api.adminAudit("507f1f77bcf86cd799439015", "user.update", "user")
        assertEquals(nextId, page.nextCursor)
        assertEquals("Operator", page.entries.single().actor)
        val view = page.toString()
        for (secret in listOf("SECRET-VALUE", "SECRET-PASSWORD", "SECRET-TOKEN",
            "SECRET-AGENT", "private@example.org", "203.0.113.1")) {
            assertFalse("Leaked: $secret", view.contains(secret))
        }
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("/api/admin/audit", request.requestUrl!!.encodedPath)
        assertEquals("20", request.requestUrl!!.queryParameter("limit"))
        assertEquals("507f1f77bcf86cd799439015", request.requestUrl!!.queryParameter("cursor"))
        assertEquals("user.update", request.requestUrl!!.queryParameter("action"))
        assertEquals("user", request.requestUrl!!.queryParameter("resource"))
        assertNull(request.getHeader("X-CSRF-Token"))
    }

    @Test fun eventDetailUsesReadOnlyObjectIdEndpointAndAllowlist() {
        server.enqueue(envelope(event()))
        val detail = api.adminAuditDetail(firstId)
        assertEquals("user.update", detail.action)
        assertEquals("request-1", detail.requestId)
        assertFalse(detail.toString().contains("SECRET-"))
        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/admin/audit/$firstId", req.path)
        assertNull(req.getHeader("X-CSRF-Token"))
    }

    @Test fun invalidQueryCursorAndIdDoNotMakeRequests() {
        for (cursor in listOf("javascript:alert(1)", "bad", "../audit")) {
            try { api.adminAudit(cursor); fail("Invalid cursor accepted") }
            catch (_: IllegalArgumentException) {}
        }
        try { api.adminAudit(action = "A".repeat(121)); fail("Invalid action accepted") }
        catch (_: IllegalArgumentException) {}
        try { api.adminAudit(resource = "x".repeat(81)); fail("Invalid resource accepted") }
        catch (_: IllegalArgumentException) {}
        try { api.adminAudit(action = "\u0001"); fail("Control chars accepted") }
        catch (_: IllegalArgumentException) {}
        try { api.adminAuditDetail("../change"); fail("Invalid detail ID accepted") }
        catch (_: IllegalArgumentException) {}
        assertEquals(0, server.requestCount)
    }

    @Test fun malformedAuditDataAndCursorFailClosed() {
        val bad = listOf(
            """{"items":[{"_id":"bad","action":"x","resource":"y","createdAt":"z"}],"nextCursor":null}""",
            """{"items":[{"_id":"$firstId","action":true,"resource":"y","createdAt":"z"}],"nextCursor":null}""",
            """{"items":[],"nextCursor":"bad"}""",
            """{"items":[],"nextCursor":"$nextId"}""",
            """{"items":"notArray","nextCursor":null}"""
        )
        for (sample in bad) {
            try { AdminAuditPage.from(Json.parseToJsonElement(sample)); fail("Malformed audit accepted") }
            catch (_: ProtocolFailure) {}
        }
    }
    @Test fun cannotUseSameCursorTwice() {
        server.enqueue(envelope("""{"items":[""" + event() + """],"nextCursor":"$nextId"}"""))
        try { api.adminAudit(nextId); fail("Looping cursor accepted") }
        catch (_: ProtocolFailure) {}
        assertEquals("GET", server.takeRequest().method)
    }
}
