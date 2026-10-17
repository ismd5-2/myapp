package com.ismd5.core

import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class BrandingTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi

    @Before fun start() {
        server.useHttps(serverTls.sslSocketFactory(), false)
        server.start()
        api = NativeApi(server.url("/").toString(),
            OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager).build())
    }
    @After fun stop() { server.shutdown() }

    private fun response(data: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"fixture","data":$data}""")

    @Test fun nativeBrandComesFromPublicServerStatus() {
        server.enqueue(response("""{"maintenance":false,"siteName":"Example Dynamic Name"}"""))
        val status = api.nativeStatus()
        assertEquals("Example Dynamic Name", status.siteName)
        assertEquals("GET", server.takeRequest().method)
    }

    @Test fun changeNameUsesCSRFAndOnlySendsAppNameOverPut() {
        server.enqueue(response("""{"csrfToken":"csrf-fixture"}""")
            .addHeader("Set-Cookie", "csrf_token=csrf-fixture; Secure; Path=/"))
        server.enqueue(response("""{"google":false,"facebook":false,"telegram":false,"captcha":false,"captchaRequired":false}"""))
        server.enqueue(MockResponse().setResponseCode(401).setHeader("Content-Type", "application/json")
            .setBody("""{"status":false,"code":401,"message":"guest","data":null}"""))
        assertEquals(SessionSnapshot.Guest, api.bootstrap("vi").session)
        server.enqueue(response("""{"appName":"Example Dynamic Name"}"""))
        assertEquals("Example Dynamic Name", api.changeSiteName("  Example Dynamic Name  "))
        repeat(3) { server.takeRequest() }
        val saved = server.takeRequest()
        assertEquals("PUT", saved.method)
        assertEquals("/api/admin/site-settings", saved.path)
        assertEquals("csrf-fixture", saved.getHeader("X-CSRF-Token"))
        assertEquals("""{"appName":"Example Dynamic Name"}""", saved.body.readUtf8())
        assertTrue(saved.getHeader("Cookie")!!.contains("csrf_token=csrf-fixture"))
    }

    @Test fun invalidSiteNameNeverMakesNetworkRequest() {
        for (value in listOf("", " ", "\n", "a".repeat(121))) {
            try {
                api.changeSiteName(value)
                fail("Expected invalid input")
            } catch (_: IllegalArgumentException) {}
        }
        assertEquals(0, server.requestCount)
    }

    @Test fun serverCannotClaimDifferentSavedName() {
        server.enqueue(response("""{"csrfToken":"csrf-fixture"}""")
            .addHeader("Set-Cookie", "csrf_token=csrf-fixture; Secure; Path=/"))
        server.enqueue(response("""{"google":false,"facebook":false,"telegram":false,"captcha":false,"captchaRequired":false}"""))
        server.enqueue(MockResponse().setResponseCode(401).setHeader("Content-Type", "application/json")
            .setBody("""{"status":false,"code":401,"message":"guest","data":null}"""))
        api.bootstrap("vi")
        server.enqueue(response("""{"appName":"Other Name"}"""))
        try {
            api.changeSiteName("Expected")
            fail("Response mismatch must not be silently accepted")
        } catch (_: ProtocolFailure) {}
    }
}
