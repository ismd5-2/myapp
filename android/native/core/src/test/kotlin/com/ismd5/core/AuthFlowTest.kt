package com.ismd5.core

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
    private lateinit var api: NativeApi
    private class MemoryVault : SessionVault {
        var data: ByteArray? = null
        override fun read() = data?.clone()
        override fun write(value: ByteArray) { data = value.clone() }
        override fun clear() { data?.fill(0); data = null }
    }
    @Before fun start() {
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        api = NativeApi(server.url("/").toString(), client, vault)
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
        val restored = NativeApi(server.url("/").toString(), client, vault)
        csrf(); methods(); server.enqueue(response(401))
        assertEquals(SessionSnapshot.Guest, restored.bootstrap("en").session)
        assertTrue(server.takeRequest().getHeader("Cookie")!!.contains("auth_token=secret"))
        assertNull(vault.data)
    }
    @Test fun nullSuccessRegistrationAndResetNeverMakeASession() {
        guest()
        server.enqueue(response(201, """{"requiresEmailVerification":true,"user":{"_id":"fixture"}}"""))
        assertTrue(api.register("Name", "fixture@example.invalid", " password ", " password ", privacyConsent = true))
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
        try { api.register("Name", "email", "short", "short", privacyConsent = true); fail() } catch (_: IllegalArgumentException) {}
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


    @Test fun productionCookieSurvivesRotationAndIsPreferredOverLegacy() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}""")
            .addHeader("Set-Cookie", "__Host-auth_token=production; Secure; HttpOnly; Path=/; Max-Age=3600")
            .addHeader("Set-Cookie", "auth_token=legacy; Secure; HttpOnly; Path=/; Max-Age=3600")
            .addHeader("Set-Cookie", "csrf_token=rotated; Secure; Path=/"))
        api.login("fixture", "password", true)
        me(); api.session()
        repeat(2) { server.takeRequest() }
        val header = server.takeRequest().getHeader("Cookie")!!
        assertTrue(header.contains("__Host-auth_token=production"))
        assertFalse(header.contains("legacy"))
        server.takeRequest()
        val next = NativeApi(server.url("/").toString(), client, vault)
        csrf(); methods(); me()
        assertTrue(next.bootstrap("vi").session is SessionSnapshot.Verified)
        assertTrue(server.takeRequest().getHeader("Cookie")!!.contains("__Host-auth_token=production"))
        repeat(3) { server.takeRequest() }
        server.enqueue(response())
        next.logout()
        assertNull(vault.data)
    }

    @Test fun emailGateBlocksAdminBeforeForcedPasswordChange() {
        guest()
        server.enqueue(response(data = """{"user":{"_id":"fixture","active":true,"permissions":{"login":true},
            "emailVerification":{"required":true,"verified":false},"accountControl":{"forcePasswordChange":true}}}"""))
        val state = api.session()
        assertEquals(SessionSnapshot.EmailVerificationRequired, state)
        assertEquals(4, server.requestCount)
    }

    @Test fun consentAndResendAreSeparateFromGuestIdentity() {
        guest()
        try {
            api.register("Demo", "demo@example.org", "Example 123", "Example 123", false)
            fail("Consent must be interactive")
        } catch (_: IllegalArgumentException) {}
        assertEquals(3, server.requestCount)
        server.enqueue(response(201, """{"requiresEmailVerification":true}"""))
        assertTrue(api.register("Demo", "demo@example.org", "Example 123", "Example 123", true))
        assertTrue(server.takeRequest().body.readUtf8().contains(""""privacyConsent":true"""))
        server.enqueue(response(data = """{"user":{"_id":"fixture","active":true,"permissions":{"login":true},
            "emailVerification":{"required":true,"verified":false},"accountControl":{"forcePasswordChange":false}}}"""))
        assertEquals(SessionSnapshot.EmailVerificationRequired, api.session())
        server.takeRequest()
        server.enqueue(response())
        api.resendVerification()
        val req = server.takeRequest()
        assertEquals("/api/auth/email/verification/send", req.path)
        assertEquals("{}", req.body.readUtf8())
        server.enqueue(response())
        api.verifyEmail("single-use-token")
        server.enqueue(response(400, key = "auth.verification_token_invalid"))
        try { api.verifyEmail("single-use-token"); fail() }
        catch (e: HttpFailure) { assertEquals("auth.verification_token_invalid", e.key) }
    }

    private val account = "b".repeat(24)
    private fun enqueueUser(id: String = account) {
        server.enqueue(response(data = """{"user":{"_id":"$id","active":true,"permissions":{"login":true},
            "emailVerification":{"required":true,"verified":true},"accountControl":{"forcePasswordChange":false}}}"""))
    }
    private fun verifiedAdmin() {
        enqueueUser()
        server.enqueue(response(data = """{"verified":true}"""))
        server.enqueue(response(data = """{"allowed":["users.read"]}"""))
    }
    @Test fun verifiedDeviceProofIsOwnerBoundAndRestoredOnlyAfterMe() {
        guest(); csrf()
        server.enqueue(response(data = """{"user":{"_id":"$account"}}""")
            .addHeader("Set-Cookie", "__Host-auth_token=app; Secure; HttpOnly; Path=/; Max-Age=3600"))
        api.login("demo", "sample", true)
        repeat(2) { server.takeRequest() }
        enqueueUser()
        server.enqueue(response(data = """{"verified":false,"passkey":true,"twoFactor":true}"""))
        val pending = api.session() as SessionSnapshot.AdminVerificationRequired
        assertTrue(pending.methods.passkey && pending.methods.twoFactor)
        assertEquals("/api/auth/me", server.takeRequest().path)
        assertEquals("/api/auth/admin-access/status", server.takeRequest().path)
        val cookie = "admin_device_" + account
        server.enqueue(response(data = """{"verified":true}""")
            .addHeader("Set-Cookie", "$cookie=${"a".repeat(64)}; Secure; HttpOnly; Path=/; Max-Age=3600")
            .addHeader("Set-Cookie", "admin_device_${"c".repeat(24)}=${"d".repeat(64)}; Secure; HttpOnly; Path=/; Max-Age=3600"))
        api.verifyAdminPassword(AdminPurpose.DEVICE, "temporary", "123456")
        assertEquals("/api/auth/admin-access/password", server.takeRequest().path)
        verifiedAdmin()
        val allowed = api.session() as SessionSnapshot.Verified
        assertTrue(allowed.admin.can("users.read"))
        assertFalse(allowed.admin.can("users.write"))
        repeat(3) { server.takeRequest() }
        val restored = NativeApi(server.url("/").toString(), client, vault)
        csrf(); methods(); verifiedAdmin()
        restored.bootstrap("vi")
        repeat(3) { assertFalse(server.takeRequest().getHeader("Cookie")!!.contains("admin_device_")) }
        val status = server.takeRequest()
        assertEquals("/api/auth/admin-access/status", status.path)
        assertTrue(status.getHeader("Cookie")!!.contains(cookie))
        assertFalse(status.getHeader("Cookie")!!.contains("admin_device_" + "c".repeat(24)))
        assertEquals("/api/admin/permissions", server.takeRequest().path)
        enqueueUser("f".repeat(24))
        server.enqueue(response(403, key = "errors.forbidden"))
        assertFalse((restored.session() as SessionSnapshot.Verified).admin.available)
        server.takeRequest()
        assertFalse(server.takeRequest().getHeader("Cookie")!!.contains(cookie))
        assertFalse(vault.data!!.decodeToString().contains(cookie))
    }

    @Test fun adminActionIsSeparateAndDoesNotReplayTheDeniedMutation() {
        guest()
        server.enqueue(response(403, key = "auth.reauthentication_required"))
        try { api.changeSiteName("New title"); fail() }
        catch (e: HttpFailure) { assertEquals("auth.reauthentication_required", e.key) }
        assertEquals("PUT", server.takeRequest().method)
        server.enqueue(response(data = """{"recent":false,"passkey":false,"passwordAvailable":true,"twoFactor":true}"""))
        assertTrue(api.adminActionMethods().twoFactor)
        assertEquals("/api/auth/admin-access/action/status", server.takeRequest().path)
        try { api.verifyAdminPassword(AdminPurpose.ACTION, "temporary", "12"); fail() }
        catch (_: IllegalArgumentException) {}
        server.enqueue(response(data = """{"recent":true}"""))
        api.verifyAdminPassword(AdminPurpose.ACTION, "temporary", "123456")
        val verification = server.takeRequest()
        assertEquals("/api/auth/admin-access/action/verify", verification.path)
        assertTrue(verification.body.readUtf8().contains(""""method":"totp""""))
        assertEquals(6, server.requestCount)
    }

    @Test fun adminPasskeysUsePurposeBoundRoutes() {
        guest()
        for (purpose in AdminPurpose.entries) {
            val action = purpose == AdminPurpose.ACTION
            val base = "/api/auth/admin-access/" + if (action) "action/" else ""
            server.enqueue(response(data = """{"challengeId":"${"a".repeat(24)}","options":{
                "rpId":"localhost","challenge":"${"a".repeat(32)}","userVerification":"required"}}"""))
            val challenge = api.adminPasskeyOptions(purpose)
            val start = server.takeRequest()
            assertEquals(base + "passkey/options", start.path)
            assertEquals("native", start.getHeader("X-Native-Passkey"))
            server.enqueue(response(data = if (action) """{"recent":true}""" else """{"verified":true}"""))
            api.verifyAdminPasskey(purpose, challenge, """{"id":"fixture"}""")
            val end = server.takeRequest()
            assertEquals(base + (if (action) "verify" else "passkey/verify"), end.path)
            assertEquals("native", end.getHeader("X-Native-Passkey"))
            assertEquals(action, end.body.readUtf8().contains(""""method":"passkey""""))
        }
    }
    @Test fun nativeApprovalUsesOneAgentAndAuthoritativeServerState() {
        guest(); csrf()
        server.enqueue(response(data = """{"requiresLoginApproval":true,"challenge":"opaque"}"""))
        val step = api.login("fixture", "password", true) as LoginStep.Pending
        server.takeRequest()
        val login = server.takeRequest()
        assertEquals(NATIVE_AGENT, login.getHeader("User-Agent"))
        server.enqueue(response(data = """{"requiresLoginApproval":true}"""))
        val pending = api.challenge(step.challenge, "") as LoginStep.Pending
        assertEquals(login.getHeader("User-Agent"), server.takeRequest().getHeader("User-Agent"))
        server.enqueue(response(data = """{"user":{"_id":"fixture"}}"""))
        assertEquals(LoginStep.VerifySession, api.challenge(pending.challenge, "012345"))
        assertTrue(server.takeRequest().body.readUtf8().contains("\"code\":\"012345\""))
        assertNull(vault.data)
    }
    @Test fun approvalsAreAuthenticatedExplicitCsrfProtectedDecisions() {
        guest()
        val id = "b".repeat(24)
        server.enqueue(response(data = """{"loginAlerts":true,"loginApproval":true,"smtpReady":true,"singleLoginSession":false,
            "sessions":[],"pending":[{"_id":"$id","ip":"127.0.0.1","userAgent":"Device","createdAt":"now","expiresAt":"then"}]}"""))
        val request = api.security().pending.single()
        assertEquals("/api/auth/login-security", server.takeRequest().path)
        assertEquals(id, request.id)
        server.enqueue(response(data = """{"location":"Hanoi"}"""))
        assertEquals("Hanoi", api.approvalLocation(request.id))
        val location = server.takeRequest()
        assertEquals("GET", location.method)
        assertEquals("/api/auth/login-approvals/$id/location", location.path)
        assertThrows(IllegalArgumentException::class.java) { api.approvalLocation("../sessions") }
        for (choice in listOf(false, true)) {
            server.enqueue(response(data = """{"state":"${if (choice) "approved" else "rejected"}"}"""))
            api.decide(request.id, choice)
            val decision = server.takeRequest()
            assertEquals("POST", decision.method)
            assertEquals("/api/auth/login-approvals/$id/decision", decision.path)
            assertEquals("csrf-one", decision.getHeader("X-CSRF-Token"))
            assertEquals("""{"approve":$choice}""", decision.body.readUtf8())
        }
        assertThrows(IllegalArgumentException::class.java) { api.decide("../x", true) }
        val url = "https://example.org/login-approvals/$id"
        assertEquals(AccountLinkKind.APPROVAL, AccountLink.parse(url, "example.org")?.kind)
        for (bad in listOf("$url?approve=true", "$url#fragment", "$url/..", url.replace("https", "http"), url.replace("example.org", "user@example.org")))
            assertNull(AccountLink.parse(bad, "example.org"))
    }
    @Test fun enrollmentPinsCreationOptionsToTheSiteAndUsesNativeHeader() {
        guest()
        val id = "b".repeat(24)
        fun options(host: String) = response(data = """{"challengeId":"$id","options":{"rp":{"id":"$host"},
          "authenticatorSelection":{"residentKey":"required","userVerification":"required"},"challenge":"${"c".repeat(40)}"}}""")
        server.enqueue(options("localhost"))
        val challenge = api.registerPasskey("Android", "password", "012345")
        val start = server.takeRequest()
        assertEquals("/api/auth/passkeys/options", start.path)
        assertEquals("native", start.getHeader("X-Native-Passkey"))
        server.enqueue(response(201, """{"passkey":{"id":"$id"}}"""))
        api.completeRegistration(challenge, """{"type":"public-key"}""")
        val end = server.takeRequest()
        assertEquals("native", end.getHeader("X-Native-Passkey"))
        assertEquals("/api/auth/passkeys/verify", end.path)
        assertFalse(end.body.readUtf8().contains("password"))
        server.enqueue(options("wrong.example"))
        assertThrows(ProtocolFailure::class.java) { api.registerPasskey("Android","password","") }
    }

    private val customer = "c".repeat(24)
    private val sku = "b".repeat(24)
    private val quote = "e".repeat(64)
    private fun cartData(count: Int = 2, rev: Int = 7, total: Int = count * 5000, owner: String = customer): String =
        """{"userId":"$owner","currency":"VND","revision":$rev,"quoteHash":"$quote","limitsExceeded":false,
           "total":$total,"available":true,"items":[{"productId":"$sku","kind":"digital","quantity":$count,
           "price":5000,"subtotal":$total,"available":true,"name":"Sample"}]}"""
    private fun shopOrder(status: String = "fulfilled") =
        """{"id":"$sku","currency":"VND","reference":"ORD01","status":"$status","createdAt":"2026-12-26T12:00:00.000Z",
           "total":10000,"items":[{"productId":"$sku","kind":"digital","quantity":2,
           "price":5000,"subtotal":10000,"name":"Sample","delivery":"fixture-only"}]}"""

    @Test fun validCartUsesOwnerRevisionAndNoPricesInMutation() {
        guest()
        server.enqueue(response(data = cartData()))
        val cart = api.cart(customer)
        assertEquals("/api/shop/cart", server.takeRequest().path)
        assertEquals(10000L, cart.total)
        assertThrows(IllegalArgumentException::class.java) { api.editCart(cart, sku, 100) }
        assertThrows(IllegalArgumentException::class.java) { api.editCart(cart, "../x", 1) }
        val tool = ShopProduct(customer, "s", "Tool", "", "service", 5000, 10)
        assertThrows(IllegalArgumentException::class.java) { api.editCart(cart, customer, 2, tool) }
        server.enqueue(response(data = cartData(count = 1, rev = 8)))
        val next = api.editCart(cart, sku, 1)
        assertEquals(8L, next.revision)
        val edit = server.takeRequest()
        assertEquals("PUT", edit.method)
        assertEquals("csrf-one", edit.getHeader("X-CSRF-Token"))
        assertEquals("""{"revision":7,"items":[{"productId":"$sku","quantity":1}]}""", edit.body.readUtf8())
        server.enqueue(response(data = cartData(owner = sku)))
        assertThrows(HttpFailure::class.java) { api.cart(customer) }
        server.enqueue(response(data = cartData(total = 2)))
        assertThrows(ProtocolFailure::class.java) { api.cart(customer) }
        server.enqueue(response(data = cartData().replace("\"VND\"", "\"USD\"")))
        assertThrows(ProtocolFailure::class.java) { api.cart(customer) }
    }

    @Test fun removingUnavailableCartUsesRevisionAndNeverReplaysOverAnotherDevice() {
        guest()
        server.enqueue(response(data = cartData().replace("\"available\":true", "\"available\":false")))
        val cart = api.cart(customer)
        server.takeRequest()
        assertFalse(cart.available)
        val before = server.requestCount
        server.enqueue(response(409, key = "shop.stale"))
        assertThrows(HttpFailure::class.java) { api.clearCart(cart) }
        val request = server.takeRequest()
        assertEquals("PUT", request.method)
        assertEquals("""{"revision":7,"items":[]}""", request.body.readUtf8())
        server.enqueue(response(data = """{"userId":"$customer","currency":"VND","revision":8,"quoteHash":"$quote",
            "total":0,"available":false,"limitsExceeded":false,"items":[]}"""))
        val empty = api.clearCart(cart)
        assertTrue(empty.lines.isEmpty())
        assertThrows(IllegalArgumentException::class.java) { api.checkout(empty) }
        assertEquals(before + 2, server.requestCount)
    }

    @Test fun checkoutDoesNotReplayOnChallengeOrConflictAndReceiptsHideRefundedContent() {
        guest()
        server.enqueue(response(data = cartData()))
        val cart = api.cart(customer)
        server.takeRequest()
        server.enqueue(response(403, key = "auth.reauthentication_required"))
        val before = server.requestCount
        assertEquals("auth.reauthentication_required", assertThrows(HttpFailure::class.java) { api.checkout(cart) }.key)
        assertEquals(before + 1, server.requestCount)
        val original = server.takeRequest()
        assertEquals("/api/shop/checkout", original.path)
        assertEquals("POST", original.method)
        val body = original.body.readUtf8()
        assertEquals("""{"revision":7,"quoteHash":"$quote","idempotencyKey":"$quote"}""", body)
        server.enqueue(response(data = """{"recent":true}"""))
        api.reauthenticate("fixture", "012345")
        assertEquals("/api/auth/reauthenticate", server.takeRequest().path)
        assertEquals(before + 2, server.requestCount)
        server.enqueue(response(data = """{"order":${shopOrder()},"replayed":false}"""))
        val order = api.checkout(cart)
        assertEquals(body, server.takeRequest().body.readUtf8())
        assertEquals("fixture-only", order.lines.single().delivery)
        assertFalse(order.toString().contains("fixture-only"))
        server.enqueue(response(data = shopOrder("refunded")))
        assertEquals("", api.order(sku).lines.single().delivery)
        assertEquals("/api/shop/orders/$sku", server.takeRequest().path)
        server.enqueue(response(409, key = "shop.stale"))
        assertEquals("shop.stale", assertThrows(HttpFailure::class.java) { api.checkout(cart) }.key)
        assertEquals(before + 5, server.requestCount)
    }

    @Test fun orderPagesStayBoundedAndOnlyDetailsExposeLongDelivery() {
        guest()
        val text = "ệ".repeat(10000)
        val lines = (1..10).joinToString(",") {
            val id = it.toString().padStart(24, '0')
            """{"productId":"$id","name":"Item","kind":"digital","price":1000,"quantity":1,"subtotal":1000,"delivery":"$text"}"""
        }
        val data = shopOrder().substringBefore("\"items\":") + """"items":[$lines]}"""
        server.enqueue(response(data = """{"items":[$data],"nextCursor":"$sku"}"""))
        val page = api.accountPage(AccountList.ORDERS, null)
        assertEquals("/api/shop/orders?limit=2", server.takeRequest().path)
        assertEquals(sku, page.cursor)
        assertFalse(page.toString().contains(text))
        server.enqueue(response(data = data))
        assertTrue(api.order(sku).lines.all { it.delivery == text })
        server.takeRequest()
        server.enqueue(response(data = """{"items":[$data],"nextCursor":"$sku"}"""))
        api.adminContent(AdminSection.ORDERS)
        assertEquals("/api/admin/commerce/orders?limit=2", server.takeRequest().path)
        server.enqueue(response(data = """{"items":[],"total":0}"""))
        api.adminContent(AdminSection.USERS)
        assertEquals("20", server.takeRequest().requestUrl!!.queryParameter("limit"))
        server.enqueue(response(data = """{"items":[$data]}"""))
        assertThrows(ProtocolFailure::class.java) { api.accountPage(AccountList.WALLET, null) }
    }

    @Test fun depositUsesServerLimitsAndOneRequestKey() {
        guest()
        server.enqueue(response(data = """{"enabled":true,"minimum":100,"maximum":5000,"hours":24,"instructions":"Use reference"}"""))
        val rules = api.depositRules()
        assertEquals("/api/wallet/deposits/settings", server.takeRequest().path)
        val key = java.util.UUID.randomUUID().toString()
        assertThrows(IllegalArgumentException::class.java) { api.requestDeposit(rules, 99, "", key) }
        assertThrows(IllegalArgumentException::class.java) { api.requestDeposit(rules, 5001, "", key) }
        assertThrows(IllegalArgumentException::class.java) { api.requestDeposit(rules.copy(enabled = false), 101, "", key) }
        val deposit = """{"id":"$sku","reference":"D1","amount":101,"instructions":"Use reference","status":"pending","expiresAt":"tomorrow"}"""
        for (replayed in listOf(false, true)) {
            server.enqueue(response(data = """{"deposit":$deposit,"replayed":$replayed}"""))
            assertEquals("D1", api.requestDeposit(rules, 101, " test ", key).reference)
            val call = server.takeRequest()
            assertEquals("/api/wallet/deposits", call.path)
            assertEquals("""{"amount":101,"note":"test","idempotencyKey":"$key"}""", call.body.readUtf8())
        }
    }

    @Test fun affiliateUsesBeforeAndReconcilesNetCredit() {
        guest()
        val fee = """{"id":"$sku","reference":"ORD1","amount":100,"status":"available"}"""
        server.enqueue(response(data = """{"items":[$fee],"next":null}"""))
        val item = api.accountPage(AccountList.COMMISSIONS, customer).rows.single().commission!!
        assertEquals("/api/affiliate/commissions?limit=20&before=$customer", server.takeRequest().path)
        assertThrows(IllegalArgumentException::class.java) { api.transfer(item.copy(status = "paid")) }
        server.enqueue(response(data = """{"commission":{"id":"$sku","reference":"ORD1","amount":100,"status":"paid","paidAmount":70,"offset":30}}"""))
        assertEquals(70L, api.transfer(item).paid)
        assertEquals("/api/affiliate/commissions/$sku/transfer", server.takeRequest().path)
        server.enqueue(response(data = """{"code":"$customer","path":"//other.site","users":0,"clicks":1,"debt":0,"totals":[]}"""))
        assertThrows(ProtocolFailure::class.java) { api.referralSummary() }
    }

    @Test fun catalogFiltersAndAddonWritesAreBoundToNativeRoutes() {
        guest()
        server.enqueue(response(data = """{"items":[],"nextCursor":null}"""))
        api.accountPage(AccountList.PRODUCTS, customer, "abc & x", "digital")
        assertEquals("/api/shop/products?limit=20&q=abc%20%26%20x&kind=digital&cursor=$customer", server.takeRequest().path)
        server.enqueue(response(data = """[{"id":"my-tool","name":"Inbox","href":"/addons/my-tool","userEnabled":false,"pinned":false}]"""))
        val addon = api.myAddons().single()
        assertEquals("/api/addons", server.takeRequest().path)
        assertThrows(IllegalArgumentException::class.java) { api.setAddon(addon, AddonOption.PINNED, true) }
        assertThrows(IllegalArgumentException::class.java) { api.setAddon(addon.copy(id = "../admin"), AddonOption.ENABLED, true) }
        server.enqueue(response(data = """{"id":"my-tool","enabled":true}"""))
        api.setAddon(addon, AddonOption.ENABLED, true)
        val call = server.takeRequest()
        assertEquals("/api/addons/my-tool/enabled", call.path)
        assertEquals("""{"enabled":true}""", call.body.readUtf8())
    }

    @Test fun supportUploadsValidateSizeOffsetTypeAndMembership() {
        guest()
        val bytes = ByteArray(768 * 1024 + 2)
        bytes[0] = -1; bytes[1] = -40
        server.enqueue(response(201, """{"id":"$sku"}"""))
        server.enqueue(response(data = """{"offset":786432,"complete":false}"""))
        server.enqueue(response(data = """{"id":"$sku","complete":true}"""))
        assertEquals(sku, api.uploadTicketImage(false, bytes))
        assertEquals("/api/support/attachments/chunks", server.takeRequest().path)
        val part = server.takeRequest()
        assertEquals("PATCH", part.method)
        assertEquals("0", part.getHeader("X-Support-Upload-Offset"))
        assertEquals("csrf-one", part.getHeader("X-CSRF-Token"))
        assertEquals("786432", server.takeRequest().getHeader("X-Support-Upload-Offset"))
        server.enqueue(response(201, """{"id":"$sku"}"""))
        server.enqueue(response(data = """{"offset":1,"complete":false}"""))
        assertThrows(ProtocolFailure::class.java) { api.uploadTicketImage(true, bytes) }
        assertEquals("/api/admin/support/attachments/chunks", server.takeRequest().path)
        server.takeRequest()
        val thread = SupportThread(sku, false, "Ticket", "resolved", emptyList(), true)
        assertThrows(IllegalArgumentException::class.java) { api.ticketImage(thread, TicketImage(customer,"img")) }
        assertThrows(IllegalArgumentException::class.java) { api.respond(thread, 6) }
        server.enqueue(response(data = """{"id":"$sku","status":"working"}"""))
        api.respond(thread, null)
        assertEquals("/api/support/tickets/$sku/reopen", server.takeRequest().path)
    }

    @Test fun pendingReviewRequiresReadAndWritePermissionAndVerifiedPayment() {
        guest()
        val review = PendingReview(AdminSection.DEPOSITS, sku, "D1", 100, customer, "")
        val read = AdminAccess(true, setOf("deposits.read"))
        val write = AdminAccess(true, setOf("deposits.read","deposits.write"))
        assertThrows(IllegalArgumentException::class.java) { api.review(read, review, true, "ok", true) }
        assertThrows(IllegalArgumentException::class.java) { api.review(write, review, true, "ok", false) }
        assertThrows(IllegalArgumentException::class.java) { api.review(write, review, false, " ", false) }
        server.enqueue(response(data = """{"deposit":{"id":"$sku","status":"approved","reference":"D1","amount":100}}"""))
        api.review(write, review, true, "matched", true)
        val cmd = server.takeRequest()
        assertEquals("/api/admin/deposits/$sku/review", cmd.path)
        assertEquals("""{"reason":"matched","status":"approved","paymentVerified":true}""", cmd.body.readUtf8())
    }


    @Test fun managePasskeysUsesOnlyScopedIdsAndRequiresCredentialsForRemoval() {
        guest()
        assertThrows(IllegalArgumentException::class.java) { api.removePasskey("../bad", "sample", "") }
        assertThrows(IllegalArgumentException::class.java) { api.removePasskey(sku, "", "") }
        assertThrows(IllegalArgumentException::class.java) { api.renamePasskey(sku, " ") }
        server.enqueue(response(data = """{"passkey":{"id":"$sku","name":"Android"}}"""))
        api.renamePasskey(sku, " Android ")
        val rename = server.takeRequest()
        assertEquals("PATCH", rename.method)
        assertEquals("/api/auth/passkeys/$sku", rename.path)
        server.enqueue(response())
        api.removePasskey(sku, "example", "012345")
        val deletion = server.takeRequest()
        assertEquals("DELETE", deletion.method)
        assertEquals("/api/auth/passkeys/$sku", deletion.path)
        assertEquals("csrf-one", deletion.getHeader("X-CSRF-Token"))
        assertEquals("""{"currentPassword":"example","code":"012345"}""", deletion.body.readUtf8())
    }

    @Test fun supportCreatesTicketWithCurrentCategoryAndRejectsForeignImage() {
        guest()
        server.enqueue(response(data = """[{"id":"orders","vi":"Đơn hàng","en":"Orders"}]"""))
        val category = api.categories().single()
        assertEquals("/api/support/categories", server.takeRequest().path)
        val key = java.util.UUID.randomUUID().toString()
        assertThrows(IllegalArgumentException::class.java) { api.createTicket(category,"Order","Text",key,listOf("invalid")) }
        server.enqueue(response(201, """{"id":"$sku"}"""))
        assertEquals(sku, api.createTicket(category, "Order", "Sample", key, listOf(customer)))
        val create = server.takeRequest()
        assertEquals("/api/support/tickets", create.path)
        assertEquals("POST", create.method)
        assertTrue(create.body.readUtf8().contains(""""attachments":["$customer"]"""))
        val image = TicketImage(sku,"photo")
        val thread = SupportThread(customer, false, "Sample", "working", listOf(TicketMessage("staff","ok","now",1,listOf(image))),true)
        server.enqueue(MockResponse().setHeader("Content-Type","text/html").setBody("not an image"))
        assertThrows(ProtocolFailure::class.java) { api.ticketImage(thread, image) }
        assertEquals("/api/support/tickets/$customer/attachments/$sku", server.takeRequest().path)
    }

    @Test fun liveSocketChecksOwnerAndDropsAdminCookieAndLoginVerdicts() {
        val bytes = ("v2 " + server.url("/") + "\n__Host-auth_token=member; Max-Age=3600; Path=/; Secure; HttpOnly" +
            "\nadmin_device_$customer=" + "1".repeat(64) + "; Max-Age=3600; Path=/; Secure; HttpOnly").toByteArray()
        val profile = """{"user":{"_id":"$customer","active":true,"permissions":{"login":true},"accountControl":{"forcePasswordChange":false}}}"""
        server.enqueue(response(data = profile))
        assertNull(api.liveInbox(bytes.clone(), noticeOwner(sku)) { fail() })
        assertEquals(1, server.requestCount)
        server.takeRequest()
        server.enqueue(response(data = profile))
        val events = java.util.concurrent.LinkedBlockingQueue<SessionEvent>()
        val closed = java.util.concurrent.CountDownLatch(1)
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""0{"sid":"live","upgrades":[],"pingInterval":25000,"pingTimeout":20000}""")
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.startsWith("40")) {
                    webSocket.send("""40{"sid":"ready"}""")
                    webSocket.send("""42["auth:approval-state",{"state":"approved"}]""")
                    webSocket.send("""42["notification:new",{"category":"security","title":"private"}]""")
                    webSocket.send("""42["notification:new",{}]""")
                    webSocket.send("""42["notifications:refresh"]""")
                }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.countDown() }
        }))
        val live = requireNotNull(api.liveInbox(bytes, noticeOwner(customer)) { events.add(it) })
        try {
            assertTrue(bytes.all { it == 0.toByte() })
            for (event in listOf(SessionEvent.CONNECTED, SessionEvent.IMPORTANT_NOTIFICATION,
                SessionEvent.INBOX_REFRESH, SessionEvent.INBOX_REFRESH))
                assertEquals(event, events.poll(8, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals("/api/auth/me", server.takeRequest().path)
            val socket = server.takeRequest()
            assertTrue(socket.path!!.startsWith("/socket.io/"))
            assertTrue(socket.getHeader("Cookie")!!.contains("__Host-auth_token=member"))
            assertFalse(socket.getHeader("Cookie")!!.contains("admin_device_"))
            assertNull(vault.data)
        } finally {
            live.close()
            closed.await(5, java.util.concurrent.TimeUnit.SECONDS)
        }
    }

    @Test fun incidentAssignmentIsFencedByRevisionAndOwner() {
        guest()
        val access = AdminAccess(true, setOf("incidents.read", "incidents.write"))
        val incident = """{"_id":"$sku","status":"open","title":"Check","severity":"critical","assignmentRevision":7,
            "assignee":null,"dueAt":"2026-12-31T06:00:00.000Z","sample":{"error":"hidden-value"}}"""
        server.enqueue(response(data = """{"items":[$incident],"total":1}"""))
        val page = api.adminPage(AdminSection.INCIDENTS, 1, "", null, desk = DeskFilter("check", "active", "unassigned"))
        val url = server.takeRequest().requestUrl!!
        assertEquals("unassigned", url.queryParameter("assignment"))
        assertEquals("active", url.queryParameter("status"))
        assertEquals("check", url.queryParameter("q"))
        assertFalse(page.toString().contains("hidden-value"))
        val item = page.rows.single().desk!!
        assertNull(item.action(AdminAccess(true, setOf("incidents.read")), customer))
        assertNull(item.copy(assignee = sku).action(access, customer))
        assertNull(item.copy(status = "resolved").action(access, customer))
        assertThrows(IllegalArgumentException::class.java) { api.applyDeskAction(access, customer, item, DeskAction.RELEASE) }
        server.enqueue(response(data = """{"revision":8,"assignee":"$customer"}"""))
        api.applyDeskAction(access, customer, item, DeskAction.CLAIM)
        val claim = server.takeRequest()
        assertEquals("PUT", claim.method)
        assertEquals("/api/admin/core/incidents/$sku/assignment", claim.path)
        assertEquals("csrf-one", claim.getHeader("X-CSRF-Token"))
        assertEquals("""{"revision":7,"claim":true}""", claim.body.readUtf8())
        server.enqueue(response(409))
        assertThrows(HttpFailure::class.java) {
            api.applyDeskAction(access, customer, item.copy(assignee = customer, revision = 8), DeskAction.RELEASE)
        }
        assertTrue(server.takeRequest().body.readUtf8().contains("2026-12-31T06:00:00.000Z"))
        assertEquals(6, server.requestCount)
    }

    @Test fun jobWritesRecheckStatusAndNeverRepeatAutomatically() {
        guest()
        val access = AdminAccess(true, setOf("jobs.read", "jobs.write"))
        val job = """{"_id":"$sku","name":"report","status":"failed","attempts":1,"lastError":"private-error"}"""
        server.enqueue(response(data = """{"items":[$job],"total":1}"""))
        val item = api.adminPage(AdminSection.JOBS, 1, "", null, desk = DeskFilter("report", "failed")).rows.single().desk!!
        assertEquals("failed", server.takeRequest().requestUrl!!.queryParameter("status"))
        assertFalse(item.toString().contains("private-error"))
        assertNull(item.copy(title = "database.process").action(access, customer))
        assertNull(item.action(AdminAccess(true, setOf("jobs.read")), customer))
        assertNull(item.copy(status = "running").action(access, customer))
        assertThrows(IllegalArgumentException::class.java) { api.applyDeskAction(access, customer, item, DeskAction.CANCEL) }
        server.enqueue(response(data = job.replace("failed", "completed")))
        assertThrows(DeskChanged::class.java) { api.applyDeskAction(access, customer, item, DeskAction.RETRY) }
        assertEquals("GET", server.takeRequest().method)
        assertEquals(5, server.requestCount)
        for ((before, command, after) in listOf(Triple("failed", DeskAction.RETRY, "queued"), Triple("queued", DeskAction.CANCEL, "cancelled"))) {
            server.enqueue(response(data = job.replace("failed", before)))
            server.enqueue(response(data = job.replace("failed", after)))
            api.applyDeskAction(access, customer, item.copy(status = before), command)
            assertEquals("GET", server.takeRequest().method)
            val post = server.takeRequest()
            assertEquals("POST", post.method)
            assertEquals("/api/admin/core/jobs/$sku/" + command.name.lowercase(), post.path)
            assertEquals("{}", post.body.readUtf8())
        }
    }

    @Test fun ticketFiltersUseMemberAndAdminParametersOnlyWhereSupported() {
        for (staff in listOf(false, true)) {
            server.enqueue(response(data = """{"items":[],"nextCursor":null}"""))
            if (staff) api.adminPage(AdminSection.SUPPORT, 2, "", sku, desk = DeskFilter("ab", "new", "me"))
            else api.accountPage(AccountList.SUPPORT, sku, "ab", "new")
            val url = server.takeRequest().requestUrl!!
            assertEquals("ab", url.queryParameter("search"))
            assertEquals("new", url.queryParameter("status"))
            assertEquals(if (staff) "me" else null, url.queryParameter("assignee"))
            assertEquals(sku, url.queryParameter("cursor"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.SUPPORT, 1, "", null, desk = DeskFilter(assignment = "overdue"))
        }
        assertThrows(IllegalArgumentException::class.java) { api.accountPage(AccountList.SUPPORT, null, kind = "failed") }
    }

    @Test fun backgroundInboxUsesTheRememberedOwnerButNeverAdminProof() {
        val snapshot = ("v2 " + server.url("/") + "\n__Host-auth_token=member; Max-Age=3600; Path=/; Secure; HttpOnly" +
            "\nadmin_device_$customer=" + "1".repeat(64) + "; Max-Age=3600; Path=/; Secure; HttpOnly").toByteArray()
        val profile = """{"user":{"_id":"$customer","active":true,"permissions":{"login":true},"accountControl":{"forcePasswordChange":false}}}"""
        val stored = snapshot.clone()
        vault.write(stored)
        server.enqueue(response(data = profile))
        server.enqueue(response(data = """{"items":[],"unread":0}"""))
        assertEquals(0, api.backgroundInbox(snapshot, noticeOwner(customer))?.unread)
        assertTrue(snapshot.all { it == 0.toByte() })
        for (path in listOf("/api/auth/me", "/api/notifications/inbox")) {
            val request = server.takeRequest()
            assertEquals("GET", request.method)
            assertEquals(path, request.path)
            val cookie = request.getHeader("Cookie")!!
            assertTrue(cookie.contains("__Host-auth_token=member"))
            assertFalse(cookie.contains("admin_device_"))
        }
        server.enqueue(response(data = profile))
        assertNull(api.backgroundInbox(stored.clone(), noticeOwner(sku)))
        server.enqueue(response(data = profile.replace("false", "true")))
        assertNull(api.backgroundInbox(stored.clone(), noticeOwner(customer)))
        assertNull(api.backgroundInbox(byteArrayOf(), noticeOwner(customer)))
        assertEquals(4, server.requestCount)
        assertArrayEquals(stored, vault.data)
    }

    @Test fun inboxFiltersAreSentToTheServerWithEveryPage() {
        server.enqueue(response(data = """{"items":[],"unread":3}"""))
        assertEquals(3, api.inbox(sku, InboxFilter("  ab & cd  ", "account", true)).unread)
        val url = server.takeRequest().requestUrl!!
        assertEquals(sku, url.queryParameter("cursor"))
        assertEquals("ab & cd", url.queryParameter("q"))
        assertEquals("account", url.queryParameter("category"))
        assertEquals("1", url.queryParameter("unread"))
        for (invalid in listOf(InboxFilter("a".repeat(101)), InboxFilter("", "other"), InboxFilter("x\ny")))
            assertThrows(IllegalArgumentException::class.java) { api.inbox(filter = invalid) }
        assertEquals(1, server.requestCount)
    }

    private val commerceRead = AdminAccess(true, setOf("commerce.read"))
    private val commerceWrite = AdminAccess(true, setOf("commerce.read", "commerce.write"))
    private fun adminOrder(status: String = "fulfilled") =
        shopOrder(status).dropLast(1) + ""","userId":"$customer"}"""

    @Test fun shoppingFiltersPersistAcrossPagesAndRejectUnsupportedCombinations() {
        server.enqueue(response(data = """{"items":[]}"""))
        api.accountPage(AccountList.ORDERS, sku, kind = "refunded")
        val orders = server.takeRequest().requestUrl!!
        assertEquals(sku, orders.queryParameter("cursor"))
        assertEquals("refunded", orders.queryParameter("status"))
        assertNull(orders.queryParameter("kind"))
        server.enqueue(response(data = """{"items":[]}"""))
        api.adminPage(AdminSection.PRODUCTS, 2, "reports", sku, kind = "service")
        val products = server.takeRequest().requestUrl!!
        assertEquals("service", products.queryParameter("kind"))
        assertEquals("reports", products.queryParameter("q"))
        assertEquals(sku, products.queryParameter("cursor"))
        assertThrows(IllegalArgumentException::class.java) { api.accountPage(AccountList.ORDERS, null, kind = "addon") }
        assertThrows(IllegalArgumentException::class.java) { api.adminPage(AdminSection.ORDERS, 1, "", null, kind = "service") }
        assertEquals(2, server.requestCount)
    }

    @Test fun onlyAnUnchangedFulfilledDongOrderCanBeRefunded() {
        guest()
        val data = adminOrder()
        val refunded = adminOrder("refunded")
        server.enqueue(response(data = """{"items":[$data]}"""))
        val item = api.adminPage(AdminSection.ORDERS, 1, "", null, "fulfilled").rows.single().order!!
        assertEquals("fulfilled", server.takeRequest().requestUrl!!.queryParameter("status"))
        assertEquals("", item.order.lines.single().delivery)
        assertThrows(IllegalArgumentException::class.java) { api.refundOrder(commerceRead, item, "test") }
        assertThrows(IllegalArgumentException::class.java) { api.refundOrder(commerceWrite, item, " ") }
        server.enqueue(response(data = """{"items":[$refunded]}"""))
        assertThrows(ShopChanged::class.java) { api.refundOrder(commerceWrite, item, "test") }
        assertEquals("GET", server.takeRequest().method)
        assertEquals(5, server.requestCount)
        server.enqueue(response(data = """{"items":[$data]}"""))
        server.enqueue(response(data = """{"order":$refunded}"""))
        assertEquals("refunded", api.refundOrder(commerceWrite, item, " test ").order.status)
        assertEquals("/api/admin/commerce/orders?order=$sku&limit=1", server.takeRequest().path)
        val refund = server.takeRequest()
        assertEquals("/api/admin/commerce/orders/$sku/refund", refund.path)
        assertEquals("POST", refund.method)
        assertEquals("csrf-one", refund.getHeader("X-CSRF-Token"))
        assertEquals("""{"reason":"test"}""", refund.body.readUtf8())
    }

    @Test fun starOrdersStayInTheirOwnCurrencyAndNeverUseTheWalletRefund() {
        val stars = adminOrder().replace("VND", "XTR")
        server.enqueue(response(data = """{"items":[$stars]}"""))
        val item = api.adminContent(AdminSection.ORDERS).rows.single().order!!
        assertEquals("XTR", item.order.currency)
        assertFalse(item.refundable(commerceWrite))
        assertThrows(IllegalArgumentException::class.java) { api.refundOrder(commerceWrite, item, "test") }
        assertEquals(1, server.requestCount)
        server.enqueue(response(data = stars))
        assertEquals("XTR", api.order(sku).currency)
        server.enqueue(response(data = stars.replace("XTR", "XYZ")))
        assertThrows(ProtocolFailure::class.java) { api.order(sku) }
    }

    @Test fun catalogRechecksRevisionAndOnlyPreservesTheExpectedFields() {
        guest()
        val product = """{"id":"$sku","sku":"sample","name":"Sample","price":5000,"days":0,"active":true,"kind":"digital",
            "currency":"VND","addon":"","requirePurchase":false,"delivery":"fixture-only","description":"Test",
            "revision":2,"sales":1,"extra":"never-send"}"""
        val newer = product.replace("2,", "3,")
        server.enqueue(response(data = """{"items":[$product],"nextCursor":"$sku"}"""))
        val content = api.adminContent(AdminSection.PRODUCTS, search = " Test ")
        val item = content.rows.single().product!!
        assertTrue(content.hasNext)
        assertFalse(content.toString().contains("fixture-only"))
        assertEquals("/api/admin/commerce/products?limit=20&q=Test", server.takeRequest().path)
        assertThrows(IllegalArgumentException::class.java) { api.updateCatalogItem(commerceRead, item, "Sample", 9000, true) }
        server.enqueue(response(data = newer))
        assertThrows(ShopChanged::class.java) { api.updateCatalogItem(commerceWrite, item, "Sample", 9000, true) }
        assertEquals("GET", server.takeRequest().method)
        assertEquals(5, server.requestCount)
        server.enqueue(response(data = product))
        server.enqueue(response(data = newer.replace("5000", "9000")))
        assertEquals(3L, api.updateCatalogItem(commerceWrite, item, "Sample", 9000, true).revision)
        assertEquals("GET", server.takeRequest().method)
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("/api/admin/commerce/products/$sku", put.path)
        assertEquals("csrf-one", put.getHeader("X-CSRF-Token"))
        val body = put.body.readUtf8()
        assertTrue(body.contains("fixture-only") && body.contains(""""revision":2"""))
        assertFalse(body.contains("never-send"))
    }

    @Test fun deviceLabelsArePreferredWithoutLosingLegacyAgents() {
        val obj = kotlinx.serialization.json.Json.parseToJsonElement("""{"loginAlerts":true,"loginApproval":false,
            "singleLoginSession":false,"smtpReady":true,"pending":[{"_id":"$sku","createdAt":"now","expiresAt":"soon",
            "deviceLabel":"Android 17","userAgent":"Sample"}],"sessions":[{"id":"$customer","current":true,
            "createdAt":"now","expiresAt":"soon","userAgent":"Legacy"}]}""") as kotlinx.serialization.json.JsonObject
        val result = LoginSecurity.from(obj)
        assertEquals("Android 17", result.pending.single().agent)
        assertEquals("Legacy", result.sessions.single().agent)
    }


    @Test fun auditAndBackupUseSummaryFiltersAndOnlyDiscloseSafeFields() {
        server.enqueue(response(data = """{"items":[{"action":"user.edit","requestId":"ref-1","actor":{"name":"A"},"metadata":"private"}],"total":21}"""))
        val audit = api.adminPage(AdminSection.AUDIT, 1, "", null, desk = DeskFilter("user.edit","action"))
        val query = server.takeRequest().requestUrl!!
        assertEquals("summary", query.queryParameter("view"))
        assertEquals("user.edit", query.queryParameter("action"))
        assertTrue(audit.hasNext)
        assertFalse(audit.toString().contains("private"))
        assertEquals(Insight.Audit("A", "ref-1"), audit.rows.single().insight)
        server.enqueue(response(data = """{"items":[{"id":"2026-12-31T00-00-00.000Z","origin":"manual","sizeBytes":120,"evidence":{"intact":false,"recoveryReady":true},"path":"private"}],"total":1}"""))
        val data = api.adminPage(AdminSection.BACKUPS, 1, "", null, desk = DeskFilter("2026", "manual"))
        val url = server.takeRequest().requestUrl!!
        assertEquals("manual", url.queryParameter("origin"))
        assertNull(url.queryParameter("status"))
        assertFalse(data.toString().contains("private"))
        assertEquals(false, (data.rows.single().insight as Insight.Archive).ready)
    }

    @Test fun scheduledHistoryBindsRowsToJobAndHidesRequestBodies() {
        val grant = AdminAccess(true,setOf("cron.read"))
        server.enqueue(response(data = """{"items":[{"_id":"$sku","name":"Backup","enabled":true,"request":"hidden"}]}"""))
        val list = api.adminContent(AdminSection.CRON)
        server.takeRequest()
        assertFalse(list.toString().contains("hidden"))
        val cmd = AdminDrill.Runs(sku,2,"failed")
        assertThrows(IllegalArgumentException::class.java) { api.drill(AdminSection.CRON,grant,customer,list,cmd.copy(job=customer)) }
        server.enqueue(response(data = """{"items":[{"job":"$sku","status":"failed","message":"hidden","durationMs":20}],"total":21}"""))
        val result = api.drill(AdminSection.CRON,grant,customer,list,cmd) as DrillResult.History
        assertTrue(result.more)
        assertFalse(result.toString().contains("hidden"))
        assertEquals("/api/admin/cron/$sku/runs?page=2&limit=10&status=failed",server.takeRequest().path)
        server.enqueue(response(data = """{"items":[{"job":"$customer"}],"total":1}"""))
        assertThrows(ProtocolFailure::class.java) { api.drill(AdminSection.CRON,grant,customer,list,cmd) }
    }

    @Test fun flagPreviewRejectsCrossAccountResultsAndRequiresUsersRead() {
        val grant = AdminAccess(true,setOf("features.read"))
        val section = AdminSection.FEATURES
        val flags = (1..21).joinToString(",") { """{"name":"Test","key":"test.$it","enabled":true,"rollout":50,"users":["hidden"]}""" }
        server.enqueue(response(data = "[$flags]"))
        val list = api.adminContent(section,2)
        assertEquals(section.path,server.takeRequest().path)
        assertEquals(1,list.rows.size)
        assertFalse(list.toString().contains("hidden"))
        val cmd = AdminDrill.Preview("test.21")
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,grant,customer,list,cmd.copy(user=sku)) }
        val result = """{"key":"test.21","userId":"$sku","enabled":false,"rollout":50,"openOnRelease":7}"""
        server.enqueue(response(data = result))
        assertThrows(ProtocolFailure::class.java) { api.drill(section,grant,customer,list,cmd) }
        server.takeRequest()
        server.enqueue(response(data = result))
        val preview = api.drill(section,AdminAccess(true,grant.allowed+"users.read"),customer,list,cmd.copy(user=sku)) as DrillResult.Evaluation
        assertFalse(preview.enabled)
        assertNull(preview.incidents)
        assertEquals("/api/admin/core/features/test.21/preview?userId=$sku", server.takeRequest().path)
    }

    @Test fun incidentTransitionVerifiesPlanAndAbortsWhenChanged() {
        guest()
        val section = AdminSection.INCIDENTS
        val grant = AdminAccess(true, setOf("incidents.write"))
        val row = """{"_id":"$sku","title":"Outage","status":"open","count":3}"""
        server.enqueue(response(data = """{"items":[$row]}"""))
        val list = api.adminContent(section)
        server.takeRequest()
        val cmd = AdminDrill.Transition(list.rows.single().desk!!, "resolved","done")
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,AdminAccess(true,setOf("incidents.read")),customer,list,cmd) }
        for (changed in listOf(true,false)) {
            server.enqueue(response(data = """{"id":"$customer","status":"resolved","total":1}"""))
            val detail = if (changed) row.replace("open","monitoring") else row
            server.enqueue(response(data = """{"item":$detail}"""))
            if (changed) assertThrows(DeskChanged::class.java) { api.drill(section,grant,customer,list,cmd) }
            else {
                server.enqueue(response(data = """{"updated":1,"unchanged":0,"skipped":0}"""))
                assertEquals(DrillResult.Updated,api.drill(section,grant,customer,list,cmd))
            }
            val plan = server.takeRequest()
            assertEquals("/api/admin/core/incidents/bulk/preview",plan.path)
            assertTrue(plan.body.readUtf8().contains(""""ids":["$sku"]"""))
            assertEquals("/api/admin/core/incidents/$sku",server.takeRequest().path)
            if (!changed) {
                val apply = server.takeRequest()
                assertEquals("/api/admin/core/incidents/bulk/$customer/apply",apply.path)
                assertEquals("csrf-one",apply.getHeader("X-CSRF-Token"))
            }
        }
    }

    @Test fun healthCursorBindsToLastRowAndUnavailableDataIsNotHealthy() {
        val report = """{"id":"$sku","status":"warning","source":"hidden","checks":{"disk":{"status":"warning","value":92.5,"limit":90},"internal":{"status":"hidden"}}}"""
        server.enqueue(response(data = """{"items":[$report],"available":true,"nextCursor":"$sku"}"""))
        val page = api.adminContent(AdminSection.SYSTEM)
        assertEquals("/api/admin/system/monitor/history?limit=10",server.takeRequest().path)
        assertTrue(page.hasNext)
        assertFalse(page.toString().contains("hidden"))
        assertEquals(HealthReading("disk","warning",92.5,90.0),(page.rows.single().monitor as MonitorRecord.Health).readings.single())
        server.enqueue(response(data = """{"items":[],"available":false}"""))
        assertThrows(ProtocolFailure::class.java) { api.adminPage(AdminSection.SYSTEM,2,"",page.nextCursor) }
        assertEquals(sku,server.takeRequest().requestUrl!!.queryParameter("cursor"))
        server.enqueue(response(data = """{"items":[$report],"available":true,"nextCursor":"$customer"}"""))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(AdminSection.SYSTEM) }
    }

    @Test fun securityFiltersSelectOnlyApprovedRoutesAndEmailFieldsNeverExposeOtps() {
        val section = AdminSection.SECURITY
        assertThrows(IllegalArgumentException::class.java) { api.adminPage(section,1,"",null,desk=DeskFilter("", "../admin")) }
        for (state in listOf("", "quarantines")) {
            val data = """{"type":"traffic.spike","ip":"192.0.2.1","score":32,"mode":"block","level":"attack","metadata":"hidden","reason":"hidden"}"""
            server.enqueue(response(data = """{"items":[$data],"total":21}"""))
            val page = api.adminPage(section,1,"",null,desk=DeskFilter("a & b",state))
            val url = server.takeRequest().requestUrl!!
            assertEquals(section.path + "/" + state.ifEmpty { "events" },url.encodedPath)
            assertEquals("a & b",url.queryParameter("q"))
            assertEquals(state.isNotEmpty(),(page.rows.single().monitor as MonitorRecord.Security).quarantine)
            assertFalse(page.toString().contains("hidden"))
            assertTrue(page.hasNext)
        }
        val mail = """{"_id":"$sku","subject":"OTP 123456","to":["hidden"],"accepted":["hidden"],"rejected":[],"response":"hidden","status":"sent","transportOutcome":"accepted","deliveryStatus":"bounced"}"""
        server.enqueue(response(data = """{"items":[$mail],"total":1}"""))
        val data = api.adminPage(AdminSection.EMAILS,1,"",null,desk=DeskFilter("demo"))
        assertEquals("demo",server.takeRequest().requestUrl!!.queryParameter("q"))
        assertFalse(data.toString().contains("hidden"))
        assertFalse(data.toString().contains("123456"))
        assertEquals(MonitorRecord.Mail("sent","accepted","bounced","",1,0),data.rows.single().monitor)
    }

    @Test fun migrationFilterChecksAllRecordsAndDropsInternalErrors() {
        val data = (1..23).joinToString(",") {
            val drift = it == 23
            """{"id":"step_$it","status":"applied","drift":$drift,"rollbackSafe":true,"error":"hidden","workerId":"hidden"}"""
        }
        server.enqueue(response(data = "[$data]"))
        val page = api.adminPage(AdminSection.MIGRATIONS,1,"",null,desk=DeskFilter("step","drift"))
        assertEquals("/api/admin/core/migrations",server.takeRequest().path)
        assertFalse(page.toString().contains("hidden"))
        assertEquals("step_23",page.rows.single().title)
        assertTrue((page.rows.single().monitor as MonitorRecord.Migration).drift)
    }

    @Test fun storageRequiresCurrentLocalFolderAndOmitsUrls() {
        val access = AdminAccess(true,setOf("storage.read"))
        val section = AdminSection.STORAGE
        val query = AdminDrill.Files("images/chat",1,"a+b")
        for (driver in listOf("local","s3")) {
            val source = """{"driver":"$driver","files":11,"bytes":80,"root":"hidden","namespaces":[{"namespace":"images/chat","files":11,"bytes":80}]}"""
            server.enqueue(response(data = source))
            val page = api.adminContent(section)
            server.takeRequest()
            assertFalse(page.toString().contains("hidden"))
            assertThrows(IllegalArgumentException::class.java) { api.drill(section,access,customer,page,query.copy(space="../files")) }
            assertThrows(IllegalArgumentException::class.java) { api.drill(section,AdminAccess(true,emptySet()),customer,page,query) }
            if (driver == "s3") {
                assertThrows(IllegalArgumentException::class.java) { api.drill(section,access,customer,page,query) }
                continue
            }
            server.enqueue(response(data = """{"namespace":"images/chat","items":[{"name":"asset.png","url":"hidden","bytes":20}],"total":11}"""))
            val result = api.drill(section,access,customer,page,query) as DrillResult.Files
            assertTrue(result.more)
            assertFalse(result.toString().contains("hidden"))
            val url = server.takeRequest().requestUrl!!
            assertEquals("1",url.queryParameter("browse"))
            assertEquals("a+b",url.queryParameter("q"))
            assertEquals("images/chat",url.queryParameter("namespace"))
            server.enqueue(response(data = """{"namespace":"other","items":[],"total":0}"""))
            assertThrows(ProtocolFailure::class.java) { api.drill(section,access,customer,page,query) }
        }
    }

    @Test fun outboxBlocksUnknownBatchesAndChangedMailAndUsesSummaryOnly() {
        guest()
        val access = AdminAccess(true,setOf("email.write"))
        val section = AdminSection.OUTBOX
        val source = """{"_id":"$sku","kind":"notify","updatedAt":"2027-01-01T00:00:00.000Z","subject":"hidden","status":"failed","attempts":2}"""
        val data = """{"items":[$source],"nextCursor":null}"""
        server.enqueue(response(data=data))
        val page = api.adminContent(section)
        assertEquals("/api/admin/outbox?limit=20",server.takeRequest().path)
        val item = page.rows.single().activity!!
        assertFalse(item.toString().contains("hidden"))
        assertTrue(item.copy(state="unknown").choices(access).isEmpty())
        assertTrue(item.copy(batch=true).choices(access).isEmpty())
        assertTrue(item.choices(AdminAccess(true,setOf("email.read"))).isEmpty())
        val cmd = AdminDrill.Change(item,ActivityChange.RETRY_MAIL)
        server.enqueue(response(data=data.replace("failed","sent")))
        assertThrows(DeskChanged::class.java) { api.drill(section, access,customer,page,cmd) }
        assertEquals(sku,server.takeRequest().requestUrl!!.queryParameter("q"))
        for ((action,path,state) in listOf(Triple(ActivityChange.RETRY_MAIL,"retry","pending"),
            Triple(ActivityChange.CANCEL_MAIL,"cancel","cancelled"))) {
            server.enqueue(response(data=data))
            server.enqueue(response(data="""{"_id":"$sku","status":"$state"}"""))
            assertEquals(DrillResult.Updated,api.drill(section,access,customer,page,cmd.copy(action=action)))
            assertEquals("/api/admin/outbox",server.takeRequest().requestUrl!!.encodedPath)
            val request = server.takeRequest()
            assertEquals("/api/admin/outbox/$sku/$path",request.path)
            assertEquals("csrf-one",request.getHeader("X-CSRF-Token"))
            assertEquals("{}",request.body.readUtf8())
        }
    }

    @Test fun webhookRejectsProbeAndMismatchedReplayAndDoesNotExposePayload() {
        guest()
        val section = AdminSection.WEBHOOKS
        val access = AdminAccess(true,setOf("webhooks.write"))
        val record = """{"_id":"$sku","event":"user.created","eventId":"$customer","endpoint":"$sku","updatedAt":"2027-01-01T00:00:00.000Z","url":"hidden","body":"hidden","status":"failed","statusCode":503}"""
        val data = """{"items":[$record],"total":1}"""
        server.enqueue(response(data=data.replace(""""url"""",""""probeKey"""")))
        assertTrue(api.adminContent(section).rows.single().activity!!.choices(access).isEmpty())
        server.takeRequest()
        server.enqueue(response(data=data))
        val page = api.adminPage(section,1,"",null,desk=DeskFilter("user","failed"))
        assertEquals("failed",server.takeRequest().requestUrl!!.queryParameter("status"))
        assertFalse(page.toString().contains("hidden"))
        val cmd = AdminDrill.Change(page.rows.single().activity!!,ActivityChange.RETRY_HOOK)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,access,customer,page,cmd.copy(action=ActivityChange.RETRY_MAIL)) }
        for (endpoint in listOf(customer,sku)) {
            server.enqueue(response(data=data))
            server.enqueue(response(202,data="""{"_id":"$customer","endpoint":"$endpoint","eventId":"$customer","status":"queued"}"""))
            if (endpoint == customer) assertThrows(ProtocolFailure::class.java) { api.drill(section,access,customer,page,cmd) }
            else assertEquals(DrillResult.Updated,api.drill(section,access,customer,page,cmd))
            server.takeRequest()
            assertEquals("/api/admin/core/webhooks/deliveries/$sku/retry",server.takeRequest().path)
        }
    }

    @Test fun trashRequiresServerResourceGrantAndBoundDeletionId() {
        guest()
        val id = "003d3949-872c-45b7-8705-f6945cb059d4"
        val section = AdminSection.TRASH
        val all = AdminAccess(true,setOf("trash.write","commerce.write"))
        for (resource in listOf("core.products","core.product-categories"))
            for (writable in listOf(false,true)) {
                server.enqueue(response(data="""{"resources":[{"resource":"$resource","available":true,"writable":$writable}],
                    "items":[{"resource":"$resource","id":"$id","snapshot":{"name":"Tea","secret":"hidden"}}],"total":1}"""))
                val page = api.adminContent(section)
                server.takeRequest()
                val row = page.rows.single().activity!!
                assertFalse(row.toString().contains("hidden"))
                assertTrue(row.choices(AdminAccess(true,setOf("trash.write"))).isEmpty())
                assertTrue(row.copy(source="core.users").choices(all).isEmpty())
                assertTrue(row.copy(id="../").choices(all).isEmpty())
                assertEquals(writable,row.choices(all).isNotEmpty())
                if (!writable) continue
                server.enqueue(response())
                api.drill(section,all,customer,page,AdminDrill.Change(row,ActivityChange.RESTORE))
                assertEquals("/api/admin/core/trash/$resource/$id/restore",server.takeRequest().path)
            }
    }

    @Test fun logAndEventFiltersAreDistinctAndNeverRetainRawDetails() {
        for (section in listOf(AdminSection.LOGS,AdminSection.EVENTS)) {
            val logs = section == AdminSection.LOGS
            val filter = if (logs) DeskFilter("req.1","error","5xx") else DeskFilter("req.1","requestId")
            server.enqueue(response(data="""{"total":21,"items":[{"_id":"$sku","name":"event","level":"error","message":"hidden","path":"hidden","payload":"hidden","requestId":"req.1","jobDeliveries":["hidden"]}]}"""))
            val page = api.adminPage(section,1,"",null,desk=filter)
            val url = server.takeRequest().requestUrl!!
            assertEquals("req.1",url.queryParameter(if (logs) "q" else "requestId"))
            assertEquals(if (logs) "5xx" else null,url.queryParameter("status"))
            assertEquals(if (logs) "error" else null,url.queryParameter("level"))
            assertTrue(page.hasNext)
            assertEquals("req.1",page.rows.single().activity!!.requestId)
            assertFalse(page.toString().contains("hidden"))
            assertThrows(IllegalArgumentException::class.java) { api.adminPage(section,1,"",null,desk=DeskFilter("","unauthorized")) }
        }
    }

    @Test fun dockerRequiresLiveInventoryAndExposesOnlySafeFields() {
        val section = AdminSection.DOCKER
        val filter = DeskFilter("app","attention")
        val body = """{"status":"online","filteredTotal":21,"hasMore":true,"items":[{"state":"running","health":"unhealthy","name":"worker","image":"hidden","labels":"hidden","service":"app"}]}"""
        server.enqueue(response(data=body))
        val page = api.adminPage(section,1,"",null,desk=filter)
        val url = server.takeRequest().requestUrl!!
        assertEquals("/api/admin/core/docker/inventory",url.encodedPath)
        assertEquals("attention",url.queryParameter("state"))
        assertEquals("1",url.queryParameter("page"))
        assertTrue(page.hasNext && page.partial)
        assertFalse(page.toString().contains("hidden"))
        assertEquals("unhealthy",(page.rows.single().infra as Infrastructure.Container).health)
        server.enqueue(response(data=body.replace("online","offline")))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(section) }
    }

    @Test fun taskCursorsAreOpaqueAndBoundToTaskListAndUnknownProgressRemainsUnknown() {
        val section = AdminSection.TASKS
        assertTrue(section.permitted(AdminAccess(true,setOf("tasks.read"))))
        assertTrue(section.permitted(AdminAccess(true,setOf("system.read"))))
        assertFalse(section.permitted(AdminAccess(true,setOf("docker.read"))))
        val filter = DeskFilter("backup","running")
        val body = """{"items":[{"id":"$sku","kind":"backup","progressMode":"indeterminate","progress":0,"metadata":"hidden","title":"hidden","status":"running"}],"nextCursor":"partA.partB"}"""
        server.enqueue(response(data=body))
        val first = api.adminPage(section,1,"",null,desk=filter)
        assertFalse(first.toString().contains("hidden"))
        assertNull((first.rows.single().infra as Infrastructure.Task).progress)
        assertNull(server.takeRequest().requestUrl!!.queryParameter("page"))
        assertThrows(IllegalArgumentException::class.java) { api.adminPage(section,2,"","invalid") }
        assertThrows(IllegalArgumentException::class.java) { api.adminPage(AdminSection.OUTBOX,2,"",first.nextCursor) }
        assertThrows(IllegalArgumentException::class.java) { api.adminPage(section,1,"",null,desk=DeskFilter("a")) }
        server.enqueue(response(data=body.replace(""""partA.partB"""","null")))
        assertFalse(api.adminPage(section,2,"",first.nextCursor,desk=filter).hasNext)
        assertEquals("partA.partB",server.takeRequest().requestUrl!!.queryParameter("cursor"))
    }

    @Test fun moduleDependenciesAndCacheCountersDoNotRetainDetailsOrKeys() {
        val modules = """{"items":[{"id":"db","name":"Database","critical":true,"details":"hidden","status":"degraded","dependents":["core","bad/url"]}]}"""
        server.enqueue(response(data=modules))
        val result = api.adminPage(AdminSection.MODULES,1,"",null,desk=DeskFilter("db","critical"))
        assertFalse(result.toString().contains("hidden"))
        assertEquals(listOf("core"),(result.rows.single().infra as Infrastructure.Module).dependents)
        val cache = """{"fallback":true,"distributed":"hidden","items":[{"namespace":"demo","entries":5,"maxEntries":10,"hits":1,"misses":3,"value":"hidden"}]}"""
        server.enqueue(response(data=cache))
        val stats = api.adminPage(AdminSection.CACHE,1,"",null,desk=DeskFilter("","misses"))
        assertFalse(stats.toString().contains("hidden"))
        assertEquals(Infrastructure.Cache(5,10,1,3,true),stats.rows.single().infra)
    }

    @Test fun retentionUsesExpectedRevisionAndNeverRunsCleanupOrRetriesAConflict() {
        guest()
        val section = AdminSection.RETENTION
        val grant = AdminAccess(true,setOf("retention.write"))
        val policy = """{"key":"audit","days":90,"revision":"default","candidateCount":42,"estimatedBytes":200,"lastCleanup":{"result":"hidden"}}"""
        server.enqueue(response(data="[$policy]"))
        val page = api.adminContent(section)
        server.takeRequest()
        assertFalse(page.toString().contains("hidden"))
        val old = page.rows.single().infra as Infrastructure.Policy
        val command = AdminDrill.Retention(old,180)
        for (days in listOf(0,90,3651)) assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,grant,customer,page,command.copy(days=days))
        }
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,AdminAccess(true,setOf("retention.read")),customer,page,command) }
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,grant,customer,page,command.copy(policy=old.copy(key="../trash"))) }
        server.enqueue(response(409))
        assertThrows(HttpFailure::class.java) { api.drill(section,grant,customer,page,command) }
        val put = server.takeRequest()
        assertEquals("PUT",put.method)
        assertEquals("csrf-one",put.getHeader("X-CSRF-Token"))
        assertEquals("/api/admin/core/retention/audit",put.path)
        assertEquals("""{"days":180,"expectedDays":90,"expectedRevision":"default"}""",put.body.readUtf8())
        server.enqueue(response(data=policy.replace("90","180")))
        assertEquals(DrillResult.Updated,api.drill(section,grant,customer,page,command))
        assertEquals(put.path,server.takeRequest().path)
    }

    @Test fun apiSummaryFiltersExactTraceAndDropsActorAndResponse() {
        val trace = "a".repeat(32)
        val sample = """{"recording":false,"items":[{"traceId":"$trace","method":"GET","route":"/api/test/:id?hidden","response":{"value":"hidden"},"actor":{"name":"hidden"},"url":"hidden","ip":"hidden","statusCode":502,"durationMs":51.7}],"total":41}"""
        server.enqueue(response(data=sample))
        val page = api.adminPage(AdminSection.API_HISTORY,2,"",null,desk=DeskFilter(trace,"error"))
        val url = server.takeRequest().requestUrl!!
        assertEquals("/api/admin/core/api-monitor/history",url.encodedPath)
        assertEquals("summary",url.queryParameter("view"))
        assertEquals("2",url.queryParameter("page"))
        assertEquals("error",url.queryParameter("result"))
        assertEquals(trace,url.queryParameter("traceId"))
        assertNull(url.queryParameter("q"))
        assertTrue(page.hasNext)
        assertEquals(false,page.recording)
        assertFalse(page.toString().contains("hidden"))
        assertEquals("GET /api/test/:id",page.rows.single().title)
        assertEquals(Diagnostic.Request(502,51.7,"",trace,false),page.rows.single().infra)
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.API_HISTORY,1,"",null,desk=DeskFilter(state="incompatible"))
        }
    }

    @Test fun slowApiAlertsUseTheirOwnGrantAndNeverAcceptAnInvalidTrace() {
        val access = AdminAccess(true,setOf("system.read"))
        assertTrue(AdminSection.TRACING.permitted(access))
        assertFalse(AdminSection.API_HISTORY.permitted(access))
        server.enqueue(response(data="""{"items":[{"level":"error","method":"POST","path":"/api/test/123","traceId":"hidden","details":"hidden","durationMs":3312}],"total":1}"""))
        val page = api.adminPage(AdminSection.TRACING,1,"",null,desk=DeskFilter("test"))
        assertEquals("POST /api/test/:id",page.rows.single().title)
        assertEquals(Diagnostic.Request(null,3312.0,"","",true),page.rows.single().infra)
        assertFalse(page.toString().contains("hidden"))
        val url = server.takeRequest().requestUrl!!
        assertEquals("/api/admin/core/tracing/alerts",url.encodedPath)
        assertEquals("test",url.queryParameter("q"))
        assertNull(url.queryParameter("view"))
    }

    @Test fun capacityUsesHostReservesAndDoesNotForecastOnStaleData() {
        val host = """{"host":{"label":"VPS1","address":"hidden"},"state":"available","data":{"cpuPercent":12.5,"memory":{"MemAvailableBytes":120},"mounts":[{"state":"available","data":{"availableBytes":500,"path":"hidden"}}]},"forecast":{"state":"available","daysToFull":2.8}}"""
        val sample = """{"policy":{"minimumDiskReserveBytes":600},"items":[$host]}"""
        server.enqueue(response(data=sample))
        val selected = api.adminPage(AdminSection.CAPACITY,1,"",null,desk=DeskFilter("VPS","attention"))
        assertEquals(Diagnostic.Host("available",12.5,120,500,"",2.8,true),selected.rows.single().infra)
        assertFalse(selected.toString().contains("hidden"))
        server.enqueue(response(data=sample.replaceFirst("available","stale")))
        assertNull((api.adminContent(AdminSection.CAPACITY).rows.single().infra as Diagnostic.Host).days)
    }

    @Test fun workersExposePartialSnapshotAndVersionDriftWithoutActivity() {
        val sample = """{"state":"stale","data":{"total":3,"items":[{"nodeId":"worker1","state":"idle"},{"nodeId":"worker2","state":"busy","differentRelease":true,"activity":["hidden"],"host":"hidden","concurrency":4}]}}"""
        server.enqueue(response(data=sample))
        val page = api.adminPage(AdminSection.WORKERS,1,"",null,desk=DeskFilter(state="different"))
        assertTrue(page.partial)
        assertEquals("stale",page.snapshotState)
        assertEquals("worker2",page.rows.single().title)
        assertFalse(page.toString().contains("hidden"))
        server.enqueue(response(data="""{"state":"unavailable","data":null}"""))
        assertEquals("unavailable",api.adminContent(AdminSection.WORKERS).snapshotState)
    }

    @Test fun dependencyInventoryBindsScopeAndOnlyShowsKnownPackageFields() {
        val dep = """{"name":"@org/lib","version":"1.0.0","latest":"2.0.0","section":"dependencies","advisory":{"via":"hidden"},"kind":"major","path":"hidden"}"""
        val sample = """{"scope":"soketi","rows":[${List(21) { dep }.joinToString()}],"error":"hidden"}"""
        val filter = DeskFilter("lib","advisory","soketi")
        server.enqueue(response(data=sample))
        val page = api.adminPage(AdminSection.PACKAGES,2,"",null,desk=filter)
        assertEquals("soketi",server.takeRequest().requestUrl!!.queryParameter("scope"))
        assertTrue((page.rows.single().infra as Diagnostic.Dependency).direct)
        assertFalse(page.toString().contains("hidden"))
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.PACKAGES,1,"",null,desk=filter.copy(assignment="../core"))
        }
        server.enqueue(response(data=sample))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(AdminSection.PACKAGES) }
    }

    @Test fun botSummaryAndChecksRespectEachChannelAndIgnoreMessages() {
        guest()
        for (section in listOf(AdminSection.ZALO,AdminSection.TELEGRAM)) {
            val channel = section.name.lowercase()
            val manager = AdminAccess(true,setOf("$channel.write","$channel.bots.manage"))
            val other = if (section == AdminSection.ZALO) AdminSection.TELEGRAM else AdminSection.ZALO
            assertFalse(other.permitted(manager))
            server.enqueue(response(data="""{"canManage":true,"messages":["hidden"],"bots":[{"id":"$sku","name":"Alerts","active":true,"verified":true,"mcp":false,"limit":20,"used":20,"groups":1,"token":"hidden"}]}"""))
            val page = api.adminPage(section,1,"",null,desk=DeskFilter("Alerts","quota"))
            assertFalse(page.toString().contains("hidden"))
            assertEquals("/api/admin/core/$channel?view=summary",server.takeRequest().path)
            val item = page.rows.single().connection as AdminConnection.Bot
            val command = AdminDrill.Connection(item,ChannelAction.VERIFY)
            assertTrue(item.copy(active=false).actions(manager).isEmpty())
            assertTrue(item.copy(managed=false).actions(manager).isEmpty())
            assertThrows(IllegalArgumentException::class.java) {
                api.drill(section,AdminAccess(true,setOf("$channel.write")),customer,page,command)
            }
            server.enqueue(response(data="""{"verified":true}"""))
            assertEquals(DrillResult.Updated,api.drill(section,manager,customer,page,command))
            val check = server.takeRequest()
            assertEquals("/api/admin/core/$channel/test",check.path)
            assertEquals("""{"bot":"$sku"}""",check.body.readUtf8())
            assertEquals("csrf-one",check.getHeader("X-CSRF-Token"))
        }
    }

    @Test fun facebookBridgeIsPersonalOnlyAndBoundToExactSlotAndRevision() {
        guest()
        val admin = AdminAccess(true,setOf("mcp.write","system.write"))
        val section = AdminSection.FACEBOOK
        assertFalse(section.permitted(AdminAccess(true,setOf("mcp.write"))))
        server.enqueue(response(data="""{"setup":{"external":false,"revision":"$customer","channels":[{"slot":"personal-$sku","channel":"personal","label":"Office","configured":true,"managed":true,"running":false,"state":"stopped","account":"hidden"},{"slot":"page","channel":"page","configured":true}]}}"""))
        val page = api.adminContent(section)
        server.takeRequest()
        assertFalse(page.toString().contains("hidden"))
        assertTrue(page.rows.last().connection!!.actions(admin).isEmpty())
        val item = page.rows.first().connection as AdminConnection.Facebook
        val start = AdminDrill.Connection(item,ChannelAction.START)
        assertTrue(item.copy(slot="personal/../page").actions(admin).isEmpty())
        assertTrue(item.copy(managed=false).actions(admin).isEmpty())
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,admin,customer,page,start.copy(item=item.copy(slot="personal")))
        }
        server.enqueue(response(409))
        assertThrows(HttpFailure::class.java) { api.drill(section,admin,customer,page,start) }
        val post = server.takeRequest()
        assertEquals("/api/admin/core/mcp/facebook/accounts",post.path)
        assertEquals("""{"channel":"personal","slot":"personal-$sku","revision":"$customer","action":"start"}""",post.body.readUtf8())
    }

    @Test fun mcpResumeRejectsChangedOriginAndDoesNotReuseStalePause() {
        guest()
        val admin = AdminAccess(true,setOf("mcp.write"))
        val section = AdminSection.MCP
        val id = "mcpc_"+"z".repeat(43)
        val key = "b".repeat(64)
        server.enqueue(response(data="""{"enabled":true,"canManage":true,"clients":[{"id":"$id","name":"Report","calls":7,"tool":"report","paused":true,"originChanged":false,"pauseId":"$key","redirectUri":"hidden","sessions":["hidden"]}]}"""))
        val page = api.adminContent(section)
        assertEquals("/api/admin/core/mcp?view=summary",server.takeRequest().path)
        val item = page.rows.single().connection as AdminConnection.Client
        assertFalse(page.toString().contains(key))
        assertFalse(page.toString().contains("hidden"))
        assertTrue(item.copy(changed=true).actions(admin).isEmpty())
        assertTrue(item.copy(id="../").actions(admin).isEmpty())
        assertTrue(item.copy(enabled=false).actions(admin).isEmpty())
        val command = AdminDrill.Connection(item,ChannelAction.RESUME)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,admin,customer,page,command.copy(item=item.copy(pauseId="a".repeat(64))))
        }
        server.enqueue(response(data="""{"id":"$id","paused":false}"""))
        assertEquals(DrillResult.Updated,api.drill(section,admin,customer,page,command))
        val resume = server.takeRequest()
        assertEquals("/api/admin/core/mcp/clients/$id/resume",resume.path)
        assertEquals("""{"pauseId":"$key"}""",resume.body.readUtf8())
    }

    @Test fun notifyVnRequiresCheckedConfigAndNeverRetainsDeviceTokensOrProjectIds() {
        guest()
        val section = AdminSection.FCM
        val admin = AdminAccess(true,setOf("secrets.write"))
        val config = """{"configured":true,"enabled":false,"checkedOk":true,"canWrite":true,"devices":2,"revision":"rev1","projectId":"hidden"}"""
        server.enqueue(response(data=config))
        server.enqueue(response(data="""{"total":21,"items":[{"label":"Phone","connected":true,"blocked":false,"token":"hidden"}]}"""))
        val page = api.adminContent(section)
        assertTrue(page.hasNext)
        assertEquals(section.path,server.takeRequest().path)
        assertEquals("/api/admin/core/fcm/devices",server.takeRequest().requestUrl!!.encodedPath)
        assertFalse(page.toString().contains("hidden"))
        val push = page.fcm!!
        assertFalse(ChannelAction.ENABLE in push.copy(valid=false).actions(admin))
        assertTrue(push.actions(AdminAccess(true,setOf("secrets.read"))).isEmpty())
        val enable = AdminDrill.Push(push,ChannelAction.ENABLE)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,admin,customer,page,enable.copy(config=push.copy(revision="rev2")))
        }
        server.enqueue(response(data=config.replace("rev1","rev2").replace("false","true")))
        assertEquals(DrillResult.Updated,api.drill(section,admin,customer,page,enable))
        val put = server.takeRequest()
        assertEquals("PUT",put.method)
        assertEquals("/api/admin/core/fcm/state",put.path)
        assertEquals("""{"revision":"rev1","enabled":true}""",put.body.readUtf8())
    }

    @Test fun releaseHistoryBindsFullCommitAndSeparatesEvidenceFromDeployments() {
        val sha = "a".repeat(40)
        val data = """{"runtime":{"coreVersion":"1.2.3","releaseSha":"$sha"},"status":"available","history":[{"action":"deploy","sha":"$sha","status":"success","notes":"hidden"}],"runs":[{"source":"ci","sha":"$sha","result":"failure"},{"sha":"aaaaaaaaaaaa","result":"success"}]}"""
        server.enqueue(response(data=data))
        val page = api.adminPage(AdminSection.RELEASES,1,"",null,desk=DeskFilter(state="current"))
        assertEquals(2,page.rows.size)
        assertEquals("failure",(page.rows.last().release as ReleaseEntry.Build).status)
        assertFalse(page.toString().contains("hidden"))
        assertEquals("/api/admin/core/operations/release-dossier",server.takeRequest().path)
        server.enqueue(response(data=data.replace(sha,"")))
        assertTrue(api.adminPage(AdminSection.RELEASES,1,"",null,desk=DeskFilter(state="current")).rows.isEmpty())
    }

    @Test fun smokeChecksRequireCurrentEvidenceAndNeverDispatchBrowserOrDisabledProviders() {
        guest()
        val sha = "a".repeat(40)
        val old = "b".repeat(40)
        val data = """{"release":{"releaseSha":"$sha"},"ready":true,"providers":[{"id":"smtp","label":"SMTP","enabled":true,"fresh":true,"status":"pass","evidence":{"releaseSha":"$old","details":"hidden"}}]}"""
        server.enqueue(response(data=data))
        val section = AdminSection.SMOKE
        val page = api.adminContent(section)
        server.takeRequest()
        assertEquals("pending",page.releaseStatus?.state)
        assertFalse(page.toString().contains("hidden"))
        val item = page.rows.single().release as ReleaseEntry.Provider
        assertEquals("stale",item.state)
        val admin = AdminAccess(true,setOf("*"))
        assertFalse(item.copy(key="browser_ci").canRun(admin))
        assertFalse(item.copy(external=true).canRun(admin))
        assertFalse(item.copy(required=false).canRun(admin))
        assertFalse(item.copy(key="../run").canRun(admin))
        assertFalse(item.canRun(AdminAccess(true,setOf("system.write"))))
        val check = AdminDrill.CheckProvider(item)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,admin,customer,page,check.copy(provider=item.copy(key="turnstile")))
        }
        server.enqueue(response(data="""{"provider":"smtp","status":"pass","releaseSha":"$old"}"""))
        assertThrows(DeskChanged::class.java) { api.drill(section,admin,customer,page,check) }
        val call = server.takeRequest()
        assertEquals("/api/admin/system/release-smoke/smtp/run",call.path)
        assertEquals("{}",call.body.readUtf8())
        assertEquals("csrf-one",call.getHeader("X-CSRF-Token"))
    }

    @Test fun staleLoadBalancerNeverClaimsLiveRoutingAndUnmatchedSamplesRemainVisible() {
        val sample = """{"configuration":{"nodes":[{"name":"A","slot":"a","instanceId":"node-1","address":"hidden","notes":"hidden"}]},"controller":{"available":true,"configured":true,"controllerFresh":false,"nodes":[{"id":"a","routed":true}]},"observed":[{"label":"B","instanceId":"node-2","state":"active"},{"label":"A","instanceId":"node-1","state":"active"}]}"""
        server.enqueue(response(data=sample))
        val page = api.adminContent(AdminSection.BALANCER)
        assertEquals("stale",page.releaseStatus?.state)
        assertNull((page.rows.first().release as ReleaseEntry.Node).routed)
        assertTrue((page.rows.first().release as ReleaseEntry.Node).linked)
        assertFalse((page.rows.last().release as ReleaseEntry.Node).linked)
        assertFalse(page.toString().contains("hidden"))
        server.enqueue(response(data=sample.replace("false","true")))
        val live = api.adminContent(AdminSection.BALANCER)
        assertEquals(true,(live.rows.first().release as ReleaseEntry.Node).routed)
    }

    @Test fun smtpHistoryRejectsWrongCursorAndChecksOnlyWithEmailWrite() {
        guest()
        val body = """{"items":[{"_id":"$sku","source":"probe","status":"up","latencyMs":81,"reason":"hidden"}],"nextCursor":"$sku"}"""
        val section = AdminSection.SMTP
        server.enqueue(response(data=body))
        val page = api.adminContent(section)
        assertEquals(sku,page.nextCursor)
        assertFalse(page.toString().contains("hidden"))
        server.takeRequest()
        server.enqueue(response(data=body))
        assertThrows(ProtocolFailure::class.java) { api.adminPage(section,2,"",sku) }
        assertEquals(sku,server.takeRequest().requestUrl!!.queryParameter("cursor"))
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("system.write")),customer,page,AdminDrill.CheckSmtp)
        }
        server.enqueue(response(data="""{"smtp":{"status":"up"}}"""))
        val writer = AdminAccess(true,setOf("system.read","email.write"))
        assertEquals(DrillResult.Updated,api.drill(section,writer,customer,page,AdminDrill.CheckSmtp))
        val check = server.takeRequest()
        assertEquals("/api/admin/system/health/smtp",check.path)
        assertEquals("POST",check.method)
    }

    @Test fun mobileChecksOnlyDeclaredNativeCertificateRelationsWithoutCookiesOrRedirects() {
        guest()
        val fingerprint = List(32) { "AA" }.joinToString(":")
        val config = """{"packageName":"pro.quangit.app","fingerprints":["hidden"],"currentRelease":{},"assetLinksUrl":"https://elsewhere.invalid"}"""
        val entry = """{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.ismd5.app","sha256_cert_fingerprints":["$fingerprint"]}}"""
        val other = entry.replace("com.ismd5.app","org.other").replace("handle_all_urls","get_login_creds")
        server.enqueue(response(data=config))
        server.enqueue(MockResponse().setHeader("Content-Type","application/json").setBody("[$entry,$other]"))
        val page = api.adminContent(AdminSection.MOBILE)
        val mobile = page.rows.single().release as ReleaseEntry.Mobile
        assertEquals(setOf("aa".repeat(32)),mobile.links)
        assertTrue(mobile.credentials!!.isEmpty())
        assertFalse(page.toString().contains("hidden"))
        server.takeRequest()
        val public = server.takeRequest()
        assertEquals("/.well-known/assetlinks.json",public.path)
        assertNull(public.getHeader("Cookie"))
        server.enqueue(response(data=config))
        server.enqueue(MockResponse().setResponseCode(302).setHeader("Location","https://elsewhere.invalid"))
        val missing = api.adminContent(AdminSection.MOBILE)
        assertNull((missing.rows.single().release as ReleaseEntry.Mobile).links)
    }

    @Test fun databaseAndQueryMonitoringAreSeparateGrantsAndNeverRetainQueryBodies() {
        val db = AdminAccess(true, setOf("database.read"))
        assertTrue(AdminSection.DB_HEALTH.permitted(db))
        assertFalse(AdminSection.DB_QUERIES.permitted(db))
        assertFalse(AdminSection.IMPORTS.permitted(db))
        assertFalse(AdminSection.REPAIRS.permitted(db))
        assertFalse(AdminSection.REDIS_HISTORY.permitted(db))
        server.enqueue(response(data = """{"status":"healthy","totals":{"documents":77},"connection":{"connected":true,"pingMs":5},
            "warnings":[],"indexes":{"candidateCount":2,"conflictCount":0},"collections":[
            {"name":"Events","storageBytes":70,"indexBytes":100,"indexes":[{"name":"private_value"}]},
            {"name":"Users","available":false}]}"""))
        val result = api.adminPage(AdminSection.DB_HEALTH, 1, "", null, desk=DeskFilter("event", "largeIndex"))
        assertEquals("degraded", result.database?.state)
        assertEquals("Events", result.rows.single().title)
        assertFalse(result.toString().contains("private_value"))
        assertEquals("/api/admin/core/database-health", server.takeRequest().path)
        val query = """{"commandMonitoring":"available","pool":{"checkedOut":5,"failed":3},"shapes":[
            {"command":"find","collection":"orders","count":6,"errors":1,"maxMs":1000.25,"shape":{"private_value":1}},
            {"command":"count","collection":"orders","count":8,"errors":0,"maxMs":50}]}"""
        for (filter in listOf("slow","error")) {
            server.enqueue(response(data = query))
            val page = api.adminPage(AdminSection.DB_QUERIES, 1, "", null, desk=DeskFilter("ORDERS", filter))
            assertEquals(5L, page.database?.poolUsed)
            assertEquals("find", (page.rows.single().record as DataRecord.Query).command)
            assertFalse(page.toString().contains("private_value"))
            assertEquals("/api/admin/core/operations/database/performance", server.takeRequest().path)
        }
    }

    @Test fun redisHistoryPreservesMissingSamplesAndSeparatesHourlyPages() {
        server.enqueue(response(data = """{"total":21,"state":"available","items":[{"at":"2027-01-01T00:00:00.000Z",
            "identity":"private_value","values":{"redisMemoryBytes":null,"redisLatencyMs":0.25,"redisErrorsInSample":0}}]}"""))
        val page = api.adminPage(AdminSection.REDIS_HISTORY, 2, "", null, desk=DeskFilter(state="1h"))
        assertFalse(page.hasNext)
        assertEquals(DataRecord.Redis(null,null,0.25,0,null), page.rows.single().record)
        assertFalse(page.toString().contains("private_value"))
        assertEquals("/api/admin/core/operations/redis/history?page=2&limit=20&resolution=1h", server.takeRequest().path)
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.REDIS_HISTORY, 1, "", null, desk=DeskFilter(state="1m"))
        }
        assertEquals(1, server.requestCount)
    }

    @Test fun repairHistoryIsReadOnlyAndRejectsPreviewSelection() {
        server.enqueue(response(data = """{"items":[{"id":"0123456789abcdef01234567","tool":"cache_rebuild",
            "status":"running","progress":30,"actorName":"private_value","error":"private_value"}],"total":40}"""))
        val page = api.adminPage(AdminSection.REPAIRS, 1, "", null, desk=DeskFilter("A & B", "running"))
        assertTrue(page.hasNext)
        assertEquals(30L, (page.rows.single().record as DataRecord.Repair).progress)
        assertFalse(page.toString().contains("private_value"))
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("A & B", request.requestUrl?.queryParameter("q"))
        assertEquals("running", request.requestUrl?.queryParameter("status"))
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.REPAIRS, 1, "", null, desk=DeskFilter(state="preview"))
        }
        assertEquals(1, server.requestCount)
    }

    @Test fun failedImportCanHavePartialWritesAndInvalidCountsAreRejected() {
        val history = """{"items":[{"_id":"0123456789abcdef01234567","state":"failed","entries":["private_value"],
            "summary":{"total":4,"create":1,"update":2,"unchanged":1,"applied":1}}],"total":1,"page":1,"limit":20}"""
        server.enqueue(response(data = history))
        val result = api.adminPage(AdminSection.IMPORTS, 1, "", null, desk=DeskFilter("failed"))
        assertEquals(1L, (result.rows.single().record as DataRecord.Import).applied)
        assertFalse(result.toString().contains("private_value"))
        assertEquals("/api/admin/core/data-transfer/history?page=1&limit=20&q=failed", server.takeRequest().path)
        server.enqueue(response(data = history.replace("\"applied\":1", "\"applied\":4")))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(AdminSection.IMPORTS) }
        server.enqueue(response(403))
        assertThrows(HttpFailure::class.java) { api.adminContent(AdminSection.IMPORTS) }
    }

    @Test fun taskReportsRespectIndividualPermissions() {
        val scoped = AdminAccess(true, setOf("tasks.read"))
        val inventory = AdminAccess(true, setOf("tasks.coverage.read"))
        val system = AdminAccess(true, setOf("system.read"))
        assertEquals(setOf(AdminSection.COVERAGE), taskReports.filter { it.permitted(inventory) }.toSet())
        assertEquals(setOf(AdminSection.STUCK, AdminSection.TASK_STATS, AdminSection.COVERAGE),
            taskReports.filter { it.permitted(scoped) }.toSet())
        assertTrue(taskReports.all { it.permitted(system) })
        assertFalse(taskReports.any { it.permitted(AdminAccess(false, setOf("*"))) })
    }

    @Test fun stalledTasksAreOnlyCandidatesAndDoNotTriggerAnAction() {
        val id = "0123456789abcdef01234567"
        val scan = """{"checkedAt":"2027-01-01T00:00:00.000Z","actionTaken":false,"items":[
            {"id":"$id","kind":"backup.restore","stale":true,"status":"waiting","stage":"private_value",
            "reason":"lease_expired_needs_native_verification"}]}"""
        server.enqueue(response(data = scan))
        val result = api.adminPage(AdminSection.STUCK,1,"",null,desk=DeskFilter("backup","expired"))
        assertTrue((result.rows.single().diagnostic as TaskRecord.Stalled).expired)
        assertFalse(result.toString().contains("private_value"))
        val call = server.takeRequest()
        assertEquals("/api/admin/system/tasks/stuck?limit=100",call.path)
        assertEquals("GET",call.method)
        server.enqueue(response(data = scan.replace("false","true")))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(AdminSection.STUCK) }
        assertEquals(2,server.requestCount)
    }

    @Test fun expiredJobLeasesAreSeparateFromActiveLocks() {
        server.enqueue(response(data = """{"checkedAt":"2027-01-01T00:00:00.000Z","truncated":true,
            "locks":[{"kind":"deploy","active":true,"leaseState":"active"}],
            "jobs":[{"kind":"cron","active":false,"leaseState":"expired","owner":"private_value"}]}"""))
        val result = api.adminPage(AdminSection.LOCKS,1,"",null,desk=DeskFilter(state="expired"))
        assertTrue((result.report as TaskReport.Scan).limited)
        assertTrue((result.rows.single().diagnostic as TaskRecord.Lease).job)
        assertFalse(result.toString().contains("private_value"))
        assertEquals("/api/admin/system/tasks/locks?limit=100&activeOnly=false",server.takeRequest().path)
    }

    @Test fun taskStatisticsDoNotInventLatencyWhenThereAreNoCompletedTasks() {
        server.enqueue(response(data = """{"from":"2026-12-25","to":"2027-01-01","durationSampleCount":0,
            "durationMs":{"p50":0,"p95":0},"total":4,"children":2,"countsByCategoryAndStatus":{
            "backup":{"running":2,"failed":1},"legacy":{"waiting":1}}}"""))
        val result = api.adminPage(AdminSection.TASK_STATS,1,"",null,desk=DeskFilter(state="running"))
        assertNull((result.report as TaskReport.Stats).p95)
        assertEquals(TaskRecord.Count("running",2),result.rows.single().diagnostic)
        assertEquals("/api/admin/system/tasks/analytics",server.takeRequest().path)
    }

    @Test fun staticCoverageNeverImpliesRuntimeVerification() {
        server.enqueue(response(data = """{"total":5,"runtimeVerified":false,"validation":{"valid":true},
            "byGroup":{"BK":{"total":5,"full":1,"partial":1,"missing":0,"blocked":2,"excluded":1,"notImplemented":0}}}"""))
        val result = api.adminPage(AdminSection.COVERAGE,1,"",null,desk=DeskFilter(state="gaps"))
        assertEquals(TaskReport.Coverage(true,false,5),result.report)
        assertEquals(2L,(result.rows.single().diagnostic as TaskRecord.Group).blocked)
        assertEquals("/api/admin/system/tasks/coverage",server.takeRequest().path)
    }

    @Test fun browserReportsExcludePolicyDetailsAndAllLocations() {
        val item = """{"directive":"script-src private_value","disposition":"report","blocked":"private_value",
            "source":"private_value","document":"private_value","count":2}"""
        val items = List(21) { item }.joinToString(",")
        server.enqueue(response(data = """{"violations":42,"fingerprints":21,"items":[$items]}"""))
        val result = api.adminPage(AdminSection.CSP,2,"",null,desk=DeskFilter("script","report"))
        assertEquals("script-src",result.rows.single().title)
        assertFalse(result.hasNext)
        assertFalse(result.toString().contains("private_value"))
        assertEquals("/api/admin/system/csp-reports",server.takeRequest().path)
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.CSP,1,"",null,desk=DeskFilter(state="expired"))
        }
    }

    @Test fun websiteAnalyticsRequiresBothGrantsAndDoesNotTreatOptOutAsZero() {
        for (section in listOf(AdminSection.INSTALLS, AdminSection.WEB_ERRORS)) {
            assertFalse(section.permitted(AdminAccess(true, setOf("settings.read"))))
            assertFalse(section.permitted(AdminAccess(true, setOf("analytics.read"))))
            assertTrue(section.permitted(AdminAccess(true, setOf("settings.read", "analytics.read"))))
        }
        server.enqueue(response(data = """{"enabled":false,"total":0}"""))
        assertNull((api.adminContent(AdminSection.INSTALLS).rows.single().website as WebsiteRecord.Installs).count)
        assertEquals("/api/admin/mobile-app/installs", server.takeRequest().path)
        server.enqueue(response(data = """{"enabled":true,"items":[
            {"_id":500,"total":20,"recent":10,"previous":8,"spike":true},
            {"_id":404,"total":9,"recent":3,"previous":5,"spike":false}]}"""))
        val errors = api.adminPage(AdminSection.WEB_ERRORS,1,"",null,desk=DeskFilter(state="spike"))
        assertEquals("HTTP 500",errors.rows.single().title)
        assertEquals("/api/admin/error-pages/insights",server.takeRequest().path)
    }

    @Test fun websiteRevisionsShowOnlyFieldNamesAndScope() {
        server.enqueue(response(data = """[{"scope":"general","changed":["theme","appName"],
            "actor":"private_value","previous":{"theme":"private_value"}}]"""))
        val page = api.adminPage(AdminSection.SITE_HISTORY,1,"",null,desk=DeskFilter("theme","general"))
        assertEquals(2,(page.rows.single().website as WebsiteRecord.Revision).fields.size)
        assertFalse(page.toString().contains("private_value"))
        assertEquals("/api/admin/site-settings/history",server.takeRequest().path)
    }

    @Test fun tableSettingsResolveOverridesThenApplyVariantLimits() {
        server.enqueue(response(data = """{"defaults":{"mode":"page","pageSize":50,"batchSize":25,"preset":"basic"},
            "sizes":[10,25,50,100],"tables":{"admin.users":"users","admin.redis-keys":"operations"},
            "variants":{"admin.redis-keys":{"sizes":[10],"modes":["scroll"]}},
            "value":{"global":{"pageSize":100},"sections":{"operations":{"preset":"advanced"}},
            "tables":{"admin.redis-keys":{"batchSize":50}}}}"""))
        val rows = api.adminPage(AdminSection.TABLES,1,"",null,desk=DeskFilter(state="override")).rows
        assertEquals(WebsiteRecord.Table("operations","scroll",10,10,"advanced",true),rows.single().website)
        assertEquals("/api/admin/table-presentation",server.takeRequest().path)
    }

    @Test fun cancellationNeedsVisibleUnchangedPendingDeliveryAndMatchingReceipt() {
        guest()
        val id = "a".repeat(64)
        val viewer = "b".repeat(24)
        val grant = AdminAccess(true, setOf("notifications.write"))
        val section = AdminSection.DELIVERIES
        val item = """{"id":"$id","status":"pending","title":"private_value","total":15,"processed":0,"skipped":0}"""
        server.enqueue(response(data = "[$item]"))
        val content = api.adminContent(section)
        assertFalse(content.toString().contains("private_value"))
        assertEquals("/api/admin/notifications/history", server.takeRequest().path)
        val command = AdminDrill.CancelDelivery(content.rows.single().website as WebsiteRecord.Delivery)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true, emptySet()),viewer,content,command)
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,grant,viewer,content,AdminDrill.CancelDelivery(command.item.copy(id="../cancel")))
        }
        server.enqueue(response(data = "[$item]".replace("pending","processing")))
        assertThrows(DeskChanged::class.java) { api.drill(section,grant,viewer,content,command) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data = "[$item]"))
        server.enqueue(response(data = item.replace("pending","cancelled")))
        assertEquals(DrillResult.Updated,api.drill(section,grant,viewer,content,command))
        assertEquals("GET",server.takeRequest().method)
        val post = server.takeRequest()
        assertEquals("POST",post.method)
        assertEquals("/api/admin/notifications/$id/cancel",post.path)
        assertEquals("csrf-one",post.getHeader("X-CSRF-Token"))
    }

    @Test fun backupStorageDoesNotInferForecastOrAssumeAllSizesKnown() {
        server.enqueue(response(data="""{"local":{"count":5,"pinned":2,"duplicate":1,"unknown":1,"bytes":3500000000000},
            "disk":{"free":700000000000,"used":3600000000000,"threshold":80},"daysLeft":null,
            "stores":{"r2":"private_value"}}"""))
        val row = api.adminContent(AdminSection.BACKUP_SPACE).rows.single()
        val space = row.recovery as RecoveryRecord.Space
        assertEquals(3500000000000L,space.bytes)
        assertNull(space.days)
        assertEquals(1L,space.unknown)
        assertFalse(row.toString().contains("private_value"))
        assertEquals("/api/admin/backups/library/dashboard",server.takeRequest().path)
    }

    @Test fun incrementalPointsFilterBeforePagingAndKeepUnreadableManifests() {
        val items = (1..23).map { """{"id":"2027-01-01T00-00-00-$it","full":false,"depth":1,"bytes":101,"saved":50}""" }
        val body = (listOf("""{"id":"2026-12-31T10-20-31Z","damaged":true}""") + items).joinToString(",","[","]")
        server.enqueue(response(data=body))
        val page = api.adminPage(AdminSection.POINTS,2,"",null,desk=DeskFilter("2027","delta"))
        assertEquals(3,page.rows.size)
        assertFalse(page.hasNext)
        assertEquals("/api/admin/backups/library/points",server.takeRequest().path)
        server.enqueue(response(data=body))
        val damaged = api.adminPage(AdminSection.POINTS,1,"",null,desk=DeskFilter(state="damaged"))
        assertNull((damaged.rows.single().recovery as RecoveryRecord.Point).bytes)
        assertThrows(IllegalArgumentException::class.java) {
            api.adminPage(AdminSection.POINTS,1,"",null,desk=DeskFilter(state="delete"))
        }
    }

    @Test fun recoveryHistorySearchIsServerSideWithoutRawDiagnostics() {
        val id = "a".repeat(32)
        server.enqueue(response(data="""{"items":[{"id":"$id","status":"failed","scope":"database",
            "backupId":"2026-12-31T10-20-31Z","error":"private_value"}],"total":21}"""))
        val page = api.adminPage(AdminSection.RECOVERY,2,"",null,desk=DeskFilter("failed"))
        val req = server.takeRequest()
        assertEquals("GET",req.method)
        assertEquals("2",req.requestUrl!!.queryParameter("page"))
        assertEquals("failed",req.requestUrl!!.queryParameter("q"))
        assertEquals(id,(page.rows.single().recovery as RecoveryRecord.Job).id)
        assertFalse(page.toString().contains("private_value"))
        assertFalse(page.hasNext)
    }

    @Test fun copyIsNotVerificationAndDispatchHoldRemainsVisible() {
        val id = "2026-12-31T10-20-31Z"
        server.enqueue(response(data="""{"latest":"$id","lastCopy":{"id":"$id"},"verified":null,
            "offsite":null,"recovery":null,"checkedAt":"2027-01-01T00:00:00Z","dispatchHeld":true}"""))
        val overview = api.adminContent(AdminSection.CONTINUITY).rows.single().recovery as RecoveryRecord.Overview
        assertEquals(id,overview.copied)
        assertNull(overview.offsite)
        assertTrue(overview.held)
    }

    @Test fun labEvidenceIsNotProductionReadiness() {
        val body = """{"targets":{"rpoHours":24,"rtoMinutes":120},"checkedAt":"2027-01-01T00:00:00Z",
            "local":{"verifiedRpoMet":true},"offsite":{"rpoMet":true},"escrow":{"note":"private_value"},
            "operations":{"state":"blocked","blockers":["lab_evidence_only"],
            "serviceRto":{"state":"lab","minutes":45.5,"met":true}}}"""
        server.enqueue(response(data=body))
        val report = api.adminContent(AdminSection.DR_STATUS).rows.single().recovery as RecoveryRecord.Readiness
        assertEquals("lab",report.state)
        assertEquals(listOf("lab_evidence_only"),report.blockers)
        assertFalse(report.toString().contains("private_value"))
        server.enqueue(response(data=body.replace("blocked","ready")))
        assertThrows(ProtocolFailure::class.java) { api.adminContent(AdminSection.DR_STATUS) }
    }

    @Test fun apiKeysSearchServerAndKeepCredentialsOutOfTheProjection() {
        server.enqueue(response(data="""{"total":1,"page":1,"limit":20,"items":[{"status":"expired",
            "name":"Demo","prefix":"private_value","key":"private_value","user":{"name":"private_value"},
            "rateLimit":60,"rateLimitWindowMinutes":1,"scopes":["users.read"],
            "usage":{"requests":50,"errors":1,"limited":2,"averageMs":33}}]}"""))
        val page = api.adminPage(AdminSection.API_KEYS,1,"",null,desk=DeskFilter("Demo","expired"))
        val item = page.rows.single().apiEntry as ApiEntry.Credential
        val url = server.takeRequest().requestUrl!!
        assertEquals("Demo",url.queryParameter("q"))
        assertEquals("expired",url.queryParameter("status"))
        assertEquals(2L,item.limited)
        assertEquals(listOf("users.read"),item.scopes)
        assertFalse(item.toString().contains("private_value"))
        assertFalse(page.toString().contains("Demo"))
    }

    @Test fun routeCatalogOverDefaultLimitIsBoundedAndFilteredBeforePaging() {
        val routes = (1..2500).joinToString(",") {
            """{"method":"GET","path":"/api/module/$it","enabled":true,"protected":false,"source":"core","category":"other","id":"GET /api/module/$it"}"""
        }
        server.enqueue(response(data="""{"settings":{"record":false},"stats":{"total":0,"active":0,"failed":0},"routes":[$routes]}"""))
        val content = api.adminPage(AdminSection.API_ROUTES,1,"",null,desk=DeskFilter("module/2500"))
        assertFalse(content.hasNext)
        assertEquals("/api/module/2500",(content.rows.single().apiEntry as ApiEntry.Route).path)
    }

    @Test fun apiRouteFiltersAndRecordingChangeRequireVisibleCurrentSettings() {
        guest()
        val data = """{"settings":{"record":false},"stats":{"total":80,"active":2,"failed":3},"routes":[
            {"method":"GET","path":"/api/admin","enabled":true,"protected":true},
            {"method":"POST","path":"/api/sample","enabled":false,"protected":false}]}"""
        server.enqueue(response(data=data))
        val section = AdminSection.API_ROUTES
        val content = api.adminPage(section,1,"",null,desk=DeskFilter("GET","protected"))
        assertEquals("/api/admin",(content.rows.single().apiEntry as ApiEntry.Route).path)
        assertEquals("/api/admin/core/api-monitor/overview",server.takeRequest().path)
        val command = AdminDrill.ToggleApi(content.apiSummary!!.control)
        val actor = "b".repeat(24)
        val grant = AdminAccess(true,setOf("api.write"))
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("api.read")),actor,content,command)
        }
        server.enqueue(response(data="""{"settings":{"record":true}}"""))
        assertThrows(DeskChanged::class.java) { api.drill(section,grant,actor,content,command) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data=data))
        server.enqueue(response(data="""{"record":true}"""))
        assertEquals(DrillResult.Updated,api.drill(section,grant,actor,content,command))
        assertEquals("GET",server.takeRequest().method)
        val patch = server.takeRequest()
        assertEquals("/api/admin/core/api-monitor/settings",patch.path)
        assertEquals("PATCH",patch.method)
        assertEquals("""{"record":true}""",patch.body.readUtf8())
        assertEquals("csrf-one",patch.getHeader("X-CSRF-Token"))
    }

    @Test fun journeyHistoryAndScheduleStayBoundToTheModeAndRevision() {
        guest()
        val data = """{"mode":"read","minutes":5,"revision":2,"enabled":false,"running":false,
            "pendingCleanup":true,"history":[{"started":"2027-01-01T00:00:00Z","failed":"page",
            "scheduled":false,"recovered":false,"steps":[{"name":"page","ms":10,"code":"HTTP_503"}]}]}"""
        val section = AdminSection.JOURNEY
        server.enqueue(response(data=data))
        val content = api.adminContent(section)
        assertEquals("/api/admin/core/api-monitor/journey",server.takeRequest().path)
        assertEquals("page",(content.rows.single().apiEntry as ApiEntry.Run).failure)
        val command = AdminDrill.ToggleApi(content.apiSummary!!.control)
        val actor = "b".repeat(24)
        val grant = AdminAccess(true,setOf("api.write"))
        server.enqueue(response(data=data.replace("read","test")))
        assertThrows(DeskChanged::class.java) { api.drill(section,grant,actor,content,command) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data=data))
        server.enqueue(response(data="""{"mode":"read","minutes":5,"revision":3,"enabled":true}"""))
        assertEquals(DrillResult.Updated,api.drill(section,grant,actor,content,command))
        assertEquals("GET",server.takeRequest().method)
        val patch = server.takeRequest()
        assertEquals("/api/admin/core/api-monitor/journey/schedule",patch.path)
        assertEquals("PATCH",patch.method)
        assertEquals("""{"enabled":true,"mode":"read","revision":2}""",patch.body.readUtf8())
    }

    @Test fun clockEditsAreRevisionGuardedAndDoNotWriteOtherSiteFields() {
        guest()
        val revision = "a".repeat(64)
        val initial = """{"timeZone":"UTC","dateTimeFormat":"DD/MM/YYYY HH:mm","websiteRevisions":{"general":"$revision"},
            "appName":"Demo","description":"","theme":"system","pageLoader":"skeleton","language":"vi"}"""
        val section = AdminSection.SITE
        val grant = AdminAccess(true,setOf("settings.write"))
        val viewer = "b".repeat(24)
        server.enqueue(response(data=initial))
        val page = api.adminContent(section)
        assertEquals("/api/admin/site-settings",server.takeRequest().path)
        val clock = page.clock!!
        val command = AdminDrill.Clock(clock,"Asia/Ho_Chi_Minh",clock.format)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,grant,viewer,page,command.copy(zone="test/invalid"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("settings.read")),viewer,page,command)
        }
        server.enqueue(response(data=initial.replace(revision,"b".repeat(64))))
        assertThrows(DeskChanged::class.java) { api.drill(section,grant,viewer,page,command) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data=initial))
        server.enqueue(response(data=initial.replace("UTC",command.zone).replace(revision,"b".repeat(64))))
        assertEquals(DrillResult.Updated,api.drill(section,grant,viewer,page,command))
        assertEquals("GET",server.takeRequest().method)
        val save = server.takeRequest()
        assertEquals("PUT",save.method)
        assertEquals("csrf-one",save.getHeader("X-CSRF-Token"))
        assertEquals("""{"websiteRevision":"$revision","timeZone":"Asia/Ho_Chi_Minh"}""",save.body.readUtf8())
    }

    @Test fun compactLanguageCatalogAndSmtpOmitProviderDetails() {
        server.enqueue(response(data="""{"total":20,"defaultLanguage":"vi","languages":[
            {"name":"Việt","code":"vi","enabled":true,"translation":{"missing":1,"review":3}},
            {"name":"English","code":"en","enabled":true,"translation":{"missing":0,"review":0}}]}"""))
        val page = api.adminPage(AdminSection.LANGUAGES,1,"",null,desk=DeskFilter(state="review"))
        assertTrue((page.rows.single().setting as SettingEntry.Language).default)
        assertEquals("/api/admin/languages/schema?compact=1",server.takeRequest().path)
        server.enqueue(response(data="""{"port":587,"secure":false,"username":"private_value","host":"private_value",
            "hasPassword":true,"fromEmail":"private_value"}"""))
        val mail = api.adminContent(AdminSection.MAIL_SERVER)
        assertTrue((mail.rows.single().setting as SettingEntry.Mail).sender)
        assertFalse(mail.toString().contains("private_value"))
    }

    @Test fun configurationSearchStaysOnServerAndNeverProjectsValuesOrNotes() {
        server.enqueue(response(data="""{"total":21,"items":[{"key":"smtp_password","type":"string","public":false,
            "revision":10,"source":"db","value":"private_value","meta":{"sensitive":true}}]}"""))
        val page = api.adminPage(AdminSection.CONFIG_KEYS,2,"",null,desk=DeskFilter("smtp","sensitive"))
        val req = server.takeRequest().requestUrl!!
        assertEquals("smtp",req.queryParameter("q"))
        assertEquals("true",req.queryParameter("sensitive"))
        assertEquals("2",req.queryParameter("page"))
        assertFalse(page.toString().contains("private_value"))
        assertTrue((page.rows.single().setting as SettingEntry.Config).sensitive)
        server.enqueue(response(data="""{"total":1,"items":[{"keys":["smtp_host"],"createdAt":"2027-01-01T00:00:00Z",
            "note":"private_value","encrypted":"private_value"}]}"""))
        val change = api.adminContent(AdminSection.CONFIG_CHANGES)
        assertEquals(listOf("smtp_host"),(change.rows.single().setting as SettingEntry.Change).keys)
        assertFalse(change.toString().contains("private_value"))
    }

    @Test fun userReportRequiresVisibleUserAndFiltersEachGrantIndependently() {
        val target = AdminUser("a".repeat(24),"Demo","demo@example.org","user","active",true)
        val content = AdminContent(emptyList(),emptyList(),users=listOf(target))
        val command = AdminDrill.UserReview(target)
        val section = AdminSection.USERS
        val viewer = "b".repeat(24)
        val body = """{"id":"${target.id}","user":{"role":"user","status":"active"},"sections":{
            "tickets":[{"subject":"Test","status":"working"}],"orders":[{"reference":"ABC","status":"fulfilled","total":200,"currency":"VND"}],
            "entitlements":[{"sku":"plus","status":"active","units":2}],"addons":[{"addon":"qr","enabled":true}],
            "wallet":[{"amount":500,"type":"debit","currency":"VND","source":"order_payment"}],
            "sessions":[{"token":"private_value","createdAt":"2027-01-01T00:00:00Z"}]}}"""
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("users.read")),viewer,content,command)
        }
        for (grant in ReviewArea.entries.map { it.grant }.distinct()) {
            val access = AdminAccess(true,setOf("users.read",grant))
            server.enqueue(response(data=body))
            val result = api.drill(section,access,viewer,content,command) as DrillResult.Account
            assertEquals(ReviewArea.entries.filter { it.grant == grant }.toSet(),result.report.parts.keys)
            assertEquals("/api/admin/users/${target.id}/summary",server.takeRequest().path)
            assertFalse(result.toString().contains("private_value"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("*")),viewer,content,command.copy(target=target.copy(id="../x")))
        }
    }

    @Test fun sessionRevocationNeedsConfirmationContextAndAnUnchangedNonSelfTarget() {
        guest()
        val target = AdminUser("d".repeat(24),"Test","test@example.org","user","active",true)
        val content = AdminContent(emptyList(),emptyList(),users=listOf(target))
        val section = AdminSection.USERS
        val grant = AdminAccess(true,setOf("users.write"))
        val actor = "a".repeat(24)
        val body = """{"id":"${target.id}","user":{"role":"user","status":"active"},
            "sections":{"sessions":[{"createdAt":"2027-01-01T00:00:00Z"}]}}"""
        server.enqueue(response(data=body))
        val result = api.drill(section,grant,actor,content,AdminDrill.UserReview(target)) as DrillResult.Account
        assertEquals("GET",server.takeRequest().method)
        val page = content.copy(drill=result)
        val revoke = AdminDrill.UserReview(target,result.report)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,grant,actor,content,revoke) }
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,grant,target.id,page,revoke) }
        server.enqueue(response(data=body.replace("2027","2026")))
        assertThrows(DeskChanged::class.java) { api.drill(section,grant,actor,page,revoke) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data=body))
        server.enqueue(response(data="""{"revoked":11}"""))
        val after = api.drill(section,grant,actor,page,revoke) as DrillResult.Account
        assertEquals(11L,after.report.revoked)
        assertFalse(after.report.mayRevoke(actor))
        assertEquals("GET",server.takeRequest().method)
        val post = server.takeRequest()
        assertEquals("/api/admin/users/${target.id}/revoke-sessions",post.path)
        assertEquals("POST",post.method)
        assertEquals("csrf-one",post.getHeader("X-CSRF-Token"))
    }

    @Test fun unconfiguredRealtimeSkipsAppLookupAndOfflineMetricsStayUnknown() {
        val section = AdminSection.STREAMS
        server.enqueue(response(data="""{"realtimeConfigured":false}"""))
        assertEquals("unconfigured",api.adminContent(section).streamState)
        assertEquals("/api/admin/core/api-management/scopes",server.takeRequest().path)
        server.enqueue(response(data="""{"realtimeConfigured":true}"""))
        server.enqueue(response(data="""{"online":false,"total":1,"items":[{"name":"demo","revision":1,"paused":false,
            "blocked":false,"appId":"111111111111","connections":25,"rate":10,"reads":5,"payload":10,"channels":5,
            "key":"private_value","reason":"private_value","metrics":{"connected":10}}]}"""))
        val data = api.adminPage(section,1,"",null,desk=DeskFilter("demo"))
        assertNull(data.rows.single().stream!!.connected)
        assertFalse(data.toString().contains("private_value"))
        server.takeRequest()
        assertEquals("demo",server.takeRequest().requestUrl!!.queryParameter("q"))
    }

    @Test fun realtimeHistoryRestrictsAppAndWindow() {
        val app = StreamApp("1".repeat(12),"demo",1,false,false,StreamLimits(25,10,5,10,5))
        val data = AdminContent(emptyList(),listOf(AdminRow("","",stream=StreamUsage(app,null,null,null,false))))
        val grant = AdminAccess(true,setOf("api.read"))
        fun history(query: AdminDrill.StreamHistory) = api.drill(AdminSection.STREAMS,grant,"b".repeat(24),data,query)
        assertThrows(IllegalArgumentException::class.java) { history(AdminDrill.StreamHistory(app,2)) }
        assertThrows(IllegalArgumentException::class.java) { history(AdminDrill.StreamHistory(app.copy(id="../x"))) }
        server.enqueue(response(data="""[{"_id":"2027-01-01T00:00:00Z","peak":12,"events":17,"deliveries":90,
            "rejections":4,"quota":1}]"""))
        val result = history(AdminDrill.StreamHistory(app,168)) as DrillResult.StreamReport
        assertEquals(12L,result.samples.single().peak)
        assertEquals("/api/admin/realtime/apps/111111111111/history?hours=168",server.takeRequest().path)
    }

    @Test fun realtimeWritesRequireGrantReasonBoundsAndMatchingRevisionReceipt() {
        guest()
        val app = StreamApp("1".repeat(12),"demo",1,false,false,StreamLimits(25,10,5,10,5))
        val page = AdminContent(emptyList(),listOf(AdminRow("","",stream=StreamUsage(app,null,null,null,false))))
        val grant = AdminAccess(true,setOf("api.write"))
        fun save(change: StreamChange, access: AdminAccess = grant) =
            api.drill(AdminSection.STREAMS,access,"a".repeat(24),page,AdminDrill.EditStream(change))
        val block = StreamChange(app,null,"maintenance")
        assertThrows(IllegalArgumentException::class.java) { save(block,AdminAccess(true,setOf("api.read"))) }
        assertThrows(IllegalArgumentException::class.java) { save(block.copy(reason=" ")) }
        assertThrows(IllegalArgumentException::class.java) { save(block.copy(limits=app.limits.copy(payload=17))) }
        val receipt = """{"appId":"111111111111","name":"demo","revision":2,"paused":false,
            "blocked":true,"connections":25,"rate":10,"reads":5,"payload":10,"channels":5}"""
        server.enqueue(response(data=receipt))
        assertEquals(DrillResult.Updated,save(block))
        val post = server.takeRequest()
        assertEquals("POST",post.method)
        assertEquals("csrf-one",post.getHeader("X-CSRF-Token"))
        assertEquals("""{"revision":1,"reason":"maintenance","action":"block"}""",post.body.readUtf8())
        server.enqueue(response(data=receipt))
        assertThrows(DeskChanged::class.java) { save(block.copy(limits=app.limits.copy(connections=50))) }
        assertTrue(server.takeRequest().body.readUtf8().contains("\"connections\":50"))
    }

    @Test fun nginxHostAndRunViewsOnlyExposeOperationalFields() {
        server.enqueue(response(data="""{"items":[{"label":"Web","environment":"production","configured":true,
            "address":"private_value","fingerprint":"private_value"}]}"""))
        val hosts = api.adminPage(AdminSection.NGINX_HOSTS,1,"",null,desk=DeskFilter("prod"))
        assertEquals("Web",(hosts.rows.single().hosting as HostingItem.Host).name)
        assertFalse(hosts.toString().contains("private_value"))
        assertEquals("/api/admin/nginx/hosts",server.takeRequest().path)
        server.enqueue(response(data="""{"total":21,"items":[{"host":"primary","action":"reload","status":"success",
            "receipt":"private_value","error":"private_value"}]}"""))
        val runs = api.adminPage(AdminSection.NGINX_RUNS,2,"",null,desk=DeskFilter("reload"))
        assertFalse(runs.toString().contains("private_value"))
        assertFalse(runs.hasNext)
        val url = server.takeRequest().requestUrl!!
        assertEquals("2",url.queryParameter("page"))
        assertEquals("reload",url.queryParameter("q"))
    }

    @Test fun zoneDetailsBindToVisibleZoneAndNeverProjectRecordContent() {
        val id = "a".repeat(32)
        val section = AdminSection.ZONES
        val grant = AdminAccess(true,setOf("cloudflare.read","system.read"))
        server.enqueue(response(data="""{"items":[{"id":"$id","name":"example.org","hasReader":true,"dnsEnabled":false,
            "cacheEnabled":false,"defenseLinked":false,"metadata":"private_value"}]}"""))
        val page = api.adminContent(section)
        assertFalse(page.toString().contains("private_value"))
        assertEquals("/api/admin/cloudflare-manager/zones",server.takeRequest().path)
        val zone = page.rows.single().hosting as HostingItem.Zone
        fun read(query: ZoneQuery) = api.drill(section,grant,"b".repeat(24),page,AdminDrill.Zone(query)) as DrillResult.ZonePage
        assertThrows(IllegalArgumentException::class.java) { read(ZoneQuery(zone.copy(id="../bad"),false)) }
        assertThrows(IllegalArgumentException::class.java) { read(ZoneQuery(zone,false,filter="failed")) }
        server.enqueue(response(data="""{"page":1,"perPage":10,"total":null,"items":[{"type":"TXT","name":"example.org",
            "ttl":1,"content":"private_value","comment":"private_value"}]}"""))
        val records = read(ZoneQuery(zone,false,term="example",filter="TXT"))
        assertFalse(records.toString().contains("private_value"))
        assertNull(records.rows.single().proxied)
        val url = server.takeRequest().requestUrl!!
        assertEquals("TXT",url.queryParameter("type"))
        assertEquals("example",url.queryParameter("query"))
        server.enqueue(response(data="""{"page":1,"perPage":10,"total":1,"items":[{"zone":"$id","state":"failed",
            "action":"create","error":"private_value","before":{"content":"private_value"}}]}"""))
        val history = read(ZoneQuery(zone,true,term="example.org",filter="failed"))
        assertFalse(history.toString().contains("private_value"))
        val search = server.takeRequest().requestUrl!!
        assertEquals("failed",search.queryParameter("state"))
        assertEquals("example.org",search.queryParameter("hostname"))
    }

    @Test fun categoriesArePagedAndWritesRemainBoundToVisibleRevision() {
        guest()
        val actor = "c".repeat(24)
        val section = AdminSection.CATEGORIES
        val item = """{"id":"$sku","slug":"tools","name":"Tools","description":"","revision":2}"""
        server.enqueue(response(data="""{"items":[$item],"hasMore":false,"nextCursor":null}"""))
        val page = api.adminContent(section)
        assertEquals("/api/admin/commerce/categories?limit=20",server.takeRequest().path)
        val category = page.rows.single().category!!
        val draft = CategoryDraft(category,"tools","New tools","")
        assertFalse(draft.copy(slug="../tools").valid())
        val command = AdminDrill.SaveCategory(draft)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,commerceRead,actor,page,command) }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,commerceWrite,actor,page.copy(rows=emptyList()),command)
        }
        server.enqueue(response(data=item.replace("Tools","New tools").replace(":2}",":3}")))
        assertEquals(DrillResult.Updated,api.drill(section,commerceWrite,actor,page,command))
        val put = server.takeRequest()
        assertEquals("PUT",put.method)
        assertEquals("/api/admin/commerce/categories/$sku",put.path)
        assertEquals("csrf-one",put.getHeader("X-CSRF-Token"))
        assertTrue(put.body.readUtf8().contains("\"revision\":2"))
        server.enqueue(response(data=item.replace(":2}",":1}")))
        val create = AdminDrill.SaveCategory(CategoryDraft(null,"tools","Tools",""))
        assertEquals(DrillResult.Updated,api.drill(section,commerceWrite,actor,page.copy(rows=emptyList()),create))
        val post = server.takeRequest()
        assertEquals("POST",post.method)
        assertFalse(post.body.readUtf8().contains("revision"))
    }

    @Test fun categoryProductFilterAndAssignmentKeepDeliveryOutOfScreenState() {
        guest()
        val actor = "c".repeat(24)
        val id = "a".repeat(24)
        val category = ShopCategory(id,"tools","Tools","",1)
        val page = AdminContent(emptyList(),listOf(AdminRow("","",category=category)))
        val text = """{"id":"$sku","sku":"demo","name":"Demo","description":"","category":"$id","price":50,
            "kind":"digital","active":true,"revision":2,"sales":0,"currency":"VND","delivery":"private_value",
            "days":0,"requirePurchase":false,"addon":""}"""
        server.enqueue(response(data="""{"items":[$text],"total":1}"""))
        val report = api.drill(AdminSection.CATEGORIES,commerceRead,actor,page,
            AdminDrill.CategoryProducts(category,1,"Demo")) as DrillResult.CategoryItems
        val query = server.takeRequest().requestUrl!!
        assertEquals(id,query.queryParameter("category"))
        assertEquals("Demo",query.queryParameter("q"))
        assertFalse(report.toString().contains("private_value"))
        val product = report.items.single()
        val products = AdminContent(emptyList(),listOf(AdminRow("","",product=product)))
        val remove = AdminDrill.AssignCategory(product,null)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(AdminSection.PRODUCTS,commerceWrite,actor,products,remove)
        }
        val visible = products.copy(drill=DrillResult.CategoryPicker(product,listOf(category),emptyList(),null))
        server.enqueue(response(data=text))
        server.enqueue(response(data=text.replace("\"$id\"","null").replace("\"revision\":2","\"revision\":3")))
        assertEquals(DrillResult.Updated,api.drill(AdminSection.PRODUCTS,commerceWrite,actor,visible,remove))
        assertEquals("GET",server.takeRequest().method)
        val write = server.takeRequest()
        assertEquals("PUT",write.method)
        assertTrue(write.body.readUtf8().contains("\"category\":null"))
    }

    @Test fun assigningACategoryRequiresAnUnchangedSelectionAndPreservesDeliveryFields() {
        guest()
        val actor = "c".repeat(24)
        val id = "a".repeat(24)
        val category = ShopCategory(id,"tools","Tools","",1)
        val product = CatalogItem(sku,"example","Demo","digital",50,true,2,0,"")
        val section = AdminSection.PRODUCTS
        val content = AdminContent(emptyList(),listOf(AdminRow("","",product=product)),
            drill=DrillResult.CategoryPicker(product,listOf(category),emptyList(),null))
        val assign = AdminDrill.AssignCategory(product,category)
        val categories = """{"items":[{"id":"$id","slug":"tools","name":"Tools","description":"","revision":1}],
            "hasMore":false,"nextCursor":null}"""
        server.enqueue(response(data=categories.replace("Tools","Different")))
        assertThrows(DeskChanged::class.java) { api.drill(section,commerceWrite,actor,content,assign) }
        assertEquals("GET",server.takeRequest().method)
        val text = """{"id":"$sku","sku":"example","name":"Demo","description":"","category":null,"price":50,
            "kind":"digital","active":true,"revision":2,"sales":0,"currency":"VND","delivery":"fixture",
            "days":0,"requirePurchase":false,"addon":""}"""
        server.enqueue(response(data=categories))
        server.enqueue(response(data=text))
        server.enqueue(response(data=text.replace("null","\"$id\"").replace("\"revision\":2","\"revision\":3")))
        assertEquals(DrillResult.Updated,api.drill(section,commerceWrite,actor,content,assign))
        assertEquals("GET",server.takeRequest().method)
        assertEquals("GET",server.takeRequest().method)
        val update = server.takeRequest()
        assertEquals("PUT",update.method)
        val body = update.body.readUtf8()
        assertTrue(body.contains("\"category\":\"$id\""))
        assertTrue(body.contains("\"delivery\":\"fixture\""))
        assertFalse(body.contains("imageUpload"))
    }

    @Test fun createsHiddenProductsAndProtectsDeliveryDuringEdits() {
        guest()
        val section = AdminSection.PRODUCTS
        val item = CatalogItem(sku,"demo","Demo","digital",500,false,1,0,"Example")
        val content = AdminContent(emptyList(),listOf(AdminRow("","",product=item)))
        val draft = CatalogDraft("demo","Demo","digital",500,"Example","first-value",0)
        assertFalse(draft.toString().contains("first-value"))
        assertFalse(CatalogDraft("demo","Demo","digital",500,"","example",2).valid())
        assertFalse(CatalogDraft("demo","Demo","service",500,"","",2).valid())
        val command = AdminDrill.CreateDraft(draft)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,commerceRead,customer,content,command) }
        val row = """{"id":"$sku","sku":"demo","name":"Demo","description":"Example","price":500,
            "kind":"digital","active":false,"revision":1,"sales":0,"currency":"VND","delivery":"first-value",
            "days":0,"requirePurchase":false,"addon":""}"""
        server.enqueue(response(data=row))
        assertEquals(DrillResult.Updated,api.drill(section,commerceWrite,customer,content,command))
        val post = server.takeRequest()
        assertEquals("POST",post.method)
        assertTrue(post.body.readUtf8().contains("\"active\":false"))
        for (delivery in listOf(false,true)) {
            val change = AdminDrill.EditCopy(item,"replacement",delivery)
            val changed = row.replace(if (delivery) "first-value" else "Example","replacement")
                .replace("\"revision\":1","\"revision\":2")
            server.enqueue(response(data=changed))
            assertThrows(DeskChanged::class.java) { api.drill(section,commerceWrite,customer,content,change) }
            assertEquals("GET",server.takeRequest().method)
            server.enqueue(response(data=row))
            server.enqueue(response(data=changed))
            assertEquals(DrillResult.Updated,api.drill(section,commerceWrite,customer,content,change))
            assertEquals("GET",server.takeRequest().method)
            val put = server.takeRequest()
            assertEquals("PUT",put.method)
            val body = put.body.readUtf8()
            assertTrue(body.contains("replacement"))
            assertTrue(body.contains(if (delivery) "Example" else "first-value"))
            assertFalse(body.contains("imageUpload"))
        }
    }

    @Test fun archiveChecksBothGrantsResourceRevisionAndReceipt() {
        guest()
        val all = AdminAccess(true,setOf("commerce.read","commerce.write","trash.write"))
        val item = CatalogItem(sku,"demo","Demo","digital",500,false,2,0,"")
        assertFalse(item.copy(active=true).canArchive())
        assertFalse(item.copy(sales=1).canArchive())
        assertFalse(item.copy(kind="addon").canArchive())
        val category = ShopCategory(sku,"tools","Tools","",2)
        val empty = AdminContent(emptyList(),emptyList())
        for (product in listOf(false,true)) {
            val section = if (product) AdminSection.PRODUCTS else AdminSection.CATEGORIES
            val resource = if (product) "core.products" else "core.product-categories"
            val command = if (product) AdminDrill.ArchiveListing(item=item) else AdminDrill.ArchiveListing(category=category)
            val content = empty.copy(rows=listOf(AdminRow("","",product=command.item,category=command.category)))
            assertThrows(IllegalArgumentException::class.java) { api.drill(section,commerceWrite,customer,content,command) }
            assertThrows(IllegalArgumentException::class.java) { api.drill(section,all,customer,empty,command) }
            val receipt = """{"resource":"$resource","actor":"$customer","id":"003d3949-872c-45b7-8705-f6945cb059d4","deletedAt":"now"}"""
            server.enqueue(response(data=receipt.replace(resource,"core.users")))
            assertThrows(ProtocolFailure::class.java) { api.drill(section,all,customer,content,command) }
            server.takeRequest()
            server.enqueue(response(data=receipt))
            assertEquals(DrillResult.Updated,api.drill(section,all,customer,content,command))
            val request = server.takeRequest()
            assertEquals("DELETE",request.method)
            assertEquals(section.path+"/"+sku,request.path)
            assertEquals("csrf-one",request.getHeader("X-CSRF-Token"))
            assertEquals("""{"revision":2}""", request.body.readUtf8())
        }
    }

    @Test fun cronOverviewScopesForecastAndHistoryNeverReplayHttpConfiguration() {
        guest()
        val section = AdminSection.CRON
        val grant = AdminAccess(true,setOf("cron.read"))
        val filter = DeskFilter("invoice","failed","archived","http")
        assertFalse(filter.copy(cronTask="../").valid(section))
        assertFalse(DeskFilter(cronTask="http").valid(AdminSection.AUDIT))
        val data = """{"summary":{"total":7,"enabled":0,"running":0,"failed":3},"total":1,
            "items":[{"_id":"$sku","name":"invoice","task":"http","lastStatus":"failed","enabled":false,
            "schedule":{"type":"weekly","time":"08:00","timezone":"Asia/Ho_Chi_Minh","weekdays":[1,4],"headers":"hidden"},
            "request":{"url":"hidden","body":"hidden"}}]}"""
        server.enqueue(response(data=data))
        val page = api.adminPage(section,1,"",null,desk=filter)
        val url = server.takeRequest().requestUrl!!
        assertEquals("1",url.queryParameter("overview"))
        assertEquals("1",url.queryParameter("archived"))
        assertEquals("http",url.queryParameter("task"))
        assertNull(url.queryParameter("assignment"))
        assertEquals("7",page.metrics.single { it.title=="cron_total" }.detail)
        assertEquals("1",page.metrics.single { it.title=="cron_matches" }.detail)
        assertFalse(page.toString().contains("hidden"))
        val job = page.rows.single().insight as Insight.Schedule
        assertEquals(listOf(1,4),job.plan!!.days)
        val preview = AdminDrill.Forecast(job)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,grant,customer,page,preview.copy(job=job.copy(id=customer)))
        }
        val times = """{"times":["2027-01-04T01:00:00.000Z","2027-01-07T01:00:00.000Z"]}"""
        server.enqueue(response(data=times))
        val result = api.drill(section,grant,customer,page,preview) as DrillResult.CronTimes
        assertEquals(2,result.times.size)
        val request = server.takeRequest()
        assertEquals("/api/admin/cron/preview",request.path)
        assertEquals("POST",request.method)
        assertEquals("csrf-one",request.getHeader("X-CSRF-Token"))
        val body = request.body.readUtf8()
        assertTrue(body.contains("\"weekdays\":[1,4]"))
        assertFalse(body.contains("hidden") || body.contains("request") || body.contains(sku))
        server.enqueue(response(data=times.replace("01-07","01-02")))
        assertThrows(ProtocolFailure::class.java) { api.drill(section,grant,customer,page,preview) }
        server.takeRequest()
        val runs = AdminDrill.Runs(job.id,1,"failed","manual","invoice")
        val responseText = """{"items":[{"job":"$sku","status":"failed","trigger":"manual","message":"hidden"}],"total":1}"""
        server.enqueue(response(data=responseText))
        assertFalse(api.drill(section,grant,customer,page,runs).toString().contains("hidden"))
        val query = server.takeRequest().requestUrl!!
        assertEquals("manual",query.queryParameter("trigger"))
        assertEquals("invoice",query.queryParameter("q"))
        server.enqueue(response(data=responseText.replace("manual","scheduled")))
        assertThrows(ProtocolFailure::class.java) { api.drill(section,grant,customer,page,runs) }
    }

    @Test fun languageCatalogUsesZeroBasedPagesAndDropsOutdatedSuggestions() {
        val section = AdminSection.LANGUAGES
        val read = AdminAccess(true,setOf("languages.read"))
        val language = SettingEntry.Language("zh-Hant-TW","Chinese",true,false,26,1,0,"builtin",3,"review")
        val content = AdminContent(emptyList(),listOf(AdminRow("","",setting=language)))
        val command = AdminDrill.Catalog(language,"stale","account",1)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,read,customer,content,command.copy(language=language.copy(code="../keys")))
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,read,customer,content,command.copy(page=-1))
        }
        val page = """{"rows":[{"key":"account","source":"Source","value":"Old","suggestion":"hidden",
            "invalid":true,"stale":true}],"total":26,"page":1,"pageSize":25,"generation":"builtin","revision":3}"""
        server.enqueue(response(data=page))
        val result = api.drill(section,read,customer,content,command) as DrillResult.CatalogPage
        assertTrue(result.lines.single().invalid)
        assertFalse(result.toString().contains("hidden"))
        assertEquals("/api/admin/languages/zh-Hant-TW/catalog?page=1&filter=stale&q=account",server.takeRequest().path)
        server.enqueue(response(data=page.replace("\"revision\":3","\"revision\":4")))
        assertThrows(DeskChanged::class.java) { api.drill(section,read,customer,content,command) }
    }

    @Test fun languageActionsBindGenerationRevisionAndDefaultVisibility() {
        guest()
        val section = AdminSection.LANGUAGES
        val read = AdminAccess(true,setOf("languages.read"))
        val write = AdminAccess(true,setOf("languages.write"))
        val data = """{"total":2,"defaultLanguage":"vi","languages":[
            {"name":"Vietnamese","code":"vi","enabled":true,"generation":"builtin",
            "translation":{"missing":0,"review":0,"mode":"manual","revision":1}},
            {"name":"French","code":"fr","enabled":true,"generation":"builtin",
            "translation":{"missing":1,"review":0,"mode":"review","revision":3}}]}"""
        server.enqueue(response(data=data))
        val page = api.adminContent(section)
        server.takeRequest()
        val primary = page.rows.first().setting as SettingEntry.Language
        val item = page.rows.last().setting as SettingEntry.Language
        assertFalse(LanguageChange.HIDE in primary.controls(write))
        assertFalse(LanguageChange.HIDE in item.copy(canHide=false).controls(write))
        val change = AdminDrill.ChangeLanguage(item,LanguageChange.MANUAL)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,read,customer,page,change) }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,write,customer,page,change.copy(action=LanguageChange.RESUME))
        }
        server.enqueue(response(data=data.replace("builtin","changed")))
        assertThrows(DeskChanged::class.java) { api.drill(section,write,customer,page,change) }
        assertEquals("GET",server.takeRequest().method)
        for (action in listOf(LanguageChange.PAUSE,LanguageChange.HIDE,LanguageChange.MANUAL)) {
            server.enqueue(response(data=data))
            server.enqueue(response(data=when(action) {
                LanguageChange.HIDE -> """{"code":"fr","enabled":false}"""
                LanguageChange.MANUAL -> """{"mode":"manual","revision":4}"""
                else -> "null"
            }))
            assertEquals(DrillResult.Updated,api.drill(section,write,customer,page,change.copy(action=action)))
            assertEquals("GET",server.takeRequest().method)
            val sent = server.takeRequest()
            assertEquals(if (action == LanguageChange.PAUSE) "POST" else "PUT",sent.method)
            assertEquals("csrf-one",sent.getHeader("X-CSRF-Token"))
            val body = sent.body.readUtf8()
            assertTrue(body.contains("\"generation\":\"builtin\""))
            assertEquals(action==LanguageChange.MANUAL,body.contains("\"revision\":3"))
        }
    }

    @Test fun privateTranslationDraftChecksSnapshotAndDoesNotOverwriteAnotherEditor() {
        guest()
        val section = AdminSection.LANGUAGES
        val write = AdminAccess(true,setOf("languages.write"))
        val language = SettingEntry.Language("fr","French",true,false,1,1,0,"builtin",3,"review")
        val row = TranslationLine("home","Home","","Accueil",false,false,true)
        val content = AdminContent(emptyList(),listOf(AdminRow("","",setting=language)),
            drill=DrillResult.CatalogPage(AdminDrill.Catalog(language),listOf(row),1))
        val id = "510e5050-cec1-4aa0-a271-a5d2a821beae"
        val snapshot = """{"name":"French","baseName":"French","generation":"builtin","revision":3,"id":"$id",
            "changes":[{"key":"home","current":"","base":"","currentSource":"Home","original":"Home",
            "next":"Accueil","value":"Accueil"}]}"""
        val save = AdminDrill.Translation.Save(language,listOf(row))
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("languages.read")),customer,content,save)
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,write,customer,content,AdminDrill.Translation.Save(language,listOf(row.copy(key="other"))))
        }
        assertFalse(row.copy(stale=true).canReview())
        server.enqueue(response(409))
        assertThrows(HttpFailure::class.java) {
            api.drill(section,write,customer,content,AdminDrill.Translation.Save(language,listOf(row),"Entrée"))
        }
        val manual = server.takeRequest().body.readUtf8()
        assertTrue(manual.contains("\"draftId\":\"\"") && manual.contains("Entrée"))
        server.enqueue(response(data="""{"id":"$id"}"""))
        server.enqueue(response(data=snapshot))
        val view = api.drill(section,write,customer,content,save) as DrillResult.DraftPage
        val put = server.takeRequest()
        assertEquals("PUT",put.method)
        assertEquals("csrf-one",put.getHeader("X-CSRF-Token"))
        val body = put.body.readUtf8()
        assertTrue(body.contains("\"keys\":[\"home\"]"))
        assertFalse(body.contains("Accueil"))
        assertEquals("/api/admin/languages/fr/draft",server.takeRequest().path)
        val shown = content.copy(drill=view)
        val publish = AdminDrill.Translation.Finish(language,id,true)
        server.enqueue(response(data=snapshot.replace("Accueil","Changed")))
        assertThrows(DeskChanged::class.java) { api.drill(section,write,customer,shown,publish) }
        assertEquals("GET",server.takeRequest().method)
        for (send in listOf(false,true)) {
            server.enqueue(response(data=snapshot))
            server.enqueue(response(data=if (send) """{"code":"fr","count":1,"revision":4}""" else "null"))
            assertEquals(DrillResult.Updated,api.drill(section,write,customer,shown,
                AdminDrill.Translation.Finish(language,id,send)))
            assertEquals("GET",server.takeRequest().method)
            val sent = server.takeRequest()
            assertEquals(if (send) "POST" else "PUT",sent.method)
            assertTrue(sent.body.readUtf8().contains(id))
        }
    }

    @Test fun webhookMetricsAndFiltersKeepOnlyVisibleDeliveryMetadata() {
        val section = AdminSection.WEBHOOKS
        val access = AdminAccess(true,setOf("webhooks.read"))
        val initial = AdminContent(emptyList(),emptyList())
        val at = "2027-01-01T01:00:00.000Z"
        fun load(query: AdminDrill.Hook) = api.drill(section,access,customer,initial,query)
        assertThrows(IllegalArgumentException::class.java) { load(AdminDrill.Hook.Trend(365)) }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,emptySet()),customer,initial,AdminDrill.Hook.Summary)
        }
        server.enqueue(response(data="""{"asOf":"$at","counts":{"delivered":5,"failed":2,"queued":0,"cancelled":1,"retry":0,"running":0}}"""))
        assertEquals(2L,(load(AdminDrill.Hook.Summary) as DrillResult.HookSummary).counts["failed"])
        assertEquals("/api/admin/core/webhooks/summary",server.takeRequest().path)
        val days = (1..7).joinToString(",") { """{"date":"2027-01-0$it","total":1,"delivered":1,"latency":null}""" }
        server.enqueue(response(data="""{"days":[$days]}"""))
        val report = load(AdminDrill.Hook.Trend(7)) as DrillResult.HookTrend
        assertEquals(7,report.days.size)
        assertNull(report.days.first().latency)
        assertEquals("/api/admin/core/webhooks/trends?days=7",server.takeRequest().path)
        server.enqueue(response(data="""{"items":[{"_id":"$sku","name":"Store","url":"private-value"}]}"""))
        val targets = load(AdminDrill.Hook.Targets("Sto")) as DrillResult.HookTargets
        assertFalse(targets.toString().contains("private-value"))
        assertEquals("/api/admin/core/webhooks/options?limit=20&search=Sto",server.takeRequest().path)
        val filter = DeskFilter(hookTarget=targets.targets.single(),hookDay=true)
        assertFalse(filter.valid(AdminSection.OUTBOX))
        assertFalse(filter.copy(hookTarget=HookTarget("../","bad")).valid(section))
        val delivery = """{"_id":"$customer","endpoint":"$sku","status":"failed","updatedAt":"$at","body":"private-value",
            "history":[{"attempt":1,"at":"$at","statusCode":503,"durationMs":45,"error":"private-value"}]}"""
        server.enqueue(response(data="""{"total":1,"items":[$delivery]}"""))
        val page = api.adminPage(section,1,"",null,desk=filter)
        assertEquals("/api/admin/core/webhooks/deliveries?limit=20&period=24h&endpoint=$sku&page=1",server.takeRequest().path)
        val attempts = AdminDrill.Hook.Attempts(requireNotNull(page.rows.single().activity))
        assertThrows(IllegalArgumentException::class.java) { load(attempts) }
        server.enqueue(response(data=delivery.replace("failed","delivered")))
        assertThrows(DeskChanged::class.java) { api.drill(section,access,customer,page,attempts) }
        server.takeRequest()
        server.enqueue(response(data=delivery))
        val history = api.drill(section,access,customer,page,attempts) as DrillResult.HookHistory
        assertEquals("GET",server.takeRequest().method)
        assertFalse(history.toString().contains("private-value"))
        assertEquals(503L,history.attempts.single().http)
    }

    @Test fun defenseSummaryProjectsOnlySafeMetricsAndKeepsMissingSamplesDistinct() {
        val access = AdminAccess(true,setOf("security.read"))
        val section = AdminSection.SECURITY
        val content = AdminContent(emptyList(),emptyList())
        val at = "2027-01-02T01:02:03.000Z"
        val snapshot = """{"state":{"mode":"active","level":"normal","score":0,
            "nodeId":"internal-value","quarantineSyncStatus":"stale","cloudflareProxyObserved":false},
            "settings":{"allowlist":["internal-value"]},"metrics":{"quarantined":2,"baselineRps":1.2},
            "history":[{"at":"$at","requests":0,"errorRate":0,"rps":0}],
            "requestLimits":{"revision":3,"limits":[{"scope":"auth","requests":5,"windowMinutes":5,
            "defaults":{"requests":10,"windowMinutes":2}}]},
            "emergency":[{"feature":"registration","active":false,"until":0},
            {"feature":"file-upload","active":true,"until":1798800000000}],
            "deploymentData":false,"markers":[{"kind":"policy","at":"$at","before":0,"after":null}]}"""
        val query = AdminDrill.Defense(DefenseView.STATUS)
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,emptySet()),customer,content,query)
        }
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(AdminSection.CRON,AdminAccess(true,setOf("*")),customer,content,query)
        }
        for (view in DefenseView.entries) {
            server.enqueue(response(data=snapshot))
            val result = api.drill(section,access,customer,content,AdminDrill.Defense(view)) as DrillResult.Defense
            val req = server.takeRequest()
            assertEquals("GET",req.method)
            assertEquals("/api/admin/security-defense?summary=1",req.path)
            assertFalse(result.toString().contains("internal-value"))
            when (val value = result.report) {
                is DefenseReport.Status -> assertFalse(value.synced)
                is DefenseReport.Traffic -> assertNull(value.samples.single().errors)
                is DefenseReport.Limits -> assertEquals(10L,value.rules.single().defaultRequests)
                is DefenseReport.Emergency -> assertTrue(value.switches.last().active)
                is DefenseReport.Changes -> {
                    assertEquals(0.0,requireNotNull(value.markers.single().before),0.0)
                    assertNull(value.markers.single().after)
                }
            }
        }
        server.enqueue(response(data=snapshot.replace("\"score\":0","\"score\":201")))
        assertThrows(ProtocolFailure::class.java) { api.drill(section,access,customer,content,query) }
    }

    @Test fun batchRecordsRedactMessagesAndRequireFreshRowAndWriteGrant() {
        guest()
        val section = AdminSection.OUTBOX
        val read = AdminAccess(true,setOf("email.read"))
        val write = AdminAccess(true,setOf("email.write"))
        val batch = ActivityEntry(section,sku,"failed","",batch=true)
        val page = AdminContent(emptyList(),listOf(AdminRow("","",activity=batch)))
        server.enqueue(response(data="""{"_id":"$sku","subject":"private-value",
            "batch":{"prepared":true,"selected":2,"total":1,"skipped":1,"counts":{"failed":1}}}"""))
        val report = api.drill(section,read,customer,page,AdminDrill.MailSummary(sku)) as DrillResult.MailSummary
        assertEquals(1L,report.report.skipped)
        assertFalse(report.toString().contains("private-value"))
        assertEquals("/api/admin/email-batches/$sku/summary",server.takeRequest().path)
        val query = AdminDrill.Recipients(sku,state="failed",term="private-value")
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,read,customer,page,query.copy(batch=customer)) }
        val records = """{"total":1,"items":[{"_id":"$customer","batchParent":"$sku","to":"private-value",
            "attempts":1,"updatedAt":"2027-01-01T00:00:00Z","status":"failed"}]}"""
        server.enqueue(response(data=records))
        val recordsPage = api.drill(section,read,customer,page,query) as DrillResult.Recipients
        assertFalse(recordsPage.toString().contains("private-value"))
        assertEquals("/api/admin/email-batches/$sku/recipients?page=1&limit=10&status=failed&q=private-value",
            server.takeRequest().path)
        val row = recordsPage.rows.single()
        assertFalse(row.copy(status="unknown").permits(write,true))
        assertFalse(row.copy(status="sent").permits(write,false))
        assertTrue(row.copy(status="pending").permits(write,false))
        val retry = AdminDrill.ChangeRecipient(row,true)
        val shown = page.copy(drill=recordsPage)
        assertThrows(IllegalArgumentException::class.java) { api.drill(section,read,customer,shown,retry) }
        server.enqueue(response(data=records.replace("2027","2028")))
        assertThrows(DeskChanged::class.java) { api.drill(section,write,customer,shown,retry) }
        assertEquals("GET",server.takeRequest().method)
        server.enqueue(response(data=records))
        server.enqueue(response(data="""{"_id":"$customer","batchParent":"$sku","status":"pending"}"""))
        assertEquals(DrillResult.Updated,api.drill(section,write,customer,shown,retry))
        assertEquals("GET",server.takeRequest().method)
        val sent = server.takeRequest()
        assertEquals("/api/admin/outbox/$customer/retry",sent.path)
        assertEquals("csrf-one",sent.getHeader("X-CSRF-Token"))
        assertEquals("{}",sent.body.readUtf8())
    }

    @Test fun trafficLimitsPeriodsAndKeepsOnlyKnownAggregates() {
        guest()
        val section = AdminSection.ANALYTICS
        assertFalse(section.permitted(AdminAccess(true, setOf("settings.read"))))
        assertTrue(section.permitted(AdminAccess(true, setOf("analytics.read"))))
        assertFalse(DeskFilter(state = "90").valid(section))
        assertFalse(DeskFilter(query = "ip").valid(section))
        val data = """{"days":1,"stats":{"visitors":2,"sessions":3,"pageViews":8},
            "online":{"visitors":1,"connections":2,"items":[{"ip":"private"}]},
            "daily":[{"date":"2027-01-02","pageViews":8,"visitors":2}],
            "devices":[{"_id":"mobile","count":8}],
            "browsers":[{"_id":"Chrome","count":4},{"_id":"private","count":3},{"_id":null,"count":1}],
            "operatingSystems":[{"_id":"Android","count":8}],"recentVisitors":[{"email":"private"}]}"""
        fun load(days: String) = api.adminPage(section,1,"",null,desk=DeskFilter(state=days))
        server.enqueue(response(data=data))
        val page = load("1")
        assertEquals(section.path + "?days=1",server.takeRequest().path)
        assertFalse(page.toString().contains("private"))
        val report = requireNotNull(page.traffic)
        assertEquals(2L,report.connections)
        assertEquals(8L,report.daily.single().views)
        assertEquals("mobile",report.devices.single().name)
        assertEquals(4L,report.browsers.single { it.name == null }.views)
        assertEquals("Android",report.systems.single().name)
        server.enqueue(response(data=data))
        assertThrows(ProtocolFailure::class.java) { load("") }
        assertEquals("7",server.takeRequest().requestUrl!!.queryParameter("days"))
        server.enqueue(response(data=data.replace("2027-01-02","2027-02-30")))
        assertThrows(ProtocolFailure::class.java) { load("1") }
    }

    @Test fun notifyOnlyVerifiedSingleUserAndBindIdempotencyToPreview() {
        guest()
        val target = AdminUser(sku,"Demo","demo@example.org","user","active",true)
        val content = AdminContent(emptyList(),emptyList(),users=listOf(target))
        val access = AdminAccess(true,setOf("users.read","notifications.write"))
        val section = AdminSection.USERS
        val notice = PersonalNotice("Test","private text",false,NoticeKind.SUCCESS,NoticeDelay.HOUR)
        val cmd = AdminDrill.NotifyUser(target,1,"",notice)
        val users = """{"items":[{"_id":"$sku","name":"Demo","email":"demo@example.org",
            "role":"user","status":"active","active":true}]}"""
        assertFalse(target.copy(active=false).canReceiveNotice(access))
        assertFalse(PersonalNotice("","Test",true,NoticeKind.INFO,NoticeDelay.NOW).valid())
        assertFalse(cmd.toString().contains("private text"))
        assertThrows(IllegalArgumentException::class.java) {
            api.drill(section,AdminAccess(true,setOf("users.read")),customer,content,cmd)
        }
        server.enqueue(response(data=users.replace("Demo","Changed")))
        assertThrows(DeskChanged::class.java) { api.drill(section,access,customer,content,cmd) }
        assertEquals("GET",server.takeRequest().method)
        val expected = notice.payload(target)
        assertEquals(expected,notice.payload(target))
        assertFalse("role" in expected)
        assertTrue("runAt" in expected)
        server.enqueue(response(data=users))
        val id = "a".repeat(64)
        val at = expected["runAt"]
        server.enqueue(response(202,"""{"id":"$id","title":"Test","role":"","total":1,"status":"pending","runAt":$at}"""))
        assertEquals(DrillResult.Updated,api.drill(section,access,customer,content,cmd))
        assertEquals("GET",server.takeRequest().method)
        val sent = server.takeRequest()
        assertEquals("/api/admin/notifications",sent.path)
        assertEquals("POST",sent.method)
        assertEquals("csrf-one",sent.getHeader("X-CSRF-Token"))
        assertEquals(expected.toString(),sent.body.readUtf8())
    }
}
