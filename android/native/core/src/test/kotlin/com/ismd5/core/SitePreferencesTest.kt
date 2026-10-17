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

class SitePreferencesTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val initial = SitePreferences("IsMD5", "First description", "system", "skeleton", "vi")
    private fun json(prefs: SitePreferences = initial) = buildJsonObject {
        put("appName", prefs.appName)
        put("description", prefs.description)
        put("theme", prefs.theme)
        put("pageLoader", prefs.pageLoader)
        put("language", prefs.language)
        put("maintenance", false)
        put("smtpPassword", "PRIVATE")
    }.toString()
    private fun response(data: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"ok","data":$data}""")
    private fun bootstrapCsrf() {
        server.enqueue(response("""{"csrfToken":"csrf-1"}""")
            .addHeader("Set-Cookie", "csrf_token=csrf-1; Secure; Path=/"))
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

    @Test fun typedSettingsProjectOnlySafeFields() {
        val typed = AdminContract.parse(AdminSection.SITE, Json.parseToJsonElement(json()))
        assertEquals(initial, typed.sitePreferences)
        assertFalse(typed.toString().contains("PRIVATE"))
    }

    @Test fun saveOnlyModifiedSettingsWithCsrfAfterPreflight() {
        bootstrapCsrf()
        val next = initial.copy(description = "Updated description", theme = "dark", pageLoader = "metronic", language = "en")
        server.enqueue(response(json()))
        server.enqueue(response(json(next)))
        assertEquals(next, api.updateSitePreferences(initial, next))
        val read = server.takeRequest()
        val write = server.takeRequest()
        assertEquals("GET", read.method)
        assertEquals("/api/admin/site-settings", read.path)
        assertEquals("PUT", write.method)
        assertEquals("/api/admin/site-settings", write.path)
        assertEquals("csrf-1", write.getHeader("X-CSRF-Token"))
        assertTrue(write.getHeader("Cookie")!!.contains("csrf_token=csrf-1"))
        val sent = Json.parseToJsonElement(write.body.readUtf8()).toString()
        assertTrue(sent.contains("description"))
        assertTrue(sent.contains("theme"))
        assertTrue(sent.contains("pageLoader"))
        assertTrue(sent.contains("language"))
        assertFalse(sent.contains("appName"))
        assertFalse(sent.contains("maintenance"))
        assertFalse(sent.contains("smtpPassword"))
    }

    @Test fun staleServerStateFailsBeforeMutation() {
        bootstrapCsrf()
        server.enqueue(response(json(initial.copy(theme = "light"))))
        try {
            api.updateSitePreferences(initial, initial.copy(theme = "dark"))
            fail("Stale state should stop mutation")
        } catch (_: SiteSettingsConflict) {}
        assertEquals("GET", server.takeRequest().method)
        assertEquals(4, server.requestCount)
    }

    @Test fun invalidAndUnchangedPayloadsNeverCallServer() {
        val invalid = listOf(
            initial.copy(description = "x".repeat(501)), initial.copy(theme = "none"),
            initial.copy(pageLoader = "remote"), initial.copy(language = "xx"),
            initial.copy(appName = " "), initial.copy(appName = "x".repeat(121)),
            initial.copy(description = "bad\nline")
        )
        for (proposal in invalid) {
            try {
                api.updateSitePreferences(initial, proposal)
                fail("Expected validation")
            } catch (_: IllegalArgumentException) {}
        }
        try { api.updateSitePreferences(initial, initial); fail("Unchanged must not mutate") }
        catch (_: IllegalArgumentException) {}
        assertEquals(0, server.requestCount)
    }

    @Test fun missingOrIllegalFieldsAreNeverAcceptedAsEmpty() {
        for (invalid in listOf(
            """{"appName":"OK","description":"a","theme":"dark","pageLoader":"skeleton"}""",
            """{"appName":"OK","description":"a","theme":"unknown","pageLoader":"skeleton","language":"en"}""",
            """{"appName":"OK","description":"a","theme":null,"pageLoader":"skeleton","language":"en"}"""
        )) {
            try {
                SitePreferences.from(Json.parseToJsonElement(invalid))
                fail("Malformed site payload must be rejected")
            } catch (_: ProtocolFailure) {}
        }
    }
}
