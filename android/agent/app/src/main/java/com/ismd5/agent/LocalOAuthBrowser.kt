package com.ismd5.agent

import android.net.Uri
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** One foreground browser transaction. Verifier/code never enter profiles or saved instance state. */
internal object LocalOAuthBrowser {
    const val REDIRECT="com.ismd5.agent:/oauth2/callback"
    private const val TTL=10*60*1000L
    private val reserved=setOf("response_type","client_id","redirect_uri","scope","state",
        "code_challenge","code_challenge_method","code_verifier","client_secret","code")
    class Exchange internal constructor(val code:String,val verifier:String) {
        override fun toString()="OAuthExchange(redacted)"
    }
    class Session internal constructor(val url:HttpUrl,private val state:String,
        private var verifier:String?,private val deadline:Long) {
        override fun toString()="OAuthBrowserSession(redacted)"
        @Synchronized fun cancel() {verifier=null}
        @Synchronized fun consume(raw:String,now:Long=android.os.SystemClock.elapsedRealtime()):Exchange {
            check(verifier!=null) {"OAUTH_NO_SESSION"}
            require(raw.length<=16384 && raw.substringBefore('?')==REDIRECT) {"OAUTH_CALLBACK"}
            val uri=java.net.URI(raw)
            require(uri.rawFragment==null && uri.rawQuery!=null) {"OAUTH_CALLBACK"}
            val parsed=Uri.parse(raw)
            val keys=parsed.queryParameterNames
            require(keys.all {parsed.getQueryParameters(it).size==1}) {"OAUTH_CALLBACK"}
            val incoming=parsed.getQueryParameter("state").orEmpty()
            require(MessageDigest.isEqual(state.toByteArray(Charsets.US_ASCII),
                incoming.toByteArray(Charsets.UTF_8))) {"OAUTH_STATE"}
            val proof=verifier!!
            verifier=null // A state-matched response is terminal, including errors and expiry.
            if(now>=deadline) throw LocalOAuthTokenClient.Failure("authorization_expired")
            val error=parsed.getQueryParameter("error")
            if(error!=null) {
                if(parsed.getQueryParameter("code")!=null) throw LocalOAuthTokenClient.Failure("invalid_callback")
                val safe=setOf("access_denied","invalid_request","unauthorized_client","unsupported_response_type",
                    "invalid_scope","server_error","temporarily_unavailable")
                throw LocalOAuthTokenClient.Failure(if(error in safe) error else "authorization_error")
            }
            val code=parsed.getQueryParameter("code").orEmpty()
            if(code.length !in 1..8192 || code.any {it=='\u0000'||it=='\r'||it=='\n'}) throw LocalOAuthTokenClient.Failure("invalid_callback")
            return Exchange(code,proof)
        }
    }
    private class Pending(val owner:Any,val session:Session,
        val callback:(Result<Exchange>)->Unit)
    private var pending:Pending?=null
    fun endpoint(config:JSONObject,variables:JSONObject):HttpUrl {
        val raw=LocalApiClient.substitute(config.optString("authorizationEndpoint"),variables)
        require(raw.length in 1..4096) {"OAUTH_CONFIG"}
        val url=raw.toHttpUrl()
        require(url.isHttps && url.username.isEmpty() && url.password.isEmpty() &&
            url.fragment==null && java.net.URI(raw).rawUserInfo==null &&
            url.queryParameterNames.none {it.lowercase(java.util.Locale.ROOT) in reserved}) {"OAUTH_AUTHORIZATION_URL"}
        return url
    }
    fun challenge(verifier:String):String=Base64.getUrlEncoder().withoutPadding()
        .encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
    private fun random():String {
        val bytes=ByteArray(32);SecureRandom().nextBytes(bytes)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
    fun create(config:JSONObject,variables:JSONObject,
        now:Long=android.os.SystemClock.elapsedRealtime()):Session {
        require(config.optString("grant")=="authorization_code") {"OAUTH_CONFIG"}
        LocalOAuthTokenClient.binding(config,variables)
        val state=random();val verifier=random()
        val client=LocalApiClient.substitute(config.optString("clientId"),variables)
        val scope=LocalApiClient.substitute(config.optString("scope"),variables)
        val url=endpoint(config,variables).newBuilder().addQueryParameter("response_type","code")
            .addQueryParameter("client_id",client).addQueryParameter("redirect_uri",REDIRECT)
            .addQueryParameter("state",state).addQueryParameter("code_challenge",challenge(verifier))
            .addQueryParameter("code_challenge_method","S256")
        if(scope.isNotBlank()) url.addQueryParameter("scope",scope)
        return Session(url.build(),state,verifier,now+TTL)
    }
    @Synchronized fun begin(owner:Any,session:Session,callback:(Result<Exchange>)->Unit) {
        check(pending==null) {"OAUTH_BUSY"}
        pending=Pending(owner,session,callback)
    }
    @Synchronized fun cancel(owner:Any) {
        if(pending?.owner===owner) {pending?.session?.cancel();pending=null}
    }
    /** Only the matching live transaction can wake the private editor or dispatch a token POST. */
    @Synchronized fun deliver(raw:String):Boolean {
        val current=pending ?: return false
        val result=runCatching {current.session.consume(raw)}
        // Bad state/URI must not cancel somebody else's transaction.
        if(result.exceptionOrNull() is IllegalArgumentException ||
            result.exceptionOrNull() is java.net.URISyntaxException) return false
        pending=null;current.session.cancel();current.callback(result)
        return true
    }
}
