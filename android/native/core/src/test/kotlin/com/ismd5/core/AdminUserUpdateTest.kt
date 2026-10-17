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

class AdminUserUpdateTest {
    private val server = MockWebServer()
    private val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    private val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    private val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    private lateinit var api: NativeApi
    private val id = "507f1f77bcf86cd799439011"
    private val user = AdminUser(id, "Original", "example@example.org", "user", "active", true)
    private fun record(item: AdminUser = user) = buildJsonObject {
        put("_id", item.id)
        put("name", item.name)
        put("email", item.email)
        put("role", item.role)
        put("status", item.status)
        put("active", item.active)
        put("password", "HIDDEN")
        put("permissions", buildJsonObject { put("admin", "PRIVATE") })
    }.toString()
    private fun listing(item: AdminUser = user) =
        """{"page":2,"total":21,"items":[""" + record(item) + """]}"""
    private fun response(value: String) = MockResponse().setResponseCode(200)
        .setHeader("Content-Type", "application/json")
        .setBody("""{"status":true,"code":200,"message":"ok","data":$value}""")
    private fun bootstrap() {
        server.enqueue(response("""{"csrfToken":"csrf-users"}""")
            .addHeader("Set-Cookie", "csrf_token=csrf-users; Secure; Path=/"))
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

    @Test fun updatesOnlyNameAndStatusViaCsrfPatchAfterSearchPreflight() {
        bootstrap()
        server.enqueue(response(listing()))
        val changed = user.copy(name = "New display name", status = "disabled")
        server.enqueue(response(record(changed)))
        assertEquals(changed, api.updateAdminUser(user, " New display name ", "disabled", 2, "example@example.org"))
        val get = server.takeRequest()
        assertEquals("GET", get.method)
        assertEquals("/api/admin/users", get.requestUrl!!.encodedPath)
        assertEquals("2", get.requestUrl!!.queryParameter("page"))
        assertEquals("20", get.requestUrl!!.queryParameter("limit"))
        assertEquals("example@example.org", get.requestUrl!!.queryParameter("q"))
        val write = server.takeRequest()
        assertEquals("PATCH", write.method)
        assertEquals("/api/admin/users/$id", write.path)
        assertEquals("csrf-users", write.getHeader("X-CSRF-Token"))
        assertTrue(write.getHeader("Cookie")!!.contains("csrf_token=csrf-users"))
        val body = Json.parseToJsonElement(write.body.readUtf8()).jsonObject
        assertEquals(setOf("name", "status"), body.keys)
        assertEquals("New display name", body["name"]!!.jsonPrimitive.content)
        assertEquals("disabled", body["status"]!!.jsonPrimitive.content)
        assertFalse(body.toString().contains("HIDDEN"))
    }

    @Test fun unchangedServerNameOnlySendsName() {
        bootstrap()
        server.enqueue(response(listing()))
        server.enqueue(response(record(user.copy(name = "Next"))))
        api.updateAdminUser(user, "Next", "active", 2, "")
        server.takeRequest()
        val write = server.takeRequest()
        assertEquals(setOf("name"), Json.parseToJsonElement(write.body.readUtf8()).jsonObject.keys)
    }

    @Test fun staleAndMissingUserStopBeforeAnyPatch() {
        bootstrap()
        server.enqueue(response(listing(user.copy(status = "disabled"))))
        try {
            api.updateAdminUser(user, "Next", "active", 2, "")
            fail("Expected stale preflight conflict")
        } catch (_: AdminUserConflict) {}
        assertEquals("GET", server.takeRequest().method)
        assertEquals(4, server.requestCount)
    }

    @Test fun invalidRolesStatusesNamesAndIdsNeverUseNetwork() {
        val invalid = listOf(
            user.copy(role = "admin") to "Next",
            user.copy(role = "moderator") to "Next",
            user.copy(id = "../bad") to "Next",
            user.copy(active = false) to "Next",
            user.copy(status = "banned") to "Next"
        )
        invalid.forEach { (target, name) ->
            try { api.updateAdminUser(target, name, "active", 1, ""); fail("Should fail") }
            catch (_: IllegalArgumentException) {}
        }
        for ((name, status) in listOf(
            "" to "disabled", "x".repeat(201) to "active",
            "Bad\u0001name" to "active", "Next" to "banned", "Original" to "active")) {
            try { api.updateAdminUser(user, name, status, 1, ""); fail("Invalid change") }
            catch (_: IllegalArgumentException) {}
        }
        assertEquals(0, server.requestCount)
    }

    @Test fun returnedWrongIdentityFailsClosed() {
        bootstrap()
        server.enqueue(response(listing()))
        server.enqueue(response(record(user.copy(id = "507f1f77bcf86cd799439012", name = "Next"))))
        try { api.updateAdminUser(user, "Next", "active", 2, ""); fail("Wrong response") }
        catch (_: ProtocolFailure) {}
        assertEquals(5, server.requestCount)
    }
}
