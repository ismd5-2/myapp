package com.ismd5.agent

import android.content.Intent
import android.net.Uri
import android.os.Looper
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
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.TimeUnit

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[35],shadows=[NativeTabHostShadow::class,NativeTabSpecShadow::class,OAuthProfileWriteShadow::class])
class AgentOAuthPkceTest {
    private fun config()=JSONObject().put("grant","authorization_code").put("clientAuth","none")
        .put("clientId","{{client}}").put("clientSecret","{{unused}}")
        .put("endpoint","https://provider.test/token")
        .put("authorizationEndpoint","https://provider.test/authorize?audience=fixture")
        .put("scope","read write")
    private fun vars()=JSONObject().put("client","mobile-fixture")
    private fun callback(session:LocalOAuthBrowser.Session,extra:String="code=fixture-code")=
        LocalOAuthBrowser.REDIRECT+"?state="+session.url.queryParameter("state")+"&"+extra
    @Test fun s256MatchesRfcVectorAndBrowserRequestContainsNoVerifierOrSecret() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            LocalOAuthBrowser.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
        val session=LocalOAuthBrowser.create(config(),vars(),1000)
        val url=session.url
        assertEquals("code",url.queryParameter("response_type"))
        assertEquals("S256",url.queryParameter("code_challenge_method"))
        assertEquals("mobile-fixture",url.queryParameter("client_id"))
        assertEquals("read write",url.queryParameter("scope"))
        assertEquals("fixture",url.queryParameter("audience"))
        assertEquals(LocalOAuthBrowser.REDIRECT,url.queryParameter("redirect_uri"))
        assertEquals(43,url.queryParameter("state")!!.length)
        assertNull(url.queryParameter("client_secret"));assertNull(url.queryParameter("code_verifier"))
        val exchange=session.consume(callback(session),1001)
        assertEquals(url.queryParameter("code_challenge"),LocalOAuthBrowser.challenge(exchange.verifier))
        assertEquals(43,exchange.verifier.length)
        assertFalse(session.toString().contains("fixture"))
        assertFalse(exchange.toString().contains("fixture-code"))
        assertThrows(IllegalStateException::class.java) {session.consume(callback(session),1002)}
    }
    @Test fun distinctTransactionsCannotBeSubstitutedAndBadCallbackDoesNotBurnLiveSession() {
        val a=LocalOAuthBrowser.create(config(),vars(),1000)
        val b=LocalOAuthBrowser.create(config(),vars(),1000)
        assertNotEquals(a.url.queryParameter("state"),b.url.queryParameter("state"))
        assertNotEquals(a.url.queryParameter("code_challenge"),b.url.queryParameter("code_challenge"))
        for(raw in listOf(callback(b),callback(a).replace(":/oauth2/","://evil/oauth2/"),
            callback(a)+"#fragment",callback(a)+"&state=duplicate",callback(a)+"&code=duplicate",
            callback(a).replace("callback?","other?"),callback(a)+"&broken=%ZZ",
            callback(a).replace("?state=","?State="))) {
            assertThrows(Exception::class.java) {a.consume(raw,1001)}
        }
        assertEquals("fixture-code",a.consume(callback(a),1002).code)
        b.cancel()
        assertThrows(IllegalStateException::class.java) {b.consume(callback(b),1002)}
    }
    @Test fun matchingErrorsAreSafeTerminalAndExpiryCannotExchange() {
        val session=LocalOAuthBrowser.create(config(),vars(),1000)
        val error=assertThrows(LocalOAuthTokenClient.Failure::class.java) {
            session.consume(callback(session,"error=access_denied&error_description=private-token"),1001)
        }
        assertEquals("access_denied",error.reason)
        assertFalse(error.toString().contains("private-token"))
        assertThrows(IllegalStateException::class.java) {session.consume(callback(session),1002)}
        val expired=LocalOAuthBrowser.create(config(),vars(),1000)
        assertEquals("authorization_expired",assertThrows(LocalOAuthTokenClient.Failure::class.java) {
            expired.consume(callback(expired),601000)
        }.reason)
        val empty=LocalOAuthBrowser.create(config(),vars(),1000)
        assertEquals("invalid_callback",assertThrows(LocalOAuthTokenClient.Failure::class.java) {
            empty.consume(callback(empty,"code="),1001)
        }.reason)
    }
    @Test fun authorizationEndpointRejectsReservedParametersFragmentsAndCredentials() {
        for(url in listOf("http://provider.test/auth","https://user@provider.test/auth",
            "https://@provider.test/auth","https://provider.test/auth#fragment",
            "https://provider.test/auth?state=override","https://provider.test/auth?%63ode_challenge=bad",
            "https://provider.test/auth?CLIENT_SECRET=bad","https://provider.test/auth?client_id=bad")) {
            assertThrows(IllegalArgumentException::class.java) {
                LocalOAuthBrowser.create(config().put("authorizationEndpoint",url),vars())
            }
        }
        val c=config()
        val binding=LocalOAuthTokenClient.binding(c,vars())
        assertNotEquals(binding,LocalOAuthTokenClient.binding(c.put("authorizationEndpoint",
            "https://different.test/auth"),vars()))
        assertThrows(IllegalArgumentException::class.java) {LocalOAuthTokenClient.request(config(),vars())}
    }
    @Test fun realHttpsCodeExchangeSendsProofAndRedirectOnlyToPinnedEndpoint() {
        val cert=HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        val serverTls=HandshakeCertificates.Builder().heldCertificate(cert).build()
        val clientTls=HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        val http=OkHttpClient.Builder().sslSocketFactory(clientTls.sslSocketFactory(),clientTls.trustManager)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build()
        val server=MockWebServer()
        server.useHttps(serverTls.sslSocketFactory(),false);server.start()
        try {
            val c=config().put("endpoint",server.url("/token").toString())
            val session=LocalOAuthBrowser.create(c,vars())
            val proof=session.consume(callback(session))
            server.enqueue(MockResponse().setBody("""{"access_token":"pkce-token","refresh_token":"refresh-fixture","token_type":"Bearer","expires_in":60}"""))
            val token=LocalOAuthTokenClient(http).fetch(c,vars(),proof)
            val req=server.takeRequest(2,TimeUnit.SECONDS)!!
            val form=req.body.readUtf8().split('&').associate {
                val pair=it.split('=',limit=2)
                java.net.URLDecoder.decode(pair[0],"UTF-8") to java.net.URLDecoder.decode(pair[1],"UTF-8")
            }
            assertNull(req.getHeader("Authorization"))
            assertEquals(setOf("grant_type","code","code_verifier","redirect_uri","client_id"),form.keys)
            assertEquals("authorization_code",form["grant_type"])
            assertEquals(proof.verifier,form["code_verifier"])
            assertEquals("fixture-code",form["code"])
            assertEquals(LocalOAuthBrowser.REDIRECT,form["redirect_uri"])
            assertEquals("mobile-fixture",form["client_id"])
            assertEquals("pkce-token",token.accessToken)
            assertEquals("refresh-fixture",token.refreshToken)
            assertEquals(LocalOAuthTokenClient.binding(c,vars()),token.binding)
            assertFalse(c.toString().contains(proof.verifier))
            assertFalse(token.json().toString().contains(proof.verifier))
        } finally {
            server.shutdown();http.connectionPool.evictAll();http.dispatcher.executorService.shutdownNow()
        }
    }
    @Test fun redirectReceiverRejectsUnsolicitedAndDuplicateCallbacksAndHonorsOwnerCancellation() {
        val owner=Any()
        val session=LocalOAuthBrowser.create(config(),vars())
        var calls=0
        LocalOAuthBrowser.begin(owner,session) {calls++;assertTrue(it.isSuccess)}
        try {
            assertFalse(LocalOAuthBrowser.deliver(LocalOAuthBrowser.REDIRECT+"?state=wrong&code=bad"))
            val rejected=Robolectric.buildActivity(LocalOAuthRedirectActivity::class.java,
                Intent(Intent.ACTION_VIEW,Uri.parse(LocalOAuthBrowser.REDIRECT+"?state=wrong&code=bad"))).setup()
            assertNull(Shadows.shadowOf(rejected.get()).nextStartedActivity)
            rejected.destroy()
            assertEquals(0,calls)
            val accepted=Robolectric.buildActivity(LocalOAuthRedirectActivity::class.java,
                Intent(Intent.ACTION_VIEW,Uri.parse(callback(session)))).setup()
            assertEquals(LocalOAuthActivity::class.java.name,
                Shadows.shadowOf(accepted.get()).nextStartedActivity.component!!.className)
            accepted.destroy()
            assertEquals(1,calls)
            assertFalse(LocalOAuthBrowser.deliver(callback(session)))
        } finally {LocalOAuthBrowser.cancel(owner)}
        val next=LocalOAuthBrowser.create(config(),vars())
        LocalOAuthBrowser.begin(owner,next) {calls++}
        LocalOAuthBrowser.cancel(Any()) // Unrelated owner cannot cancel the live editor.
        LocalOAuthBrowser.cancel(owner)
        assertFalse(LocalOAuthBrowser.deliver(callback(next)))
        assertEquals(1,calls)
    }
    private fun descendants(view:View):List<View> = listOf(view)+
        if(view is ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))} else emptyList()
    private fun activityBrowser(label:String,width:Int,render:Boolean,end:String="cancel") {
        val controller=Robolectric.buildActivity(LocalOAuthActivity::class.java).setup()
        val activity=controller.get()
        var destroyed=false
        try {
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            fun views()=descendants(root)
            val selectors=views().filterIsInstance<Spinner>()
            selectors.single {it.adapter.count==3 && it.adapter.getItem(2).toString().contains("PKCE")}.setSelection(2)
            selectors.single {it.adapter.count==3 && it.adapter.getItem(0).toString().contains("Basic")}.setSelection(2)
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            val fields=views().filterIsInstance<EditText>()
            fields.single {it.hint?.toString()=="https://example.com/oauth/token"}.setText("https://provider.test/token")
            fields.single {it.hint?.toString()=="https://example.com/oauth/authorize"}.setText("https://provider.test/authorize")
            // The two empty-hint password fields are intentionally never needed by public clients.
            val idLabel=views().filterIsInstance<android.widget.TextView>().single {
                it !is EditText && it.text.toString()==activity.getString(R.string.oauth_client_id)}
            val panel=idLabel.parent as ViewGroup
            val id=panel.getChildAt(panel.indexOfChild(idLabel)+2) as EditText
            id.setText("mobile-fixture")
            if(render) {
                val ui=AgentUi(activity)
                root.measure(View.MeasureSpec.makeMeasureSpec(ui.dp(width),View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(ui.dp(900),View.MeasureSpec.EXACTLY))
                root.layout(0,0,ui.dp(width),ui.dp(900))
                val bitmap=android.graphics.Bitmap.createBitmap(root.width,root.height,android.graphics.Bitmap.Config.ARGB_8888)
                root.draw(android.graphics.Canvas(bitmap))
                val file=java.io.File("build/reports/agent-ui/pkce-"+label+".png")
                file.parentFile!!.mkdirs()
                file.outputStream().use {bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
                bitmap.recycle()
            }
            views().filterIsInstance<Button>().single {it.text==activity.getString(R.string.oauth_get)}.performClick()
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            val browser=Shadows.shadowOf(activity).nextStartedActivity!!
            assertEquals(Intent.ACTION_VIEW,browser.action)
            val uri=browser.data!!
            assertEquals("S256",uri.getQueryParameter("code_challenge_method"))
            assertNull(uri.getQueryParameter("code_verifier"))
            assertFalse(views().filterIsInstance<Button>().single {it.text==activity.getString(R.string.oauth_get)}.isEnabled)
            val returned=LocalOAuthBrowser.REDIRECT+"?state="+uri.getQueryParameter("state")
            when(end) {
                "destroy" -> {controller.pause().stop().destroy();destroyed=true}
                "expire" -> Shadows.shadowOf(Looper.getMainLooper()).idleFor(10,TimeUnit.MINUTES)
                "deny" -> {
                    assertTrue(LocalOAuthBrowser.deliver(returned+"&error=access_denied&error_description=private-value"))
                    assertFalse(views().filterIsInstance<android.widget.TextView>().any {it.text.toString().contains("private-value")})
                }
                else -> views().filterIsInstance<Button>().single {it.text==activity.getString(R.string.oauth_cancel)}.performClick()
            }
            assertFalse(LocalOAuthBrowser.deliver(returned+"&code=late"))
            if(!destroyed) assertTrue(views().filterIsInstance<Button>().single {it.text==activity.getString(R.string.oauth_get)}.isEnabled)
        } finally {if(!destroyed) controller.pause().stop().destroy()}
    }
    @Test fun destroyedEditorCannotAcceptLateCallback() {activityBrowser("",390,false,"destroy")}
    @Test fun editorTimesOutWithoutAutomaticExchange() {activityBrowser("",390,false,"expire")}
    @Test fun providerDenialReturnsEditorWithoutShowingDescription() {activityBrowser("",390,false,"deny")}
    @Test @Config(qualifiers="vi-w320dp-h900dp-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun vietnameseBrowserEditorAndCancel() {activityBrowser("vi-320",320,true)}
    @Test @Config(qualifiers="en-w390dp-h900dp-night-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun englishDarkBrowserEditorAndCancel() {activityBrowser("en-390-night",390,true)}
}


// Robolectric has no AndroidKeyStore provider. This UI-only substitute keeps the production
// persistence-before-dispatch gate in place; HTTPS/session tests above use real transport.
@org.robolectric.annotation.Implements(LocalToolStore::class,isInAndroidSdk=false)
class OAuthProfileWriteShadow {
    @org.robolectric.annotation.Implementation
    fun put(value:JSONObject) {require(value.getString("name").isNotBlank())}
}
