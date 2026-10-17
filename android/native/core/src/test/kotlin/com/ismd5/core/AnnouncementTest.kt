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

class AnnouncementTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val original = SiteAnnouncement(false, "Old title", "Old message", "text", 3L)
    private fun json(announcement: SiteAnnouncement = original, secret: Boolean = false) =
        buildJsonObject {
            put("appName", "IsMD5")
            put("description", "Example")
            put("theme", "system")
            put("pageLoader", "skeleton")
            put("language", "vi")
            put("announcement", buildJsonObject {
                put("enabled", announcement.enabled)
                put("title", announcement.title)
                put("content", announcement.content)
                put("format", announcement.format)
                put("version", announcement.version)
            })
            if (secret) put("smtpPassword", "PRIVATE-CREDENTIAL")
        }.toString()
    private fun envelope(data: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"fixture","data":$data}""")
    private fun setupCsrf() {
        server.enqueue(envelope("""{"csrfToken":"test-csrf"}""")
            .addHeader("Set-Cookie", "csrf_token=test-csrf; Secure; Path=/"))
        server.enqueue(envelope("""{"google":false,"facebook":false,"telegram":false,"captcha":false,"captchaRequired":false}"""))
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

    @Test fun typedProjectionOnlyShowsAllowedAnnouncement() {
        val projected = AdminContract.parse(AdminSection.SITE,
            Json.parseToJsonElement(json(secret = true)))
        assertEquals(original, projected.announcement)
        assertFalse(projected.toString().contains("PRIVATE-CREDENTIAL"))
    }

    @Test fun saveTextAnnouncementUsesOnlyChangedFieldsAndCsrf() {
        setupCsrf()
        val next = original.copy(true, "New title", "Line 1\nLine 2", version = 5L)
        server.enqueue(envelope(json()))
        server.enqueue(envelope(json(next)))
        val saved = api.updateAnnouncement(original, next.copy(version = 3L))
        assertEquals(next, saved)
        val get = server.takeRequest()
        assertEquals("GET", get.method)
        assertEquals("/api/admin/site-settings", get.path)
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals("/api/admin/site-settings", request.path)
        assertEquals("test-csrf", request.getHeader("X-CSRF-Token"))
        assertTrue(request.getHeader("Cookie")!!.contains("csrf_token=test-csrf"))
        val payload = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
        assertEquals(setOf("announcementEnabled", "announcementTitle", "announcementContent"), payload.keys)
        assertTrue(payload["announcementEnabled"]!!.jsonPrimitive.boolean)
        assertEquals("New title", payload["announcementTitle"]!!.jsonPrimitive.content)
        assertEquals("Line 1\nLine 2", payload["announcementContent"]!!.jsonPrimitive.content)
    }

    @Test fun staleServerStateNeverPuts() {
        setupCsrf()
        server.enqueue(envelope(json(original.copy(title = "Edited elsewhere"))))
        try {
            api.updateAnnouncement(original, original.copy(title = "New"))
            fail("Expected conflict")
        } catch (_: SiteSettingsConflict) {}
        assertEquals("GET", server.takeRequest().method)
        assertEquals(4, server.requestCount)
    }

    @Test fun invalidAndNoChangesNeverCallServer() {
        val cases = listOf(
            original.copy(enabled = true, content = " "),
            original.copy(title = "x".repeat(161)),
            original.copy(content = "x".repeat(5001)),
            original.copy(title = "hi\u0000there"),
            original.copy(content = "hi\u0001there"),
            original.copy(format = "template"),
            original
        )
        for (proposed in cases) {
            try {
                api.updateAnnouncement(original, proposed)
                fail("Expected invalid or unchanged")
            } catch (_: IllegalArgumentException) {}
        }
        assertEquals(0, server.requestCount)
    }

    @Test fun templatePayloadNeverCopiesTemplateTextOrEnablesEditing() {
        val template = original.copy(format = "template", content = "<script>secret</script>")
        val model = SiteAnnouncement.from(Json.parseToJsonElement(json(template, secret = true)))
        assertNotNull(model)
        assertEquals("", model!!.content)
        assertEquals("", model.title)
        assertFalse(model.toString().contains("secret"))
        try {
            api.updateAnnouncement(model, model.copy(enabled = true))
            fail("Template may not be edited by native client")
        } catch (_: IllegalArgumentException) {}
        assertEquals(0, server.requestCount)
    }

    @Test fun missingAnnouncementIsBackwardCompatibleAndMalformedFailsClosed() {
        val legacy = Json.parseToJsonElement("""{"appName":"Old","description":"","theme":"system","pageLoader":"skeleton","language":"vi"}""")
        assertNull(SiteAnnouncement.from(legacy))
        val invalid = listOf(
            """{"announcement":{"enabled":true,"title":"x","content":"","format":"text","version":1}}""",
            """{"announcement":{"enabled":true,"title":"x","content":"a","format":"html","version":1}}""",
            """{"announcement":{"enabled":"true","title":"x","content":"a","format":"text","version":1}}"""
        )
        for (source in invalid) {
            try {
                SiteAnnouncement.from(Json.parseToJsonElement(source))
                fail("Invalid schema accepted")
            } catch (_: ProtocolFailure) {}
        }
    }
}
