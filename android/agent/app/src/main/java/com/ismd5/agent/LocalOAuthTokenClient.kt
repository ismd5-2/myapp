package com.ismd5.agent

import okhttp3.Call
import okhttp3.Credentials
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Explicit, one-shot OAuth token request. No redirects, automatic refresh or replay. */
class LocalOAuthTokenClient internal constructor(private val engine:OkHttpClient=transport) {
    class Failure(val reason:String,val status:Int?=null):Exception(reason)
    class Token(val accessToken:String,val refreshToken:String?,val scope:String?,
        val expiresAt:Long?,val binding:String) {
        fun expired(now:Long=System.currentTimeMillis())=expiresAt?.let {now>=it} ?: false
        fun json()=JSONObject().put("accessToken",accessToken).put("refreshToken",refreshToken)
            .put("scope",scope).put("expiresAt",expiresAt).put("binding",binding)
        override fun toString()="OAuthToken(redacted)"
    }
    companion object {
        private const val LIMIT=65536L
        private val transport=OkHttpClient.Builder().followRedirects(false)
            .followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(10,TimeUnit.SECONDS).readTimeout(30,TimeUnit.SECONDS)
            .callTimeout(45,TimeUnit.SECONDS).build()
        private fun resolved(config:JSONObject,variables:JSONObject):List<String> {
            fun field(key:String,max:Int,required:Boolean=false):String {
                val text=LocalApiClient.substitute(config.optString(key),variables)
                require(text.length<=max && (!required || text.isNotBlank())) {"OAUTH_CONFIG"}
                return text
            }
            val endpoint=field("endpoint",4096,true)
            val url=endpoint.toHttpUrl()
            require(url.isHttps && url.username.isEmpty() && url.password.isEmpty() &&
                url.fragment==null && java.net.URI(endpoint).rawUserInfo==null) {"OAUTH_HTTPS"}
            val grant=config.optString("grant","client_credentials")
            val auth=config.optString("clientAuth","basic")
            require(grant in setOf("client_credentials","refresh_token","authorization_code") &&
                auth in setOf("basic","post","none")) {"OAUTH_CONFIG"}
            require(grant!="client_credentials" || auth!="none") {"OAUTH_CONFIG"}
            val id=field("clientId",4096,true)
            val secret=if(auth=="none") "" else field("clientSecret",8192,true)
            val refresh=if(grant=="refresh_token") field("refreshToken",8192,true) else ""
            return listOf(url.toString(),grant,auth,id,secret,field("scope",2048),refresh)
        }
        private fun binding(values:List<String>,authorization:String=""):String {
            // Refresh rotation must not invalidate the receipt belonging to the same client.
            val bound=values.take(6)+if(authorization.isEmpty()) emptyList()
                else listOf(authorization,LocalOAuthBrowser.REDIRECT)
            val bytes=JSONArray(bound).toString().toByteArray(Charsets.UTF_8)
            return MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)}
        }
        fun binding(config:JSONObject,variables:JSONObject)=binding(resolved(config,variables),
            if(config.optString("grant")=="authorization_code")
                LocalOAuthBrowser.endpoint(config,variables).toString() else "")
        internal fun request(config:JSONObject,variables:JSONObject,
            exchange:LocalOAuthBrowser.Exchange?=null):Request {
            val v=resolved(config,variables)
            if(v[1]=="authorization_code") binding(config,variables)
            val body=FormBody.Builder().add("grant_type",v[1])
            if(v[1]!="authorization_code" && v[5].isNotBlank()) body.add("scope",v[5])
            if(v[1]=="authorization_code") {
                requireNotNull(exchange) {"OAUTH_EXCHANGE"}
                require(exchange.code.length in 1..8192 &&
                    exchange.verifier.matches(Regex("[A-Za-z0-9._~-]{43,128}"))) {"OAUTH_EXCHANGE"}
                body.add("code",exchange.code).add("code_verifier",exchange.verifier)
                    .add("redirect_uri",LocalOAuthBrowser.REDIRECT)
            }
            if(v[1]=="refresh_token") body.add("refresh_token",v[6])
            val request=Request.Builder().url(v[0]).header("Accept","application/json")
            when(v[2]) {
                "basic" -> request.header("Authorization",Credentials.basic(
                    URLEncoder.encode(v[3],"UTF-8"),URLEncoder.encode(v[4],"UTF-8"),Charsets.UTF_8))
                "post" -> body.add("client_id",v[3]).add("client_secret",v[4])
                else -> body.add("client_id",v[3])
            }
            return request.post(body.build()).build()
        }
        private fun tokenText(value:Any?,bearer:Boolean):String {
            val text=value as? String ?: throw Failure("invalid_response")
            if(text.length !in 1..8192 || text.any {it=='\u0000'||it=='\r'||it=='\n'} ||
                bearer && !text.matches(Regex("[A-Za-z0-9._~+/-]+=*")))
                throw Failure("invalid_response")
            return text
        }
        fun restore(raw:JSONObject):Token = Token(tokenText(raw.opt("accessToken"),true),
            raw.opt("refreshToken")?.takeUnless {it==JSONObject.NULL}?.let {tokenText(it,false)},
            raw.opt("scope") as? String,
            raw.opt("expiresAt")?.takeUnless {it==JSONObject.NULL}?.let {it.toString().toLongOrNull() ?: throw Failure("invalid_response")},
            raw.getString("binding"))
        internal fun parse(body:String,status:Int,config:JSONObject,variables:JSONObject,
            now:Long=System.currentTimeMillis()):Token {
            val raw=runCatching {JSONObject(body)}.getOrNull()
            if(status!=200) {
                val known=setOf("invalid_request","invalid_client","invalid_grant","unauthorized_client",
                    "unsupported_grant_type","invalid_scope","server_error","temporarily_unavailable")
                val code=raw?.optString("error").orEmpty()
                throw Failure(if(code in known) code else "http_error",status)
            }
            if(raw==null || !raw.optString("token_type").equals("Bearer",true))
                throw Failure("invalid_response",status)
            val access=tokenText(raw.opt("access_token"),true)
            val refresh=if(raw.has("refresh_token")) tokenText(raw.opt("refresh_token"),false)
                else if(config.optString("grant")=="refresh_token")
                    resolved(config,variables)[6] else null
            val scope=raw.opt("scope")?.let {
                if(it !is String || it.length>2048) throw Failure("invalid_response",status)
                it
            }
            val expiry=if(raw.has("expires_in")) {
                val seconds=raw.opt("expires_in").toString()
                if(!seconds.matches(Regex("[0-9]{1,12}"))) throw Failure("invalid_response",status)
                runCatching {Math.addExact(now,Math.multiplyExact(seconds.toLong(),1000))}
                    .getOrElse {throw Failure("invalid_response",status)}
            } else null
            return Token(access,refresh,scope,expiry,binding(config,variables))
        }
    }
    private val started=AtomicBoolean(false)
    private val cancelled=AtomicBoolean(false)
    @Volatile private var active:Call?=null
    fun cancel() {cancelled.set(true);active?.cancel()}
    internal fun fetch(config:JSONObject,variables:JSONObject,
        exchange:LocalOAuthBrowser.Exchange?=null):Token {
        check(started.compareAndSet(false,true)) {"OAUTH_ONE_SHOT"}
        val call=engine.newCall(request(config,variables,exchange))
        active=call
        try {
            if(cancelled.get()) throw Failure("cancelled")
            call.execute().use {response->
                val source=response.body?.source() ?: throw Failure("invalid_response",response.code)
                source.request(LIMIT+1)
                val bytes=source.buffer.readByteArray(minOf(source.buffer.size,LIMIT+1))
                if(cancelled.get()) throw Failure("cancelled")
                if(bytes.size>LIMIT) throw Failure("invalid_response",response.code)
                return parse(String(bytes,Charsets.UTF_8),response.code,config,variables)
            }
        } catch(e:Failure) {throw e}
        catch(e:java.io.IOException) {throw Failure(if(cancelled.get()) "cancelled" else "network_error")}
        finally {active=null}
    }
}
