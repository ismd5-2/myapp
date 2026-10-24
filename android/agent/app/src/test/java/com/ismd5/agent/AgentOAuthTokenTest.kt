package com.ismd5.agent

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.net.URLDecoder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[35],shadows=[NativeTabHostShadow::class,NativeTabSpecShadow::class])
class AgentOAuthTokenTest {
    private class Provider:AutoCloseable {
        val server=MockWebServer()
        val cert=HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        val serverTls=HandshakeCertificates.Builder().heldCertificate(cert).build()
        val clientTls=HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        val http=OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(),clientTls.trustManager)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .callTimeout(5,TimeUnit.SECONDS).build()
        init {server.useHttps(serverTls.sslSocketFactory(),false);server.start()}
        fun config()=JSONObject().put("endpoint",server.url("/token").toString())
            .put("grant","client_credentials").put("clientAuth","basic")
            .put("clientId","client").put("clientSecret","secret").put("scope","read write")
        fun reply(body:String,status:Int=200)=server.enqueue(MockResponse().setResponseCode(status)
            .setHeader("Content-Type","application/json").setBody(body))
        override fun close() {server.shutdown();http.connectionPool.evictAll();http.dispatcher.executorService.shutdownNow()}
    }
    private fun form(raw:String)=raw.split('&').associate {
        val pair=it.split('=',limit=2)
        URLDecoder.decode(pair[0],"UTF-8") to URLDecoder.decode(pair.getOrElse(1){""},"UTF-8")
    }
    @Test fun clientCredentialsUsesEncodedBasicAndDoesNotDuplicateSecretInBody() {
        Provider().use {p->
            p.reply("""{"access_token":"fixture.token-1","token_type":"Bearer","expires_in":3600,"scope":"read"}""")
            val config=p.config().put("clientId","{{client}}").put("clientSecret","{{secret}}")
            val vars=JSONObject().put("client","a:b café").put("secret","s+:/ 密")
            val token=LocalOAuthTokenClient(p.http).fetch(config,vars)
            assertEquals("fixture.token-1",token.accessToken)
            assertEquals("read",token.scope)
            assertFalse(token.expired())
            assertFalse(token.toString().contains("fixture"))
            val request=p.server.takeRequest(2,TimeUnit.SECONDS)!!
            val basic=String(java.util.Base64.getDecoder().decode(request.getHeader("Authorization")!!.substringAfter("Basic ")))
            assertEquals("a%3Ab+caf%C3%A9:s%2B%3A%2F+%E5%AF%86",basic)
            val body=form(request.body.readUtf8())
            assertEquals("client_credentials",body["grant_type"])
            assertEquals("read write",body["scope"])
            assertFalse(body.containsKey("client_secret"))
            assertFalse(body.containsKey("client_id"))
        }
    }
    @Test fun postRefreshRotatesAndMissingRotationRetainsPresentedRefreshToken() {
        Provider().use {p->
            val config=p.config().put("grant","refresh_token").put("clientAuth","post")
                .put("refreshToken","old-refresh")
            p.reply("""{"access_token":"new-access","token_type":"bearer","refresh_token":"rotated-refresh"}""")
            val token=LocalOAuthTokenClient(p.http).fetch(config,JSONObject())
            assertEquals("rotated-refresh",token.refreshToken)
            assertNull(token.expiresAt)
            val request=p.server.takeRequest(2,TimeUnit.SECONDS)!!
            assertNull(request.getHeader("Authorization"))
            val body=form(request.body.readUtf8())
            assertEquals("old-refresh",body["refresh_token"])
            assertEquals("client",body["client_id"])
            assertEquals("secret",body["client_secret"])
            p.reply("""{"access_token":"next-access","token_type":"Bearer"}""")
            config.put("refreshToken",token.refreshToken)
            val next=LocalOAuthTokenClient(p.http).fetch(config,JSONObject())
            assertEquals("rotated-refresh",next.refreshToken)
            assertEquals(token.binding,next.binding)
        }
    }
    @Test fun publicRefreshDoesNotTransmitAnUnusedSecret() {
        Provider().use {p->
            val config=p.config().put("grant","refresh_token").put("clientAuth","none")
                .put("clientSecret","{{unused_missing}}").put("refreshToken","{{rt}}")
            p.reply("""{"access_token":"public-token","token_type":"Bearer"}""")
            val token=LocalOAuthTokenClient(p.http).fetch(config,JSONObject().put("rt","refresh-fixture"))
            assertEquals("refresh-fixture",token.refreshToken)
            val request=p.server.takeRequest(2,TimeUnit.SECONDS)!!
            assertNull(request.getHeader("Authorization"))
            val body=form(request.body.readUtf8())
            assertEquals("client",body["client_id"])
            assertFalse(body.containsKey("client_secret"))
        }
    }
    @Test fun requiresHttpsNoUserInfoAndValidClientConfiguration() {
        val config=JSONObject().put("endpoint","https://example.test/token")
            .put("clientId","client").put("clientSecret","secret")
        for(url in listOf("http://127.0.0.1/token","https://user:pass@example.test/token",
            "https://@example.test/token","https://example.test/token#fragment")) {
            assertThrows(IllegalArgumentException::class.java) {
                LocalOAuthTokenClient.request(JSONObject(config.toString()).put("endpoint",url),JSONObject())
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalOAuthTokenClient.request(JSONObject(config.toString()).put("clientAuth","none"),JSONObject())
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalOAuthTokenClient.request(JSONObject(config.toString()).put("clientSecret",""),JSONObject())
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalOAuthTokenClient.request(JSONObject(config.toString()).put("clientSecret","{{missing}}"),JSONObject())
        }
    }
    @Test fun errorsAreSanitizedAndRedirectsNeverForwardCredentials() {
        Provider().use {p->Provider().use {target->
            p.reply("""{"error":"invalid_client","error_description":"private-secret-from-server"}""",401)
            val config=p.config()
            val failure=assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                LocalOAuthTokenClient(p.http).fetch(config,JSONObject())
            }
            assertEquals("invalid_client",failure.reason)
            assertEquals(401,failure.status)
            assertFalse(failure.toString().contains("private-secret"))
            p.server.enqueue(MockResponse().setResponseCode(302).setHeader("Location",target.server.url("/unexpected")))
            val redirected=assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                LocalOAuthTokenClient(p.http).fetch(config,JSONObject())
            }
            assertEquals(302,redirected.status)
            assertNull(target.server.takeRequest(250,TimeUnit.MILLISECONDS))
        }}
    }
    @Test fun responseValidationExpiryAndConfigurationBindingPreventWrongTokenReuse() {
        val config=JSONObject().put("endpoint","https://example.test/token")
            .put("clientId","client").put("clientSecret","secret")
        val vars=JSONObject()
        val token=LocalOAuthTokenClient.parse(
            """{"access_token":"fixture-token","token_type":"Bearer","expires_in":"5"}""",200,config,vars,1000)
        assertEquals(6000L,token.expiresAt)
        assertFalse(token.expired(5999));assertTrue(token.expired(6000))
        assertEquals(token.binding,LocalOAuthTokenClient.restore(token.json()).binding)
        for(key in listOf("endpoint","clientId","clientSecret","scope","clientAuth")) {
            val changed=JSONObject(config.toString()).put(key,when(key) {
                "endpoint"->"https://other.example/token"
                "clientAuth"->"post"
                else->"changed"
            })
            assertNotEquals(token.binding,LocalOAuthTokenClient.binding(changed,vars))
        }
        for(body in listOf("{}", """{"access_token":"x","token_type":"DPoP"}""",
            """{"access_token":"bad\nvalue","token_type":"Bearer"}""",
            """{"access_token":"x","token_type":"Bearer","expires_in":-1}""",
            """{"access_token":"x","token_type":"Bearer","expires_in":1.5}""")) {
            assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                LocalOAuthTokenClient.parse(body,200,config,vars,1000)
            }
        }
    }
    @Test fun oversizedBodyAndUntrustedTlsFailClosed() {
        Provider().use {p->
            p.reply("x".repeat(65537))
            assertEquals("invalid_response",assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                LocalOAuthTokenClient(p.http).fetch(p.config(),JSONObject())
            }.reason)
            p.reply("""{"access_token":"must-not-trust","token_type":"Bearer"}""")
            assertEquals("network_error",assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                LocalOAuthTokenClient().fetch(p.config(),JSONObject())
            }.reason)
        }
    }
    @Test fun cancellationBeforeDispatchAndDuringResponseDoesNotReplay() {
        Provider().use {p->
            val cancelled=LocalOAuthTokenClient(p.http)
            cancelled.cancel()
            assertEquals("cancelled",assertThrows(LocalOAuthTokenClient.Failure::class.java) {
                cancelled.fetch(p.config(),JSONObject())
            }.reason)
            assertEquals(0,p.server.requestCount)
            p.server.enqueue(MockResponse().setHeadersDelay(2,TimeUnit.SECONDS)
                .setBody("""{"access_token":"late-token","token_type":"Bearer"}"""))
            val client=LocalOAuthTokenClient(p.http)
            val executor=Executors.newSingleThreadExecutor()
            try {
                val future=executor.submit<LocalOAuthTokenClient.Token> {client.fetch(p.config(),JSONObject())}
                assertNotNull(p.server.takeRequest(2,TimeUnit.SECONDS))
                client.cancel()
                val error=assertThrows(java.util.concurrent.ExecutionException::class.java) {future.get(5,TimeUnit.SECONDS)}
                assertEquals("cancelled",(error.cause as LocalOAuthTokenClient.Failure).reason)
                assertEquals(1,p.server.requestCount)
                assertThrows(IllegalStateException::class.java) {client.fetch(p.config(),JSONObject())}
            } finally {executor.shutdownNow()}
        }
    }
    private fun descendants(view:View):List<View> = listOf(view)+
        if(view is ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))} else emptyList()
    @Test fun oauthResultUpdatesBearerTemplateWithoutDiscardingRequestDraft() {
        val controller=Robolectric.buildActivity(LocalToolsActivity::class.java).setup()
        try {
            val activity=controller.get()
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            val fields=descendants(root).filterIsInstance<EditText>()
            val url=fields.single {it.hint?.toString()=="https://api.example.com/v1"}
            url.setText("https://example.test/preserved")
            LocalToolsActivity::class.java.getDeclaredMethod("onActivityResult",
                Int::class.javaPrimitiveType,Int::class.javaPrimitiveType,Intent::class.java)
                .apply {isAccessible=true}.invoke(activity,712,Activity.RESULT_OK,Intent()
                    .putExtra("environment_name","default").putExtra("token_variable","access_token"))
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            assertEquals("https://example.test/preserved",url.text.toString())
            assertTrue(fields.any {it.text.toString()=="{{access_token}}"})
            assertTrue(descendants(root).filterIsInstance<Spinner>().any {it.selectedItem?.toString()?.contains("OAuth2")==true})
        } finally {controller.pause().stop().destroy()}
    }
    private fun render(label:String,width:Int) {
        val controller=Robolectric.buildActivity(LocalOAuthActivity::class.java).setup()
        try {
            val activity=controller.get()
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            val ui=AgentUi(activity)
            assertFalse(descendants(root).filterIsInstance<Button>().single {
                it.text==activity.getString(R.string.oauth_use)}.isEnabled)
            val secretFields=descendants(root).filterIsInstance<EditText>().filter {
                it.inputType and android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD!=0}
            assertTrue(secretFields.size>=2)
            val tabs=descendants(root).filterIsInstance<android.widget.TabHost>().single()
            for(index in 0..2) {
                tabs.currentTab=index
                root.measure(View.MeasureSpec.makeMeasureSpec(ui.dp(width),View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(ui.dp(850),View.MeasureSpec.EXACTLY))
                root.layout(0,0,ui.dp(width),ui.dp(850))
                val bitmap=Bitmap.createBitmap(root.width,root.height,Bitmap.Config.ARGB_8888)
                root.draw(Canvas(bitmap))
                val file=File("build/reports/agent-ui/oauth-"+label+"-"+index+".png")
                file.parentFile!!.mkdirs()
                file.outputStream().use {bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                bitmap.recycle()
            }
        } finally {controller.pause().stop().destroy()}
    }
    @Test @Config(qualifiers="vi-w320dp-h850dp-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun vietnameseNarrowOAuthScreen() {render("vi-320",320)}
    @Test @Config(qualifiers="en-w390dp-h850dp-night-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun englishDarkOAuthScreen() {render("en-390-night",390)}
}
