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

class SeoDraftTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val previous = SeoDraftSummary(4, 2, "Original", "Original description")
    private fun response(data: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"fixture","data":$data}""")
    private fun serverData(revision: Int = 4, title: String = "Original",
        description: String = "Original description"): String = buildJsonObject {
        put("revision", revision)
        put("publishedRevision", 2)
        put("publishedAt", "2026-10-15T10:00:00Z")
        put("draft", buildJsonObject {
            put("enabled", true)
            put("global", buildJsonObject {
                put("title", title)
                put("description", description)
                put("keywords", "untouched keyword")
            })
            put("robots", "User-agent: *\nAllow: /")
            put("pages", JsonArray(emptyList()))
            put("redirects", JsonArray(emptyList()))
            put("verification", buildJsonObject { put("google", "untouched-verify") })
            put("schema", buildJsonObject { put("type", "none") })
        })
        put("published", buildJsonObject { put("test", "not-for-ui") })
    }.toString()

    private fun authenticatedCookies() {
        server.enqueue(response("""{"csrfToken":"csrf-fixture"}""")
            .addHeader("Set-Cookie", "csrf_token=csrf-fixture; Secure; Path=/"))
        server.enqueue(response("""{"google":false,"facebook":false,"telegram":false,"captcha":false,"captchaRequired":false}"""))
        server.enqueue(MockResponse().setResponseCode(401).setHeader("Content-Type", "application/json")
            .setBody("""{"status":false,"code":401,"message":"guest","data":null}"""))
        assertEquals(SessionSnapshot.Guest, api.bootstrap("vi").session)
        repeat(3) { server.takeRequest() }
    }

    @Before fun start() {
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.start()
        api = NativeApi(server.url("/").toString(),
            OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager).build())
    }
    @After fun stop() { server.shutdown() }

    @Test fun readonlyProjectionDoesNotExposeVerificationOrOtherDraftFields() {
        val data = Json.parseToJsonElement(serverData())
        val content = AdminContract.parse(AdminSection.SEO, data)
        assertEquals(previous, content.seoDraft)
        assertFalse(content.toString().contains("untouched-verify"))
        assertFalse(content.toString().contains("not-for-ui"))
        assertEquals("4", content.metrics.first { it.title == "revision" }.detail)
    }

    @Test fun saveOnlyUpdatesDraftTitleAndDescriptionWhilePreservingOtherSettings() {
        authenticatedCookies()
        server.enqueue(response(serverData()))
        server.enqueue(response(serverData(5, "New title", "New description")))
        val saved = api.saveSeoDraft(previous, " New title ", " New description ")
        assertEquals(5, saved.revision)
        assertEquals(2, saved.publishedRevision)
        assertEquals("New title", saved.title)
        val get = server.takeRequest()
        assertEquals("GET", get.method)
        assertEquals("/api/admin/seo", get.path)
        val post = server.takeRequest()
        assertEquals("POST", post.method)
        assertEquals("/api/admin/seo/save", post.path)
        assertEquals("csrf-fixture", post.getHeader("X-CSRF-Token"))
        assertTrue(post.getHeader("Cookie")!!.contains("csrf_token=csrf-fixture"))
        val body = Json.parseToJsonElement(post.body.readUtf8()).jsonObject
        assertEquals(4, body["revision"]!!.jsonPrimitive.int)
        assertTrue(Regex("^[a-f0-9-]{36}$").matches(body["requestId"]!!.jsonPrimitive.content))
        assertEquals(setOf("revision", "requestId", "draft"), body.keys)
        val draft = body["draft"]!!.jsonObject
        assertEquals("untouched-verify", draft["verification"]!!.jsonObject["google"]!!.jsonPrimitive.content)
        assertEquals("untouched keyword", draft["global"]!!.jsonObject["keywords"]!!.jsonPrimitive.content)
        assertEquals("New title", draft["global"]!!.jsonObject["title"]!!.jsonPrimitive.content)
        assertEquals("New description", draft["global"]!!.jsonObject["description"]!!.jsonPrimitive.content)
    }

    @Test fun preflightConflictNeverPosts() {
        authenticatedCookies()
        server.enqueue(response(serverData(5)))
        try {
            api.saveSeoDraft(previous, "New title", "Original description")
            fail("Stale draft must not write")
        } catch (_: SiteSettingsConflict) {}
        assertEquals("GET", server.takeRequest().method)
        assertEquals(4, server.requestCount)
    }

    @Test fun invalidOrUnchangedDraftNeverCallsNetwork() {
        val invalid = listOf("x".repeat(201) to "desc", "new" to "x".repeat(501),
            "new\nbad" to "desc", "new" to "bad\u0000text", "Original" to "Original description")
        for ((title, description) in invalid) {
            try {
                api.saveSeoDraft(previous, title, description)
                fail("Expected validation failure")
            } catch (_: IllegalArgumentException) {}
        }
        assertEquals(0, server.requestCount)
    }

    @Test fun malformedSeoResponseFailsClosed() {
        for (bad in listOf(
            """{"revision":4,"publishedRevision":2,"draft":{}}""",
            """{"revision":4,"publishedRevision":5,"draft":{"global":{"title":"ok","description":"ok"}}}""",
            """{"revision":4,"publishedRevision":2,"draft":{"global":{"title":"ok"}}}""",
            """{"revision":4,"publishedRevision":2,"draft":{"global":{"title":null,"description":"ok"}}}"""
        )) {
            try {
                SeoDraftSummary.from(Json.parseToJsonElement(bad))
                fail("Malformed SEO settings must be rejected")
            } catch (_: ProtocolFailure) {}
        }
    }
}
